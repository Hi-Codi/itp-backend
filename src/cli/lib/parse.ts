import { CliError } from './errors.js'

export type UserRole = 'student' | 'teacher' | 'admin'

export function parseId(value: string, label = 'ID'): number {
  const id = Number(value)
  if (!Number.isInteger(id) || id <= 0) {
    throw new CliError(`${label} 必须是正整数：${value}`, 2)
  }
  return id
}

export function parseIntList(value: string | undefined, label = 'ID 列表'): number[] {
  if (!value) return []
  return value
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)
    .map((item) => parseId(item, label))
}

export function parseRole(value: string): UserRole {
  if (value === 'student' || value === 'teacher' || value === 'admin') return value
  throw new CliError(`角色必须是 student、teacher 或 admin：${value}`, 2)
}

export function parseDuration(value: string): number {
  const match = /^(\d+)\s*(ms|s|m|h|d)?$/i.exec(value.trim())
  if (!match) throw new CliError(`时间格式不正确：${value}（示例：30s、10m、2h、1d）`, 2)
  const amount = Number(match[1])
  const unit = (match[2] ?? 'ms').toLowerCase()
  const factor: Record<string, number> = {
    ms: 1,
    s: 1000,
    m: 60_000,
    h: 3_600_000,
    d: 86_400_000
  }
  return amount * (factor[unit] ?? 1)
}

export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '-'
  if (ms < 1000) return `${Math.round(ms)}ms`
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`
  if (ms < 3_600_000) return `${Math.floor(ms / 60_000)}m${Math.round((ms % 60_000) / 1000)}s`
  if (ms < 86_400_000) return `${Math.floor(ms / 3_600_000)}h${Math.round((ms % 3_600_000) / 60_000)}m`
  return `${Math.floor(ms / 86_400_000)}d${Math.round((ms % 86_400_000) / 3_600_000)}h`
}

export function formatTime(value: Date | string | null | undefined): string {
  if (!value) return '-'
  return new Date(value).toISOString().slice(0, 19).replace('T', ' ')
}

export function parseSince(value: string | undefined): Date | null {
  if (!value) return null
  if (/^\d{4}-\d{2}-\d{2}/.test(value)) return new Date(value)
  return new Date(Date.now() - parseDuration(value))
}
