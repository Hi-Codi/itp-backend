import { db } from '../db/client.js'
import { auditLogs } from '../db/schema.js'

/** 写入操作日志（审计），失败不影响主流程 */
export async function writeAuditLog(
  userId: number | null,
  username: string,
  action: string,
  detail: string,
  ip = ''
): Promise<void> {
  try {
    await db
      .insert(auditLogs)
      .values({ userId, username, action, detail, ip })
  } catch {
    // 日志写入失败可忽略
  }
}
