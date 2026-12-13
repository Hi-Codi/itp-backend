import { writeFile } from 'node:fs/promises'

import { and, asc, eq, inArray, isNull, type SQL } from 'drizzle-orm'

import { db } from '../../db/client.js'
import {
  assignmentProblems,
  assignments,
  contestProblems,
  contests,
  problemTags,
  problems,
  settings,
  testCases,
  users
} from '../../db/schema.js'
import type { CliContext } from '../context.js'
import { CliError } from '../lib/errors.js'
import { mutate } from '../lib/safety.js'
import { resolveUser } from '../lib/resolve.js'
import { validateProblem, type ValidationIssue } from '../lib/validate.js'

export interface ProblemsListOptions {
  status?: string
  keyword?: string
  createdBy?: string
  publicOnly?: boolean
  limit?: number
}

function preview(value: string, max = 60): string {
  const oneLine = value.replace(/\s+/g, ' ').trim()
  return oneLine.length > max ? oneLine.slice(0, max) + '…' : oneLine
}

export async function problemsListCommand(
  ctx: CliContext,
  options: ProblemsListOptions = {}
): Promise<void> {
  const conditions: string[] = ['p.deleted_at IS NULL']
  const params: unknown[] = []

  if (options.status) {
    params.push(options.status)
    conditions.push(`p.status = $${params.length}`)
  }
  if (options.keyword) {
    params.push(`%${options.keyword}%`)
    conditions.push(`p.title ILIKE $${params.length}`)
  }
  if (options.publicOnly) conditions.push('p.is_public = true')
  if (options.createdBy) {
    const creator = await resolveUser(options.createdBy)
    params.push(creator.id)
    conditions.push(`p.created_by = $${params.length}`)
  }

  params.push(Math.min(500, Math.max(1, options.limit ?? 50)))
  const limitIndex = params.length
  const rows = await ctx.pool.query<{
    id: number
    title: string
    status: string
    is_public: boolean
    difficulty: number
    tags: string[]
    creator_username: string | null
    test_count: number
    sample_count: number
    created_at: Date
  }>(
    `SELECT p.id, p.title, p.status, p.is_public, p.difficulty, p.tags,
            u.username AS creator_username,
            (SELECT count(*)::int FROM test_cases tc WHERE tc.problem_id = p.id) AS test_count,
            (SELECT count(*)::int FROM test_cases tc WHERE tc.problem_id = p.id AND tc.is_sample = true) AS sample_count,
            p.created_at
     FROM problems p
     LEFT JOIN users u ON u.id = p.created_by
     WHERE ${conditions.join(' AND ')}
     ORDER BY p.id DESC
     LIMIT $${limitIndex}`,
    params
  )

  const data = rows.rows.map((row) => ({
    id: row.id,
    title: row.title,
    status: row.status,
    public: row.is_public,
    difficulty: row.difficulty,
    tags: row.tags.join('/'),
    creator: row.creator_username ?? '',
    tests: Number(row.test_count),
    samples: Number(row.sample_count),
    createdAt: row.created_at
  }))

  if (ctx.json) {
    ctx.output.jsonOut(data)
    return
  }
  ctx.output.title('题目列表')
  ctx.output.table(data, [
    { key: 'id', label: 'ID', width: 6 },
    { key: 'title', label: '标题' },
    { key: 'status', label: '状态' },
    { key: 'public', label: '公开' },
    { key: 'difficulty', label: '难度' },
    { key: 'tests', label: '测试点' },
    { key: 'samples', label: '样例' },
    { key: 'creator', label: '创建者' }
  ])
}

export async function problemsShowCommand(ctx: CliContext, id: number): Promise<void> {
  const [problem] = await db.select().from(problems).where(eq(problems.id, id)).limit(1)
  if (!problem) throw new CliError(`题目不存在：${id}`, 2)

  const [cases, creator, linkedAssignments, linkedContests] = await Promise.all([
    db.select().from(testCases).where(eq(testCases.problemId, id)).orderBy(asc(testCases.sortOrder)),
    problem.createdBy
      ? db.select({ username: users.username, name: users.name }).from(users).where(eq(users.id, problem.createdBy)).limit(1)
      : Promise.resolve([]),
    db
      .select({ id: assignments.id, title: assignments.title })
      .from(assignmentProblems)
      .innerJoin(assignments, eq(assignments.id, assignmentProblems.assignmentId))
      .where(eq(assignmentProblems.problemId, id)),
    db
      .select({ id: contests.id, title: contests.title })
      .from(contestProblems)
      .innerJoin(contests, eq(contests.id, contestProblems.contestId))
      .where(eq(contestProblems.problemId, id))
  ])

  const data = {
    problem,
    creator: creator[0] ?? null,
    testCases: cases,
    assignments: linkedAssignments,
    contests: linkedContests
  }

  if (ctx.json) {
    ctx.output.jsonOut(data)
    return
  }
  ctx.output.title(`题目 #${problem.id} ${problem.title}`)
  ctx.output.kv({
    状态: problem.status,
    公开: problem.isPublic,
    难度: problem.difficulty,
    标签: problem.tags.join('/'),
    时间限制: `${problem.timeLimit}ms`,
    内存限制: `${problem.memoryLimit}MB`,
    创建者: creator[0]?.username ?? '',
    测试点: cases.length,
    样例: cases.filter((item) => item.isSample).length,
    洛谷PID: problem.lgPid || '-'
  })
  ctx.output.title('测试点')
  ctx.output.table(
    cases.map((item) => ({
      id: item.id,
      sample: item.isSample,
      input: preview(item.input),
      expected: preview(item.expectedOutput)
    })),
    [
      { key: 'id', label: 'ID' },
      { key: 'sample', label: '样例' },
      { key: 'input', label: '输入' },
      { key: 'expected', label: '期望输出' }
    ]
  )
}

