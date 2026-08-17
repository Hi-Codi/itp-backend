import { Hono } from 'hono'

import { db } from '../db/client.js'
import { settings } from '../db/schema.js'
import { authMiddleware, type AuthVariables } from '../middleware/auth.js'
import { requireRole } from '../middleware/role.js'
import { getLgConfig } from '../services/lgapi.js'

export const lgRoutes = new Hono<{ Variables: AuthVariables }>()

// 洛谷远程评测配置仅管理员可管理
lgRoutes.use('*', authMiddleware, requireRole('admin'))

// 读取配置（Token 脱敏）
lgRoutes.get('/config', async (c) => {
  const cfg = await getLgConfig()
  return c.json({ code: 0, data: { enabled: cfg.enabled, baseUrl: cfg.baseUrl, tokenSet: !!cfg.token } })
})

// 保存配置（空 Token 表示保留原值）
lgRoutes.put('/config', async (c) => {
  const body = await c.req.json().catch(() => null)
  const sets: { key: string; value: string }[] = []
  if (typeof body?.enabled === 'boolean') {
    sets.push({ key: 'lg_enabled', value: String(body.enabled) })
  }
  if (typeof body?.token === 'string' && body.token.trim()) {
    sets.push({ key: 'lg_token', value: body.token.trim() })
  }
  if (typeof body?.baseUrl === 'string' && body.baseUrl.trim()) {
    sets.push({ key: 'lg_base_url', value: body.baseUrl.trim() })
  }
  for (const s of sets) {
    await db
      .insert(settings)
      .values(s)
      .onConflictDoUpdate({ target: settings.key, set: { value: s.value } })
  }
  return c.json({ code: 0, data: { ok: true } })
})

// 连通性测试：请求洛谷结果接口验证 Basic 鉴权
lgRoutes.post('/test', async (c) => {
  const body = await c.req.json().catch(() => null)
  const cfg = await getLgConfig()
  const token = typeof body?.token === 'string' && body.token.trim() ? body.token.trim() : cfg.token
  const baseUrl =
    typeof body?.baseUrl === 'string' && body.baseUrl.trim() ? body.baseUrl.trim() : cfg.baseUrl
  if (!token) return c.json({ code: 400, message: '请先填写洛谷 OpenApp Token' }, 400)
  try {
    const res = await fetch(`${baseUrl.replace(/\/+$/, '')}/judge/result?id=__hicodi_test__`, {
      headers: {
        Accept: 'application/json',
        'User-Agent': 'hicodi-itp/1.0',
        Authorization: 'Basic ' + Buffer.from(token, 'utf8').toString('base64')
      }
    })
    if (res.status === 401) return c.json({ code: 401, message: 'Token 无效或已失效' }, 401)
    if (res.status === 200 || res.status === 204 || res.status === 404) {
      return c.json({ code: 0, data: { ok: true, status: res.status } })
    }
    return c.json(
      { code: res.status, message: `连通性测试异常（HTTP ${res.status}）` },
      res.status as never
    )
  } catch (e) {
    return c.json({ code: 502, message: `无法连接洛谷服务：${(e as Error).message}` }, 502)
  }
})
