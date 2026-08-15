import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { db } from '../db/client.js';
import { settings } from '../db/schema.js';
import { authMiddleware } from '../middleware/auth.js';
import { requireRole } from '../middleware/role.js';
export const settingRoutes = new Hono();
// 公开配置（无需登录）：站点名、Logo、公告等
settingRoutes.get('/public', async (c) => {
    const keys = ['site_name', 'site_logo', 'site_announcement'];
    const rows = await db.select().from(settings);
    const map = {};
    for (const r of rows) {
        if (keys.includes(r.key))
            map[r.key] = r.value;
    }
    return c.json({ code: 0, data: map });
});
settingRoutes.use('*', authMiddleware, requireRole('admin'));
// 配置列表
settingRoutes.get('/', async (c) => {
    const list = await db.select().from(settings);
    return c.json({ code: 0, data: list });
});
// 更新或新增配置
settingRoutes.put('/:key', async (c) => {
    const key = c.req.param('key');
    const body = await c.req.json().catch(() => null);
    const value = String(body?.value ?? '');
    await db
        .insert(settings)
        .values({ key, value })
        .onConflictDoUpdate({ target: settings.key, set: { value } });
    return c.json({ code: 0, data: { key, value } });
});
// 删除配置
settingRoutes.delete('/:key', async (c) => {
    const key = c.req.param('key');
    await db.delete(settings).where(eq(settings.key, key));
    return c.json({ code: 0, data: { key } });
});
