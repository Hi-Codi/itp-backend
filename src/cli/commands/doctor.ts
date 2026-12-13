import { execFile } from 'node:child_process'
import { constants } from 'node:fs'
import { access, readFile, statfs } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

import { getBackupDir, pgDumpAvailable } from '../../services/backup.js'
import type { CliContext } from '../context.js'
import { CliError } from '../lib/errors.js'
import { formatDuration } from '../lib/parse.js'

const execFileAsync = promisify(execFile)
const BACKEND_DIR = fileURLToPath(new URL('../../..', import.meta.url))

type CheckStatus = 'ok' | 'warn' | 'fail'

interface CheckResult {
  name: string
  status: CheckStatus
  detail: string
}

async function timed<T>(fn: () => Promise<T>): Promise<{ value: T; ms: number }> {
  const start = performance.now()
  const value = await fn()
  return { value, ms: performance.now() - start }
}

async function dockerImageCheck(): Promise<CheckResult> {
  try {
    const { stdout } = await execFileAsync(
      'docker',
      ['image', 'inspect', 'hicodi-judge', '--format', '{{.Id}} {{.Size}}'],
      { timeout: 10_000 }
    )
    return { name: '判题镜像', status: 'ok', detail: stdout.trim() }
  } catch (error) {
    const message = (error as Error).message.includes('ENOENT')
      ? '未安装 docker CLI'
      : '镜像不存在或 Docker 未运行'
    return { name: '判题镜像', status: 'warn', detail: message }
  }
}

