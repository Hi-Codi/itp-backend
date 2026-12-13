import { describe, expect, it } from 'vitest'

import {
  formatDuration,
  parseDuration,
  parseId,
  parseIntList,
  parseRole
} from '../../cli/lib/parse.js'

describe('CLI 参数解析', () => {
  it('解析正整数 ID', () => {
    expect(parseId('12')).toBe(12)
    expect(() => parseId('0')).toThrow()
    expect(() => parseId('abc')).toThrow()
  })

  it('解析 ID 列表', () => {
    expect(parseIntList('1,2, 3')).toEqual([1, 2, 3])
    expect(parseIntList('')).toEqual([])
  })

  it('解析角色', () => {
    expect(parseRole('teacher')).toBe('teacher')
    expect(() => parseRole('root')).toThrow()
  })

  it('解析时长', () => {
    expect(parseDuration('30s')).toBe(30_000)
    expect(parseDuration('10m')).toBe(600_000)
    expect(parseDuration('2h')).toBe(7_200_000)
    expect(parseDuration('1d')).toBe(86_400_000)
  })

  it('格式化时长', () => {
    expect(formatDuration(500)).toBe('500ms')
    expect(formatDuration(1500)).toBe('1.5s')
    expect(formatDuration(65_000)).toBe('1m5s')
  })
})
