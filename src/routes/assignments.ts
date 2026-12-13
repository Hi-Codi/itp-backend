import { and, asc, desc, eq, inArray, or, type SQL } from 'drizzle-orm'
import { Hono } from 'hono'
import { z } from 'zod'

import { db } from '../db/client.js'
import {
  assignmentClasses,
  assignmentProblems,
  assignmentUsers,
  assignments,
  classMembers,
  notifications,
  problems,
  submissions,
  users
} from '../db/schema.js'
import { authMiddleware, type AuthVariables } from '../middleware/auth.js'
import { requireRole } from '../middleware/role.js'

const assignmentSchema = z.object({
  title: z.string().min(1).max(255),
  description: z.string().default(''),
  courseId: z.number().int().nullable().optional(),
  classId: z.number().int().nullable().optional(),
  classIds: z.array(z.number().int()).optional(),
  userIds: z.array(z.number().int()).optional(),
  startTime: z.string().datetime().optional(),
  endTime: z.string().datetime().optional()
})

// 全量替换作业分发目标（多个班级 + 单独学生）
async function setAssignmentTargets(
  assignmentId: number,
  classIds: number[],
  userIds: number[]
) {
  await db.delete(assignmentClasses).where(eq(assignmentClasses.assignmentId, assignmentId))
  await db.delete(assignmentUsers).where(eq(assignmentUsers.assignmentId, assignmentId))
  if (classIds.length) {
    await db
      .insert(assignmentClasses)
      .values(classIds.map((classId) => ({ assignmentId, classId })))
  }
  if (userIds.length) {
    await db
      .insert(assignmentUsers)
      .values(userIds.map((userId) => ({ assignmentId, userId })))
  }
}

// 为作业列表附加 classIds（用于前端展示分发班级）
async function attachClassIds(list: (typeof assignments.$inferSelect)[]) {
  if (!list.length) return list
  const classRows = await db
    .select({
      assignmentId: assignmentClasses.assignmentId,
      classId: assignmentClasses.classId
    })
    .from(assignmentClasses)
    .where(inArray(assignmentClasses.assignmentId, list.map((a) => a.id)))
  const classMap = new Map<number, number[]>()
  for (const r of classRows) {
    const arr = classMap.get(r.assignmentId) ?? []
    arr.push(r.classId)
    classMap.set(r.assignmentId, arr)
  }
  return list.map((a) => ({ ...a, classIds: classMap.get(a.id) ?? [] }))
}

const bindProblemsSchema = z.object({
  problemIds: z.array(z.number().int())
})

export const assignmentRoutes = new Hono<{ Variables: AuthVariables }>()

assignmentRoutes.use('*', authMiddleware)

// 作业列表（学生：我的班级作业；教师/管理员：全部）
assignmentRoutes.get('/', async (c) => {
  const role = c.get('role')
  if (role === 'teacher' || role === 'admin') {
    const list = await db.select().from(assignments).orderBy(desc(assignments.id))
    return c.json({ code: 0, data: await attachClassIds(list) })
  }
  const userId = c.get('userId')
  const [me] = await db
    .select({ classId: users.classId })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1)
  const myClassId = me?.classId ?? null

  // 学生可见：所在班级被分配（含旧 classId 兼容）或 被单独分配
  const classTargets = myClassId
    ? await db
        .select({ assignmentId: assignmentClasses.assignmentId })
        .from(assignmentClasses)
        .where(eq(assignmentClasses.classId, myClassId))
    : []
  const userTargets = await db
    .select({ assignmentId: assignmentUsers.assignmentId })
    .from(assignmentUsers)
    .where(eq(assignmentUsers.userId, userId))
  const targetIds = [
    ...new Set([...classTargets, ...userTargets].map((r) => r.assignmentId))
  ]

  const conditions: SQL[] = []
  if (myClassId) conditions.push(eq(assignments.classId, myClassId))
  if (targetIds.length) conditions.push(inArray(assignments.id, targetIds))
  if (!conditions.length) return c.json({ code: 0, data: [] })

  const list = await db
    .select()
    .from(assignments)
    .where(or(...conditions))
    .orderBy(desc(assignments.id))
  return c.json({ code: 0, data: list })
})

// 教师端：我的作业
assignmentRoutes.get('/my', requireRole('teacher', 'admin'), async (c) => {
  const userId = c.get('userId')
  const role = c.get('role')
  const where = role === 'admin' ? undefined : eq(assignments.teacherId, userId)
  const list = await db.select().from(assignments).where(where).orderBy(desc(assignments.id))
  return c.json({ code: 0, data: await attachClassIds(list) })
})

