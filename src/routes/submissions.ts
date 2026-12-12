import { and, count, desc, eq, or, type SQL } from 'drizzle-orm'
import { Hono } from 'hono'
import { z } from 'zod'

import { db } from '../db/client.js'
import { problems, submissions, testCases, users, type JudgeResult } from '../db/schema.js'
import { authMiddleware, type AuthVariables } from '../middleware/auth.js'
import { requireRole } from '../middleware/role.js'
import { redactJudgeDetail } from '../services/judgeRedaction.js'
import {
  getLgConfig,
  isLgEnabled,
  LgError,
  lgFetchResult,
  lgJudgeProblem,
  mapLgLang,
  mapLgStatus
} from '../services/lgapi.js'

const submitSchema = z.object({
  problemId: z.number().int(),
  language: z.enum(['cpp', 'python', 'java', 'go', 'rust', 'pascal']),
  code: z.string().min(1).max(200000),
  assignmentId: z.number().int().nullable().optional(),
  contestId: z.number().int().nullable().optional()
})

export const submissionRoutes = new Hono<{ Variables: AuthVariables }>()

submissionRoutes.use('*', authMiddleware)

async function projectSubmission(
  row: {
    submission: typeof submissions.$inferSelect
    problemTitle: string
    username: string
  },
  canViewHidden: boolean
) {
  const sampleIds = canViewHidden
    ? new Set<number>()
    : new Set(
        (
          await db
            .select({ id: testCases.id })
            .from(testCases)
            .where(
              and(eq(testCases.problemId, row.submission.problemId), eq(testCases.isSample, true))
            )
        ).map((r) => r.id)
      )

  return {
    ...row.submission,
    judgeDetail: redactJudgeDetail(
      (row.submission.judgeDetail ?? []) as JudgeResult[],
      sampleIds,
      canViewHidden
    ),
    problemTitle: row.problemTitle,
    username: row.username
  }
}

// 提交代码
submissionRoutes.post('/', async (c) => {
  const body = await c.req.json().catch(() => null)
  const parsed = submitSchema.safeParse(body)
  if (!parsed.success) {
    return c.json({ code: 400, message: '参数不合法', detail: parsed.error.flatten() }, 400)
  }
  const { problemId, language, code, assignmentId, contestId } = parsed.data

  const [problem] = await db
    .select()
    .from(problems)
    .where(and(eq(problems.id, problemId), eq(problems.status, 'approved')))
    .limit(1)
  if (!problem) return c.json({ code: 404, message: '题目不存在或未公开' }, 404)

  // 洛谷远程评测：题目绑定洛谷 PID 且功能开启、语言受支持时走洛谷
  const lgCfg = await getLgConfig()
  if (problem.lgPid && isLgEnabled(lgCfg) && mapLgLang(language)) {
    try {
      const trackId = `${c.get('userId')}-${Date.now()}`
      const requestId = await lgJudgeProblem({
        pid: problem.lgPid,
        lang: language,
        code,
        trackId
      })
      const [created] = await db
        .insert(submissions)
        .values({
          problemId,
          userId: c.get('userId'),
          language,
          code,
          assignmentId: assignmentId ?? null,
          contestId: contestId ?? null,
          judgeSource: 'luogu',
          lgRequestId: requestId
        })
        .returning()
      return c.json({ code: 0, data: created })
    } catch (e) {
      const err = e as LgError
      return c.json(
        { code: err.status ?? 500, message: err.message },
        (err.status ?? 500) as never
      )
    }
  }

  const [created] = await db
    .insert(submissions)
    .values({
      problemId,
      userId: c.get('userId'),
      language,
      code,
      assignmentId: assignmentId ?? null,
      contestId: contestId ?? null
    })
    .returning()

  return c.json({ code: 0, data: created })
})

