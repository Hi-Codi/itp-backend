import {
  and,
  arrayContains,
  asc,
  count,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  like,
  or,
  type SQL
} from 'drizzle-orm'
import { Hono } from 'hono'
import { z } from 'zod'

import { db } from '../db/client.js'
import { favorites, notifications, problems, submissions, testCases } from '../db/schema.js'
import { authMiddleware, type AuthVariables } from '../middleware/auth.js'
import { requireRole } from '../middleware/role.js'
import { writeAuditLog } from '../utils/audit.js'

const problemSchema = z.object({
  title: z.string().min(1).max(255),
  description: z.string().default(''),
  inputDesc: z.string().default(''),
  outputDesc: z.string().default(''),
  sampleInput: z.string().default(''),
  sampleOutput: z.string().default(''),
  hint: z.string().default(''),
  difficulty: z.number().int().min(1).max(10).default(1),
  tags: z.array(z.string()).default([]),
  timeLimit: z.number().int().min(1).max(30000).default(1000),
  memoryLimit: z.number().int().min(1).max(1024).default(256),
  isPublic: z.boolean().default(false),
  lgPid: z.string().max(50).default('')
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
  const kind = c.req.query('kind') // favorite | wrong（收藏/错题筛选）
  const page = Math.max(1, Number(c.req.query('page') ?? 1))
  const pageSize = Math.max(1, Number(c.req.query('pageSize') ?? 10))

  const userId = c.get('userId')
  const role = c.get('role')

  const conditions: SQL[] = [
    eq(problems.status, 'approved'),
    eq(problems.isPublic, true),
    isNull(problems.deletedAt)
  ]
  if (keyword) {
    const kwId = /^\d+$/.test(keyword) ? Number(keyword) : null
    conditions.push(
      kwId !== null
        ? (or(eq(problems.id, kwId), like(problems.title, `%${keyword}%`)) as SQL)
        : like(problems.title, `%${keyword}%`)
    )
  }
  const diffNum = Number(difficulty)
  if (difficulty && Number.isInteger(diffNum)) conditions.push(eq(problems.difficulty, diffNum))
  if (tag) conditions.push(arrayContains(problems.tags, [tag]))

  // 收藏/错题筛选（当前用户）
  if (kind === 'favorite' || kind === 'wrong') {
    const favs = await db
      .select({ problemId: favorites.problemId })
      .from(favorites)
      .where(and(eq(favorites.userId, userId), eq(favorites.kind, kind)))
    const favProblemIds = favs.map((f) => f.problemId)
    if (!favProblemIds.length) {
      return c.json({ code: 0, data: { list: [], total: 0, page, pageSize } })
    }
    conditions.push(inArray(problems.id, favProblemIds))
  }

  const where = and(...conditions)
  const totalRows = await db.select({ value: count() }).from(problems).where(where)
  const total = totalRows[0]?.value ?? 0

  const list = await db
    .select(PUBLIC_PROBLEM_FIELDS)
    .from(problems)
    .where(where)
    .orderBy(asc(problems.id))
    .limit(pageSize)
    .offset((page - 1) * pageSize)

  // 附加当前用户做题状态（accepted / attempted / none），对所有角色生效
  const statusMap = new Map<number, string>()
  if (list.length) {
    const rows = await db
      .select({ problemId: submissions.problemId, status: submissions.status })
      .from(submissions)
      .where(
        and(eq(submissions.userId, userId), inArray(submissions.problemId, list.map((p) => p.id)))
      )
    for (const r of rows) {
      const prev = statusMap.get(r.problemId) ?? 'none'
      if (r.status === 'accepted') statusMap.set(r.problemId, 'accepted')
      else if (prev !== 'accepted') statusMap.set(r.problemId, 'attempted')
    }
  }

  const withStatus = list.map((p) => ({
    ...p,
    myStatus: statusMap.get(p.id) ?? 'none'
  }))

  // 每题 AC 人数（通过率依据）
  const acSet = new Map<number, Set<number>>()
  if (list.length) {
    const acRows = await db
      .select({ problemId: submissions.problemId, userId: submissions.userId })
      .from(submissions)
      .where(
        and(
          eq(submissions.status, 'accepted'),
          inArray(submissions.problemId, list.map((p) => p.id))
        )
      )
    for (const r of acRows) {
      if (!acSet.has(r.problemId)) acSet.set(r.problemId, new Set())
      acSet.get(r.problemId)!.add(r.userId)
    }
  }
  const withAc = withStatus.map((p) => ({
    ...p,
    acCount: acSet.get(p.id)?.size ?? 0
  }))

  return c.json({ code: 0, data: { list: withAc, total, page, pageSize } })
})

