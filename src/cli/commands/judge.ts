import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

import type { CliContext } from '../context.js'
import { formatDuration, formatTime } from '../lib/parse.js'
import { JUDGE_LANGUAGES } from '../lib/judgeLanguages.js'

const execFileAsync = promisify(execFile)

export async function judgeStatusCommand(ctx: CliContext): Promise<void> {
  const [queue, stuck, heartbeat, failed] = await Promise.all([
    ctx.pool.query<{ status: string; count: number }>(
      "SELECT status, count(*)::int AS count FROM submissions WHERE status IN ('pending','judging') GROUP BY status"
    ),
    ctx.pool.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM submissions
       WHERE status = 'judging'
         AND judging_started_at IS NOT NULL
         AND judging_started_at < now() - interval '10 minutes'`
    ),
    ctx.pool.query<{ key: string; value: string }>(
      "SELECT key, value FROM settings WHERE key IN ('judge_last_seen_at','judge_version')"
    ),
    ctx.pool.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM submissions
       WHERE judge_detail::text LIKE '%judge_error%'
         AND submitted_at > now() - interval '24 hours'`
    )
  ])

  const queueMap = new Map(queue.rows.map((row) => [row.status, row.count]))
  const settings = new Map(heartbeat.rows.map((row) => [row.key, row.value]))
  const lastSeen = settings.get('judge_last_seen_at')
  const data = {
    pending: queueMap.get('pending') ?? 0,
    judging: queueMap.get('judging') ?? 0,
    stuck: stuck.rows[0]?.count ?? 0,
    lastSeen: lastSeen ?? null,
    heartbeatAgoMs: lastSeen ? Date.now() - new Date(lastSeen).getTime() : null,
    version: settings.get('judge_version') ?? '',
    failed24h: failed.rows[0]?.count ?? 0
  }

  if (ctx.json) {
    ctx.output.jsonOut(data)
    return
  }
  ctx.output.title('判题服务状态')
  ctx.output.kv({
    待判: data.pending,
    评测中: data.judging,
    卡住任务: data.stuck,
    心跳: data.lastSeen ? `${formatDuration(data.heartbeatAgoMs ?? 0)} 前` : '无',
    版本: data.version || '-',
    近24h错误: data.failed24h
  })
}

export async function judgeQueueCommand(ctx: CliContext, limit = 50): Promise<void> {
  const rows = await ctx.pool.query<{
    id: number
    username: string
    title: string
    status: string
    submitted_at: Date
    judging_started_at: Date | null
    judge_attempts: number
  }>(
    `SELECT s.id, u.username, p.title, s.status, s.submitted_at, s.judging_started_at, s.judge_attempts
     FROM submissions s
     INNER JOIN users u ON u.id = s.user_id
     INNER JOIN problems p ON p.id = s.problem_id
     WHERE s.status IN ('pending','judging')
     ORDER BY s.id ASC
     LIMIT $1`,
    [Math.min(500, Math.max(1, limit))]
  )

  const data = rows.rows.map((row) => ({
    id: row.id,
    user: row.username,
    problem: row.title,
    status: row.status,
    attempts: row.judge_attempts,
    submittedAt: row.submitted_at,
    judgingStartedAt: row.judging_started_at
  }))

  if (ctx.json) {
    ctx.output.jsonOut(data)
    return
  }
  ctx.output.title('判题队列')
  ctx.output.table(data, [
    { key: 'id', label: 'ID', width: 6 },
    { key: 'user', label: '用户' },
    { key: 'problem', label: '题目' },
    { key: 'status', label: '状态' },
    { key: 'attempts', label: '尝试' },
    { key: 'submittedAt', label: '提交时间', width: 19 }
  ])
}

