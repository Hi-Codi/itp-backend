import { db } from '../db/client.js'
import { settings } from '../db/schema.js'

// ==================== 洛谷开放平台（LGAPI）远程评测客户端 ====================

export interface LgConfig {
  enabled: boolean
  token: string // OpenApp Token，形如 "user:pass"
  baseUrl: string
}

const DEFAULT_BASE_URL = 'https://open-v1.lgapi.cn'
const UA = 'hicodi-itp/1.0'

// 读取配置（settings 表 + 环境变量兜底）
export async function getLgConfig(): Promise<LgConfig> {
  const rows = await db.select().from(settings)
  const map = new Map(rows.map((r) => [r.key, r.value]))
  return {
    enabled: (map.get('lg_enabled') ?? process.env.LG_ENABLED ?? 'false') === 'true',
    token: map.get('lg_token') ?? process.env.LG_TOKEN ?? '',
    baseUrl: map.get('lg_base_url') ?? process.env.LG_BASE_URL ?? DEFAULT_BASE_URL
  }
}

export function isLgEnabled(cfg: LgConfig): boolean {
  return cfg.enabled && !!cfg.token
}

export class LgError extends Error {
  status: number
  constructor(message: string, status = 500) {
    super(message)
    this.status = status
  }
}

// HTTP Basic 鉴权头
function basicAuth(token: string): string {
  return 'Basic ' + Buffer.from(token, 'utf8').toString('base64')
}

// 语言映射：HiCodi -> 洛谷 lang；不支持的返回 null
export function mapLgLang(lang: string): string | null {
  switch (lang) {
    case 'cpp':
      return 'cxx/17/gcc'
    case 'python':
      return 'python3/c'
    case 'java':
      return 'java/8'
    case 'go':
      return 'go'
    case 'rust':
      return 'rust'
    default:
      return null
  }
}

// 洛谷评测状态码 -> HiCodi submission status
export function mapLgStatus(lgStatus: number): string {
  switch (lgStatus) {
    case 0:
      return 'accepted'
    case 1:
      return 'wrong_answer'
    case 2:
      return 'time_limit_exceeded'
    case 3:
      return 'memory_limit_exceeded'
    case 4:
    case 5:
      return 'runtime_error'
    case 6:
      return 'compile_error'
    default:
      return 'wrong_answer'
  }
}

// 提交评测（异步），返回 requestId
export async function lgJudgeProblem(opts: {
  pid: string
  lang: string
  o2?: boolean
  code: string
  trackId: string
}): Promise<string> {
  const cfg = await getLgConfig()
  if (!isLgEnabled(cfg)) throw new LgError('洛谷远程评测未启用或未配置 Token', 501)
  const lgLang = mapLgLang(opts.lang)
  if (!lgLang) throw new LgError(`语言 ${opts.lang} 暂不支持洛谷评测`, 400)

  const res = await fetch(`${cfg.baseUrl.replace(/\/+$/, '')}/judge/problem`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'User-Agent': UA,
      Authorization: basicAuth(cfg.token)
    },
    body: JSON.stringify({
      pid: opts.pid,
      lang: lgLang,
      o2: opts.o2 ?? false,
      code: opts.code,
      trackId: opts.trackId
    })
  })
  if (res.status === 401) throw new LgError('洛谷 Token 无效或已失效', 401)
  if (res.status === 402) throw new LgError('洛谷账户余额不足', 402)
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new LgError(`洛谷评测提交失败（${res.status}）：${text.slice(0, 300)}`, res.status)
  }
  const data = await res.json()
  if (!data?.requestId) throw new LgError('洛谷未返回 requestId')
  return data.requestId as string
}

// 查询评测结果；未完成（204）返回 null
export async function lgFetchResult(requestId: string): Promise<unknown | null> {
  const cfg = await getLgConfig()
  if (!isLgEnabled(cfg)) throw new LgError('洛谷远程评测未启用', 501)
  const res = await fetch(
    `${cfg.baseUrl.replace(/\/+$/, '')}/judge/result?id=${encodeURIComponent(requestId)}`,
    {
      headers: {
        Accept: 'application/json',
        'User-Agent': UA,
        Authorization: basicAuth(cfg.token)
      }
    }
  )
  if (res.status === 204) return null
  if (res.status === 401) throw new LgError('洛谷 Token 无效', 401)
  if (!res.ok) throw new LgError(`洛谷结果查询失败（${res.status}）`, res.status)
  return res.json()
}