// 作业详情（含题目与当前用户得分）
assignmentRoutes.get('/:id', async (c) => {
  const id = Number(c.req.param('id'))
  if (!Number.isInteger(id)) return c.json({ code: 400, message: '参数不合法' }, 400)
  const [assignment] = await db
    .select()
    .from(assignments)
    .where(eq(assignments.id, id))
    .limit(1)
  if (!assignment) return c.json({ code: 404, message: '作业不存在' }, 404)

  const links = await db
    .select()
    .from(assignmentProblems)
    .where(eq(assignmentProblems.assignmentId, id))
    .orderBy(asc(assignmentProblems.sortOrder))
  const problemIds = links.map((l) => l.problemId)
  const problemList = problemIds.length
    ? await db
        .select({
          id: problems.id,
          title: problems.title,
          difficulty: problems.difficulty,
          timeLimit: problems.timeLimit,
          memoryLimit: problems.memoryLimit
        })
        .from(problems)
        .where(inArray(problems.id, problemIds))
    : []

  const userId = c.get('userId')
  const mine: Record<number, number> = {}
  if (problemIds.length > 0) {
    const mySubs = await db
      .select({
        problemId: submissions.problemId,
        score: submissions.score
      })
      .from(submissions)
      .where(
        and(
          eq(submissions.userId, userId),
          eq(submissions.assignmentId, id),
          inArray(submissions.problemId, problemIds)
        )
      )
    for (const s of mySubs) {
      mine[s.problemId] = Math.max(mine[s.problemId] ?? 0, s.score)
    }
  }
  const totalScore = Object.values(mine).reduce((a, b) => a + b, 0)

  const classRows = await db
    .select({ classId: assignmentClasses.classId })
    .from(assignmentClasses)
    .where(eq(assignmentClasses.assignmentId, id))
  const userRows = await db
    .select({ userId: assignmentUsers.userId })
    .from(assignmentUsers)
    .where(eq(assignmentUsers.assignmentId, id))

  return c.json({
    code: 0,
    data: {
      ...assignment,
      classIds: classRows.map((r) => r.classId),
      userIds: userRows.map((r) => r.userId),
      problems: problemList,
      myScores: mine,
      myTotalScore: totalScore
    }
  })
})

// 创建作业
assignmentRoutes.post('/', requireRole('teacher', 'admin'), async (c) => {
  const body = await c.req.json().catch(() => null)
  const parsed = assignmentSchema.safeParse(body)
  if (!parsed.success) {
    return c.json({ code: 400, message: '参数不合法', detail: parsed.error.flatten() }, 400)
  }
  const now = Date.now()
  const isAdmin = c.get('role') === 'admin'
  const classIds = parsed.data.classIds ?? []
  const userIds = isAdmin ? (parsed.data.userIds ?? []) : []
  const [created] = await db
    .insert(assignments)
    .values({
      title: parsed.data.title,
      description: parsed.data.description,
      courseId: parsed.data.courseId ?? null,
      classId: parsed.data.classId ?? classIds[0] ?? null,
      teacherId: c.get('role') === 'admin' ? (parsed.data.courseId ? undefined : c.get('userId')) : c.get('userId'),
      startTime: parsed.data.startTime ? new Date(parsed.data.startTime) : new Date(now),
      endTime: parsed.data.endTime ? new Date(parsed.data.endTime) : new Date(now + 7 * 24 * 3600 * 1000)
    })
    .returning()
  if (classIds.length || userIds.length) {
    await setAssignmentTargets(created.id, classIds, userIds)
  }
  // 通知目标学生
  const memberRows = classIds.length
    ? await db
        .select({ studentId: classMembers.studentId })
        .from(classMembers)
        .where(inArray(classMembers.classId, classIds))
    : []
  const targetIds = [...new Set([...memberRows.map((m) => m.studentId), ...userIds])]
  if (targetIds.length) {
    await db.insert(notifications).values(
      targetIds.map((uid) => ({
        userId: uid,
        title: '新作业发布',
        content: `「${parsed.data.title}」已发布，请及时完成`,
        type: 'assignment'
      }))
    )
  }
  return c.json({ code: 0, data: created })
})

// 绑定题目到作业
assignmentRoutes.post('/:id/problems', requireRole('teacher', 'admin'), async (c) => {
  const id = Number(c.req.param('id'))
  const body = await c.req.json().catch(() => null)
  const parsed = bindProblemsSchema.safeParse(body)
  if (!parsed.success) {
    return c.json({ code: 400, message: '参数不合法' }, 400)
  }
  await db.delete(assignmentProblems).where(eq(assignmentProblems.assignmentId, id))
  const rows = parsed.data.problemIds.map((problemId, idx) => ({
    assignmentId: id,
    problemId,
    sortOrder: idx
  }))
  if (rows.length) await db.insert(assignmentProblems).values(rows)
  return c.json({ code: 0, data: { assignmentId: id, problemCount: rows.length } })
})

