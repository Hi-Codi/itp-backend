export const SENSITIVE_KEYS = new Set(['ai_api_key', 'lg_token'])

export function isSensitiveKey(key: string): boolean {
  return SENSITIVE_KEYS.has(key)
}

export function maskValue(key: string, value: string | null | undefined): string {
  if (!value) return ''
  return isSensitiveKey(key) ? '******' : value
}

export function maskSettings<T extends { key: string; value: string }>(rows: T[]): T[] {
  return rows.map((row) =>
    isSensitiveKey(row.key) ? { ...row, value: maskValue(row.key, row.value) } : row
  )
}
