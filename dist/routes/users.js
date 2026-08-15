import { and, count, desc, eq, like, or } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { db } from '../db/client.js';
import { users } from '../db/schema.js';
import { authMiddleware } from '../middleware/auth.js';
import { requireRole } from '../middleware/role.js';
import { writeAuditLog } from '../utils/audit.js';
import { hashPassword } from '../utils/password.js';
const createUserSchema = z.object({
    username: z.string().min(3).max(50),
    password: z.string().min(6).max(100),
    role: z.enum(['student', 'teacher', 'admin']),
    name: z.string().max(100).optional(),
    email: z.string().email().optional()
});
const importUsersSchema = z.object({
    users: z.array(z.object({
        username: z.string().min(3).max(50),
        password: z.string().min(6).max(100),
        role: z.enum(['student', 'teacher', 'admin']),
        name: z.string().max(100).optional(),
        classId: z.number().int().nullable().optional()
    }))
});
const updateUserSchema = z.object({
    name: z.string().max(100).optional(),
    email: z.string().email().optional(),
    role: z.enum(['student', 'teacher', 'admin']).optional(),
    password: z.string().min(6).max(100).optional(),
    classId: z.number().int().positive().nullable().optional()
});
export const userRoutes = new Hono();
userRoutes.use('*', authMiddleware, requireRole('admin'));
// 用户列表（支持角色筛选、关键字搜索、分页）
userRoutes.get('/', async (c) => {
    const role = c.req.query('role');
    const keyword = c.req.query('keyword');
    const page = Math.max(1, Number(c.req.query('page') ?? 1));
    const pageSize = Math.max(1, Number(c.req.query('pageSize') ?? 10));
    const conditions = [];
    if (role)
        conditions.push(eq(users.role, role));
    if (keyword) {
        conditions.push(or(like(users.username, `%${keyword}%`), like(users.name, `%${keyword}%`)));
    }
    const where = conditions.length ? and(...conditions) : undefined;
    const totalRows = await db.select({ value: count() }).from(users).where(where);
    const total = totalRows[0]?.value ?? 0;
    const list = await db
        .select({
        id: users.id,
        username: users.username,
        name: users.name,
        email: users.email,
        role: users.role,
        classId: users.classId,
        createdAt: users.createdAt
    })
        .from(users)
        .where(where)
        .orderBy(desc(users.id))
        .limit(pageSize)
        .offset((page - 1) * pageSize);
    return c.json({ code: 0, data: { list, total, page, pageSize } });
});
// 创建用户
userRoutes.post('/', async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = createUserSchema.safeParse(body);
    if (!parsed.success) {
        return c.json({ code: 400, message: '参数不合法', detail: parsed.error.flatten() }, 400);
    }
    const { username, password, role, name, email } = parsed.data;
    const existing = await db.select().from(users).where(eq(users.username, username)).limit(1);
    if (existing.length > 0) {
        return c.json({ code: 409, message: '用户名已存在' }, 409);
    }
    const passwordHash = await hashPassword(password);
    const [created] = await db
        .insert(users)
        .values({ username, passwordHash, role, name: name ?? username, email: email ?? '' })
        .returning();
    void writeAuditLog(c.get('userId'), c.get('username') ?? '', 'user_create', `创建用户 ${username} (${role})`);
    return c.json({ code: 0, data: { id: created.id, username: created.username, role: created.role } });
});
// 批量导入用户（已存在的用户名跳过）
userRoutes.post('/import', async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = importUsersSchema.safeParse(body);
    if (!parsed.success) {
        return c.json({ code: 400, message: '参数不合法', detail: parsed.error.flatten() }, 400);
    }
    let created = 0;
    let skipped = 0;
    for (const u of parsed.data.users) {
        const existing = await db
            .select()
            .from(users)
            .where(eq(users.username, u.username))
            .limit(1);
        if (existing.length) {
            skipped++;
            continue;
        }
        const passwordHash = await hashPassword(u.password);
        await db.insert(users).values({
            username: u.username,
            passwordHash,
            role: u.role,
            name: u.name ?? u.username,
            email: '',
            classId: u.classId ?? null
        });
        created++;
    }
    return c.json({ code: 0, data: { created, skipped } });
});
// 更新用户
userRoutes.patch('/:id', async (c) => {
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id))
        return c.json({ code: 400, message: '参数不合法' }, 400);
    const body = await c.req.json().catch(() => null);
    const parsed = updateUserSchema.safeParse(body);
    if (!parsed.success) {
        return c.json({ code: 400, message: '参数不合法', detail: parsed.error.flatten() }, 400);
    }
    const { name, email, role, password, classId } = parsed.data;
    const updateData = {};
    if (name !== undefined)
        updateData.name = name;
    if (email !== undefined)
        updateData.email = email;
    if (role !== undefined)
        updateData.role = role;
    if (classId !== undefined)
        updateData.classId = classId;
    if (password)
        updateData.passwordHash = await hashPassword(password);
    const [updated] = await db
        .update(users)
        .set(updateData)
        .where(eq(users.id, id))
        .returning({ id: users.id, username: users.username, role: users.role });
    if (!updated)
        return c.json({ code: 404, message: '用户不存在' }, 404);
    return c.json({ code: 0, data: updated });
});
// 删除用户
userRoutes.delete('/:id', async (c) => {
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id))
        return c.json({ code: 400, message: '参数不合法' }, 400);
    const [deleted] = await db.delete(users).where(eq(users.id, id)).returning({ id: users.id });
    if (!deleted)
        return c.json({ code: 404, message: '用户不存在' }, 404);
    return c.json({ code: 0, data: deleted });
});
