import { and, asc, count, desc, eq, inArray } from 'drizzle-orm'
import { Hono } from 'hono'

import { db } from '../db/client.js'
import { problems, solutionComments, solutionLikes, solutions, users } from '../db/schema.js'
import { authMiddleware, type AuthVariables } from '../middleware/auth.js'
import { requireRole } from '../middleware/role.js'

export const solutionRoutes = new Hono<{ Variables: AuthVariables }>()

solutionRoutes.use('*', authMiddleware)

// 题目可见性校验（学生需公开题）
async function canViewProblem(problemId: number): Promise<boolean> {
  const [p] = await db
    .select({ id: problems.id })
    .from(problems)
    .where(eq(problems.id, problemId))
    .limit(1)
  return !!p
}

// 某题的题解列表（含作者、点赞数、评论数、当前用户是否点赞）
solutionRoutes.get('/problem/:problemId', async (c) => {
  const problemId = Number(c.req.param('problemId'))
  if (!Number.isInteger(problemId)) return c.json({ code: 400, message: '参数不合法' }, 400)
  if (!(await canViewProblem(problemId))) return c.json({ code: 404, message: '题目不存在' }, 404)
  const userId = c.get('userId')

  const rows = await db
    .select({
      id: solutions.id,
      problemId: solutions.problemId,
      userId: solutions.userId,
      content: solutions.content,
      createdAt: solutions.createdAt,
      updatedAt: solutions.updatedAt
    })
    .from(solutions)
    .where(eq(solutions.problemId, problemId))
    .orderBy(desc(solutions.createdAt))

  if (!rows.length) return c.json({ code: 0, data: [] })

  const ids = rows.map((r) => r.id)
  const authorIds = [...new Set(rows.map((r) => r.userId))]

  const [authorRows, likeRows, commentCountRows, myLikes] = await Promise.all([
    db.select({ id: users.id, username: users.username, name: users.name }).from(users).where(inArray(users.id, authorIds)),
    db.select({ solutionId: solutionLikes.solutionId }).from(solutionLikes).where(inArray(solutionLikes.solutionId, ids)),
    db
      .select({ solutionId: solutionComments.solutionId, cnt: count() })
      .from(solutionComments)
      .where(inArray(solutionComments.solutionId, ids))
      .groupBy(solutionComments.solutionId),
    db
      .select({ solutionId: solutionLikes.solutionId })
      .from(solutionLikes)
      .where(and(inArray(solutionLikes.solutionId, ids), eq(solutionLikes.userId, userId)))
  ])

  const authorMap = new Map(authorRows.map((a) => [a.id, a]))
  const likeCount = new Map<number, number>()
  for (const l of likeRows) likeCount.set(l.solutionId, (likeCount.get(l.solutionId) ?? 0) + 1)
  const commentCount = new Map(commentCountRows.map((r) => [r.solutionId, r.cnt]))
  const myLikeSet = new Set(myLikes.map((l) => l.solutionId))

  const data = rows.map((r) => {
    const author = authorMap.get(r.userId)
    return {
      ...r,
      authorName: author ? author.name || author.username : '用户已删除',
      likeCount: likeCount.get(r.id) ?? 0,
      commentCount: commentCount.get(r.id) ?? 0,
      liked: myLikeSet.has(r.id)
    }
  })
  return c.json({ code: 0, data })
})

// 发布题解
solutionRoutes.post('/', async (c) => {
  const body = await c.req.json().catch(() => null)
  const problemId = Number(body?.problemId)
  const content: string = (body?.content ?? '').trim()
  if (!Number.isInteger(problemId)) return c.json({ code: 400, message: '参数不合法' }, 400)
  if (!content) return c.json({ code: 400, message: '题解内容不能为空' }, 400)
  if (!(await canViewProblem(problemId))) return c.json({ code: 404, message: '题目不存在' }, 404)
  const [created] = await db
    .insert(solutions)
    .values({ problemId, userId: c.get('userId'), content })
    .returning()
  return c.json({ code: 0, data: created })
})

