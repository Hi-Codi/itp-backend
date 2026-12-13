import { describe, expect, it } from 'vitest'

import { isSensitiveKey, maskSettings, maskValue } from '../../cli/lib/mask.js'

describe('CLI 配置脱敏', () => {
  it('识别敏感键', () => {
    expect(isSensitiveKey('ai_api_key')).toBe(true)
    expect(isSensitiveKey('lg_token')).toBe(true)
    expect(isSensitiveKey('site_name')).toBe(false)
  })

  it('敏感值不输出明文', () => {
    expect(maskValue('ai_api_key', 'sk-secret')).toBe('******')
    expect(maskValue('site_name', '嗨扣迪')).toBe('嗨扣迪')
    expect(maskValue('ai_api_key', '')).toBe('')
  })

  it('批量脱敏配置列表', () => {
    const rows = [
      { key: 'site_name', value: '嗨扣迪' },
      { key: 'lg_token', value: 'user:pass' }
    ]
    expect(maskSettings(rows)).toEqual([
      { key: 'site_name', value: '嗨扣迪' },
      { key: 'lg_token', value: '******' }
    ])
  })
})
