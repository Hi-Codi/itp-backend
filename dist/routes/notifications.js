import { and, desc, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { db } from '../db/client.js';
import { notifications, users } from '../db/schema.js';
import { authMiddleware } from '../middleware/auth.js';
import { requireRole } from '../middleware/role.js';
export const notificationRoutes = new Hono();
notificationRoutes.use('*', authMiddleware);
// 我的通知列表
notificationRoutes.get('/', async (c) => {
    const userId = c.get('userId');
    const list = await db
        .select()
        .from(notifications)
        .where(eq(notifications.userId, userId))
        .orderBy(desc(notifications.createdAt))
        .limit(50);
    return c.json({ code: 0, data: list });
});
// 未读通知数
notificationRoutes.get('/unread-count', async (c) => {
    const userId = c.get('userId');
    const rows = await db
        .select()
        .from(notifications)
        .where(and(eq(notifications.userId, userId), eq(notifications.read, false)));
    return c.json({ code: 0, data: { count: rows.length } });
});
// 标记单条已读
notificationRoutes.post('/:id/read', async (c) => {
    const id = Number(c.req.param('id'));
    const userId = c.get('userId');
    if (!Number.isInteger(id))
        return c.json({ code: 400, message: '参数不合法' }, 400);
    await db
        .update(notifications)
        .set({ read: true })
        .where(and(eq(notifications.id, id), eq(notifications.userId, userId)));
    return c.json({ code: 0, data: { id } });
});
// 全部标记已读
notificationRoutes.post('/read-all', async (c) => {
    const userId = c.get('userId');
    await db
        .update(notifications)
        .set({ read: true })
        .where(eq(notifications.userId, userId));
    return c.json({ code: 0, data: { ok: true } });
});
// 管理员：向全部用户广播公告
notificationRoutes.post('/broadcast', requireRole('admin'), async (c) => {
    const body = await c.req.json().catch(() => null);
    const title = body?.title;
    const content = body?.content ?? '';
    if (!title)
        return c.json({ code: 400, message: '缺少公告标题' }, 400);
    const allUsers = await db.select({ id: users.id }).from(users);
    if (allUsers.length) {
        await db.insert(notifications).values(allUsers.map((u) => ({ userId: u.id, title, content, type: 'announcement' })));
    }
    return c.json({ code: 0, data: { sent: allUsers.length } });
});
// 管理端：公告列表（按标题+内容分组，展示接收人数）
notificationRoutes.get('/announcements', requireRole('admin'), async (c) => {
    const rows = await db
        .select({
        id: notifications.id,
        title: notifications.title,
        content: notifications.content,
        createdAt: notifications.createdAt,
    })
        .from(notifications)
        .where(eq(notifications.type, 'announcement'))
        .orderBy(desc(notifications.createdAt));
    const map = new Map();
    for (const r of rows) {
        const key = `${r.title}\u0001${r.content}`;
        const cur = map.get(key);
        if (cur) {
            cur.recipients += 1;
            cur.id = Math.min(cur.id, r.id);
        }
        else {
            map.set(key, {
                id: r.id,
                title: r.title,
                content: r.content,
                createdAt: new Date(r.createdAt).toISOString(),
                recipients: 1,
            });
        }
    }
    return c.json({ code: 0, data: [...map.values()] });
});
// 管理端：删除公告（删除该标题+内容对应的全部记录）
notificationRoutes.delete('/announcements/:id', requireRole('admin'), async (c) => {
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id))
        return c.json({ code: 400, message: '参数不合法' }, 400);
    const [target] = await db
        .select()
        .from(notifications)
        .where(eq(notifications.id, id))
        .limit(1);
    if (!target)
        return c.json({ code: 404, message: '公告不存在' }, 404);
    await db
        .delete(notifications)
        .where(and(eq(notifications.title, target.title), eq(notifications.content, target.content)));
    return c.json({ code: 0, data: { ok: true } });
});
