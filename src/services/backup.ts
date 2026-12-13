import { execFile } from 'node:child_process'
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import { mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

import { config } from '../config.js'

const execFileAsync = promisify(execFile)

const DEFAULT_BACKUP_DIR = join(fileURLToPath(new URL('../..', import.meta.url)), 'backups')
export const BACKUP_DIR = process.env.BACKUP_DIR
  ? resolve(process.env.BACKUP_DIR)
  : DEFAULT_BACKUP_DIR
export const BACKUP_KEEP = Number(process.env.BACKUP_KEEP ?? 7)

export interface BackupManifest {
  name: string
  format: 'pg_dump-custom' | 'pg_dump-custom+aes-256-gcm' | 'legacy-json'
  version: number
  size: number
  sha256: string
  createdAt: string
  encrypted: boolean
  legacy?: boolean
}

export function getBackupDir(): string {
  return BACKUP_DIR
}

function timestampName(): string {
  return `backup-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}`
}

function encryptionKey(): Buffer {
  const value = process.env.BACKUP_ENCRYPTION_KEY ?? ''
  if (!/^[0-9a-fA-F]{64}$/.test(value)) {
    throw new Error('BACKUP_ENCRYPTION_KEY 必须是 64 位十六进制字符串，可用 `openssl rand -hex 32` 生成')
  }
  return Buffer.from(value, 'hex')
}

export function encryptBuffer(buffer: Buffer): Buffer {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', encryptionKey(), iv)
  const encrypted = Buffer.concat([cipher.update(buffer), cipher.final()])
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted])
}

export function decryptBuffer(payload: Buffer): Buffer {
  if (payload.length < 29) throw new Error('备份文件格式不正确')
  const iv = payload.subarray(0, 12)
  const tag = payload.subarray(12, 28)
  const encrypted = payload.subarray(28)
  const decipher = createDecipheriv('aes-256-gcm', encryptionKey(), iv)
  decipher.setAuthTag(tag)
  return Buffer.concat([decipher.update(encrypted), decipher.final()])
}

async function fileSize(file: string): Promise<number> {
  try {
    return (await stat(file)).size
  } catch {
    return 0
  }
}

export async function pgDumpAvailable(): Promise<boolean> {
  try {
    await execFileAsync('pg_dump', ['--version'], { timeout: 10_000 })
    return true
  } catch {
    return false
  }
}

export async function exportBackup(options: { encrypt?: boolean } = {}): Promise<BackupManifest> {
  const encrypt = options.encrypt ?? Boolean(process.env.BACKUP_ENCRYPTION_KEY)
  if (encrypt) encryptionKey()

  await mkdir(BACKUP_DIR, { recursive: true })
  const name = timestampName()
  const dumpFile = join(BACKUP_DIR, `${name}.dump`)
  const encFile = join(BACKUP_DIR, `${name}.dump.enc`)

  try {
    await execFileAsync(
      'pg_dump',
      ['--format=custom', '--no-owner', '--no-acl', '--file', dumpFile, config.databaseUrl],
      { timeout: 10 * 60 * 1000, maxBuffer: 1024 * 1024 }
    )

    const dump = await readFile(dumpFile)
    const sha256 = createHash('sha256').update(dump).digest('hex')
    let size = dump.length
    let format: BackupManifest['format'] = 'pg_dump-custom'

    if (encrypt) {
      const encrypted = encryptBuffer(dump)
      await writeFile(encFile, encrypted)
      await rm(dumpFile, { force: true })
      size = encrypted.length
      format = 'pg_dump-custom+aes-256-gcm'
    }

    const manifest: BackupManifest = {
      name,
      format,
      version: 1,
      size,
      sha256,
      createdAt: new Date().toISOString(),
      encrypted: encrypt
    }
    await writeFile(join(BACKUP_DIR, `${name}.json`), JSON.stringify(manifest, null, 2))
    await pruneBackups(BACKUP_KEEP)
    return manifest
  } catch (error) {
    await rm(dumpFile, { force: true }).catch(() => {})
    await rm(encFile, { force: true }).catch(() => {})
    throw error
  }
}

