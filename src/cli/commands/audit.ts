import { and, desc, eq, gte, like, type SQL } from 'drizzle-orm'

import { db } from '../../db/client.js'
import { auditLogs } from '../../db/schema.js'
import type { CliContext } from '../context.js'
import { parseSince } from '../lib/parse.js'

export interface AuditListOptions {
  user?: string
  action?: string
  since?: string
  limit?: number
}

export async function auditListCommand(
  ctx: CliContext,
  options: AuditListOptions = {}
): Promise<void> {
  const conditions: SQL[] = []
  if (options.user) conditions.push(eq(auditLogs.username, options.user))
  if (options.action) conditions.push(like(auditLogs.action, `%${options.action}%`))
  const since = parseSince(options.since)
  if (since) conditions.push(gte(auditLogs.createdAt, since))

  const rows = await db
    .select()
    .from(auditLogs)
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(desc(auditLogs.id))
    .limit(Math.min(500, Math.max(1, options.limit ?? 50)))

  const data = rows.map((row) => ({
    id: row.id,
    username: row.username,
    action: row.action,
    detail: row.detail,
    ip: row.ip,
    createdAt: row.createdAt
  }))

  if (ctx.json) {
    ctx.output.jsonOut(data)
    return
  }
  ctx.output.title('操作日志')
  ctx.output.table(data, [
    { key: 'id', label: 'ID', width: 6 },
    { key: 'createdAt', label: '时间', width: 19 },
    { key: 'username', label: '用户' },
    { key: 'action', label: '动作' },
    { key: 'detail', label: '详情' },
    { key: 'ip', label: 'IP' }
  ])
}
