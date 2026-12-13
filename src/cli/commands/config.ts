import { password } from '@inquirer/prompts'
import { eq } from 'drizzle-orm'

import { db } from '../../db/client.js'
import { settings } from '../../db/schema.js'
import type { CliContext } from '../context.js'
import { isSensitiveKey, maskValue } from '../lib/mask.js'
import { mutate } from '../lib/safety.js'

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = []
  for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk))
  return Buffer.concat(chunks).toString('utf8').trim()
}

async function resolveConfigValue(key: string, value?: string, stdin?: boolean): Promise<string> {
  if (value !== undefined) return value
  if (stdin) return readStdin()
  if (isSensitiveKey(key)) {
    if (!process.stdin.isTTY) {
      throw new Error(`非交互模式请通过 --stdin 提供 ${key}`)
    }
    return password({ message: `请输入 ${key}：` })
  }
  throw new Error(`缺少配置值：${key}`)
}

export async function configListCommand(ctx: CliContext): Promise<void> {
  const rows = await db.select().from(settings).orderBy(settings.key)
  const data = rows.map((row) => ({ key: row.key, value: maskValue(row.key, row.value) }))
  if (ctx.json) {
    ctx.output.jsonOut(data)
    return
  }
  ctx.output.title('系统配置')
  ctx.output.table(data, [
    { key: 'key', label: '键' },
    { key: 'value', label: '值' }
  ])
}

export async function configGetCommand(ctx: CliContext, key: string): Promise<void> {
  const [row] = await db.select().from(settings).where(eq(settings.key, key)).limit(1)
  const data = row ? { key: row.key, value: maskValue(row.key, row.value) } : null
  if (ctx.json) {
    ctx.output.jsonOut(data)
    return
  }
  if (!data) {
    ctx.output.warn(`配置不存在：${key}`)
    return
  }
  ctx.output.kv(data)
}

export async function configSetCommand(
  ctx: CliContext,
  key: string,
  value?: string,
  options: { stdin?: boolean } = {}
): Promise<void> {
  if (isSensitiveKey(key) && value !== undefined) {
    throw new Error(`敏感配置 ${key} 请使用 --stdin 或交互输入，避免写入命令历史`)
  }
  const resolved = await resolveConfigValue(key, value, options.stdin)
  if (!resolved) throw new Error(`配置值不能为空：${key}`)
  await mutate(
    ctx,
    {
      summary: `写入配置 ${key}`,
      details: [`值：${maskValue(key, resolved)}`],
      danger: isSensitiveKey(key),
      confirmText: key
    },
    async () => {
      await db
        .insert(settings)
        .values({ key, value: resolved })
        .onConflictDoUpdate({ target: settings.key, set: { value: resolved } })
    },
    { action: 'cli_config_set', detail: `写入配置 ${key}` }
  )
}

export async function configUnsetCommand(ctx: CliContext, key: string): Promise<void> {
  await mutate(
    ctx,
    { summary: `删除配置 ${key}`, danger: true, confirmText: key },
    async () => {
      await db.delete(settings).where(eq(settings.key, key))
    },
    { action: 'cli_config_unset', detail: `删除配置 ${key}` }
  )
}

export async function configAiStatusCommand(ctx: CliContext): Promise<void> {
  const all = await db.select().from(settings)
  const map = new Map(all.map((row) => [row.key, row.value]))
  const data = {
    enabled: map.get('ai_enabled') === 'true',
    baseUrl: map.get('ai_base_url') ?? '',
    model: map.get('ai_model') ?? '',
    apiKeySet: !!map.get('ai_api_key')
  }
  if (ctx.json) {
    ctx.output.jsonOut(data)
    return
  }
  ctx.output.title('AI 配置状态')
  ctx.output.kv(data)
}

export async function configLgStatusCommand(ctx: CliContext): Promise<void> {
  const all = await db.select().from(settings)
  const map = new Map(all.map((row) => [row.key, row.value]))
  const data = {
    enabled: map.get('lg_enabled') === 'true',
    baseUrl: map.get('lg_base_url') ?? '',
    tokenSet: !!map.get('lg_token')
  }
  if (ctx.json) {
    ctx.output.jsonOut(data)
    return
  }
  ctx.output.title('洛谷配置状态')
  ctx.output.kv(data)
}