export async function listBackups(): Promise<BackupManifest[]> {
  await mkdir(BACKUP_DIR, { recursive: true })
  const files = (await readdir(BACKUP_DIR)).filter((f) => f.endsWith('.json'))
  const items: BackupManifest[] = []

  for (const file of files) {
    const fullPath = join(BACKUP_DIR, file)
    try {
      const parsed = JSON.parse(await readFile(fullPath, 'utf8')) as Partial<BackupManifest> & {
        users?: unknown
        exportedAt?: string
      }
      if (parsed.format && parsed.name) {
        items.push({
          name: parsed.name,
          format: parsed.format,
          version: parsed.version ?? 1,
          size: parsed.size ?? (await fileSize(fullPath)),
          sha256: parsed.sha256 ?? '',
          createdAt: parsed.createdAt ?? new Date().toISOString(),
          encrypted: parsed.encrypted ?? parsed.format.includes('aes'),
          legacy: false
        })
      } else if (parsed.exportedAt || parsed.users) {
        // 旧版 JSON 备份：仅展示，不允许通过新 restore 命令恢复
        items.push({
          name: file.replace(/\.json$/, ''),
          format: 'legacy-json',
          version: 0,
          size: await fileSize(fullPath),
          sha256: '',
          createdAt: parsed.exportedAt ?? new Date().toISOString(),
          encrypted: false,
          legacy: true
        })
      }
    } catch {
      // 跳过无法解析的清单
    }
  }

  return items.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}

async function manifestOf(nameOrFile: string): Promise<BackupManifest> {
  const normalized = nameOrFile.replace(/\.(json|dump|dump\.enc)$/, '')
  const backups = await listBackups()
  const found = backups.find((b) => b.name === normalized || b.name === nameOrFile)
  if (!found) throw new Error(`未找到备份：${nameOrFile}`)
  if (found.legacy) throw new Error('旧版 JSON 备份不支持自动恢复，请使用手工导入')
  return found
}

async function materializeDump(manifest: BackupManifest): Promise<{ file: string; cleanup: () => Promise<void> }> {
  const base = join(BACKUP_DIR, manifest.name)
  if (manifest.encrypted) {
    const encFile = `${base}.dump.enc`
    const payload = await readFile(encFile)
    const tempFile = join(BACKUP_DIR, `${manifest.name}.restore.tmp.dump`)
    await writeFile(tempFile, decryptBuffer(payload))
    return { file: tempFile, cleanup: () => rm(tempFile, { force: true }) }
  }
  return { file: `${base}.dump`, cleanup: async () => {} }
}

export async function verifyBackup(nameOrFile: string): Promise<{ ok: boolean; entries: number }> {
  const manifest = await manifestOf(nameOrFile)
  const materialized = await materializeDump(manifest)
  try {
    const { stdout } = await execFileAsync('pg_restore', ['--list', materialized.file], {
      timeout: 60_000,
      maxBuffer: 16 * 1024 * 1024
    })
    const entries = stdout.split('\n').filter((line) => line.includes('TABLE DATA')).length
    return { ok: true, entries }
  } finally {
    await materialized.cleanup()
  }
}

export async function restoreBackup(nameOrFile: string, targetUrl: string): Promise<{ name: string }> {
  const manifest = await manifestOf(nameOrFile)
  const materialized = await materializeDump(manifest)
  try {
    await execFileAsync(
      'pg_restore',
      [
        '--clean',
        '--if-exists',
        '--no-owner',
        '--no-acl',
        '--dbname',
        targetUrl,
        materialized.file
      ],
      { timeout: 30 * 60 * 1000, maxBuffer: 1024 * 1024 }
    )
    return { name: manifest.name }
  } finally {
    await materialized.cleanup()
  }
}

export async function pruneBackups(keep: number): Promise<{ removed: number }> {
  const backups = (await listBackups()).filter((b) => !b.legacy)
  const keepCount = Math.max(1, keep)
  const excess = backups.slice(keepCount)
  for (const item of excess) {
    await rm(join(BACKUP_DIR, `${item.name}.json`), { force: true })
    await rm(join(BACKUP_DIR, `${item.name}.dump`), { force: true })
    await rm(join(BACKUP_DIR, `${item.name}.dump.enc`), { force: true })
  }
  return { removed: excess.length }
}

// 定时备份：每小时检查一次，距上次备份 >= 24 小时则执行
export function scheduleBackup() {
  setInterval(async () => {
    try {
      if (!process.env.BACKUP_ENCRYPTION_KEY) {
        console.warn('[backup] 未配置 BACKUP_ENCRYPTION_KEY，跳过定时备份')
        return
      }
      const list = await listBackups()
      const last = list.find((item) => !item.legacy)
      const due = !last || Date.now() - new Date(last.createdAt).getTime() >= 24 * 3600 * 1000
      if (due) await exportBackup({ encrypt: true })
    } catch (error) {
      console.error('[backup] 定时备份失败:', error)
    }
  }, 60 * 60 * 1000)
}
