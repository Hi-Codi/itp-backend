import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'

import { app } from '../../app.js'
import { db } from '../../db/client.js'
import { users } from '../../db/schema.js'
import { signToken } from '../../utils/token.js'
import { createUser } from '../helpers/factory.js'

async function adminHeaders() {
  const token = await signToken({ userId: 1, username: 'admin', role: 'admin' })
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`
  }
}

describe('管理员用户接口参数校验', () => {
  it('允许空邮箱创建用户', async () => {
    const res = await app.request('/api/users', {
      method: 'POST',
      headers: await adminHeaders(),
      body: JSON.stringify({
        username: 'empty_email_user',
        password: 'secret123',
        role: 'student',
        name: '空邮箱用户',
        email: ''
      })
    })

    expect(res.status).toBe(200)
    const body = (await res.json()) as { code: number }
    expect(body.code).toBe(0)

    const [created] = await db
      .select()
      .from(users)
      .where(eq(users.username, 'empty_email_user'))
    expect(created?.email).toBe('')
    expect(created?.name).toBe('空邮箱用户')
  })

  it('仍然拒绝非法邮箱格式', async () => {
    const res = await app.request('/api/users', {
      method: 'POST',
      headers: await adminHeaders(),
      body: JSON.stringify({
        username: 'bad_email_user',
        password: 'secret123',
        role: 'student',
        email: 'not-an-email'
      })
    })

    expect(res.status).toBe(400)
    const body = (await res.json()) as { code: number; message: string }
    expect(body.code).toBe(400)
    expect(body.message).toBe('参数不合法')
  })

  it('允许编辑用户时把邮箱清空', async () => {
    const user = await createUser({ username: 'edit_email_user', role: 'student' })
    await db.update(users).set({ email: 'old@example.com' }).where(eq(users.id, user.id))

    const res = await app.request(`/api/users/${user.id}`, {
      method: 'PATCH',
      headers: await adminHeaders(),
      body: JSON.stringify({
        name: '编辑后的用户',
        email: '',
        role: 'student'
      })
    })

    expect(res.status).toBe(200)
    const [updated] = await db.select().from(users).where(eq(users.id, user.id))
    expect(updated?.email).toBe('')
    expect(updated?.name).toBe('编辑后的用户')
  })
})
