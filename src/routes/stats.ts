import { and, count, eq } from 'drizzle-orm'
import { Hono } from 'hono'

import { db } from '../db/client.js'
import { problems, submissions, users } from '../db/schema.js'
import { authMiddleware, type AuthVariables } from '../middleware/auth.js'

export const statsRoutes = new Hono<{ Variables: AuthVariables }>()

statsRoutes.use('*', authMiddleware)

// 管理端：平台概览统计
statsRoutes.get('/overview', async (c) => {
  const userCount = await db.select({ value: count() }).from(users)
  const problemCount = await db.select({ value: count() }).from(problems)
  const submissionCount = await db.select({ value: count() }).from(submissions)
  const acCount = await db
    .select({ value: count() })
    .from(submissions)
    .where(eq(submissions.status, 'accepted'))

  const roleCounts = await db
    .select({ role: users.role, cnt: count() })
    .from(users)
    .groupBy(users.role)

  return c.json({
    code: 0,
    data: {
      users: userCount[0]?.value ?? 0,
      problems: problemCount[0]?.value ?? 0,
      submissions: submissionCount[0]?.value ?? 0,
      accepted: acCount[0]?.value ?? 0,
      roleCounts
    }
  })
})

// 学生端：我的做题统计
statsRoutes.get('/me', async (c) => {
  const userId = c.get('userId')

  const total = await db
    .select({ value: count() })
    .from(submissions)
    .where(eq(submissions.userId, userId))
  const accepted = await db
    .select({ value: count() })
    .from(submissions)
    .where(and(eq(submissions.userId, userId), eq(submissions.status, 'accepted')))
  const solvedProblems = await db
    .select({ problemId: submissions.problemId })
    .from(submissions)
    .where(and(eq(submissions.userId, userId), eq(submissions.status, 'accepted')))
    .groupBy(submissions.problemId)

  return c.json({
    code: 0,
    data: {
      submissions: total[0]?.value ?? 0,
      accepted: accepted[0]?.value ?? 0,
      solvedProblems: solvedProblems.length
    }
  })
})

// 教师端：班级/学生统计（按学生维度聚合做题情况）
statsRoutes.get('/student/:id', async (c) => {
  const id = Number(c.req.param('id'))
  const total = await db
    .select({ value: count() })
    .from(submissions)
    .where(eq(submissions.userId, id))
  const accepted = await db
    .select({ value: count() })
    .from(submissions)
    .where(and(eq(submissions.userId, id), eq(submissions.status, 'accepted')))

  const solvedRows = await db
    .select({ problemId: submissions.problemId })
    .from(submissions)
    .where(and(eq(submissions.userId, id), eq(submissions.status, 'accepted')))
    .groupBy(submissions.problemId)

  return c.json({
    code: 0,
    data: {
      submissions: total[0]?.value ?? 0,
      accepted: accepted[0]?.value ?? 0,
      solvedProblems: solvedRows.length
    }
  })
})