// 提交列表
submissionRoutes.get('/', async (c) => {
  const role = c.get('role')
  const userId = c.get('userId')
  const problemId = c.req.query('problemId')
  const status = c.req.query('status')
  const page = Math.max(1, Number(c.req.query('page') ?? 1))
  const pageSize = Math.max(1, Number(c.req.query('pageSize') ?? 10))

  const conditions: SQL[] = []
  if (role === 'student') {
    conditions.push(eq(submissions.userId, userId))
  }
  if (problemId) conditions.push(eq(submissions.problemId, Number(problemId)))
  if (status) conditions.push(eq(submissions.status, status))
  const where = conditions.length ? and(...conditions) : undefined

  const totalRows = await db.select({ value: count() }).from(submissions).where(where)
  const total = totalRows[0]?.value ?? 0

  const list = await db
    .select({
      id: submissions.id,
      problemId: submissions.problemId,
      userId: submissions.userId,
      username: users.username,
      language: submissions.language,
      status: submissions.status,
      score: submissions.score,
      timeUsed: submissions.timeUsed,
      memoryUsed: submissions.memoryUsed,
      submittedAt: submissions.submittedAt,
      problemTitle: problems.title
    })
    .from(submissions)
    .innerJoin(users, eq(users.id, submissions.userId))
    .innerJoin(problems, eq(problems.id, submissions.problemId))
    .where(where)
    .orderBy(desc(submissions.id))
    .limit(pageSize)
    .offset((page - 1) * pageSize)

  return c.json({ code: 0, data: { list, total, page, pageSize } })
})

// 我的提交（学生快捷入口）
submissionRoutes.get('/mine', async (c) => {
  const userId = c.get('userId')
  const list = await db
    .select({
      id: submissions.id,
      problemId: submissions.problemId,
      problemTitle: problems.title,
      language: submissions.language,
      status: submissions.status,
      score: submissions.score,
      timeUsed: submissions.timeUsed,
      memoryUsed: submissions.memoryUsed,
      submittedAt: submissions.submittedAt
    })
    .from(submissions)
    .innerJoin(problems, eq(problems.id, submissions.problemId))
    .where(eq(submissions.userId, userId))
    .orderBy(desc(submissions.id))
    .limit(50)
  return c.json({ code: 0, data: list })
})

// 提交详情
submissionRoutes.get('/:id', async (c) => {
  const id = Number(c.req.param('id'))
  if (!Number.isInteger(id)) return c.json({ code: 400, message: '参数不合法' }, 400)

  const [row] = await db
    .select({
      submission: submissions,
      problemTitle: problems.title,
      username: users.username
    })
    .from(submissions)
    .innerJoin(problems, eq(problems.id, submissions.problemId))
    .innerJoin(users, eq(users.id, submissions.userId))
    .where(eq(submissions.id, id))
    .limit(1)
  if (!row) return c.json({ code: 404, message: '提交不存在' }, 404)

  const role = c.get('role')
  const userId = c.get('userId')
  const isOwner = row.submission.userId === userId
  const canViewCode = role === 'admin' || role === 'teacher' || isOwner
  if (!canViewCode) {
    return c.json({ code: 403, message: '无权限查看该提交' }, 403)
  }

  // 洛谷远程评测：来源为洛谷且仍在评测中的提交，惰性查询结果并回填
  const sub = row.submission
  if (sub.judgeSource === 'luogu' && sub.lgRequestId && (sub.status === 'pending' || sub.status === 'judging')) {
    try {
      const lgResult = await lgFetchResult(sub.lgRequestId)
      if (lgResult) {
        const mapped = mapLgResult(lgResult)
        await db.update(submissions).set(mapped).where(eq(submissions.id, id))
        const [row2] = await db
          .select({
            submission: submissions,
            problemTitle: problems.title,
            username: users.username
          })
          .from(submissions)
          .innerJoin(problems, eq(problems.id, submissions.problemId))
          .innerJoin(users, eq(users.id, submissions.userId))
          .where(eq(submissions.id, id))
          .limit(1)
        if (row2) {
          return c.json({
            code: 0,
            data: await projectSubmission(row2, role === 'admin' || role === 'teacher')
          })
        }
      }
    } catch {
      // 查询失败保持当前状态，下次刷新再查
    }
  }

  return c.json({
    code: 0,
    data: await projectSubmission(row, role === 'admin' || role === 'teacher')
  })
})

