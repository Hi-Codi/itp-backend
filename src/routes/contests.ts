import { and, asc, desc, eq, inArray, or, type SQL } from 'drizzle-orm'
import { Hono } from 'hono'
import { z } from 'zod'

import { db } from '../db/client.js'
import {
  classMembers,
  contestClasses,
  contestProblems,
  contestUsers,
  contests,
  problems,
  submissions,
  users
} from '../db/schema.js'
import { authMiddleware, type AuthVariables } from '../middleware/auth.js'
import { requireRole } from '../middleware/role.js'

const contestSchema = z.object({
  title: z.string().min(1).max(255),
  description: z.string().default(''),
  startTime: z.string().datetime(),
  endTime: z.string().datetime(),
  isPublic: z.boolean().default(false),
  classId: z.number().int().nullable().optional(),
  classIds: z.array(z.number().int()).optional(),
  userIds: z.array(z.number().int()).optional()
})

// 全量替换比赛分发目标（多个班级 + 单独学生）
async function setContestTargets(contestId: number, classIds: number[], userIds: number[]) {
  await db.delete(contestClasses).where(eq(contestClasses.contestId, contestId))
  await db.delete(contestUsers).where(eq(contestUsers.contestId, contestId))
  if (classIds.length) {
    await db
      .insert(contestClasses)
      .values(classIds.map((classId) => ({ contestId, classId })))
  }
  if (userIds.length) {
    await db
      .insert(contestUsers)
      .values(userIds.map((userId) => ({ contestId, userId })))
  }
}

// 为比赛列表附加 classIds（用于前端展示分发班级）
async function attachClassIds(list: (typeof contests.$inferSelect)[]) {
  if (!list.length) return list
  const classRows = await db
    .select({
      contestId: contestClasses.contestId,
      classId: contestClasses.classId
    })
    .from(contestClasses)
    .where(inArray(contestClasses.contestId, list.map((a) => a.id)))
  const classMap = new Map<number, number[]>()
  for (const r of classRows) {
    const arr = classMap.get(r.contestId) ?? []
    arr.push(r.classId)
    classMap.set(r.contestId, arr)
  }
  return list.map((a) => ({ ...a, classIds: classMap.get(a.id) ?? [] }))
}

const bindProblemsSchema = z.object({
  problems: z.array(
    z.object({
      problemId: z.number().int(),
      score: z.number().int().default(100)
    })
  )
})

export const contestRoutes = new Hono<{ Variables: AuthVariables }>()

contestRoutes.use('*', authMiddleware)