// 更新作业
assignmentRoutes.patch('/:id', requireRole('teacher', 'admin'), async (c) => {
  const id = Number(c.req.param('id'))
  const body = await c.req.json().catch(() => null)
  const parsed = assignmentSchema.partial().safeParse(body)
  if (!parsed.success) {
    return c.json({ code: 400, message: '参数不合法', detail: parsed.error.flatten() }, 400)
  }
  const [existing] = await db.select().from(assignments).where(eq(assignments.id, id)).limit(1)
  if (!existing) return c.json({ code: 404, message: '作业不存在' }, 404)
  if (c.get('role') !== 'admin' && existing.teacherId !== c.get('userId')) {
    return c.json({ code: 403, message: '无权限操作该作业' }, 403)
  }
  const updateData: Record<string, unknown> = { ...parsed.data }
  if (parsed.data.startTime) updateData.startTime = new Date(parsed.data.startTime)
  if (parsed.data.endTime) updateData.endTime = new Date(parsed.data.endTime)
  const isAdmin = c.get('role') === 'admin'
  if (parsed.data.classIds || (isAdmin && parsed.data.userIds)) {
    await setAssignmentTargets(
      id,
      parsed.data.classIds ?? [],
      isAdmin ? (parsed.data.userIds ?? []) : []
    )
  }
  const [updated] = await db
    .update(assignments)
    .set(updateData)
    .where(eq(assignments.id, id))
    .returning()
  return c.json({ code: 0, data: updated })
})

// 删除作业
assignmentRoutes.delete('/:id', requireRole('teacher', 'admin'), async (c) => {
  const id = Number(c.req.param('id'))
  const [existing] = await db.select().from(assignments).where(eq(assignments.id, id)).limit(1)
  if (!existing) return c.json({ code: 404, message: '作业不存在' }, 404)
  if (c.get('role') !== 'admin' && existing.teacherId !== c.get('userId')) {
    return c.json({ code: 403, message: '无权限操作该作业' }, 403)
  }
  await db.delete(assignments).where(eq(assignments.id, id))
  return c.json({ code: 0, data: { id } })
})

// 教师端：作业完成度统计（已交/未交/平均分）
assignmentRoutes.get('/:id/completion', requireRole('teacher', 'admin'), async (c) => {
  const id = Number(c.req.param('id'))
  if (!Number.isInteger(id)) return c.json({ code: 400, message: '参数不合法' }, 400)
  const [assignment] = await db
    .select()
    .from(assignments)
    .where(eq(assignments.id, id))
    .limit(1)
  if (!assignment) return c.json({ code: 404, message: '作业不存在' }, 404)
  if (c.get('role') !== 'admin' && assignment.teacherId !== c.get('userId')) {
    return c.json({ code: 403, message: '无权限操作该作业' }, 403)
  }

  // 目标学生：分发班级成员 + 单独用户 + 旧 classId 成员
  const classRows = await db
    .select({ classId: assignmentClasses.classId })
    .from(assignmentClasses)
    .where(eq(assignmentClasses.assignmentId, id))
  const userRows = await db
    .select({ userId: assignmentUsers.userId })
    .from(assignmentUsers)
    .where(eq(assignmentUsers.assignmentId, id))
  const classIds = classRows.map((r) => r.classId)
  if (assignment.classId) classIds.push(assignment.classId)
  const memberRows = classIds.length
    ? await db
        .select({ studentId: classMembers.studentId })
        .from(classMembers)
        .where(inArray(classMembers.classId, classIds))
    : []
  const targetIds = [
    ...new Set([...memberRows.map((m) => m.studentId), ...userRows.map((u) => u.userId)])
  ]

  // 已提交学生得分
  const links = await db
    .select()
    .from(assignmentProblems)
    .where(eq(assignmentProblems.assignmentId, id))
  const problemIds = links.map((l) => l.problemId)
  const scoreMap = new Map<number, number>()
  const submittedIds = new Set<number>()
  if (problemIds.length) {
    const subs = await db
      .select({
        userId: submissions.userId,
        problemId: submissions.problemId,
        score: submissions.score
      })
      .from(submissions)
      .where(
        and(eq(submissions.assignmentId, id), inArray(submissions.problemId, problemIds))
      )
    const perUser = new Map<number, Map<number, number>>()
    for (const s of subs) {
      if (!perUser.has(s.userId)) perUser.set(s.userId, new Map())
      const pm = perUser.get(s.userId)!
      pm.set(s.problemId, Math.max(pm.get(s.problemId) ?? 0, s.score))
    }
    for (const [uid, pm] of perUser) {
      scoreMap.set(uid, [...pm.values()].reduce((a, b) => a + b, 0))
      submittedIds.add(uid)
    }
  }

  const targetList = targetIds.length
    ? await db
        .select({ id: users.id, username: users.username, name: users.name })
        .from(users)
        .where(inArray(users.id, targetIds))
    : []
  const totalScore = problemIds.length * 100
  const submittedStudents = targetList.filter((u) => submittedIds.has(u.id))
  const notSubmitted = targetList.filter((u) => !submittedIds.has(u.id))
  const avgScore = submittedStudents.length
    ? Math.round(
        submittedStudents.reduce((a, u) => a + (scoreMap.get(u.id) ?? 0), 0) /
          submittedStudents.length
      )
    : 0

  return c.json({
    code: 0,
    data: {
      totalStudents: targetList.length,
      submitted: submittedStudents.map((u) => ({ ...u, score: scoreMap.get(u.id) ?? 0 })),
      notSubmitted,
      avgScore,
      totalScore
    }
  })
})