// 更新本人题解
solutionRoutes.patch('/:id', async (c) => {
  const id = Number(c.req.param('id'))
  const body = await c.req.json().catch(() => null)
  const content: string = (body?.content ?? '').trim()
  if (!Number.isInteger(id)) return c.json({ code: 400, message: '参数不合法' }, 400)
  if (!content) return c.json({ code: 400, message: '题解内容不能为空' }, 400)
  const [s] = await db.select().from(solutions).where(eq(solutions.id, id)).limit(1)
  if (!s) return c.json({ code: 404, message: '题解不存在' }, 404)
  if (s.userId !== c.get('userId') && c.get('role') !== 'admin') {
    return c.json({ code: 403, message: '无权限操作该题解' }, 403)
  }
  const [updated] = await db
    .update(solutions)
    .set({ content, updatedAt: new Date() })
    .where(eq(solutions.id, id))
    .returning()
  return c.json({ code: 0, data: updated })
})

// 删除题解（本人或 admin）
solutionRoutes.delete('/:id', async (c) => {
  const id = Number(c.req.param('id'))
  if (!Number.isInteger(id)) return c.json({ code: 400, message: '参数不合法' }, 400)
  const [s] = await db.select().from(solutions).where(eq(solutions.id, id)).limit(1)
  if (!s) return c.json({ code: 404, message: '题解不存在' }, 404)
  if (s.userId !== c.get('userId') && c.get('role') !== 'admin') {
    return c.json({ code: 403, message: '无权限操作该题解' }, 403)
  }
  await db.delete(solutions).where(eq(solutions.id, id)) // 评论/点赞级联删除
  return c.json({ code: 0, data: { id } })
})

// 切换点赞
solutionRoutes.post('/:id/like', async (c) => {
  const id = Number(c.req.param('id'))
  const userId = c.get('userId')
  if (!Number.isInteger(id)) return c.json({ code: 400, message: '参数不合法' }, 400)
  const [s] = await db.select().from(solutions).where(eq(solutions.id, id)).limit(1)
  if (!s) return c.json({ code: 404, message: '题解不存在' }, 404)
  const [existing] = await db
    .select()
    .from(solutionLikes)
    .where(and(eq(solutionLikes.solutionId, id), eq(solutionLikes.userId, userId)))
    .limit(1)
  if (existing) {
    await db.delete(solutionLikes).where(eq(solutionLikes.id, existing.id))
    return c.json({ code: 0, data: { liked: false } })
  }
  await db.insert(solutionLikes).values({ solutionId: id, userId })
  return c.json({ code: 0, data: { liked: true } })
})

// 题解评论列表
solutionRoutes.get('/:id/comments', async (c) => {
  const id = Number(c.req.param('id'))
  if (!Number.isInteger(id)) return c.json({ code: 400, message: '参数不合法' }, 400)
  const [s] = await db.select().from(solutions).where(eq(solutions.id, id)).limit(1)
  if (!s) return c.json({ code: 404, message: '题解不存在' }, 404)
  const comments = await db
    .select({
      id: solutionComments.id,
      solutionId: solutionComments.solutionId,
      userId: solutionComments.userId,
      content: solutionComments.content,
      createdAt: solutionComments.createdAt
    })
    .from(solutionComments)
    .where(eq(solutionComments.solutionId, id))
    .orderBy(asc(solutionComments.createdAt))
  const authorIds = [...new Set(comments.map((r) => r.userId))]
  const authors = authorIds.length
    ? await db.select({ id: users.id, username: users.username, name: users.name }).from(users).where(inArray(users.id, authorIds))
    : []
  const authorMap = new Map(authors.map((a) => [a.id, a]))
  const data = comments.map((r) => ({
    ...r,
    authorName: authorMap.get(r.userId) ? authorMap.get(r.userId)!.name || authorMap.get(r.userId)!.username : '用户已删除'
  }))
  return c.json({ code: 0, data })
})

// 发表评论
solutionRoutes.post('/:id/comments', async (c) => {
  const id = Number(c.req.param('id'))
  const body = await c.req.json().catch(() => null)
  const content: string = (body?.content ?? '').trim()
  if (!Number.isInteger(id)) return c.json({ code: 400, message: '参数不合法' }, 400)
  if (!content) return c.json({ code: 400, message: '评论内容不能为空' }, 400)
  const [s] = await db.select().from(solutions).where(eq(solutions.id, id)).limit(1)
  if (!s) return c.json({ code: 404, message: '题解不存在' }, 404)
  const [created] = await db
    .insert(solutionComments)
    .values({ solutionId: id, userId: c.get('userId'), content })
    .returning()
  return c.json({ code: 0, data: created })
})
