import { mkdir, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { db } from '../db/client.js'
import {
  assignments,
  classes,
  contests,
  courses,
  problems,
  submissions,
  users
} from '../db/schema.js'

// 备份目录：backend/backups
const BACKUP_DIR = join(fileURLToPath(new URL('../..', import.meta.url)), 'backups')
const KEEP = 7 // 最多保留最近 7 份

export async function exportBackup() {
  const [usersAll, problemsAll, subsAll, assignmentsAll, contestsAll, coursesAll, classesAll] =
    await Promise.all([
      db.select().from(users),
      db.select().from(problems),
      db.select().from(submissions),
      db.select().from(assignments),
      db.select().from(contests),
      db.select().from(courses),
      db.select().from(classes)
    ])
  await mkdir(BACKUP_DIR, { recursive: true })
  const name = `backup-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.json`
  const file = join(BACKUP_DIR, name)
  await writeFile(
    file,
    JSON.stringify(
      {
        exportedAt: new Date().toISOString(),
        users: usersAll,
        problems: problemsAll,
        submissions: subsAll,
        assignments: assignmentsAll,
        contests: contestsAll,
        courses: coursesAll,
        classes: classesAll
      },
      null,
      2
    )
  )
  await cleanupOld(KEEP)
  return { name, size: (await stat(file)).size, createdAt: new Date().toISOString() }
}

export async function listBackups() {
  await mkdir(BACKUP_DIR, { recursive: true })
  const files = (await readdir(BACKUP_DIR)).filter((f) => f.endsWith('.json'))
  const items = await Promise.all(
    files.map(async (f) => {
      const s = await stat(join(BACKUP_DIR, f))
      return { name: f, size: s.size, createdAt: s.mtime.toISOString() }
    })
  )
  return items.sort((a, b) => b.name.localeCompare(a.name))
}

async function cleanupOld(keep: number) {
  const files = (await readdir(BACKUP_DIR)).filter((f) => f.endsWith('.json')).sort()
  const excess = files.length - keep
  for (let i = 0; i < excess; i++) {
    await rm(join(BACKUP_DIR, files[i]), { force: true })
  }
}

// 定时备份：每小时检查一次，距上次备份 >= 24 小时则执行
export function scheduleBackup() {
  setInterval(async () => {
    try {
      const list = await listBackups()
      const last = list[0]
      const due = !last || Date.now() - new Date(last.createdAt).getTime() >= 24 * 3600 * 1000
      if (due) await exportBackup()
    } catch {
      // 备份失败不影响主服务
    }
  }, 60 * 60 * 1000)
}
