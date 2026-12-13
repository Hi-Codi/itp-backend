import { confirm, input } from '@inquirer/prompts'

import { writeAuditLog } from '../../utils/audit.js'
import type { CliContext } from '../context.js'
import { CliError } from './errors.js'

export interface MutationPlan {
  summary: string
  details?: string[]
  affected?: number
  danger?: boolean
  confirmText?: string
}

export interface AuditInfo {
  action: string
  detail: string
}

export async function mutate<T>(
  ctx: CliContext,
  plan: MutationPlan,
  action: () => Promise<T>,
  audit?: AuditInfo
): Promise<T | null> {
  ctx.output.info(`\n计划：${plan.summary}`)
  if (plan.affected !== undefined) ctx.output.info(`影响行数：${plan.affected}`)
  for (const detail of plan.details ?? []) ctx.output.info(`  - ${detail}`)

  if (!ctx.apply) {
    ctx.output.warn('dry-run：未传 --apply，未执行任何写操作')
    return null
  }

  if (ctx.json || !process.stdin.isTTY) {
    if (!ctx.yes) {
      throw new CliError('非交互模式执行写操作需要同时传 --yes', 2)
    }
  } else if (plan.danger) {
    const expected = plan.confirmText ?? '确认执行'
    const answer = await input({ message: `危险操作，请输入「${expected}」确认：` })
    if (answer.trim() !== expected) {
      throw new CliError('确认失败，操作已取消', 1)
    }
  } else {
    const ok = await confirm({ message: '确认执行以上操作？', default: false })
    if (!ok) throw new CliError('操作已取消', 1)
  }

  const result = await action()
  if (audit) {
    await writeAuditLog(null, 'cli', audit.action, audit.detail)
  }
  ctx.output.success('执行完成')
  return result
}

export async function requireApply(ctx: CliContext, message: string): Promise<void> {
  if (!ctx.apply) {
    throw new CliError(`${message}（请追加 --apply 执行）`, 1)
  }
}
