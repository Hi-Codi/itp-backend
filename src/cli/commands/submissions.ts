import { and, desc, eq, inArray, lt } from 'drizzle-orm'

import { db } from '../../db/client.js'
import { problems, submissions, users } from '../../db/schema.js'
import type { CliContext } from '../context.js'
import { CliError } from '../lib/errors.js'
import { formatDuration, formatTime } from '../lib/parse.js'
import { mutate } from '../lib/safety.js'

export interface SubmissionsListOptions {
  status?: string
  user?: string
  problem?: number
  source?: string
  limit?: number
}

export async function submissionsListCommand(
  ctx: CliContext,
  options: SubmissionsListOptions = {}
): Promise<void> {
  const conditions: string[] = []
  const params: unknown[] = []

  if (options.status) {
    params.push(options.status)
    conditions.push(`s.status = $${params.length}`)
  }
  if (options.user) {
    params.push(options.user)
    conditions.push(`u.username = $${params.length}`)
  }
  if (options.problem) {
    params.push(options.problem)
    conditions.push(`s.problem_id = $${params.length}`)
  }
  if (options.source) {
    params.push(options.source)
    conditions.push(`s.judge_source = $${params.length}`)
  }

  params.push(Math.min(500, Math.max(1, options.limit ?? 50)))
  const limitIndex = params.length
  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : ''
  const rows = await ctx.pool.query<{
    id: number
    username: string
    problem_title: string
    status: string
    score: number
    language: string
    judge_source: string
    submitted_at: Date
    judging_started_at: Date | null
    judge_attempts: number
  }>(
    `SELECT s.id, u.username, p.title AS problem_title, s.status, s.score, s.language,
            s.judge_source, s.submitted_at, s.judging_started_at, s.judge_attempts
     FROM submissions s
     INNER JOIN users u ON u.id = s.user_id
     INNER JOIN problems p ON p.id = s.problem_id
     ${where}
     ORDER BY s.id DESC
     LIMIT $${limitIndex}`,
    params
  )

  const data = rows.rows.map((row) => ({
    id: row.id,
    user: row.username,
    problem: row.problem_title,
    status: row.status,
    score: row.score,
    language: row.language,
    source: row.judge_source,
    attempts: row.judge_attempts,
    submittedAt: row.submitted_at,
    judgingStartedAt: row.judging_started_at
  }))

  if (ctx.json) {
    ctx.output.jsonOut(data)
    return
  }
  ctx.output.title('提交列表')
  ctx.output.table(data, [
    { key: 'id', label: 'ID', width: 6 },
    { key: 'user', label: '用户' },
    { key: 'problem', label: '题目' },
    { key: 'status', label: '状态' },
    { key: 'score', label: '得分' },
    { key: 'language', label: '语言' },
    { key: 'source', label: '来源' },
    { key: 'attempts', label: '尝试' },
    { key: 'submittedAt', label: '提交时间', width: 19 }
  ])
}

