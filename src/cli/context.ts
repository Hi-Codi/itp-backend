import { config as loadEnv } from 'dotenv'
import { resolve } from 'node:path'

import { CliError } from './lib/errors.js'
import { Output } from './lib/output.js'

export interface CliFlags {
  json?: boolean
  apply?: boolean
  yes?: boolean
  verbose?: boolean
  envFile?: string
  databaseUrl?: string
}

type Db = typeof import('../db/client.js').db
type Pool = typeof import('../db/client.js').pool

export interface CliContext {
  db: Db
  pool: Pool
  output: Output
  json: boolean
  apply: boolean
  yes: boolean
  verbose: boolean
  close: () => Promise<void>
}

export async function createContext(flags: CliFlags): Promise<CliContext> {
  if (flags.envFile) {
    loadEnv({ path: resolve(flags.envFile), override: true })
  }
  if (flags.databaseUrl) {
    process.env.DATABASE_URL = flags.databaseUrl
  }

  let client: typeof import('../db/client.js')
  try {
    client = await import('../db/client.js')
  } catch (error) {
    throw new CliError(`无法加载数据库客户端：${(error as Error).message}`, 3)
  }

  return {
    db: client.db,
    pool: client.pool,
    output: new Output(Boolean(flags.json), Boolean(flags.verbose)),
    json: Boolean(flags.json),
    apply: Boolean(flags.apply),
    yes: Boolean(flags.yes),
    verbose: Boolean(flags.verbose),
    close: async () => {
      await client.pool.end()
    }
  }
}
