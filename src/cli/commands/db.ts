import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

import { migrate } from 'drizzle-orm/node-postgres/migrator'

import type { CliContext } from '../context.js'
import { mutate } from '../lib/safety.js'

const execFileAsync = promisify(execFile)
const BACKEND_DIR = fileURLToPath(new URL('../../..', import.meta.url))
const MIGRATIONS_DIR = fileURLToPath(new URL('../../../drizzle', import.meta.url))

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes}B`
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(1)}KB`
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)}MB`
  return `${(bytes / 1024 ** 3).toFixed(1)}GB`
}

export async function dbStatusCommand(ctx: CliContext): Promise<void> {
  const [migrations, size, tables] = await Promise.all([
    ctx.pool.query<{ count: number; latest: Date | null }>(
      'SELECT count(*)::int AS count, max(created_at) AS latest FROM drizzle.__drizzle_migrations'
    ),
    ctx.pool.query<{ size: string }>('SELECT pg_size_pretty(pg_database_size(current_database())) AS size'),
    ctx.pool.query<{ count: number }>(
      "SELECT count(*)::int AS count FROM information_schema.tables WHERE table_schema = 'public'"
    )
  ])

  const data = {
    migrations: migrations.rows[0]?.count ?? 0,
    latestMigrationAt: migrations.rows[0]?.latest ?? null,
    databaseSize: size.rows[0]?.size ?? '',
    publicTables: tables.rows[0]?.count ?? 0
  }

  if (ctx.json) {
    ctx.output.jsonOut(data)
    return
  }
  ctx.output.title('数据库状态')
  ctx.output.kv({
    已执行迁移: data.migrations,
    最近迁移时间: data.latestMigrationAt ?? '-',
    数据库大小: data.databaseSize,
    业务表数量: data.publicTables
  })
}

export async function dbMigrateCommand(ctx: CliContext): Promise<void> {
  await mutate(
    ctx,
    { summary: '执行 Drizzle 数据库迁移', details: [MIGRATIONS_DIR] },
    async () => migrate(ctx.db, { migrationsFolder: MIGRATIONS_DIR }),
    { action: 'cli_db_migrate', detail: '执行数据库迁移' }
  )
}

export async function dbSeedCommand(ctx: CliContext): Promise<void> {
  await mutate(
    ctx,
    { summary: '执行数据库种子脚本（默认账号与示例数据）', danger: true, confirmText: 'seed' },
    async () => {
      await execFileAsync('pnpm', ['db:seed'], {
        cwd: BACKEND_DIR,
        timeout: 10 * 60 * 1000,
        maxBuffer: 16 * 1024 * 1024
      })
    },
    { action: 'cli_db_seed', detail: '执行数据库种子' }
  )
}

export async function dbSizesCommand(ctx: CliContext): Promise<void> {
  const rows = await ctx.pool.query<{
    table: string
    rows: number
    bytes: number
  }>(
    `SELECT relname AS table, n_live_tup AS rows, pg_total_relation_size(relid) AS bytes
     FROM pg_catalog.pg_statio_user_tables
     ORDER BY bytes DESC`
  )

  const data = rows.rows.map((row) => ({
    table: row.table,
    rows: Number(row.rows),
    size: formatBytes(Number(row.bytes))
  }))

  if (ctx.json) {
    ctx.output.jsonOut(data)
    return
  }
  ctx.output.title('表大小')
  ctx.output.table(data, [
    { key: 'table', label: '表' },
    { key: 'rows', label: '行数' },
    { key: 'size', label: '占用' }
  ])
}