export async function submissionsShowCommand(
  ctx: CliContext,
  id: number,
  options: { code?: boolean } = {}
): Promise<void> {
  const [row] = await db
    .select({
      submission: submissions,
      username: users.username,
      problemTitle: problems.title
    })
    .from(submissions)
    .innerJoin(users, eq(users.id, submissions.userId))
    .innerJoin(problems, eq(problems.id, submissions.problemId))
    .where(eq(submissions.id, id))
    .limit(1)
  if (!row) throw new CliError(`提交不存在：${id}`, 2)

  const sub = row.submission
  const detailSummary = (sub.judgeDetail ?? []).map((item) => ({
    caseId: item.caseId,
    status: item.status,
    timeMs: item.timeMs,
    memoryKb: item.memoryKb,
    isSample: item.isSample
  }))

  const data = {
    id: sub.id,
    user: row.username,
    problem: row.problemTitle,
    language: sub.language,
    status: sub.status,
    score: sub.score,
    timeUsed: sub.timeUsed,
    memoryUsed: sub.memoryUsed,
    judgeSource: sub.judgeSource,
    judgeAttempts: sub.judgeAttempts,
    submittedAt: sub.submittedAt,
    judgingStartedAt: sub.judgingStartedAt,
    detail: detailSummary,
    code: options.code ? sub.code : undefined
  }

  if (ctx.json) {
    ctx.output.jsonOut(data)
    return
  }
  ctx.output.title(`提交 #${sub.id}`)
  ctx.output.kv({
    用户: row.username,
    题目: row.problemTitle,
    语言: sub.language,
    状态: sub.status,
    得分: sub.score,
    耗时: `${sub.timeUsed}ms`,
    内存: `${sub.memoryUsed}KB`,
    来源: sub.judgeSource,
    尝试次数: sub.judgeAttempts,
    提交时间: formatTime(sub.submittedAt),
    评测开始: formatTime(sub.judgingStartedAt)
  })
  if (detailSummary.length) {
    ctx.output.title('评测明细')
    ctx.output.table(detailSummary, [
      { key: 'caseId', label: '用例' },
      { key: 'status', label: '状态' },
      { key: 'timeMs', label: '耗时(ms)' },
      { key: 'memoryKb', label: '内存(KB)' },
      { key: 'isSample', label: '样例' }
    ])
  }
  if (options.code) {
    ctx.output.title('源代码')
    ctx.output.info(sub.code)
  }
}

export async function submissionsStatsCommand(
  ctx: CliContext,
  options: { days?: number } = {}
): Promise<void> {
  const days = Math.min(365, Math.max(1, options.days ?? 7))
  const [statusRows, languageRows, sourceRows, avgRows, dailyRows] = await Promise.all([
    ctx.pool.query<{ status: string; count: number }>(
      'SELECT status, count(*)::int AS count FROM submissions GROUP BY status ORDER BY count DESC'
    ),
    ctx.pool.query<{ language: string; count: number }>(
      'SELECT language, count(*)::int AS count FROM submissions GROUP BY language ORDER BY count DESC'
    ),
    ctx.pool.query<{ judge_source: string; count: number }>(
      'SELECT judge_source, count(*)::int AS count FROM submissions GROUP BY judge_source'
    ),
    ctx.pool.query<{ avg_time: number | null; avg_memory: number | null }>(
      'SELECT avg(time_used)::int AS avg_time, avg(memory_used)::int AS avg_memory FROM submissions'
    ),
    ctx.pool.query<{ day: string; count: number }>(
      `SELECT to_char(date_trunc('day', submitted_at), 'YYYY-MM-DD') AS day, count(*)::int AS count
       FROM submissions
       WHERE submitted_at > now() - ($1::int * interval '1 day')
       GROUP BY day ORDER BY day`,
      [days]
    )
  ])

  const data = {
    byStatus: statusRows.rows,
    byLanguage: languageRows.rows,
    bySource: sourceRows.rows,
    averages: avgRows.rows[0] ?? { avg_time: 0, avg_memory: 0 },
    daily: dailyRows.rows
  }
  if (ctx.json) {
    ctx.output.jsonOut(data)
    return
  }
  ctx.output.title('提交统计')
  ctx.output.table(statusRows.rows, [
    { key: 'status', label: '状态' },
    { key: 'count', label: '数量' }
  ])
  ctx.output.title('语言分布')
  ctx.output.table(languageRows.rows, [
    { key: 'language', label: '语言' },
    { key: 'count', label: '数量' }
  ])
  ctx.output.kv({
    平均耗时: `${data.averages.avg_time ?? 0}ms`,
    平均内存: `${data.averages.avg_memory ?? 0}KB`
  })
  ctx.output.title(`近 ${days} 天提交`)
  ctx.output.table(dailyRows.rows, [
    { key: 'day', label: '日期' },
    { key: 'count', label: '数量' }
  ])
}

