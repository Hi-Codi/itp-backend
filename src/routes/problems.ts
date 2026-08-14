import {
  and,
  arrayContains,
  asc,
  count,
  desc,
  eq,
  like,
  or,
  type SQL
} from 'drizzle-orm'
import { Hono } from 'hono'
import { z } from 'zod'

import { db } from '../db/client.js'
import { problems, testCases } from '../db/schema.js'
import { authMiddleware, type AuthVariables } from '../middleware/auth.js'
import { requireRole } from '../middleware/role.js'

const problemSchema = z.object({
  title: z.string().min(1).max(255),
  description: z.string().default(''),
  inputDesc: z.string().default(''),
  outputDesc: z.string().default(''),
  sampleInput: z.string().default(''),
  sampleOutput: z.string().default(''),
  hint: z.string().default(''),
  difficulty: z.enum(['easy', 'medium', 'hard']).default('easy'),
  tags: z.array(z.string()).default([]),
  timeLimit: z.number().int().min(1).max(30000).default(1000),
  memoryLimit: z.number().int().min(1).max(1024).default(256),
  isPublic: z.boolean().default(false)
})

const testCaseSchema = z.object({
  input: z.string().default(''),
  expectedOutput: z.string().default(''),
  isSample: z.boolean().default(false),
  sortOrder: z.number().int().default(0)
})

const reviewSchema = z.object({
  action: z.enum(['approve', 'reject'])
})

export const problemRoutes = new Hono<{ Variables: AuthVariables }>()

problemRoutes.use('*', authMiddleware)

const PUBLIC_PROBLEM_FIELDS = {
  id: problems.id,
  title: problems.title,
  difficulty: problems.difficulty,
  tags: problems.tags,
  timeLimit: problems.timeLimit,
  memoryLimit: problems.memoryLimit,
  createdBy: problems.createdBy,
  createdAt: problems.createdAt
}

// ---- 公开题库列表 ----
problemRoutes.get('/', async (c) => {
  const keyword = c.req.query('keyword')
  const difficulty = c.req.query('difficulty')
  const tag = c.req.query('tag')
  const page = Math.max(1, Number(c.req.query('page') ?? 1))
  const pageSize = Math.max(1, Number(c.req.query('pageSize') ?? 10))

  const conditions: SQL[] = [eq(problems.status, 'approved'), eq(problems.isPublic, true)]
  if (keyword) conditions.push(like(problems.title, `%${keyword}%`))
  if (difficulty) conditions.push(eq(problems.difficulty, difficulty))
  if (tag) conditions.push(arrayContains(problems.tags, [tag]))

  const where = and(...conditions)
  const totalRows = await db.select({ value: count() }).from(problems).where(where)
  const total = totalRows[0]?.value ?? 0

  const list = await db
    .select(PUBLIC_PROBLEM_FIELDS)
    .from(problems)
    .where(where)
    .orderBy(desc(problems.id))
    .limit(pageSize)
    .offset((page - 1) * pageSize)

  return c.json({ code: 0, data: { list, total, page, pageSize } })
})

// ---- 管理端：待审核题目 ----
problemRoutes.get('/reviews', requireRole('admin'), async (c) => {
  const status = c.req.query('status') ?? 'pending'
  const list = await db
    .select(PUBLIC_PROBLEM_FIELDS)
    .from(problems)
    .where(eq(problems.status, status))
    .orderBy(desc(problems.id))
  return c.json({ code: 0, data: list })
})

// ---- 教师端：我的题目 ----
problemRoutes.get('/my', requireRole('teacher', 'admin'), async (c) => {
  const userId = c.get('userId')
  const role = c.get('role')
  const conditions: SQL[] =
    role === 'admin' ? [] : [eq(problems.createdBy, userId)]
  const where = conditions.length ? and(...conditions) : undefined

  const list = await db
    .select({
      id: problems.id,
      title: problems.title,
      difficulty: problems.difficulty,
      status: problems.status,
      isPublic: problems.isPublic,
      tags: problems.tags,
      createdAt: problems.createdAt,
      updatedAt: problems.updatedAt
    })
    .from(problems)
    .where(where)
    .orderBy(desc(problems.id))
  return c.json({ code: 0, data: list })
})

