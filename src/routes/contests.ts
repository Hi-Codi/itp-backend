import { and, asc, desc, eq, inArray } from 'drizzle-orm'
import { Hono } from 'hono'
import { z } from 'zod'

import { db } from '../db/client.js'
import { contestProblems, contests, problems, submissions, users } from '../db/schema.js'
import { authMiddleware, type AuthVariables } from '../middleware/auth.js'
import { requireRole } from '../middleware/role.js'

const contestSchema = z.object({
  title: z.string().min(1).max(255),
  description: z.string().default(''),
  startTime: z.string().datetime(),
  endTime: z.string().datetime(),
  isPublic: z.boolean().default(false),
  classId: z.number().int().nullable().optional()
})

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
    .from(contests)
    .where(eq(contests.classId, me.classId))
    .orderBy(desc(contests.id))
  return c.json({ code: 0, data: list })
})

// 我的比赛（教师/管理员：我创建的）
contestRoutes.get('/my', requireRole('teacher', 'admin'), async (c) => {
  const userId = c.get('userId')
  const role = c.get('role')
  const where = role === 'admin' ? undefined : eq(contests.createdBy, userId)
  const list = await db.select().from(contests).where(where).orderBy(desc(contests.id))
  return c.json({ code: 0, data: list })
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

  return c.json({
    code: 0,
    data: { ...contest, problems: problemsWithScore }
  })
})

// 创建比赛
contestRoutes.post('/', requireRole('teacher', 'admin'), async (c) => {
  const body = await c.req.json().catch(() => null)
  const parsed = contestSchema.safeParse(body)
  if (!parsed.success) {
    return c.json({ code: 400, message: '参数不合法', detail: parsed.error.flatten() }, 400)
  }
  const [created] = await db
    .insert(contests)
    .values({
      title: parsed.data.title,
      description: parsed.data.description,
      startTime: new Date(parsed.data.startTime),
      endTime: new Date(parsed.data.endTime),
      isPublic: parsed.data.isPublic,
      classId: parsed.data.classId ?? null,
      createdBy: c.get('userId')
    })
    .returning()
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