export async function submissionsRequeueCommand(
  ctx: CliContext,
  ids: number[],
  options: { includeLuogu?: boolean } = {}
): Promise<void> {
  const rows = await db.select().from(submissions).where(inArray(submissions.id, ids))
  if (!rows.length) throw new CliError('没有找到要重判的提交', 2)

  const local = rows.filter((row) => row.judgeSource === 'local')
  const luogu = rows.filter((row) => row.judgeSource !== 'local')
  if (luogu.length && !options.includeLuogu) {
    ctx.output.warn(
      `跳过 ${luogu.length} 条洛谷提交：洛谷评测需要重新提交，CLI 不会把它们改成本地判题`
    )
  }
  if (!local.length) {
    ctx.output.warn('没有可重置的本地提交')
    return
  }

  const result = await mutate(
    ctx,
    {
      summary: `重置 ${local.length} 条本地提交为 pending`,
      details: local.map((row) => `#${row.id} ${row.status} -> pending`),
      affected: local.length,
      danger: true,
      confirmText: 'requeue'
    },
    async () => {
      await db
        .update(submissions)
        .set({
          status: 'pending',
          score: 0,
          timeUsed: 0,
          memoryUsed: 0,
          judgeDetail: [],
          judgingStartedAt: null
        })
        .where(inArray(submissions.id, local.map((row) => row.id)))
      return { requeued: local.map((row) => row.id) }
    },
    { action: 'cli_submissions_requeue', detail: `重判提交 ${local.map((row) => row.id).join(',')}` }
  )
  if (result && ctx.json) ctx.output.jsonOut(result)
}

export async function submissionsRequeueStuckCommand(
  ctx: CliContext,
  olderThanMs: number
): Promise<void> {
  const cutoff = new Date(Date.now() - olderThanMs)
  const rows = await db
    .select({ id: submissions.id, judgingStartedAt: submissions.judgingStartedAt })
    .from(submissions)
    .where(and(eq(submissions.status, 'judging'), lt(submissions.judgingStartedAt, cutoff)))
    .orderBy(desc(submissions.id))

  if (!rows.length) {
    ctx.output.success(`没有超过 ${formatDuration(olderThanMs)} 的卡住任务`)
    return
  }

  const result = await mutate(
    ctx,
    {
      summary: `重置 ${rows.length} 条卡住的评测任务`,
      details: rows.map(
        (row) => `#${row.id} 已评测 ${formatDuration(Date.now() - new Date(row.judgingStartedAt!).getTime())}`
      ),
      affected: rows.length,
      danger: true,
      confirmText: 'requeue-stuck'
    },
    async () => {
      await db
        .update(submissions)
        .set({
          status: 'pending',
          score: 0,
          timeUsed: 0,
          memoryUsed: 0,
          judgeDetail: [],
          judgingStartedAt: null
        })
        .where(inArray(submissions.id, rows.map((row) => row.id)))
      return { requeued: rows.map((row) => row.id) }
    },
    { action: 'cli_submissions_requeue_stuck', detail: `重置卡住任务 ${rows.map((row) => row.id).join(',')}` }
  )
  if (result && ctx.json) ctx.output.jsonOut(result)
}

export async function submissionsDeleteCommand(ctx: CliContext, ids: number[]): Promise<void> {
  const rows = await db.select({ id: submissions.id }).from(submissions).where(inArray(submissions.id, ids))
  if (!rows.length) throw new CliError('没有找到要删除的提交', 2)

  const result = await mutate(
    ctx,
    {
      summary: `删除 ${rows.length} 条提交记录`,
      details: rows.map((row) => `#${row.id}`),
      affected: rows.length,
      danger: true,
      confirmText: 'delete-submissions'
    },
    async () => {
      await db.delete(submissions).where(inArray(submissions.id, rows.map((row) => row.id)))
      return { deleted: rows.map((row) => row.id) }
    },
    { action: 'cli_submissions_delete', detail: `删除提交 ${rows.map((row) => row.id).join(',')}` }
  )
  if (result && ctx.json) ctx.output.jsonOut(result)
}
