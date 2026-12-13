import { sign, verify } from 'hono/jwt'

import { config } from '../config.js'

export interface JwtPayload {
  userId: number
  username: string
  role: string
  [key: string]: unknown
}

const EXPIRES_SECONDS = 7 * 24 * 3600 // 7 天

export function signToken(payload: JwtPayload): Promise<string> {
  return sign(
    {
      ...payload,
      exp: Math.floor(Date.now() / 1000) + EXPIRES_SECONDS
    },
    config.jwtSecret
  )
}

export function verifyToken(token: string): Promise<JwtPayload> {
  return verify(token, config.jwtSecret, 'HS256') as Promise<JwtPayload>
}
