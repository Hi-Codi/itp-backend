import { password } from '@inquirer/prompts'
import { and, count, desc, eq, like, or, type SQL } from 'drizzle-orm'

import { db } from '../../db/client.js'
import {
  auditLogs,
  classMembers,
  classes,
  submissions,
  users
} from '../../db/schema.js'
import { hashPassword } from '../../utils/password.js'
import type { CliContext } from '../context.js'
import { CliError } from '../lib/errors.js'
import { mutate } from '../lib/safety.js'
import { resolveClass, resolveUser } from '../lib/resolve.js'
import type { UserRole } from '../lib/parse.js'

export interface UsersListOptions {
  role?: string
  keyword?: string
  classId?: number
  limit?: number
}

export async function usersListCommand(ctx: CliContext, options: UsersListOptions = {}): Promise<void> {
  const conditions: SQL[] = []
  if (options.role) conditions.push(eq(users.role, options.role))
  if (options.keyword) {
    conditions.push(
      or(like(users.username, `%${options.keyword}%`), like(users.name, `%${options.keyword}%`)) as SQL
    )
  }
  if (options.classId) conditions.push(eq(users.classId, options.classId))

  const rows = await db
    .select({
      id: users.id,
      username: users.username,
      name: users.name,
      role: users.role,
      email: users.email,
      classId: users.classId,
      className: classes.name,
      createdAt: users.createdAt
    })
    .from(users)
    .leftJoin(classes, eq(classes.id, users.classId))
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(desc(users.id))
    .limit(Math.min(500, Math.max(1, options.limit ?? 50)))

  if (ctx.json) {
    ctx.output.jsonOut(rows)
    return
  }
  ctx.output.title('用户列表')
  ctx.output.table(rows, [
    { key: 'id', label: 'ID', width: 6 },
    { key: 'username', label: '用户名' },
    { key: 'name', label: '姓名' },
    { key: 'role', label: '角色' },
    { key: 'className', label: '班级' },
    { key: 'email', label: '邮箱' },
    { key: 'createdAt', label: '创建时间', width: 19 }
  ])
}

export async function usersShowCommand(ctx: CliContext, ref: string): Promise<void> {
  const user = await resolveUser(ref)
  const [classRow] = user.classId
    ? await db.select({ name: classes.name }).from(classes).where(eq(classes.id, user.classId)).limit(1)
    : []
  const [submissionCount, acceptedCount, recentAudit] = await Promise.all([
    db.select({ value: count() }).from(submissions).where(eq(submissions.userId, user.id)),
    db
      .select({ value: count() })
      .from(submissions)
      .where(and(eq(submissions.userId, user.id), eq(submissions.status, 'accepted'))),
    db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.userId, user.id))
      .orderBy(desc(auditLogs.id))
      .limit(5)
  ])

  const data = {
    id: user.id,
    username: user.username,
    name: user.name,
    role: user.role,
    email: user.email,
    classId: user.classId,
    className: classRow?.name ?? '',
    createdAt: user.createdAt,
    submissions: submissionCount[0]?.value ?? 0,
    accepted: acceptedCount[0]?.value ?? 0,
    recentAudit: recentAudit.map((row) => ({
      action: row.action,
      detail: row.detail,
      createdAt: row.createdAt
    }))
  }

  if (ctx.json) {
    ctx.output.jsonOut(data)
    return
  }
  ctx.output.title(`用户 #${user.id} ${user.username}`)
  ctx.output.kv(data)
}

export interface UsersCreateOptions {
  username: string
  password?: string
  role: UserRole
  name?: string
  email?: string
  classId?: number | null
}

export async function usersCreateCommand(
  ctx: CliContext,
  options: UsersCreateOptions
): Promise<void> {
  const [existing] = await db.select().from(users).where(eq(users.username, options.username)).limit(1)
  if (existing) throw new CliError(`用户名已存在：${options.username}`, 2)

  if (options.classId && options.role !== 'student') {
    throw new CliError('只有学生可以分配班级', 2)
  }
  if (options.classId) await resolveClass(String(options.classId))
  if (!options.password && !process.stdin.isTTY) {
    throw new CliError('非交互模式请通过 --password 提供密码', 2)
  }
  const plainPassword =
    options.password ?? (await password({ message: `为新用户 ${options.username} 设置密码：` }))
  if (!plainPassword || plainPassword.length < 6) {
    throw new CliError('密码至少 6 位', 2)
  }
  const passwordHash = await hashPassword(plainPassword)

  const result = await mutate(
    ctx,
    {
      summary: `创建用户 ${options.username}（${options.role}）`,
      details: [
        `姓名：${options.name ?? options.username}`,
        `班级：${options.classId ?? '未分配'}`,
        `密码：${'*'.repeat(6)}`
      ],
      affected: 1
    },
    async () => {
      const [created] = await db
        .insert(users)
        .values({
          username: options.username,
          passwordHash,
          role: options.role,
          name: options.name ?? options.username,
          email: options.email ?? '',
          classId: options.classId ?? null
        })
        .returning()
      if (options.classId && created) {
        await db
          .insert(classMembers)
          .values({ classId: options.classId, studentId: created.id })
          .onConflictDoNothing()
      }
      return created
    },
    { action: 'cli_users_create', detail: `创建用户 ${options.username}` }
  )

  if (result) {
    if (ctx.json) ctx.output.jsonOut(result)
    else ctx.output.kv({ id: result.id, username: result.username, role: result.role })
  }
}