// 教师端：学生成绩统计
assignmentRoutes.get('/:id/scoreboard', requireRole('teacher', 'admin'), async (c) => {
  const id = Number(c.req.param('id'))
  const links = await db
    .select()
    .from(assignmentProblems)
    .where(eq(assignmentProblems.assignmentId, id))
  const problemIds = links.map((l) => l.problemId)

  const subs = problemIds.length
    ? await db
        .select({
          userId: submissions.userId,
          problemId: submissions.problemId,
          score: submissions.score
        })
        .from(submissions)
        .where(
          and(eq(submissions.assignmentId, id), inArray(submissions.problemId, problemIds))
        )
    : []

  const map = new Map<number, Map<number, number>>()
  for (const s of subs) {
    if (!map.has(s.userId)) map.set(s.userId, new Map())
    const pm = map.get(s.userId)!
    pm.set(s.problemId, Math.max(pm.get(s.problemId) ?? 0, s.score))
  }
  const scoreboard = [...map.entries()]
    .map(([userId, pm]) => ({
      userId,
      totalScore: [...pm.values()].reduce((a, b) => a + b, 0),
      scores: Object.fromEntries(pm)
    }))
    .sort((a, b) => b.totalScore - a.totalScore)

  return c.json({ code: 0, data: { problemCount: problemIds.length, scoreboard } })
})

// 教师端：作业提交明细（每用户每题取最新一条，供 AI 批量点评等）
assignmentRoutes.get('/:id/submissions', requireRole('teacher', 'admin'), async (c) => {
  const id = Number(c.req.param('id'))
  const [assignment] = await db.select().from(assignments).where(eq(assignments.id, id)).limit(1)
  if (!assignment) return c.json({ code: 404, message: '作业不存在' }, 404)
  if (c.get('role') !== 'admin' && assignment.teacherId !== c.get('userId')) {
    return c.json({ code: 403, message: '无权限操作该作业' }, 403)
  }
  const links = await db
    .select()
    .from(assignmentProblems)
    .where(eq(assignmentProblems.assignmentId, id))
  const problemIds = links.map((l) => l.problemId)
  const subs = problemIds.length
    ? await db
        .select({
          id: submissions.id,
          userId: submissions.userId,
          problemId: submissions.problemId,
          language: submissions.language,
          status: submissions.status,
          score: submissions.score,
          submittedAt: submissions.submittedAt
        })
        .from(submissions)
        .where(and(eq(submissions.assignmentId, id), inArray(submissions.problemId, problemIds)))
        .orderBy(desc(submissions.id))
    : []
  const best = new Map<string, (typeof subs)[number]>()
  for (const s of subs) {
    const key = `${s.userId}_${s.problemId}`
    if (!best.has(key)) best.set(key, s)
  }
  const userIds = [...new Set(subs.map((s) => s.userId))]
  const userRows = userIds.length
    ? await db
        .select({ id: users.id, username: users.username, name: users.name })
        .from(users)
        .where(inArray(users.id, userIds))
    : []
  const userMap = new Map(userRows.map((u) => [u.id, u] as const))
  const problemRows = problemIds.length
    ? await db
        .select({ id: problems.id, title: problems.title })
        .from(problems)
        .where(inArray(problems.id, problemIds))
    : []
  const problemMap = new Map(problemRows.map((p) => [p.id, p] as const))
  const list = [...best.values()].map((s) => ({
    id: s.id,
    userId: s.userId,
    problemId: s.problemId,
    language: s.language,
    status: s.status,
    score: s.score,
    submittedAt: s.submittedAt,
    username: userMap.get(s.userId)?.username ?? '',
    name: userMap.get(s.userId)?.name ?? '',
    problemTitle: problemMap.get(s.problemId)?.title ?? `#${s.problemId}`
  }))
  return c.json({ code: 0, data: list })
})
