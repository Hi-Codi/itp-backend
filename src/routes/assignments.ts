import { and, asc, desc, eq, inArray } from 'drizzle-orm'
import { Hono } from 'hono'
import { z } from 'zod'

import { db } from '../db/client.js'
import { assignmentProblems, assignments, problems, submissions, users } from '../db/schema.js'
import { authMiddleware, type AuthVariables } from '../middleware/auth.js'
import { requireRole } from '../middleware/role.js'

const assignmentSchema = z.object({
  title: z.string().min(1).max(255),
  description: z.string().default(''),
  courseId: z.number().int().nullable().optional(),
  classId: z.number().int().nullable().optional(),
  startTime: z.string().datetime().optional(),
  endTime: z.string().datetime().optional()
})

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
    return c.json({ code: 0, data: list })
  }
  const [me] = await db
    .select({ classId: users.classId })
    .from(users)
    .where(eq(users.id, c.get('userId')))
    .limit(1)
  if (!me?.classId) return c.json({ code: 0, data: [] })
  const list = await db
    .select()
    .from(assignments)
    .where(eq(assignments.classId, me.classId))
    .orderBy(desc(assignments.id))
  return c.json({ code: 0, data: list })
})

// 教师端：我的作业
assignmentRoutes.get('/my', requireRole('teacher', 'admin'), async (c) => {
  const userId = c.get('userId')
  const role = c.get('role')
  const where = role === 'admin' ? undefined : eq(assignments.teacherId, userId)
  const list = await db.select().from(assignments).where(where).orderBy(desc(assignments.id))
  return c.json({ code: 0, data: list })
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

  return c.json({
    code: 0,
    data: {
      ...assignment,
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
  const [created] = await db
    .insert(assignments)
    .values({
      title: parsed.data.title,
      description: parsed.data.description,
      courseId: parsed.data.courseId ?? null,
      classId: parsed.data.classId ?? null,
      teacherId: c.get('role') === 'admin' ? (parsed.data.courseId ? undefined : c.get('userId')) : c.get('userId'),
      startTime: parsed.data.startTime ? new Date(parsed.data.startTime) : new Date(now),
      endTime: parsed.data.endTime ? new Date(parsed.data.endTime) : new Date(now + 7 * 24 * 3600 * 1000)
    })
    .returning()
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