// ---- 教师端：获取题目完整信息（含测试数据，供编辑）----
problemRoutes.get('/:id/manage', requireRole('teacher', 'admin'), async (c) => {
  const id = Number(c.req.param('id'))
  if (!Number.isInteger(id)) return c.json({ code: 400, message: '参数不合法' }, 400)
  const [problem] = await db.select().from(problems).where(eq(problems.id, id)).limit(1)
  if (!problem) return c.json({ code: 404, message: '题目不存在' }, 404)
  if (c.get('role') !== 'admin' && problem.createdBy !== c.get('userId')) {
    return c.json({ code: 403, message: '无权限操作该题目' }, 403)
  }
  const cases = await db
    .select()
    .from(testCases)
    .where(eq(testCases.problemId, id))
    .orderBy(asc(testCases.sortOrder))
  return c.json({ code: 0, data: { ...problem, testCases: cases } })
})

// ---- 公开题目详情（学生可见）----
problemRoutes.get('/:id', async (c) => {
  const id = Number(c.req.param('id'))
  if (!Number.isInteger(id)) return c.json({ code: 400, message: '参数不合法' }, 400)

  const [problem] = await db
    .select()
    .from(problems)
    .where(and(eq(problems.id, id), eq(problems.status, 'approved'), eq(problems.isPublic, true)))
    .limit(1)
  if (!problem) return c.json({ code: 404, message: '题目不存在或未公开' }, 404)

  const cases = await db
    .select()
    .from(testCases)
    .where(eq(testCases.problemId, id))
    .orderBy(asc(testCases.sortOrder))
  return c.json({ code: 0, data: { ...problem, testCases: cases } })
})

// ---- 教师端：创建题目 ----
problemRoutes.post('/', requireRole('teacher', 'admin'), async (c) => {
  const body = await c.req.json().catch(() => null)
  const parsed = problemSchema.safeParse(body)
  if (!parsed.success) {
    return c.json({ code: 400, message: '参数不合法', detail: parsed.error.flatten() }, 400)
  }
  const { title, description, inputDesc, outputDesc, sampleInput, sampleOutput, hint, difficulty, tags, timeLimit, memoryLimit, isPublic } =
    parsed.data

  const [created] = await db
    .insert(problems)
    .values({
      title,
      description,
      inputDesc,
      outputDesc,
      sampleInput,
      sampleOutput,
      hint,
      difficulty,
      tags,
      timeLimit,
      memoryLimit,
      isPublic,
      status: 'pending',
      createdBy: c.get('userId')
    })
    .returning()
  return c.json({ code: 0, data: created })
})

// ---- 教师端：更新题目 ----
problemRoutes.patch('/:id', requireRole('teacher', 'admin'), async (c) => {
  const id = Number(c.req.param('id'))
  if (!Number.isInteger(id)) return c.json({ code: 400, message: '参数不合法' }, 400)

  const body = await c.req.json().catch(() => null)
  const parsed = problemSchema.partial().safeParse(body)
  if (!parsed.success) {
    return c.json({ code: 400, message: '参数不合法', detail: parsed.error.flatten() }, 400)
  }

  const [existing] = await db.select().from(problems).where(eq(problems.id, id)).limit(1)
  if (!existing) return c.json({ code: 404, message: '题目不存在' }, 404)
  if (c.get('role') !== 'admin' && existing.createdBy !== c.get('userId')) {
    return c.json({ code: 403, message: '无权限操作该题目' }, 403)
  }

  const updateData: Record<string, unknown> = { ...parsed.data, updatedAt: new Date() }
  const [updated] = await db
    .update(problems)
    .set(updateData)
    .where(eq(problems.id, id))
    .returning()
  return c.json({ code: 0, data: updated })
})

