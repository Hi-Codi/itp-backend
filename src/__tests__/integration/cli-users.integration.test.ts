import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'

import { db } from '../../db/client.js'
import { classMembers, users } from '../../db/schema.js'
import {
  usersCreateCommand,
  usersResetPasswordCommand,
  usersSetClassCommand,
  usersSetRoleCommand
} from '../../cli/commands/users.js'
import { createClass, createUser } from '../helpers/factory.js'
import { cliContext } from '../helpers/cli.js'

describe('CLI 用户命令', () => {
  it('默认 dry-run 不创建用户', async () => {
    const ctx = await cliContext({ apply: false, yes: true })
    await usersCreateCommand(ctx, {
      username: 'cli_dry_run',
      password: 'secret123',
      role: 'student'
    })
    const rows = await db.select().from(users).where(eq(users.username, 'cli_dry_run'))
    expect(rows).toHaveLength(0)
  })

  it('--apply --yes 创建用户、改角色、入班与重置密码', async () => {
    const ctx = await cliContext({ apply: true, yes: true })
    const teacher = await createUser({ username: 'cli_teacher', role: 'teacher' })
    const cls = await createClass({ name: 'CLI 测试班', teacherId: teacher.id })

    await usersCreateCommand(ctx, {
      username: 'cli_student',
      password: 'secret123',
      role: 'student',
      name: 'CLI 学生'
    })
    const [created] = await db.select().from(users).where(eq(users.username, 'cli_student'))
    expect(created?.role).toBe('student')

    await usersSetClassCommand(ctx, 'cli_student', String(cls.id))
    const [classChanged] = await db.select().from(users).where(eq(users.id, created!.id))
    expect(classChanged?.classId).toBe(cls.id)
    const members = await db
      .select()
      .from(classMembers)
      .where(eq(classMembers.studentId, created!.id))
    expect(members).toHaveLength(1)

    await usersSetRoleCommand(ctx, 'cli_student', 'teacher')
    const [roleChanged] = await db.select().from(users).where(eq(users.id, created!.id))
    expect(roleChanged?.role).toBe('teacher')

    await usersResetPasswordCommand(ctx, 'cli_student', 'newsecret123')
    const [afterReset] = await db.select().from(users).where(eq(users.id, created!.id))
    expect(afterReset?.passwordHash).not.toBe(created?.passwordHash)
  })
})