// 洛谷评测结果 -> 提交更新字段（状态/得分/耗时/内存/测试点）
function mapLgResult(lgResult: unknown) {
  const data = (lgResult as { data?: { compile?: { success?: boolean; message?: string }; judge?: unknown } })?.data
  const compile = data?.compile
  if (compile && compile.success === false) {
    return {
      status: 'compile_error',
      score: 0,
      timeUsed: 0,
      memoryUsed: 0,
      judgeDetail: [
        {
          caseId: 0,
          status: 'compile_error',
          timeMs: 0,
          memoryKb: 0,
          detail: (compile.message ?? '').slice(0, 2000)
        }
      ]
    }
  }
  const judge = (data?.judge ?? {}) as {
    status?: number
    score?: number
    time?: number
    memory?: number
    subtasks?: {
      cases?: { id?: number; status?: number; time?: number; memory?: number; description?: string }[]
    }[]
  }
  const cases = (judge.subtasks ?? []).flatMap((st) =>
    (st.cases ?? []).map((cs) => ({
      caseId: Number(cs.id ?? 0),
      status: mapLgStatus(Number(cs.status ?? 0)),
      timeMs: Number(cs.time ?? 0),
      memoryKb: Number(cs.memory ?? 0),
      detail: String(cs.description ?? '')
    }))
  )
  return {
    status: mapLgStatus(Number(judge.status ?? 0)),
    score: Number(judge.score ?? 0),
    timeUsed: Number(judge.time ?? 0),
    memoryUsed: Number(judge.memory ?? 0),
    judgeDetail: cases
  }
}

// 逐行 Diff（基于 LCS；大输入时退化为全删全加）
function lineDiff(a: string, b: string) {
  const aLines = a.split('\n')
  const bLines = b.split('\n')
  const n = aLines.length
  const m = bLines.length
  if (n * m > 1_000_000) {
    return [
      ...aLines.map((text) => ({ type: 'remove' as const, text })),
      ...bLines.map((text) => ({ type: 'add' as const, text }))
    ]
  }
  const dp = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0))
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = aLines[i] === bLines[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1])
    }
  }
  const result: { type: 'same' | 'remove' | 'add'; text: string }[] = []
  let i = 0
  let j = 0
  while (i < n && j < m) {
    if (aLines[i] === bLines[j]) {
      result.push({ type: 'same', text: aLines[i] })
      i++
      j++
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      result.push({ type: 'remove', text: aLines[i] })
      i++
    } else {
      result.push({ type: 'add', text: bLines[j] })
      j++
    }
  }
  while (i < n) result.push({ type: 'remove', text: aLines[i++] })
  while (j < m) result.push({ type: 'add', text: bLines[j++] })
  return result
}

// 两次提交代码对比（base 为历史提交，须为同一用户）
submissionRoutes.get('/:id/diff', async (c) => {
  const id = Number(c.req.param('id'))
  const baseId = Number(c.req.query('base'))
  if (!Number.isInteger(id) || !Number.isInteger(baseId)) {
    return c.json({ code: 400, message: '参数不合法' }, 400)
  }
  const role = c.get('role')
  const userId = c.get('userId')
  const [current] = await db.select().from(submissions).where(eq(submissions.id, id)).limit(1)
  if (!current) return c.json({ code: 404, message: '提交不存在' }, 404)
  if (role !== 'admin' && role !== 'teacher' && current.userId !== userId) {
    return c.json({ code: 403, message: '无权限查看该提交' }, 403)
  }
  const [base] = await db.select().from(submissions).where(eq(submissions.id, baseId)).limit(1)
  if (!base) return c.json({ code: 404, message: '对比提交不存在' }, 404)
  if (base.userId !== current.userId || base.problemId !== current.problemId) {
    return c.json({ code: 400, message: '两次提交不属于同一用户或同一题目' }, 400)
  }
  const diff = lineDiff(base.code, current.code)
  return c.json({
    code: 0,
    data: {
      current: { id: current.id, language: current.language, submittedAt: current.submittedAt, status: current.status },
      base: { id: base.id, language: base.language, submittedAt: base.submittedAt, status: base.status },
      diff
    }
  })
})
