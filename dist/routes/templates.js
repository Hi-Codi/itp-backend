import { desc, eq, inArray } from 'drizzle-orm';
import { Hono } from 'hono';
import { db } from '../db/client.js';
import { problems, problemTemplates } from '../db/schema.js';
import { authMiddleware } from '../middleware/auth.js';
import { requireRole } from '../middleware/role.js';
export const templateRoutes = new Hono();
templateRoutes.use('*', authMiddleware);
// 模板列表（附题目标题）；教师仅返回自己创建的，管理员返回全部
templateRoutes.get('/', requireRole('teacher', 'admin'), async (c) => {
    const role = c.get('role');
    const userId = c.get('userId');
    const where = role === 'admin' ? undefined : eq(problemTemplates.createdBy, userId);
    const list = await db
        .select()
        .from(problemTemplates)
        .where(where)
        .orderBy(desc(problemTemplates.id));
    const ids = [...new Set(list.flatMap((t) => t.problemIds))];
    const titles = new Map();
    if (ids.length) {
        const rows = await db
            .select({ id: problems.id, title: problems.title })
            .from(problems)
            .where(inArray(problems.id, ids));
        for (const r of rows)
            titles.set(r.id, r.title);
    }
    const data = list.map((t) => ({
        ...t,
        problemCount: t.problemIds.length,
        problems: t.problemIds.map((pid) => ({ id: pid, title: titles.get(pid) ?? `#${pid}` })),
    }));
    return c.json({ code: 0, data });
});
// 创建模板
templateRoutes.post('/', requireRole('teacher', 'admin'), async (c) => {
    const body = await c.req.json().catch(() => null);
    const name = (body?.name ?? '').trim();
    const problemIds = Array.isArray(body?.problemIds) ? body.problemIds : [];
    if (!name)
        return c.json({ code: 400, message: '模板名不能为空' }, 400);
    const [created] = await db
        .insert(problemTemplates)
        .values({
        name,
        description: body?.description ?? '',
        problemIds,
        createdBy: c.get('userId'),
    })
        .returning();
    return c.json({ code: 0, data: created });
});
// 更新模板（仅本人或管理员）
templateRoutes.patch('/:id', requireRole('teacher', 'admin'), async (c) => {
    const id = Number(c.req.param('id'));
    const role = c.get('role');
    const userId = c.get('userId');
    const body = await c.req.json().catch(() => null);
    if (!Number.isInteger(id))
        return c.json({ code: 400, message: '参数不合法' }, 400);
    const [tpl] = await db
        .select()
        .from(problemTemplates)
        .where(eq(problemTemplates.id, id))
        .limit(1);
    if (!tpl)
        return c.json({ code: 404, message: '模板不存在' }, 404);
    if (role !== 'admin' && tpl.createdBy !== userId)
        return c.json({ code: 403, message: '无权限操作该模板' }, 403);
    const [updated] = await db
        .update(problemTemplates)
        .set({
        name: typeof body?.name === 'string' && body.name.trim() ? body.name.trim() : tpl.name,
        description: typeof body?.description === 'string' ? body.description : tpl.description,
        problemIds: Array.isArray(body?.problemIds) ? body.problemIds : tpl.problemIds,
    })
        .where(eq(problemTemplates.id, id))
        .returning();
    return c.json({ code: 0, data: updated });
});
// 删除模板（仅本人或管理员）
templateRoutes.delete('/:id', requireRole('teacher', 'admin'), async (c) => {
    const id = Number(c.req.param('id'));
    const role = c.get('role');
    const userId = c.get('userId');
    if (!Number.isInteger(id))
        return c.json({ code: 400, message: '参数不合法' }, 400);
    const [tpl] = await db
        .select()
        .from(problemTemplates)
        .where(eq(problemTemplates.id, id))
        .limit(1);
    if (!tpl)
        return c.json({ code: 404, message: '模板不存在' }, 404);
    if (role !== 'admin' && tpl.createdBy !== userId)
        return c.json({ code: 403, message: '无权限操作该模板' }, 403);
    await db.delete(problemTemplates).where(eq(problemTemplates.id, id));
    return c.json({ code: 0, data: { ok: true } });
});
