import { createMiddleware } from 'hono/factory'
import { HTTPException } from 'hono/http-exception'

import { verifyToken } from '../utils/token.js'

export type AuthVariables = {
  userId: number
  username: string
  role: string
}

export const authMiddleware = createMiddleware<{ Variables: AuthVariables }>(
  async (c, next) => {
    const auth = c.req.header('Authorization')
    if (!auth?.startsWith('Bearer ')) {
      throw new HTTPException(401, { message: '未登录' })
    }
    const token = auth.slice(7)
    try {
      const payload = await verifyToken(token)
      c.set('userId', payload.userId)
      c.set('username', payload.username)
      c.set('role', payload.role)
      await next()
    } catch {
      throw new HTTPException(401, { message: '登录已过期，请重新登录' })
    }
  }
)