export interface ProblemsValidateOptions {
  id?: number
  strict?: boolean
}

export async function problemsValidateCommand(
  ctx: CliContext,
  options: ProblemsValidateOptions = {}
): Promise<void> {
  const where = options.id ? eq(problems.id, options.id) : isNull(problems.deletedAt)
  const rows = await db.select().from(problems).where(where)
  if (!rows.length) throw new CliError('没有找到要校验的题目', 2)

  const ids = rows.map((row) => row.id)
  const [cases, tags, lgSetting] = await Promise.all([
    db.select().from(testCases).where(inArray(testCases.problemId, ids)),
    db.select().from(problemTags),
    db.select().from(settings).where(eq(settings.key, 'lg_enabled')).limit(1)
  ])
  const casesByProblem = new Map<number, typeof cases>()
  for (const item of cases) {
    const list = casesByProblem.get(item.problemId) ?? []
    list.push(item)
    casesByProblem.set(item.problemId, list)
  }
  const knownTags = new Set(tags.map((tag) => tag.name))
  const lgEnabled = lgSetting[0]?.value === 'true'

  const results: {
    id: number
    title: string
    level: 'error' | 'warning'
    code: string
    message: string
  }[] = []

  for (const problem of rows) {
    const issues: ValidationIssue[] = validateProblem({
      id: problem.id,
      title: problem.title,
      status: problem.status,
      isPublic: problem.isPublic,
      deletedAt: problem.deletedAt,
      timeLimit: problem.timeLimit,
      memoryLimit: problem.memoryLimit,
      tags: problem.tags,
      sampleInput: problem.sampleInput,
      sampleOutput: problem.sampleOutput,
      lgPid: problem.lgPid,
      testCases: (casesByProblem.get(problem.id) ?? []).map((item) => ({
        isSample: item.isSample,
        input: item.input,
        expectedOutput: item.expectedOutput
      })),
      knownTags,
      lgEnabled
    })
    for (const issue of issues) {
      results.push({ id: problem.id, title: problem.title, ...issue })
    }
  }

  if (ctx.json) {
    ctx.output.jsonOut(results)
  } else if (!results.length) {
    ctx.output.success(`检查了 ${rows.length} 道题，未发现问题`)
  } else {
    ctx.output.title('题目数据体检')
    ctx.output.table(results, [
      { key: 'id', label: 'ID', width: 6 },
      { key: 'title', label: '标题' },
      { key: 'level', label: '级别' },
      { key: 'code', label: '规则' },
      { key: 'message', label: '说明' }
    ])
  }

  const hasError = results.some((item) => item.level === 'error')
  const hasWarning = results.some((item) => item.level === 'warning')
  if (hasError || (options.strict && hasWarning)) {
    throw new CliError('题目数据体检未通过', 1)
  }
}

export async function problemsPublishCommand(ctx: CliContext, ids: number[]): Promise<void> {
  const rows = await db.select().from(problems).where(inArray(problems.id, ids))
  if (!rows.length) throw new CliError('没有找到要发布的题目', 2)

  const cases = await db.select().from(testCases).where(inArray(testCases.problemId, ids))
  const byProblem = new Map<number, typeof cases>()
  for (const item of cases) {
    const list = byProblem.get(item.problemId) ?? []
    list.push(item)
    byProblem.set(item.problemId, list)
  }

  const invalid = rows.filter((problem) => {
    const list = byProblem.get(problem.id) ?? []
    return list.length === 0 || !list.some((item) => item.isSample)
  })
  if (invalid.length) {
    throw new CliError(
      `以下题目缺少测试点或样例，不能发布：${invalid.map((item) => `#${item.id}`).join(', ')}`,
      1
    )
  }

  const result = await mutate(
    ctx,
    {
      summary: `发布 ${rows.length} 道题目`,
      details: rows.map((problem) => `#${problem.id} ${problem.title}`),
      affected: rows.length
    },
    async () => {
      await db
        .update(problems)
        .set({ status: 'approved', isPublic: true, updatedAt: new Date() })
        .where(inArray(problems.id, ids))
      return { published: ids }
    },
    { action: 'cli_problems_publish', detail: `发布题目 ${ids.join(',')}` }
  )
  if (result && ctx.json) ctx.output.jsonOut(result)
}