export async function doctorCommand(ctx: CliContext): Promise<void> {
  const checks: CheckResult[] = []

  const dbCheck = await timed(() => ctx.pool.query('SELECT 1'))
  checks.push({
    name: '数据库连接',
    status: 'ok',
    detail: `${dbCheck.ms.toFixed(0)}ms`
  })

  try {
    const [migrations, journal] = await Promise.all([
      ctx.pool.query<{ count: number }>(
        'SELECT count(*)::int AS count FROM drizzle.__drizzle_migrations'
      ),
      readFile(fileURLToPath(new URL('../../../drizzle/meta/_journal.json', import.meta.url)), 'utf8')
    ])
    const total = (JSON.parse(journal) as { entries?: unknown[] }).entries?.length ?? 0
    const applied = migrations.rows[0]?.count ?? 0
    checks.push({
      name: '迁移状态',
      status: applied >= total ? 'ok' : 'fail',
      detail: `${applied}/${total}`
    })
  } catch {
    checks.push({ name: '迁移状态', status: 'warn', detail: '无法读取迁移信息' })
  }

  const statusRows = await ctx.pool.query<{ status: string; count: number }>(
    'SELECT status, count(*)::int AS count FROM submissions GROUP BY status'
  )
  const statusMap = new Map(statusRows.rows.map((row) => [row.status, row.count]))
  const pending = statusMap.get('pending') ?? 0
  const judging = statusMap.get('judging') ?? 0
  checks.push({
    name: '待判队列',
    status: pending > 100 ? 'warn' : 'ok',
    detail: `${pending} 条待判，${judging} 条评测中`
  })

  const oldest = await ctx.pool.query<{ oldest: Date | null }>(
    "SELECT min(submitted_at) AS oldest FROM submissions WHERE status = 'pending'"
  )
  const oldestAt = oldest.rows[0]?.oldest
  checks.push({
    name: '最老待判',
    status:
      oldestAt && Date.now() - new Date(oldestAt).getTime() > 10 * 60 * 1000 ? 'warn' : 'ok',
    detail: oldestAt ? formatDuration(Date.now() - new Date(oldestAt).getTime()) : '无'
  })

  const stuck = await ctx.pool.query<{ count: number }>(
    `SELECT count(*)::int AS count FROM submissions
     WHERE status = 'judging'
       AND judging_started_at IS NOT NULL
       AND judging_started_at < now() - interval '10 minutes'`
  )
  const stuckCount = stuck.rows[0]?.count ?? 0
  checks.push({
    name: '卡住任务',
    status: stuckCount > 0 ? 'warn' : 'ok',
    detail: stuckCount ? `${stuckCount} 条超过 10 分钟` : '无'
  })

  const heartbeat = await ctx.pool.query<{ value: string }>(
    "SELECT value FROM settings WHERE key = 'judge_last_seen_at'"
  )
  const lastSeen = heartbeat.rows[0]?.value
  const ago = lastSeen ? Date.now() - new Date(lastSeen).getTime() : Infinity
  checks.push({
    name: '判题心跳',
    status: ago < 30_000 ? 'ok' : ago < 5 * 60_000 ? 'warn' : 'fail',
    detail: lastSeen ? `${formatDuration(ago)} 前` : '无心跳记录'
  })

  checks.push(await dockerImageCheck())

  try {
    await access(`${BACKEND_DIR}/uploads`, constants.W_OK)
    checks.push({ name: '上传目录', status: 'ok', detail: '可写' })
  } catch {
    checks.push({ name: '上传目录', status: 'warn', detail: '不存在或不可写' })
  }

  try {
    await access(getBackupDir(), constants.W_OK)
    checks.push({
      name: '备份目录',
      status: process.env.BACKUP_ENCRYPTION_KEY ? 'ok' : 'warn',
      detail: process.env.BACKUP_ENCRYPTION_KEY ? '可写且已配置加密' : '可写但未配置加密密钥'
    })
  } catch {
    checks.push({ name: '备份目录', status: 'warn', detail: '不存在或不可写' })
  }

  const dumpAvailable = await pgDumpAvailable()
  checks.push({
    name: 'pg_dump',
    status: dumpAvailable ? 'ok' : 'warn',
    detail: dumpAvailable ? '可用' : '未安装 PostgreSQL 客户端'
  })

  try {
    const stats = await statfs(BACKEND_DIR)
    const free = Number(stats.bsize) * Number(stats.bavail)
    checks.push({
      name: '磁盘空间',
      status: free < 1024 ** 3 ? 'warn' : 'ok',
      detail: `${(free / 1024 ** 3).toFixed(1)}GB 可用`
    })
  } catch {
    checks.push({ name: '磁盘空间', status: 'warn', detail: '无法读取' })
  }

  const settingRows = await ctx.pool.query<{ key: string; value: string }>(
    "SELECT key, value FROM settings WHERE key IN ('ai_enabled','ai_api_key','lg_enabled','lg_token')"
  )
  const settings = new Map(settingRows.rows.map((row) => [row.key, row.value]))
  checks.push({
    name: 'AI 配置',
    status: settings.get('ai_enabled') === 'true' && !!settings.get('ai_api_key') ? 'ok' : 'warn',
    detail:
      settings.get('ai_enabled') === 'true'
        ? settings.get('ai_api_key')
          ? '已启用且已配置 Key'
          : '已启用但未配置 Key'
        : '未启用'
  })
  checks.push({
    name: '洛谷配置',
    status: settings.get('lg_enabled') === 'true' && !!settings.get('lg_token') ? 'ok' : 'warn',
    detail:
      settings.get('lg_enabled') === 'true'
        ? settings.get('lg_token')
          ? '已启用且已配置 Token'
          : '已启用但未配置 Token'
        : '未启用'
  })

  const failed = await ctx.pool.query<{ count: number }>(
    `SELECT count(*)::int AS count FROM submissions
     WHERE judge_detail::text LIKE '%judge_error%'
       AND submitted_at > now() - interval '24 hours'`
  )
  checks.push({
    name: '近 24h 判题错误',
    status: (failed.rows[0]?.count ?? 0) > 0 ? 'warn' : 'ok',
    detail: `${failed.rows[0]?.count ?? 0} 条`
  })

  if (ctx.json) {
    ctx.output.jsonOut({
      checks,
      summary: {
        ok: checks.filter((item) => item.status === 'ok').length,
        warn: checks.filter((item) => item.status === 'warn').length,
        fail: checks.filter((item) => item.status === 'fail').length
      }
    })
  } else {
    ctx.output.title('嗨扣迪 ITP 系统巡检')
    ctx.output.table(
      checks.map((item) => ({
        name: item.name,
        status: item.status === 'ok' ? '✔ ok' : item.status === 'warn' ? '⚠ warn' : '✖ fail',
        detail: item.detail
      })),
      [
        { key: 'name', label: '检查项' },
        { key: 'status', label: '状态' },
        { key: 'detail', label: '详情' }
      ]
    )
  }

  if (checks.some((item) => item.status === 'fail')) {
    throw new CliError('巡检发现失败项', 1)
  }
}
