import { eq } from 'drizzle-orm'

import { db } from '../../db/client.js'
import { classes, problems, users } from '../../db/schema.js'
import { CliError } from './errors.js'

function numeric(value: string): number | null {
  const n = Number(value)
  return Number.isInteger(n) && n > 0 ? n : null
}

export async function resolveUser(ref: string) {
  const id = numeric(ref)
  const [user] = id
    ? await db.select().from(users).where(eq(users.id, id)).limit(1)
    : await db.select().from(users).where(eq(users.username, ref)).limit(1)
  if (!user) throw new CliError(`用户不存在：${ref}`, 2)
  return user
}

export async function resolveClass(ref: string) {
  const id = numeric(ref)
  const [cls] = id
    ? await db.select().from(classes).where(eq(classes.id, id)).limit(1)
    : await db.select().from(classes).where(eq(classes.name, ref)).limit(1)
  if (!cls) throw new CliError(`班级不存在：${ref}`, 2)
  return cls
}

export async function resolveProblem(ref: string) {
  const id = numeric(ref)
  const [problem] = id
    ? await db.select().from(problems).where(eq(problems.id, id)).limit(1)
    : await db.select().from(problems).where(eq(problems.title, ref)).limit(1)
  if (!problem) throw new CliError(`题目不存在：${ref}`, 2)
  return problem
}
