import { config } from '../../config.js'
import {
  exportBackup,
  getBackupDir,
  listBackups,
  pgDumpAvailable,
  pruneBackups,
  restoreBackup,
  verifyBackup
} from '../../services/backup.js'
import type { CliContext } from '../context.js'
import { CliError } from '../lib/errors.js'
import { mutate } from '../lib/safety.js'

export interface BackupCreateOptions {
  encrypt?: boolean
  noEncrypt?: boolean
}

export async function backupCreateCommand(
  ctx: CliContext,
  options: BackupCreateOptions = {}
): Promise<void> {
  if (!(await pgDumpAvailable())) {
    throw new CliError('未找到 pg_dump，请安装 PostgreSQL 客户端或使用带 postgresql-client 的镜像', 3)
  }
  const encrypt = options.noEncrypt ? false : (options.encrypt ?? true)
  if (encrypt && !process.env.BACKUP_ENCRYPTION_KEY) {
    throw new CliError(
      '未配置 BACKUP_ENCRYPTION_KEY，无法加密备份；可先执行 openssl rand -hex 32 并写入环境变量',
      3
    )
  }

  const result = await mutate(
    ctx,
    {
      summary: `创建${encrypt ? '加密' : '明文'}全库备份`,
      details: [`目录：${getBackupDir()}`, `加密：${encrypt ? '是' : '否'}`],
      affected: 1,
      danger: !encrypt,
      confirmText: encrypt ? undefined : 'backup-no-encrypt'
    },
    async () => exportBackup({ encrypt }),
    { action: 'cli_backup_create', detail: `创建全库备份 encrypt=${encrypt}` }
  )
  if (result) {
    if (ctx.json) ctx.output.jsonOut(result)
    else ctx.output.kv({ 文件: result.name, 大小: result.size, 格式: result.format })
  }
}

export async function backupListCommand(ctx: CliContext): Promise<void> {
  const rows = await listBackups()
  const data = rows.map((row) => ({
    name: row.name,
    format: row.format,
    size: row.size,
    encrypted: row.encrypted,
    legacy: row.legacy ?? false,
    createdAt: row.createdAt
  }))
  if (ctx.json) {
    ctx.output.jsonOut(data)
    return
  }
  ctx.output.title(`备份列表（${getBackupDir()}）`)
  ctx.output.table(data, [
    { key: 'name', label: '文件' },
    { key: 'format', label: '格式' },
    { key: 'size', label: '大小' },
    { key: 'encrypted', label: '加密' },
    { key: 'createdAt', label: '创建时间', width: 19 }
  ])
}

export async function backupVerifyCommand(ctx: CliContext, name: string): Promise<void> {
  const result = await verifyBackup(name)
  if (ctx.json) {
    ctx.output.jsonOut(result)
    return
  }
  ctx.output.success(`备份可读，包含 ${result.entries} 个表数据条目`)
}

export interface BackupRestoreOptions {
  targetDb?: string
}

export async function backupRestoreCommand(
  ctx: CliContext,
  name: string,
  options: BackupRestoreOptions = {}
): Promise<void> {
  const targetUrl = options.targetDb ?? config.databaseUrl
  let databaseName = targetUrl
  try {
    databaseName = new URL(targetUrl).pathname.replace(/^\//, '') || targetUrl
  } catch {
    // 保持原始字符串作为确认文本
  }

  const result = await mutate(
    ctx,
    {
      summary: `恢复备份 ${name} 到数据库 ${databaseName}`,
      details: [`目标：${targetUrl.replace(/:\/\/([^:]+):[^@]+@/, '://$1:******@')}`],
      affected: 1,
      danger: true,
      confirmText: databaseName
    },
    async () => restoreBackup(name, targetUrl),
    { action: 'cli_backup_restore', detail: `恢复备份 ${name} 到 ${databaseName}` }
  )
  if (result && ctx.json) ctx.output.jsonOut(result)
}

export async function backupPruneCommand(ctx: CliContext, keep: number): Promise<void> {
  const current = (await listBackups()).filter((item) => !item.legacy)
  const affected = Math.max(0, current.length - Math.max(1, keep))
  const result = await mutate(
    ctx,
    { summary: `清理旧备份，保留最近 ${keep} 份`, affected, danger: true, confirmText: 'prune' },
    async () => pruneBackups(keep),
    { action: 'cli_backup_prune', detail: `保留最近 ${keep} 份备份` }
  )
  if (result && ctx.json) ctx.output.jsonOut(result)
}
