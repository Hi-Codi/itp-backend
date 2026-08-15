import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { db } from '../db/client.js';
import { classCourses, courseLessonProblems, courseLessons, courses, lessonProgress, problems, users } from '../db/schema.js';
import { authMiddleware } from '../middleware/auth.js';
import { requireRole } from '../middleware/role.js';
const courseSchema = z.object({
    title: z.string().min(1).max(255),
    description: z.string().default(''),
    teacherId: z.number().int().nullable().optional()
});
const lessonSchema = z.object({
    title: z.string().min(1).max(255),
    summary: z.string().default(''),
    content: z.string().default(''),
    attachmentUrl: z.string().max(500).default(''),
    pptUrl: z.string().max(500).default(''),
    sortOrder: z.number().int().default(0)
});
export const courseRoutes = new Hono();
courseRoutes.use('*', authMiddleware);
// 课程列表（学生：我的班级分配的课程；教师/管理员：全部）
courseRoutes.get('/', async (c) => {
    const role = c.get('role');
    if (role === 'teacher' || role === 'admin') {
        const list = await db.select().from(courses).orderBy(desc(courses.id));
        return c.json({ code: 0, data: list });
    }
    const [me] = await db
        .select({ classId: users.classId })
        .from(users)
        .where(eq(users.id, c.get('userId')))
        .limit(1);
    if (!me?.classId)
        return c.json({ code: 0, data: [] });
    const rows = await db
        .select({ course: courses })
        .from(classCourses)
        .innerJoin(courses, eq(courses.id, classCourses.courseId))
        .where(eq(classCourses.classId, me.classId))
        .orderBy(desc(courses.id));
    return c.json({ code: 0, data: rows.map((r) => r.course) });
});
// 我的课程（教师：我创建的；管理员：全部）
courseRoutes.get('/my', async (c) => {
    const role = c.get('role');
    const userId = c.get('userId');
    if (role === 'admin') {
        const list = await db.select().from(courses).orderBy(desc(courses.id));
        return c.json({ code: 0, data: list });
    }
    const list = await db
        .select()
        .from(courses)
        .where(eq(courses.teacherId, userId))
        .orderBy(desc(courses.id));
    return c.json({ code: 0, data: list });
});
// 课程详情（含课时列表，每个课时含课后练习题目）
courseRoutes.get('/:id', async (c) => {
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id))
        return c.json({ code: 400, message: '参数不合法' }, 400);
    const [course] = await db.select().from(courses).where(eq(courses.id, id)).limit(1);
    if (!course)
        return c.json({ code: 404, message: '课程不存在' }, 404);
    const lessons = await db
        .select()
        .from(courseLessons)
        .where(eq(courseLessons.courseId, id))
        .orderBy(asc(courseLessons.sortOrder));
    // 汇总查询各课时的课后练习题目
    const lessonIds = lessons.map((l) => l.id);
    const links = lessonIds.length
        ? await db
            .select({
            lessonId: courseLessonProblems.lessonId,
            problemId: courseLessonProblems.problemId,
            sortOrder: courseLessonProblems.sortOrder
        })
            .from(courseLessonProblems)
            .where(inArray(courseLessonProblems.lessonId, lessonIds))
        : [];
    const problemIds = [...new Set(links.map((l) => l.problemId))];
    const problemMap = new Map();
    if (problemIds.length) {
        const plist = await db
            .select({
            id: problems.id,
            title: problems.title,
            difficulty: problems.difficulty
        })
            .from(problems)
            .where(inArray(problems.id, problemIds));
        for (const p of plist)
            problemMap.set(p.id, p);
    }
    const lessonRows = lessons.map((l) => ({ ...l, problems: [] }));
    const index = new Map(lessonRows.map((l, i) => [l.id, i]));
    for (const link of links) {
        const i = index.get(link.lessonId);
        const problem = problemMap.get(link.problemId);
        if (i !== undefined && problem)
            lessonRows[i].problems.push(problem);
    }
    // 学习进度：每个课时已学完人数 + 当前用户是否已学完
    const userId = c.get('userId');
    const progRows = lessonIds.length
        ? await db
            .select({ lessonId: lessonProgress.lessonId, userId: lessonProgress.userId })
            .from(lessonProgress)
            .where(inArray(lessonProgress.lessonId, lessonIds))
        : [];
    const completedCountMap = new Map();
    const myCompleted = new Set();
    for (const p of progRows) {
        completedCountMap.set(p.lessonId, (completedCountMap.get(p.lessonId) ?? 0) + 1);
        if (p.userId === userId)
            myCompleted.add(p.lessonId);
    }
    const lessonRowsWithProgress = lessonRows.map((l) => ({
        ...l,
        completed: myCompleted.has(l.id),
        completedCount: completedCountMap.get(l.id) ?? 0
    }));
    return c.json({ code: 0, data: { ...course, lessons: lessonRowsWithProgress } });
});
// 创建课程
courseRoutes.post('/', requireRole('admin'), async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = courseSchema.safeParse(body);
    if (!parsed.success) {
        return c.json({ code: 400, message: '参数不合法', detail: parsed.error.flatten() }, 400);
    }
    const teacherId = parsed.data.teacherId ?? (c.get('role') === 'teacher' ? c.get('userId') : null);
    const [created] = await db
        .insert(courses)
        .values({ title: parsed.data.title, description: parsed.data.description, teacherId })
        .returning();
    return c.json({ code: 0, data: created });
});
// 更新课程
courseRoutes.patch('/:id', requireRole('admin'), async (c) => {
    const id = Number(c.req.param('id'));
    const body = await c.req.json().catch(() => null);
    const parsed = courseSchema.partial().safeParse(body);
    if (!parsed.success) {
        return c.json({ code: 400, message: '参数不合法', detail: parsed.error.flatten() }, 400);
    }
    const [existing] = await db.select().from(courses).where(eq(courses.id, id)).limit(1);
    if (!existing)
        return c.json({ code: 404, message: '课程不存在' }, 404);
    if (c.get('role') !== 'admin' && existing.teacherId !== c.get('userId')) {
        return c.json({ code: 403, message: '无权限操作该课程' }, 403);
    }
    const [updated] = await db
        .update(courses)
        .set(parsed.data)
        .where(eq(courses.id, id))
        .returning();
    return c.json({ code: 0, data: updated });
});
// 删除课程
courseRoutes.delete('/:id', requireRole('admin'), async (c) => {
    const id = Number(c.req.param('id'));
    const [existing] = await db.select().from(courses).where(eq(courses.id, id)).limit(1);
    if (!existing)
        return c.json({ code: 404, message: '课程不存在' }, 404);
    if (c.get('role') !== 'admin' && existing.teacherId !== c.get('userId')) {
        return c.json({ code: 403, message: '无权限操作该课程' }, 403);
    }
    await db.delete(courses).where(eq(courses.id, id));
    return c.json({ code: 0, data: { id } });
});
// 添加课时
courseRoutes.post('/:id/lessons', requireRole('admin'), async (c) => {
    const id = Number(c.req.param('id'));
    const body = await c.req.json().catch(() => null);
    const parsed = lessonSchema.safeParse(body);
    if (!parsed.success) {
        return c.json({ code: 400, message: '参数不合法', detail: parsed.error.flatten() }, 400);
    }
    const [created] = await db
        .insert(courseLessons)
        .values({ courseId: id, ...parsed.data })
        .returning();
    return c.json({ code: 0, data: created });
});
// 更新课时
courseRoutes.patch('/lessons/:lessonId', requireRole('admin'), async (c) => {
    const lessonId = Number(c.req.param('lessonId'));
    const body = await c.req.json().catch(() => null);
    const parsed = lessonSchema.partial().safeParse(body);
    if (!parsed.success) {
        return c.json({ code: 400, message: '参数不合法', detail: parsed.error.flatten() }, 400);
    }
    const [updated] = await db
        .update(courseLessons)
        .set(parsed.data)
        .where(eq(courseLessons.id, lessonId))
        .returning();
    if (!updated)
        return c.json({ code: 404, message: '课时不存在' }, 404);
    return c.json({ code: 0, data: updated });
});
// 删除课时
courseRoutes.delete('/lessons/:lessonId', requireRole('admin'), async (c) => {
    const lessonId = Number(c.req.param('lessonId'));
    const [deleted] = await db
        .delete(courseLessons)
        .where(eq(courseLessons.id, lessonId))
        .returning({ id: courseLessons.id });
    if (!deleted)
        return c.json({ code: 404, message: '课时不存在' }, 404);
    return c.json({ code: 0, data: deleted });
});
// 设置课时课后练习（全量替换题目）
// 学生：标记 / 取消课时已学完
courseRoutes.post('/lessons/:lessonId/complete', async (c) => {
    const lessonId = Number(c.req.param('lessonId'));
    if (!Number.isInteger(lessonId))
        return c.json({ code: 400, message: '参数不合法' }, 400);
    const userId = c.get('userId');
    const existing = await db
        .select()
        .from(lessonProgress)
        .where(and(eq(lessonProgress.lessonId, lessonId), eq(lessonProgress.userId, userId)))
        .limit(1);
    if (existing.length) {
        await db.delete(lessonProgress).where(eq(lessonProgress.id, existing[0].id));
        return c.json({ code: 0, data: { completed: false } });
    }
    await db.insert(lessonProgress).values({ lessonId, userId });
    return c.json({ code: 0, data: { completed: true } });
});
courseRoutes.post('/lessons/:lessonId/problems', requireRole('admin'), async (c) => {
    const lessonId = Number(c.req.param('lessonId'));
    const body = await c.req.json().catch(() => null);
    const problemIds = body?.problemIds ?? [];
    if (!Array.isArray(problemIds))
        return c.json({ code: 400, message: '参数不合法' }, 400);
    await db.delete(courseLessonProblems).where(eq(courseLessonProblems.lessonId, lessonId));
    if (problemIds.length) {
        await db
            .insert(courseLessonProblems)
            .values(problemIds.map((problemId, idx) => ({ lessonId, problemId, sortOrder: idx })));
    }
    return c.json({ code: 0, data: { lessonId, problemCount: problemIds.length } });
});