// ---- 个性化推荐（规则：薄弱标签 + 未做优先 + 难度偏易）----
problemRoutes.get('/recommend', async (c) => {
  const userId = c.get('userId')
  const limit = Math.min(20, Math.max(1, Number(c.req.query('limit') ?? 5)))

  const acRows = await db
    .select({ problemId: submissions.problemId })
    .from(submissions)
    .where(and(eq(submissions.userId, userId), eq(submissions.status, 'accepted')))
    .groupBy(submissions.problemId)
  const acIds = new Set(acRows.map((r) => r.problemId))

  const allRows = await db
    .select({ problemId: submissions.problemId })
    .from(submissions)
    .where(eq(submissions.userId, userId))
    .groupBy(submissions.problemId)
  const attemptedIds = new Set(allRows.map((r) => r.problemId).filter((id) => !acIds.has(id)))

  // 薄弱标签（来自错题）
  const wrongFavs = await db
    .select({ problemId: favorites.problemId })
    .from(favorites)
    .where(and(eq(favorites.userId, userId), eq(favorites.kind, 'wrong')))
  const weakTags = new Set<string>()
  if (wrongFavs.length) {
    const weakProblems = await db
      .select({ tags: problems.tags })
      .from(problems)
      .where(inArray(problems.id, wrongFavs.map((f) => f.problemId)))
    for (const p of weakProblems) for (const t of p.tags) weakTags.add(t)
  }

  const candidates = await db
    .select(PUBLIC_PROBLEM_FIELDS)
    .from(problems)
    .where(and(eq(problems.status, 'approved'), eq(problems.isPublic, true), isNull(problems.deletedAt)))

  const scored = candidates
    .filter((p) => !acIds.has(p.id))
    .map((p) => {
      let score = 0
      const weakHit = p.tags.some((t) => weakTags.has(t))
      if (weakHit) score += 100
      if (!attemptedIds.has(p.id)) score += 50
      else score -= 20
      score += Math.max(0, 10 - p.difficulty)
      return { p, score, weakHit }
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)

  return c.json({
    code: 0,
    data: scored.map((s) => ({
      ...s.p,
      reason: s.weakHit ? '匹配薄弱知识点，建议优先练习' : '难度合适，推荐巩固提升'
    }))
  })
})

// ---- 管理端：待审核题目 ----
problemRoutes.get('/reviews', requireRole('admin'), async (c) => {
  const status = c.req.query('status') ?? 'pending'
  const list = await db
    .select(PUBLIC_PROBLEM_FIELDS)
    .from(problems)
    .where(and(eq(problems.status, status), isNull(problems.deletedAt)))
    .orderBy(desc(problems.id))
  return c.json({ code: 0, data: list })
})

// ---- 管理端：回收站（软删除题目）----
problemRoutes.get('/recycle', requireRole('admin'), async (c) => {
  const keyword = c.req.query('keyword')
  const conditions: SQL[] = [isNotNull(problems.deletedAt)]
  if (keyword) conditions.push(like(problems.title, `%${keyword}%`))
  const list = await db
    .select({
      id: problems.id,
      title: problems.title,
      difficulty: problems.difficulty,
      status: problems.status,
      createdBy: problems.createdBy,
      createdAt: problems.createdAt,
      deletedAt: problems.deletedAt
    })
    .from(problems)
    .where(and(...conditions))
    .orderBy(desc(problems.deletedAt))
  return c.json({ code: 0, data: list })
})

// ---- 管理端：恢复软删除题目 ----
problemRoutes.post('/:id/restore', requireRole('admin'), async (c) => {
  const id = Number(c.req.param('id'))
  if (!Number.isInteger(id)) return c.json({ code: 400, message: '参数不合法' }, 400)
  const [updated] = await db
    .update(problems)
    .set({ deletedAt: null, updatedAt: new Date() })
    .where(eq(problems.id, id))
    .returning()
  if (!updated) return c.json({ code: 404, message: '题目不存在' }, 404)
  const ip = c.req.header('x-forwarded-for') ?? c.req.header('x-real-ip') ?? ''
  void writeAuditLog(c.get('userId'), c.get('username'), 'problem_restore', `恢复题目「${updated.title}」`, ip)
  return c.json({ code: 0, data: updated })
})

// ---- 管理端：永久删除题目 ----
problemRoutes.delete('/:id/permanent', requireRole('admin'), async (c) => {
  const id = Number(c.req.param('id'))
  if (!Number.isInteger(id)) return c.json({ code: 400, message: '参数不合法' }, 400)
  const [existing] = await db
    .select()
    .from(problems)
    .where(eq(problems.id, id))
    .limit(1)
  if (!existing) return c.json({ code: 404, message: '题目不存在' }, 404)
  await db.delete(problems).where(eq(problems.id, id)) // 测试数据/提交记录级联删除
  const ip = c.req.header('x-forwarded-for') ?? c.req.header('x-real-ip') ?? ''
  void writeAuditLog(c.get('userId'), c.get('username'), 'problem_delete', `永久删除题目「${existing.title}」`, ip)
  return c.json({ code: 0, data: { id } })
})

// ---- 教师端：我的题目 ----
problemRoutes.get('/my', requireRole('teacher', 'admin'), async (c) => {
  const userId = c.get('userId')
  const role = c.get('role')
  const keyword = c.req.query('keyword')
  const conditions: SQL[] =
    role === 'admin'
      ? [isNull(problems.deletedAt)]
      : [eq(problems.createdBy, userId), isNull(problems.deletedAt)]
  if (keyword) {
    const kwId = /^\d+$/.test(keyword) ? Number(keyword) : null
    conditions.push(
      kwId !== null
        ? (or(eq(problems.id, kwId), like(problems.title, `%${keyword}%`)) as SQL)
        : like(problems.title, `%${keyword}%`)
    )
  }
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
    .orderBy(asc(problems.id))
  return c.json({ code: 0, data: list })
})

// ---- 教师端：获取题目完整信息（含测试数据，供编辑）----
problemRoutes.get('/:id/manage', requireRole('teacher', 'admin'), async (c) => {
  const id = Number(c.req.param('id'))
  if (!Number.isInteger(id)) return c.json({ code: 400, message: '参数不合法' }, 400)
  const [problem] = await db
    .select()
    .from(problems)
    .where(and(eq(problems.id, id), isNull(problems.deletedAt)))
    .limit(1)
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
    .where(
      and(
        eq(problems.id, id),
        eq(problems.status, 'approved'),
        eq(problems.isPublic, true),
        isNull(problems.deletedAt)
      )
    )
    .limit(1)
  if (!problem) return c.json({ code: 404, message: '题目不存在或未公开' }, 404)

  // 公开接口只返回样例测试点，隐藏测试点仅返回数量，避免学生直接读取测试数据
  const [samples, hiddenRows] = await Promise.all([
    db
      .select()
      .from(testCases)
      .where(and(eq(testCases.problemId, id), eq(testCases.isSample, true)))
      .orderBy(asc(testCases.sortOrder)),
    db
      .select({ value: count() })
      .from(testCases)
      .where(and(eq(testCases.problemId, id), eq(testCases.isSample, false)))
  ])

  // 当前用户收藏 / 错题标记状态
  const favs = await db
    .select({ kind: favorites.kind })
    .from(favorites)
    .where(and(eq(favorites.userId, c.get('userId')), eq(favorites.problemId, id)))
  const favKinds = new Set(favs.map((f) => f.kind))

  return c.json({
    code: 0,
    data: {
      ...problem,
      testCases: samples,
      hiddenCaseCount: Number(hiddenRows[0]?.value ?? 0),
      isFavorite: favKinds.has('favorite'),
      isWrong: favKinds.has('wrong')
    }
  })
})

// ---- 教师端：创建题目 ----
problemRoutes.post('/', requireRole('teacher', 'admin'), async (c) => {
  const body = await c.req.json().catch(() => null)
  const parsed = problemSchema.safeParse(body)
  if (!parsed.success) {
    return c.json({ code: 400, message: '参数不合法', detail: parsed.error.flatten() }, 400)
  }
  const { title, description, inputDesc, outputDesc, sampleInput, sampleOutput, hint, difficulty, tags, timeLimit, memoryLimit, isPublic, lgPid } =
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
      lgPid,
      status: 'pending',
      createdBy: c.get('userId')
    })
    .returning()
  return c.json({ code: 0, data: created })
})