// 比赛列表（学生：我的班级比赛；教师/管理员：全部）
contestRoutes.get('/', async (c) => {
  const role = c.get('role')
  if (role === 'teacher' || role === 'admin') {
    const list = await db.select().from(contests).orderBy(desc(contests.id))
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
        .select({ contestId: contestClasses.contestId })
        .from(contestClasses)
        .where(eq(contestClasses.classId, myClassId))
    : []
  const userTargets = await db
    .select({ contestId: contestUsers.contestId })
    .from(contestUsers)
    .where(eq(contestUsers.userId, userId))
  const targetIds = [...new Set([...classTargets, ...userTargets].map((r) => r.contestId))]

  const conditions: SQL[] = []
  if (myClassId) conditions.push(eq(contests.classId, myClassId))
  if (targetIds.length) conditions.push(inArray(contests.id, targetIds))
  if (!conditions.length) return c.json({ code: 0, data: [] })

  const list = await db
    .select()
    .from(contests)
    .where(or(...conditions))
    .orderBy(desc(contests.id))
  return c.json({ code: 0, data: list })
})

// 我的比赛（教师/管理员：我创建的）
contestRoutes.get('/my', requireRole('teacher', 'admin'), async (c) => {
  const userId = c.get('userId')
  const role = c.get('role')
  const where = role === 'admin' ? undefined : eq(contests.createdBy, userId)
  const list = await db.select().from(contests).where(where).orderBy(desc(contests.id))
  return c.json({ code: 0, data: await attachClassIds(list) })
})

// 比赛详情（含题目）
contestRoutes.get('/:id', async (c) => {
  const id = Number(c.req.param('id'))
  if (!Number.isInteger(id)) return c.json({ code: 400, message: '参数不合法' }, 400)
  const [contest] = await db.select().from(contests).where(eq(contests.id, id)).limit(1)
  if (!contest) return c.json({ code: 404, message: '比赛不存在' }, 404)

  const links = await db
    .select()
    .from(contestProblems)
    .where(eq(contestProblems.contestId, id))
    .orderBy(asc(contestProblems.sortOrder))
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
  const problemsWithScore = links.map((l) => {
    const p = problemList.find((x) => x.id === l.problemId)
    return p ? { ...p, score: l.score, sortOrder: l.sortOrder } : null
  }).filter(Boolean)

  const classRows = await db
    .select({ classId: contestClasses.classId })
    .from(contestClasses)
    .where(eq(contestClasses.contestId, id))
  const userRows = await db
    .select({ userId: contestUsers.userId })
    .from(contestUsers)
    .where(eq(contestUsers.contestId, id))

  return c.json({
    code: 0,
    data: {
      ...contest,
      classIds: classRows.map((r) => r.classId),
      userIds: userRows.map((r) => r.userId),
      problems: problemsWithScore
    }
  })
})

// 创建比赛
contestRoutes.post('/', requireRole('teacher', 'admin'), async (c) => {
  const body = await c.req.json().catch(() => null)
  const parsed = contestSchema.safeParse(body)
  if (!parsed.success) {
    return c.json({ code: 400, message: '参数不合法', detail: parsed.error.flatten() }, 400)
  }
  const isAdmin = c.get('role') === 'admin'
  const classIds = parsed.data.classIds ?? []
  const userIds = isAdmin ? (parsed.data.userIds ?? []) : []
  const [created] = await db
    .insert(contests)
    .values({
      title: parsed.data.title,
      description: parsed.data.description,
      startTime: new Date(parsed.data.startTime),
      endTime: new Date(parsed.data.endTime),
      isPublic: parsed.data.isPublic,
      classId: parsed.data.classId ?? classIds[0] ?? null,
      createdBy: c.get('userId')
    })
    .returning()
  if (classIds.length || userIds.length) {
    await setContestTargets(created.id, classIds, userIds)
  }
  return c.json({ code: 0, data: created })
})

// 配置比赛题目
contestRoutes.post('/:id/problems', requireRole('teacher', 'admin'), async (c) => {
  const id = Number(c.req.param('id'))
  const body = await c.req.json().catch(() => null)
  const parsed = bindProblemsSchema.safeParse(body)
  if (!parsed.success) {
    return c.json({ code: 400, message: '参数不合法', detail: parsed.error.flatten() }, 400)
  }
  await db.delete(contestProblems).where(eq(contestProblems.contestId, id))
  const rows = parsed.data.problems.map((p, idx) => ({
    contestId: id,
    problemId: p.problemId,
    score: p.score,
    sortOrder: idx
  }))
  if (rows.length) await db.insert(contestProblems).values(rows)
  return c.json({ code: 0, data: { contestId: id, problemCount: rows.length } })
})

// 更新比赛
contestRoutes.patch('/:id', requireRole('teacher', 'admin'), async (c) => {
  const id = Number(c.req.param('id'))
  const body = await c.req.json().catch(() => null)
  const parsed = contestSchema.partial().safeParse(body)
  if (!parsed.success) {
    return c.json({ code: 400, message: '参数不合法', detail: parsed.error.flatten() }, 400)
  }
  const [existing] = await db.select().from(contests).where(eq(contests.id, id)).limit(1)
  if (!existing) return c.json({ code: 404, message: '比赛不存在' }, 404)
  if (c.get('role') !== 'admin' && existing.createdBy !== c.get('userId')) {
    return c.json({ code: 403, message: '无权限操作该比赛' }, 403)
  }
  const updateData: Record<string, unknown> = { ...parsed.data }
  if (parsed.data.startTime) updateData.startTime = new Date(parsed.data.startTime)
  if (parsed.data.endTime) updateData.endTime = new Date(parsed.data.endTime)
  const isAdmin = c.get('role') === 'admin'
  if (parsed.data.classIds || (isAdmin && parsed.data.userIds)) {
    await setContestTargets(
      id,
      parsed.data.classIds ?? [],
      isAdmin ? (parsed.data.userIds ?? []) : []
    )
  }
  const [updated] = await db
    .update(contests)
    .set(updateData)
    .where(eq(contests.id, id))
    .returning()
  return c.json({ code: 0, data: updated })
})

// 删除比赛
contestRoutes.delete('/:id', requireRole('teacher', 'admin'), async (c) => {
  const id = Number(c.req.param('id'))
  const [existing] = await db.select().from(contests).where(eq(contests.id, id)).limit(1)
  if (!existing) return c.json({ code: 404, message: '比赛不存在' }, 404)
  if (c.get('role') !== 'admin' && existing.createdBy !== c.get('userId')) {
    return c.json({ code: 403, message: '无权限操作该比赛' }, 403)
  }
  await db.delete(contests).where(eq(contests.id, id))
  return c.json({ code: 0, data: { id } })
})

// 教师端：比赛完成度统计（已交/未交/平均分）
contestRoutes.get('/:id/completion', requireRole('teacher', 'admin'), async (c) => {
  const id = Number(c.req.param('id'))
  if (!Number.isInteger(id)) return c.json({ code: 400, message: '参数不合法' }, 400)
  const [contest] = await db.select().from(contests).where(eq(contests.id, id)).limit(1)
  if (!contest) return c.json({ code: 404, message: '比赛不存在' }, 404)
  if (c.get('role') !== 'admin' && contest.createdBy !== c.get('userId')) {
    return c.json({ code: 403, message: '无权限操作该比赛' }, 403)
  }

  const classRows = await db
    .select({ classId: contestClasses.classId })
    .from(contestClasses)
    .where(eq(contestClasses.contestId, id))
  const userRows = await db
    .select({ userId: contestUsers.userId })
    .from(contestUsers)
    .where(eq(contestUsers.contestId, id))
  const classIds = classRows.map((r) => r.classId)
  if (contest.classId) classIds.push(contest.classId)
  const memberRows = classIds.length
    ? await db
        .select({ studentId: classMembers.studentId })
        .from(classMembers)
        .where(inArray(classMembers.classId, classIds))
    : []
  const targetIds = [
    ...new Set([...memberRows.map((m) => m.studentId), ...userRows.map((u) => u.userId)])
  ]

  const links = await db
    .select()
    .from(contestProblems)
    .where(eq(contestProblems.contestId, id))
  const problemIds = links.map((l) => l.problemId)
  const scoreMap = new Map<number, number>()
  const submittedIds = new Set<number>()
  if (problemIds.length) {
    const subs = await db
      .select({ userId: submissions.userId, problemId: submissions.problemId, score: submissions.score })
      .from(submissions)
      .where(and(eq(submissions.contestId, id), inArray(submissions.problemId, problemIds)))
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
  const totalScore = links.reduce((a, l) => a + (l.score ?? 100), 0)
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

// 比赛排名
contestRoutes.get('/:id/ranking', async (c) => {
  const id = Number(c.req.param('id'))
  const links = await db
    .select()
    .from(contestProblems)
    .where(eq(contestProblems.contestId, id))
  const problemIds = links.map((l) => l.problemId)

  const subs = problemIds.length
    ? await db
        .select({
          userId: submissions.userId,
          problemId: submissions.problemId,
          score: submissions.score,
          timeUsed: submissions.timeUsed,
          submittedAt: submissions.submittedAt
        })
        .from(submissions)
        .where(
          and(
            eq(submissions.contestId, id),
            inArray(submissions.problemId, problemIds)
          )
        )
    : []

  const map = new Map<number, Map<number, { score: number; timeUsed: number }>>()
  for (const s of subs) {
    if (!map.has(s.userId)) map.set(s.userId, new Map())
    const pm = map.get(s.userId)!
    const prev = pm.get(s.problemId)
    if (!prev || s.score > prev.score) {
      pm.set(s.problemId, { score: s.score, timeUsed: s.timeUsed })
    }
  }

  const ranking = [...map.entries()]
    .map(([userId, pm]) => {
      const scores = [...pm.values()]
      return {
        userId,
        totalScore: scores.reduce((a, b) => a + b.score, 0),
        details: Object.fromEntries(pm)
      }
    })
    .sort((a, b) => b.totalScore - a.totalScore)

  return c.json({ code: 0, data: ranking })
})

// 教师端：比赛提交明细（每用户每题取最新一条，供 AI 批量点评等）
contestRoutes.get('/:id/submissions', requireRole('teacher', 'admin'), async (c) => {
  const id = Number(c.req.param('id'))
  const [contest] = await db.select().from(contests).where(eq(contests.id, id)).limit(1)
  if (!contest) return c.json({ code: 404, message: '比赛不存在' }, 404)
  if (c.get('role') !== 'admin' && contest.createdBy !== c.get('userId')) {
    return c.json({ code: 403, message: '无权限操作该比赛' }, 403)
  }
  const links = await db
    .select()
    .from(contestProblems)
    .where(eq(contestProblems.contestId, id))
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
        .where(and(eq(submissions.contestId, id), inArray(submissions.problemId, problemIds)))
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