export async function problemsUnpublishCommand(ctx: CliContext, ids: number[]): Promise<void> {
  const result = await mutate(
    ctx,
    { summary: `取消公开 ${ids.length} 道题目`, details: ids.map((id) => `#${id}`), affected: ids.length },
    async () => {
      await db.update(problems).set({ isPublic: false, updatedAt: new Date() }).where(inArray(problems.id, ids))
      return { unpublished: ids }
    },
    { action: 'cli_problems_unpublish', detail: `取消公开题目 ${ids.join(',')}` }
  )
  if (result && ctx.json) ctx.output.jsonOut(result)
}

export async function problemsRestoreCommand(ctx: CliContext, ids: number[]): Promise<void> {
  const result = await mutate(
    ctx,
    { summary: `恢复 ${ids.length} 道软删除题目`, details: ids.map((id) => `#${id}`), affected: ids.length },
    async () => {
      await db.update(problems).set({ deletedAt: null, updatedAt: new Date() }).where(inArray(problems.id, ids))
      return { restored: ids }
    },
    { action: 'cli_problems_restore', detail: `恢复题目 ${ids.join(',')}` }
  )
  if (result && ctx.json) ctx.output.jsonOut(result)
}

export interface ProblemsExportOptions {
  ids: number[]
  out: string
  includeTests?: boolean
}

export async function problemsExportCommand(
  ctx: CliContext,
  options: ProblemsExportOptions
): Promise<void> {
  const rows = await db.select().from(problems).where(inArray(problems.id, options.ids))
  if (!rows.length) throw new CliError('没有找到要导出的题目', 2)

  let cases: (typeof testCases.$inferSelect)[] = []
  if (options.includeTests) {
    ctx.output.warn('导出内容包含隐藏测试数据，请妥善保管')
    cases = await db.select().from(testCases).where(inArray(testCases.problemId, options.ids))
  }
  const byProblem = new Map<number, typeof cases>()
  for (const item of cases) {
    const list = byProblem.get(item.problemId) ?? []
    list.push(item)
    byProblem.set(item.problemId, list)
  }

  const payload = {
    exportedAt: new Date().toISOString(),
    includeTests: Boolean(options.includeTests),
    problems: rows.map((problem) => ({
      ...problem,
      testCases: options.includeTests ? (byProblem.get(problem.id) ?? []) : undefined
    }))
  }
  await writeFile(options.out, JSON.stringify(payload, null, 2))
  ctx.output.success(`已导出 ${rows.length} 道题目到 ${options.out}`)
}

export async function problemsStatsCommand(ctx: CliContext): Promise<void> {
  const [statusRows, difficultyRows, tagRows] = await Promise.all([
    ctx.pool.query<{ status: string; count: number }>(
      'SELECT status, count(*)::int AS count FROM problems WHERE deleted_at IS NULL GROUP BY status'
    ),
    ctx.pool.query<{ difficulty: number; count: number }>(
      'SELECT difficulty, count(*)::int AS count FROM problems WHERE deleted_at IS NULL GROUP BY difficulty ORDER BY difficulty'
    ),
    ctx.pool.query<{ tag: string; count: number }>(
      `SELECT unnest(tags) AS tag, count(*)::int AS count
       FROM problems WHERE deleted_at IS NULL GROUP BY tag ORDER BY count DESC LIMIT 20`
    )
  ])

  const data = {
    byStatus: statusRows.rows,
    byDifficulty: difficultyRows.rows,
    topTags: tagRows.rows
  }
  if (ctx.json) {
    ctx.output.jsonOut(data)
    return
  }
  ctx.output.title('题目统计')
  ctx.output.kv(Object.fromEntries(statusRows.rows.map((row) => [row.status, row.count])))
  ctx.output.title('难度分布')
  ctx.output.table(difficultyRows.rows, [
    { key: 'difficulty', label: '难度' },
    { key: 'count', label: '数量' }
  ])
  ctx.output.title('热门标签')
  ctx.output.table(tagRows.rows, [
    { key: 'tag', label: '标签' },
    { key: 'count', label: '数量' }
  ])
}
