import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { db } from '../db/client.js';
import { classCourses, classMembers, classes, courses, users } from '../db/schema.js';
import { authMiddleware } from '../middleware/auth.js';
import { requireRole } from '../middleware/role.js';
const classSchema = z.object({
    name: z.string().min(1).max(100),
    teacherId: z.number().int().nullable().optional(),
    courseIds: z.array(z.number().int()).optional()
});
export const classRoutes = new Hono();
classRoutes.use('*', authMiddleware);
async function setClassCourses(classId, courseIds) {
    await db.delete(classCourses).where(eq(classCourses.classId, classId));
    if (courseIds.length) {
        await db
            .insert(classCourses)
            .values(courseIds.map((courseId) => ({ classId, courseId })));
    }
}
// 班级列表（管理员：全部；教师：自己教授的班级）
classRoutes.get('/', requireRole('teacher', 'admin'), async (c) => {
    const role = c.get('role');
    const where = role === 'admin' ? undefined : eq(classes.teacherId, c.get('userId'));
    const list = await db
        .select()
        .from(classes)
        .where(where)
        .orderBy(desc(classes.id));
    // 统计各班级成员数
    const counts = await db
        .select({
        classId: classMembers.classId,
        cnt: classMembers.id
    })
        .from(classMembers);
    const countMap = new Map();
    for (const row of counts) {
        countMap.set(row.classId, (countMap.get(row.classId) ?? 0) + 1);
    }
    // 统计各班级课程数
    const ccRows = await db.select({ classId: classCourses.classId, id: classCourses.id }).from(classCourses);
    const ccMap = new Map();
    for (const row of ccRows) {
        ccMap.set(row.classId, (ccMap.get(row.classId) ?? 0) + 1);
    }
    return c.json({
        code: 0,
        data: list.map((cls) => ({
            ...cls,
            memberCount: countMap.get(cls.id) ?? 0,
            courseCount: ccMap.get(cls.id) ?? 0
        }))
    });
});
// 我的班级（学生）
classRoutes.get('/my', requireRole('student'), async (c) => {
    const userId = c.get('userId');
    const [me] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
    if (!me?.classId)
        return c.json({ code: 0, data: null });
    const [cls] = await db.select().from(classes).where(eq(classes.id, me.classId)).limit(1);
    return c.json({ code: 0, data: cls ?? null });
});
// 学生列表（教师/管理员创建作业、比赛时选择单独分发的学生）
classRoutes.get('/students', requireRole('teacher', 'admin'), async (c) => {
    const list = await db
        .select({
        id: users.id,
        username: users.username,
        name: users.name,
        classId: users.classId
    })
        .from(users)
        .where(eq(users.role, 'student'))
        .orderBy(asc(users.id));
    return c.json({ code: 0, data: list });
});
// 创建班级（可同时分配教师与课程）
classRoutes.post('/', requireRole('admin'), async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = classSchema.safeParse(body);
    if (!parsed.success) {
        return c.json({ code: 400, message: '参数不合法', detail: parsed.error.flatten() }, 400);
    }
    const teacherId = parsed.data.teacherId ?? (c.get('role') === 'teacher' ? c.get('userId') : null);
    const [created] = await db
        .insert(classes)
        .values({ name: parsed.data.name, teacherId })
        .returning();
    if (parsed.data.courseIds?.length) {
        await setClassCourses(created.id, parsed.data.courseIds);
    }
    return c.json({ code: 0, data: created });
});
// 更新班级
classRoutes.patch('/:id', requireRole('admin'), async (c) => {
    const id = Number(c.req.param('id'));
    const body = await c.req.json().catch(() => null);
    const parsed = classSchema.partial().safeParse(body);
    if (!parsed.success) {
        return c.json({ code: 400, message: '参数不合法', detail: parsed.error.flatten() }, 400);
    }
    const updateData = {};
    if (parsed.data.name !== undefined)
        updateData.name = parsed.data.name;
    if (parsed.data.teacherId !== undefined)
        updateData.teacherId = parsed.data.teacherId;
    const [updated] = await db
        .update(classes)
        .set(updateData)
        .where(eq(classes.id, id))
        .returning();
    if (!updated)
        return c.json({ code: 404, message: '班级不存在' }, 404);
    if (parsed.data.courseIds) {
        await setClassCourses(id, parsed.data.courseIds);
    }
    return c.json({ code: 0, data: updated });
});
// 删除班级
classRoutes.delete('/:id', requireRole('admin'), async (c) => {
    const id = Number(c.req.param('id'));
    const [deleted] = await db.delete(classes).where(eq(classes.id, id)).returning({ id: classes.id });
    if (!deleted)
        return c.json({ code: 404, message: '班级不存在' }, 404);
    return c.json({ code: 0, data: deleted });
});
// 班级课程列表（含课程信息）
classRoutes.get('/:id/courses', requireRole('teacher', 'admin'), async (c) => {
    const id = Number(c.req.param('id'));
    const rows = await db
        .select({
        courseId: courses.id,
        title: courses.title,
        description: courses.description
    })
        .from(classCourses)
        .innerJoin(courses, eq(courses.id, classCourses.courseId))
        .where(eq(classCourses.classId, id));
    return c.json({ code: 0, data: rows });
});
// 设置班级课程（全量替换）
classRoutes.post('/:id/courses', requireRole('admin'), async (c) => {
    const id = Number(c.req.param('id'));
    const body = await c.req.json().catch(() => null);
    const courseIds = body?.courseIds ?? [];
    if (!Array.isArray(courseIds))
        return c.json({ code: 400, message: '参数不合法' }, 400);
    await setClassCourses(id, courseIds);
    return c.json({ code: 0, data: { classId: id, courseIds } });
});
// 班级成员列表
classRoutes.get('/:id/members', requireRole('teacher', 'admin'), async (c) => {
    const id = Number(c.req.param('id'));
    const rows = await db
        .select({
        id: classMembers.id,
        studentId: classMembers.studentId,
        username: users.username,
        name: users.name
    })
        .from(classMembers)
        .innerJoin(users, eq(users.id, classMembers.studentId))
        .where(eq(classMembers.classId, id));
    return c.json({ code: 0, data: rows });
});
// 添加学生到班级
classRoutes.post('/:id/members', requireRole('admin'), async (c) => {
    const id = Number(c.req.param('id'));
    const body = await c.req.json().catch(() => null);
    const studentId = Number(body?.studentId);
    if (!Number.isInteger(studentId))
        return c.json({ code: 400, message: '参数不合法' }, 400);
    const [student] = await db.select().from(users).where(eq(users.id, studentId)).limit(1);
    if (!student)
        return c.json({ code: 404, message: '学生不存在' }, 404);
    const existing = await db
        .select()
        .from(classMembers)
        .where(and(eq(classMembers.classId, id), eq(classMembers.studentId, studentId)))
        .limit(1);
    if (existing.length === 0) {
        await db.insert(classMembers).values({ classId: id, studentId });
    }
    // 同步学生归属班级
    await db.update(users).set({ classId: id }).where(eq(users.id, studentId));
    return c.json({ code: 0, data: { classId: id, studentId } });
});
// 批量添加学生（支持 studentIds 数组，管理端用）
classRoutes.post('/:id/members/batch', requireRole('admin'), async (c) => {
    const id = Number(c.req.param('id'));
    const body = await c.req.json().catch(() => null);
    const studentIds = body?.studentIds ?? [];
    if (!Array.isArray(studentIds) || !studentIds.length) {
        return c.json({ code: 400, message: '参数不合法' }, 400);
    }
    const students = await db.select().from(users).where(inArray(users.id, studentIds));
    for (const s of students) {
        const existing = await db
            .select()
            .from(classMembers)
            .where(and(eq(classMembers.classId, id), eq(classMembers.studentId, s.id)))
            .limit(1);
        if (existing.length === 0) {
            await db.insert(classMembers).values({ classId: id, studentId: s.id });
        }
        await db.update(users).set({ classId: id }).where(eq(users.id, s.id));
    }
    return c.json({ code: 0, data: { classId: id, added: students.length } });
});
// 移除学生
classRoutes.delete('/:id/members/:studentId', requireRole('admin'), async (c) => {
    const id = Number(c.req.param('id'));
    const studentId = Number(c.req.param('studentId'));
    await db
        .delete(classMembers)
        .where(and(eq(classMembers.classId, id), eq(classMembers.studentId, studentId)));
    await db.update(users).set({ classId: null }).where(eq(users.id, studentId));
    return c.json({ code: 0, data: { classId: id, studentId } });
});