// ---- 教师端：批量导入题目（JSON 数组）----
problemRoutes.post('/import', requireRole('teacher', 'admin'), async (c) => {
  const body = await c.req.json().catch(() => null)
  const items: unknown[] = Array.isArray(body) ? body : Array.isArray(body?.items) ? body.items : []
  if (!items.length) return c.json({ code: 400, message: '导入内容不能为空' }, 400)
  if (items.length > 200) return c.json({ code: 400, message: '单次最多导入 200 道题' }, 400)

  let success = 0
  const errors: { index: number; message: string }[] = []
  for (let i = 0; i < items.length; i++) {
    const parsed = problemSchema.safeParse(items[i])
    if (!parsed.success) {
      errors.push({ index: i + 1, message: '字段不合法（需 title、difficulty 为 1~10 数字等）' })
      continue
    }
    const { title, description, inputDesc, outputDesc, sampleInput, sampleOutput, hint, difficulty, tags, timeLimit, memoryLimit, isPublic } =
      parsed.data
    await db.insert(problems).values({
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
    success++
  }
  const ip = c.req.header('x-forwarded-for') ?? c.req.header('x-real-ip') ?? ''
  void writeAuditLog(
    c.get('userId'),
    c.get('username'),
    'problem_import',
    `批量导入题目 ${items.length} 条，成功 ${success}`,
    ip
  )
  return c.json({ code: 0, data: { success, failed: errors.length, errors } })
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

  const [existing] = await db
    .select()
    .from(problems)
    .where(and(eq(problems.id, id), isNull(problems.deletedAt)))
    .limit(1)
  if (!existing) return c.json({ code: 404, message: '题目不存在' }, 404)
  if (c.get('role') !== 'admin' && existing.createdBy !== c.get('userId')) {
    return c.json({ code: 403, message: '无权限操作该题目' }, 403)
  }
  await db.update(problems).set({ deletedAt: new Date() }).where(eq(problems.id, id))
  const ip = c.req.header('x-forwarded-for') ?? c.req.header('x-real-ip') ?? ''
  void writeAuditLog(c.get('userId'), c.get('username'), 'problem_delete', `删除题目「${existing.title}」`, ip)
  return c.json({ code: 0, data: { id } })
})

// ---- 教师端：克隆题目（复制题目 + 测试数据）----
problemRoutes.post('/:id/clone', requireRole('teacher', 'admin'), async (c) => {
  const id = Number(c.req.param('id'))
  if (!Number.isInteger(id)) return c.json({ code: 400, message: '参数不合法' }, 400)
  const [source] = await db
    .select()
    .from(problems)
    .where(and(eq(problems.id, id), isNull(problems.deletedAt)))
    .limit(1)
  if (!source) return c.json({ code: 404, message: '题目不存在' }, 404)
  const [created] = await db
    .insert(problems)
    .values({
      title: `${source.title} (副本)`,
      description: source.description,
      inputDesc: source.inputDesc,
      outputDesc: source.outputDesc,
      sampleInput: source.sampleInput,
      sampleOutput: source.sampleOutput,
      hint: source.hint,
      difficulty: source.difficulty,
      tags: source.tags,
      timeLimit: source.timeLimit,
      memoryLimit: source.memoryLimit,
      isPublic: false,
      status: 'draft',
      createdBy: c.get('userId')
    })
    .returning()
  const cases = await db
    .select()
    .from(testCases)
    .where(eq(testCases.problemId, id))
  if (cases.length) {
    await db.insert(testCases).values(
      cases.map((tc) => ({
        problemId: created.id,
        input: tc.input,
        expectedOutput: tc.expectedOutput,
        isSample: tc.isSample,
        sortOrder: tc.sortOrder
      }))
    )
  }
  return c.json({ code: 0, data: created })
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
  // 通知题目创建者审核结果
  if (updated.createdBy) {
    await db.insert(notifications).values({
      userId: updated.createdBy,
      title: status === 'approved' ? '题目审核通过' : '题目审核未通过',
      content: `「${updated.title}」已${status === 'approved' ? '通过' : '未通过'}审核`,
      type: 'review'
    })
  }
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

// ---- 学生：切换收藏 ----
problemRoutes.post('/:id/favorite', async (c) => {
  const id = Number(c.req.param('id'))
  if (!Number.isInteger(id)) return c.json({ code: 400, message: '参数不合法' }, 400)
  const userId = c.get('userId')
  const existing = await db
    .select()
    .from(favorites)
    .where(
      and(
        eq(favorites.userId, userId),
        eq(favorites.problemId, id),
        eq(favorites.kind, 'favorite')
      )
    )
    .limit(1)
  if (existing.length) {
    await db.delete(favorites).where(eq(favorites.id, existing[0].id))
    return c.json({ code: 0, data: { isFavorite: false } })
  }
  await db.insert(favorites).values({ userId, problemId: id, kind: 'favorite' })
  return c.json({ code: 0, data: { isFavorite: true } })
})

// ---- 学生：切换错题标记 ----
problemRoutes.post('/:id/wrong', async (c) => {
  const id = Number(c.req.param('id'))
  if (!Number.isInteger(id)) return c.json({ code: 400, message: '参数不合法' }, 400)
  const userId = c.get('userId')
  const existing = await db
    .select()
    .from(favorites)
    .where(
      and(eq(favorites.userId, userId), eq(favorites.problemId, id), eq(favorites.kind, 'wrong'))
    )
    .limit(1)
  if (existing.length) {
    await db.delete(favorites).where(eq(favorites.id, existing[0].id))
    return c.json({ code: 0, data: { isWrong: false } })
  }
  await db.insert(favorites).values({ userId, problemId: id, kind: 'wrong' })
  return c.json({ code: 0, data: { isWrong: true } })
})

// 兜底避免 /:id 匹配到未知资源时静默
problemRoutes.get('/:id/unknown', (c) => c.json({ code: 404, message: '接口不存在' }, 404))
