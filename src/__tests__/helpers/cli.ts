import type { CliContext, CliFlags } from '../../cli/context.js'
import { createContext } from '../../cli/context.js'

export async function cliContext(flags: Partial<CliFlags> = {}): Promise<CliContext> {
  const ctx = await createContext({
    json: true,
    apply: false,
    yes: false,
    ...flags
  })
  return {
    ...ctx,
    close: async () => {
      // 测试中复用全局连接池，由 setup.ts 统一关闭
    }
  }
}
