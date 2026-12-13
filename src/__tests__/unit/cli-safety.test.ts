import { describe, expect, it, vi } from 'vitest'

import type { CliContext } from '../../cli/context.js'
import { mutate } from '../../cli/lib/safety.js'
import { Output } from '../../cli/lib/output.js'

vi.mock('../../utils/audit.js', () => ({
  writeAuditLog: vi.fn(async () => undefined)
}))

function context(overrides: Partial<CliContext> = {}): CliContext {
  return {
    db: {} as CliContext['db'],
    pool: {} as CliContext['pool'],
    output: new Output(true, false),
    json: true,
    apply: false,
    yes: false,
    verbose: false,
    close: async () => undefined,
    ...overrides
  }
}

describe('CLI dry-run 安全模型', () => {
  it('默认 dry-run 不执行 action', async () => {
    const action = vi.fn(async () => 'ok')
    const result = await mutate(context(), { summary: '测试' }, action)
    expect(result).toBeNull()
    expect(action).not.toHaveBeenCalled()
  })

  it('--apply 非交互模式缺少 --yes 时拒绝执行', async () => {
    const action = vi.fn(async () => 'ok')
    await expect(
      mutate(context({ apply: true, json: true, yes: false }), { summary: '测试' }, action)
    ).rejects.toThrow('--yes')
    expect(action).not.toHaveBeenCalled()
  })

  it('--apply --yes 执行 action', async () => {
    const action = vi.fn(async () => 'ok')
    const result = await mutate(context({ apply: true, json: true, yes: true }), { summary: '测试' }, action)
    expect(result).toBe('ok')
    expect(action).toHaveBeenCalledOnce()
  })
})