export async function judgeStuckCommand(ctx: CliContext, olderThanMs: number): Promise<void> {
  const cutoff = new Date(Date.now() - olderThanMs)
  const rows = await ctx.pool.query<{
    id: number
    username: string
    title: string
    judging_started_at: Date
    judge_attempts: number
  }>(
    `SELECT s.id, u.username, p.title, s.judging_started_at, s.judge_attempts
     FROM submissions s
     INNER JOIN users u ON u.id = s.user_id
     INNER JOIN problems p ON p.id = s.problem_id
     WHERE s.status = 'judging'
       AND s.judging_started_at IS NOT NULL
       AND s.judging_started_at < $1
     ORDER BY s.judging_started_at ASC`,
    [cutoff]
  )

  const data = rows.rows.map((row) => ({
    id: row.id,
    user: row.username,
    problem: row.title,
    attempts: row.judge_attempts,
    judgingStartedAt: row.judging_started_at,
    elapsed: formatDuration(Date.now() - new Date(row.judging_started_at).getTime())
  }))

  if (ctx.json) {
    ctx.output.jsonOut(data)
    return
  }
  ctx.output.title(`卡住超过 ${formatDuration(olderThanMs)} 的评测任务`)
  ctx.output.table(data, [
    { key: 'id', label: 'ID', width: 6 },
    { key: 'user', label: '用户' },
    { key: 'problem', label: '题目' },
    { key: 'attempts', label: '尝试' },
    { key: 'elapsed', label: '已评测' },
    { key: 'judgingStartedAt', label: '开始时间', width: 19 }
  ])
}

export async function judgeImageCommand(ctx: CliContext, image = 'hicodi-judge'): Promise<void> {
  try {
    const { stdout } = await execFileAsync(
      'docker',
      ['image', 'inspect', image, '--format', '{{.Id}}|{{.Size}}|{{.Created}}'],
      { timeout: 15_000 }
    )
    const [id, size, created] = stdout.trim().split('|')
    const data = { image, id, size: Number(size), created }
    if (ctx.json) {
      ctx.output.jsonOut(data)
      return
    }
    ctx.output.kv({
      镜像: image,
      ID: id?.slice(0, 16),
      大小: `${((Number(size) ?? 0) / 1024 ** 3).toFixed(2)}GB`,
      创建时间: created
    })
  } catch {
    ctx.output.warn(`无法检查镜像 ${image}：Docker 未运行或镜像不存在`)
  }
}

export async function judgeLanguagesCommand(ctx: CliContext): Promise<void> {
  const rows = Object.entries(JUDGE_LANGUAGES).map(([language, info]) => ({
    language,
    image: info.image,
    file: info.file,
    compile: info.compileCmd ?? '(无需编译)',
    run: info.runCmd
  }))
  if (ctx.json) {
    ctx.output.jsonOut(rows)
    return
  }
  ctx.output.title('判题语言')
  ctx.output.table(rows, [
    { key: 'language', label: '语言' },
    { key: 'image', label: '镜像' },
    { key: 'file', label: '源文件' },
    { key: 'compile', label: '编译命令' },
    { key: 'run', label: '运行命令' }
  ])
}

export async function judgeHeartbeatCommand(ctx: CliContext): Promise<void> {
  const rows = await ctx.pool.query<{ key: string; value: string }>(
    "SELECT key, value FROM settings WHERE key IN ('judge_last_seen_at','judge_version')"
  )
  const map = new Map(rows.rows.map((row) => [row.key, row.value]))
  const lastSeen = map.get('judge_last_seen_at')
  const data = {
    lastSeen: lastSeen ?? null,
    agoMs: lastSeen ? Date.now() - new Date(lastSeen).getTime() : null,
    version: map.get('judge_version') ?? ''
  }
  if (ctx.json) {
    ctx.output.jsonOut(data)
    return
  }
  ctx.output.kv({
    最后心跳: data.lastSeen ? formatTime(data.lastSeen) : '无',
    距今: data.agoMs !== null ? formatDuration(data.agoMs) : '-',
    版本: data.version || '-'
  })
}
