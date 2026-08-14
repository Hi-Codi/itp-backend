import { eq } from 'drizzle-orm'
import { Hono } from 'hono'
import { z } from 'zod'

import { db } from '../db/client.js'
import { users } from '../db/schema.js'
import { authMiddleware, type AuthVariables } from '../middleware/auth.js'
import { hashPassword, verifyPassword } from '../utils/password.js'
import { signToken } from '../utils/token.js'

const loginSchema = z.object({
  username: z.string().min(1),
  password: z.string().min(1)
})

const updateProfileSchema = z.object({
  name: z.string().max(100).optional(),
  email: z.union([z.string().email(), z.literal('')]).optional()
})

const changePasswordSchema = z.object({
  oldPassword: z.string().min(1),
  newPassword: z.string().min(6).max(100)
})

export const authRoutes = new Hono<{ Variables: AuthVariables }>()

authRoutes.post('/login', async (c) => {
  const body = await c.req.json().catch(() => null)
  const parsed = loginSchema.safeParse(body)
  if (!parsed.success) {
    return c.json({ code: 400, message: '参数不合法' }, 400)
  }
  const { username, password } = parsed.data

  const [found] = await db.select().from(users).where(eq(users.username, username)).limit(1)
  if (!found) {
    return c.json({ code: 401, message: '用户名或密码错误' }, 401)
  }
  const ok = await verifyPassword(password, found.passwordHash)
  if (!ok) {
    return c.json({ code: 401, message: '用户名或密码错误' }, 401)
  }

  const token = await signToken({ userId: found.id, username: found.username, role: found.role })
  return c.json({
    code: 0,
    data: {
      token,
      user: { id: found.id, username: found.username, name: found.name, role: found.role }
    }
  })
})

authRoutes.get('/me', authMiddleware, async (c) => {
  const userId = c.get('userId')
  const [found] = await db.select().from(users).where(eq(users.id, userId)).limit(1)
  if (!found) {
    return c.json({ code: 401, message: '用户不存在' }, 401)
  }
  return c.json({
    code: 0,
    data: {
      id: found.id,
      username: found.username,
      name: found.name,
      email: found.email,
      role: found.role,
      classId: found.classId,
      createdAt: found.createdAt
    }
  })
})

// 修改个人资料（姓名、邮箱）
authRoutes.patch('/me', authMiddleware, async (c) => {
  const userId = c.get('userId')
  const body = await c.req.json().catch(() => null)
  const parsed = updateProfileSchema.safeParse(body)
  if (!parsed.success) {
    return c.json({ code: 400, message: '参数不合法', detail: parsed.error.flatten() }, 400)
  }
  const updateData: Record<string, unknown> = {}
  if (parsed.data.name !== undefined) updateData.name = parsed.data.name
  if (parsed.data.email !== undefined) updateData.email = parsed.data.email
  const [updated] = await db
    .update(users)
    .set(updateData)
    .where(eq(users.id, userId))
    .returning({ id: users.id, name: users.name, email: users.email })
  if (!updated) return c.json({ code: 404, message: '用户不存在' }, 404)
  return c.json({ code: 0, data: updated })
})

// 修改密码
authRoutes.post('/change-password', authMiddleware, async (c) => {
  const userId = c.get('userId')
  const body = await c.req.json().catch(() => null)
  const parsed = changePasswordSchema.safeParse(body)
  if (!parsed.success) {
    return c.json({ code: 400, message: '参数不合法' }, 400)
  }
  const [found] = await db.select().from(users).where(eq(users.id, userId)).limit(1)
  if (!found) return c.json({ code: 404, message: '用户不存在' }, 404)
  const ok = await verifyPassword(parsed.data.oldPassword, found.passwordHash)
  if (!ok) return c.json({ code: 400, message: '原密码错误' }, 400)
  const passwordHash = await hashPassword(parsed.data.newPassword)
  await db.update(users).set({ passwordHash }).where(eq(users.id, userId))
  return c.json({ code: 0, data: { id: userId } })
})
