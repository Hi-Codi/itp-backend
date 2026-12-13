import { afterEach, describe, expect, it } from 'vitest'

import { decryptBuffer, encryptBuffer } from '../../services/backup.js'

const KEY = 'a'.repeat(64)

describe('备份加密', () => {
  const original = process.env.BACKUP_ENCRYPTION_KEY

  afterEach(() => {
    if (original === undefined) delete process.env.BACKUP_ENCRYPTION_KEY
    else process.env.BACKUP_ENCRYPTION_KEY = original
  })

  it('AES-256-GCM 加密后可解密', () => {
    process.env.BACKUP_ENCRYPTION_KEY = KEY
    const payload = Buffer.from('hello hicodi backup')
    const encrypted = encryptBuffer(payload)
    expect(encrypted.length).toBeGreaterThan(payload.length)
    expect(decryptBuffer(encrypted)).toEqual(payload)
  })

  it('密钥格式不正确时拒绝', () => {
    process.env.BACKUP_ENCRYPTION_KEY = 'not-a-key'
    expect(() => encryptBuffer(Buffer.from('x'))).toThrow('BACKUP_ENCRYPTION_KEY')
  })

  it('错误密钥无法解密', () => {
    process.env.BACKUP_ENCRYPTION_KEY = KEY
    const encrypted = encryptBuffer(Buffer.from('secret'))
    process.env.BACKUP_ENCRYPTION_KEY = 'b'.repeat(64)
    expect(() => decryptBuffer(encrypted)).toThrow()
  })
})
