#!/usr/bin/env node
import { config as loadEnv } from 'dotenv'
import { resolve } from 'node:path'

function argValue(name: string): string | undefined {
  const index = process.argv.indexOf(name)
  return index >= 0 ? process.argv[index + 1] : undefined
}

// 必须在加载任何命令模块之前处理环境参数，避免 config.ts 提前读取默认 DATABASE_URL
const envFile = argValue('--env-file')
if (envFile) loadEnv({ path: resolve(envFile), override: true })

const databaseUrl = argValue('--database-url')
if (databaseUrl) process.env.DATABASE_URL = databaseUrl

await import('./main.js')
