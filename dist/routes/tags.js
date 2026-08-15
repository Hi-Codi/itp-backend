import { asc, eq, isNull } from 'drizzle-orm';
import { Hono } from 'hono';
import { db } from '../db/client.js';
import { problemTags, problems } from '../db/schema.js';
import { authMiddleware } from '../middleware/auth.js';
import { requireRole } from '../middleware/role.js';
import { writeAuditLog } from '../utils/audit.js';
export const tagRoutes = new Hono();
tagRoutes.use('*', authMiddleware);
// 将题目中旧标签同步重命名为新标签（用于规范化）
async function renameTagInProblems(oldName, newName) {
    const rows = await db.select({ id: problems.id, tags: problems.tags }).from(problems);
    for (const r of rows) {
        if (r.tags.includes(oldName)) {
            await db
                .update(problems)
                .set({ tags: r.tags.map((t) => (t === oldName ? newName : t)) })
                .where(eq(problems.id, r.id));
        }
    }
}
// 从所有题目中移除该标签
async function removeTagFromProblems(name) {
    const rows = await db.select({ id: problems.id, tags: problems.tags }).from(problems);
    for (const r of rows) {
        if (r.tags.includes(name)) {
            await db
                .update(problems)
                .set({ tags: r.tags.filter((t) => t !== name) })
                .where(eq(problems.id, r.id));
        }
    }
}
// 标签列表（含使用数）；登录即可读取（题目编辑选择标签）
tagRoutes.get('/', async (c) => {
    const [tags, probs] = await Promise.all([
        db.select().from(problemTags).orderBy(asc(problemTags.id)),
        db.select({ tags: problems.tags }).from(problems).where(isNull(problems.deletedAt)),
    ]);
    const usage = new Map();
    for (const p of probs) {
        for (const t of p.tags)
            usage.set(t, (usage.get(t) ?? 0) + 1);
    }
    const data = tags.map((t) => ({ id: t.id, name: t.name, usageCount: usage.get(t.name) ?? 0 }));
    return c.json({ code: 0, data });
});
// 管理员：新增标签
tagRoutes.post('/', requireRole('admin'), async (c) => {
    const body = await c.req.json().catch(() => null);
    const name = (body?.name ?? '').trim();
    if (!name)
        return c.json({ code: 400, message: '标签名不能为空' }, 400);
    const [existing] = await db
        .select()
        .from(problemTags)
        .where(eq(problemTags.name, name))
        .limit(1);
    if (existing)
        return c.json({ code: 400, message: '标签已存在' }, 400);
    const [created] = await db.insert(problemTags).values({ name }).returning();
    const ip = c.req.header('x-forwarded-for') ?? c.req.header('x-real-ip') ?? '';
    void writeAuditLog(c.get('userId'), c.get('username'), 'tag_create', `创建标签「${name}」`, ip);
    return c.json({ code: 0, data: created });
});
// 管理员：重命名标签（同步更新所有题目的该标签）
tagRoutes.patch('/:id', requireRole('admin'), async (c) => {
    const id = Number(c.req.param('id'));
    const body = await c.req.json().catch(() => null);
    const name = (body?.name ?? '').trim();
    if (!Number.isInteger(id))
        return c.json({ code: 400, message: '参数不合法' }, 400);
    if (!name)
        return c.json({ code: 400, message: '标签名不能为空' }, 400);
    const [tag] = await db.select().from(problemTags).where(eq(problemTags.id, id)).limit(1);
    if (!tag)
        return c.json({ code: 404, message: '标签不存在' }, 404);
    if (tag.name === name)
        return c.json({ code: 0, data: tag });
    const dup = await db.select().from(problemTags).where(eq(problemTags.name, name)).limit(1);
    if (dup.length)
        return c.json({ code: 400, message: '新标签名已存在' }, 400);
    const [updated] = await db
        .update(problemTags)
        .set({ name })
        .where(eq(problemTags.id, id))
        .returning();
    await renameTagInProblems(tag.name, name);
    const ip = c.req.header('x-forwarded-for') ?? c.req.header('x-real-ip') ?? '';
    void writeAuditLog(c.get('userId'), c.get('username'), 'tag_update', `标签「${tag.name}」→「${name}」`, ip);
    return c.json({ code: 0, data: updated });
});
// 管理员：删除标签（同步从所有题目中移除）
tagRoutes.delete('/:id', requireRole('admin'), async (c) => {
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id))
        return c.json({ code: 400, message: '参数不合法' }, 400);
    const [tag] = await db.select().from(problemTags).where(eq(problemTags.id, id)).limit(1);
    if (!tag)
        return c.json({ code: 404, message: '标签不存在' }, 404);
    await db.delete(problemTags).where(eq(problemTags.id, id));
    await removeTagFromProblems(tag.name);
    const ip = c.req.header('x-forwarded-for') ?? c.req.header('x-real-ip') ?? '';
    void writeAuditLog(c.get('userId'), c.get('username'), 'tag_delete', `删除标签「${tag.name}」`, ip);
    return c.json({ code: 0, data: { ok: true } });
});