export async function usersResetPasswordCommand(
  ctx: CliContext,
  ref: string,
  newPassword?: string
): Promise<void> {
  const user = await resolveUser(ref)
  if (!newPassword && !process.stdin.isTTY) {
    throw new CliError('非交互模式请通过 --password 提供新密码', 2)
  }
  const plain = newPassword ?? (await password({ message: `为 ${user.username} 设置新密码：` }))
  if (!plain || plain.length < 6) throw new CliError('密码至少 6 位', 2)
  const passwordHash = await hashPassword(plain)

  const result = await mutate(
    ctx,
    {
      summary: `重置用户 ${user.username} 的密码`,
      details: [`用户 ID：${user.id}`, `密码：${'*'.repeat(6)}`],
      affected: 1,
      danger: true,
      confirmText: user.username
    },
    async () => {
      await db.update(users).set({ passwordHash }).where(eq(users.id, user.id))
      return { id: user.id, username: user.username }
    },
    { action: 'cli_users_reset_password', detail: `重置用户 ${user.username} 密码` }
  )

  if (result && ctx.json) ctx.output.jsonOut(result)
}

export async function usersSetRoleCommand(
  ctx: CliContext,
  ref: string,
  role: UserRole
): Promise<void> {
  const user = await resolveUser(ref)
  if (user.role === 'admin' && role !== 'admin') {
    const admins = await db.select({ value: count() }).from(users).where(eq(users.role, 'admin'))
    if ((admins[0]?.value ?? 0) <= 1) {
      throw new CliError('不能降级最后一个管理员', 2)
    }
  }
  const result = await mutate(
    ctx,
    {
      summary: `修改用户 ${user.username} 的角色`,
      details: [`${user.role} -> ${role}`],
      affected: 1,
      danger: true,
      confirmText: user.username
    },
    async () => {
      await db.update(users).set({ role }).where(eq(users.id, user.id))
      return { id: user.id, username: user.username, role }
    },
    { action: 'cli_users_set_role', detail: `用户 ${user.username} 角色改为 ${role}` }
  )
  if (result && ctx.json) ctx.output.jsonOut(result)
}

export async function usersSetClassCommand(
  ctx: CliContext,
  ref: string,
  classRef: string
): Promise<void> {
  const user = await resolveUser(ref)
  if (user.role !== 'student') throw new CliError('只有学生可以设置班级', 2)
  const targetClass = classRef === 'none' ? null : await resolveClass(classRef)

  const result = await mutate(
    ctx,
    {
      summary: `设置用户 ${user.username} 的班级`,
      details: [`${user.classId ?? '未分配'} -> ${targetClass?.name ?? '未分配'}`],
      affected: 1,
      danger: true,
      confirmText: user.username
    },
    async () => {
      await db.transaction(async (tx) => {
        await tx.update(users).set({ classId: targetClass?.id ?? null }).where(eq(users.id, user.id))
        await tx.delete(classMembers).where(eq(classMembers.studentId, user.id))
        if (targetClass) {
          await tx.insert(classMembers).values({ classId: targetClass.id, studentId: user.id })
        }
      })
      return { id: user.id, username: user.username, classId: targetClass?.id ?? null }
    },
    { action: 'cli_users_set_class', detail: `用户 ${user.username} 班级改为 ${targetClass?.name ?? '无'}` }
  )
  if (result && ctx.json) ctx.output.jsonOut(result)
}

export async function usersDeleteCommand(ctx: CliContext, ref: string): Promise<void> {
  const user = await resolveUser(ref)
  if (user.role === 'admin') {
    const admins = await db.select({ value: count() }).from(users).where(eq(users.role, 'admin'))
    if ((admins[0]?.value ?? 0) <= 1) {
      throw new CliError('不能删除最后一个管理员', 2)
    }
  }
  const [submissionsCount, auditCount, memberCount] = await Promise.all([
    db.select({ value: count() }).from(submissions).where(eq(submissions.userId, user.id)),
    db.select({ value: count() }).from(auditLogs).where(eq(auditLogs.userId, user.id)),
    db.select({ value: count() }).from(classMembers).where(eq(classMembers.studentId, user.id))
  ])

  const result = await mutate(
    ctx,
    {
      summary: `删除用户 ${user.username}（${user.role}）`,
      details: [
        `提交记录：${submissionsCount[0]?.value ?? 0}`,
        `审计日志：${auditCount[0]?.value ?? 0}`,
        `班级关系：${memberCount[0]?.value ?? 0}`
      ],
      affected: 1,
      danger: true,
      confirmText: user.username
    },
    async () => {
      await db.delete(users).where(eq(users.id, user.id))
      return { id: user.id, username: user.username }
    },
    { action: 'cli_users_delete', detail: `删除用户 ${user.username}` }
  )
  if (result && ctx.json) ctx.output.jsonOut(result)
}