// ---- 教师端：删除题目 ----
problemRoutes.delete('/:id', requireRole('teacher', 'admin'), async (c) => {
  const id = Number(c.req.param('id'))
  if (!Number.isInteger(id)) return c.json({ code: 400, message: '参数不合法' }, 400)

  const [existing] = await db.select().from(problems).where(eq(problems.id, id)).limit(1)
  if (!existing) return c.json({ code: 404, message: '题目不存在' }, 404)
  if (c.get('role') !== 'admin' && existing.createdBy !== c.get('userId')) {
    return c.json({ code: 403, message: '无权限操作该题目' }, 403)
  }
  await db.delete(problems).where(eq(problems.id, id))
  return c.json({ code: 0, data: { id } })
})

// ---- 教师端：查看题目的测试数据 ----
problemRoutes.get('/:id/test-cases', requireRole('teacher', 'admin'), async (c) => {
  const id = Number(c.req.param('id'))
  const list = await db
    .select()
    .from(testCases)
    .where(eq(testCases.problemId, id))
    .orderBy(asc(testCases.sortOrder))
  return c.json({ code: 0, data: list })
})

// ---- 教师端：添加测试数据 ----
problemRoutes.post('/:id/test-cases', requireRole('teacher', 'admin'), async (c) => {
  const id = Number(c.req.param('id'))
  if (!Number.isInteger(id)) return c.json({ code: 400, message: '参数不合法' }, 400)
  const body = await c.req.json().catch(() => null)
  const parsed = testCaseSchema.safeParse(body)
  if (!parsed.success) {
    return c.json({ code: 400, message: '参数不合法', detail: parsed.error.flatten() }, 400)
  }
  const [created] = await db
    .insert(testCases)
    .values({ problemId: id, ...parsed.data })
    .returning()
  return c.json({ code: 0, data: created })
})

// ---- 教师端：更新测试数据 ----
problemRoutes.patch('/test-cases/:tcId', requireRole('teacher', 'admin'), async (c) => {
  const tcId = Number(c.req.param('tcId'))
  const body = await c.req.json().catch(() => null)
  const parsed = testCaseSchema.partial().safeParse(body)
  if (!parsed.success) {
    return c.json({ code: 400, message: '参数不合法', detail: parsed.error.flatten() }, 400)
  }
  const [updated] = await db
    .update(testCases)
    .set(parsed.data)
    .where(eq(testCases.id, tcId))
    .returning()
  if (!updated) return c.json({ code: 404, message: '测试数据不存在' }, 404)
  return c.json({ code: 0, data: updated })
})

// ---- 教师端：删除测试数据 ----
problemRoutes.delete('/test-cases/:tcId', requireRole('teacher', 'admin'), async (c) => {
  const tcId = Number(c.req.param('tcId'))
  const [deleted] = await db
    .delete(testCases)
    .where(eq(testCases.id, tcId))
    .returning({ id: testCases.id })
  if (!deleted) return c.json({ code: 404, message: '测试数据不存在' }, 404)
  return c.json({ code: 0, data: deleted })
})

// ---- 管理端：审核题目 ----
problemRoutes.post('/:id/review', requireRole('admin'), async (c) => {
  const id = Number(c.req.param('id'))
  const body = await c.req.json().catch(() => null)
  const parsed = reviewSchema.safeParse(body)
  if (!parsed.success) {
    return c.json({ code: 400, message: '参数不合法' }, 400)
  }
  const status = parsed.data.action === 'approve' ? 'approved' : 'rejected'
  const [updated] = await db
    .update(problems)
    .set({ status, updatedAt: new Date() })
    .where(eq(problems.id, id))
    .returning()
  if (!updated) return c.json({ code: 404, message: '题目不存在' }, 404)
  return c.json({ code: 0, data: updated })
})

// ---- 教师端：提交审核（draft -> pending）----
problemRoutes.post('/:id/submit-review', requireRole('teacher', 'admin'), async (c) => {
  const id = Number(c.req.param('id'))
  const [updated] = await db
    .update(problems)
    .set({ status: 'pending', updatedAt: new Date() })
    .where(eq(problems.id, id))
    .returning()
  if (!updated) return c.json({ code: 404, message: '题目不存在' }, 404)
  return c.json({ code: 0, data: updated })
})

// 兜底避免 /:id 匹配到未知资源时静默
problemRoutes.get('/:id/unknown', (c) => c.json({ code: 404, message: '接口不存在' }, 404))
