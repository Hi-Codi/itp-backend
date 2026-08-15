import { and, count, desc, eq, or } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { db } from '../db/client.js';
import { problems, submissions, users } from '../db/schema.js';
import { authMiddleware } from '../middleware/auth.js';
import { requireRole } from '../middleware/role.js';
const submitSchema = z.object({
    problemId: z.number().int(),
    language: z.enum(['cpp', 'python']),
    code: z.string().min(1).max(200000),
    assignmentId: z.number().int().nullable().optional(),
    contestId: z.number().int().nullable().optional()
});
export const submissionRoutes = new Hono();
submissionRoutes.use('*', authMiddleware);
// 提交代码
submissionRoutes.post('/', async (c) => {
    const body = await c.req.json().catch(() => null);
    const parsed = submitSchema.safeParse(body);
    if (!parsed.success) {
        return c.json({ code: 400, message: '参数不合法', detail: parsed.error.flatten() }, 400);
    }
    const { problemId, language, code, assignmentId, contestId } = parsed.data;
    const [problem] = await db
        .select()
        .from(problems)
        .where(and(eq(problems.id, problemId), eq(problems.status, 'approved')))
        .limit(1);
    if (!problem)
        return c.json({ code: 404, message: '题目不存在或未公开' }, 404);
    const [created] = await db
        .insert(submissions)
        .values({
        problemId,
        userId: c.get('userId'),
        language,
        code,
        assignmentId: assignmentId ?? null,
        contestId: contestId ?? null
    })
        .returning();
    return c.json({ code: 0, data: created });
});
// 提交列表
submissionRoutes.get('/', async (c) => {
    const role = c.get('role');
    const userId = c.get('userId');
    const problemId = c.req.query('problemId');
    const status = c.req.query('status');
    const page = Math.max(1, Number(c.req.query('page') ?? 1));
    const pageSize = Math.max(1, Number(c.req.query('pageSize') ?? 10));
    const conditions = [];
    if (role === 'student') {
        conditions.push(eq(submissions.userId, userId));
    }
    if (problemId)
        conditions.push(eq(submissions.problemId, Number(problemId)));
    if (status)
        conditions.push(eq(submissions.status, status));
    const where = conditions.length ? and(...conditions) : undefined;
    const totalRows = await db.select({ value: count() }).from(submissions).where(where);
    const total = totalRows[0]?.value ?? 0;
    const list = await db
        .select({
        id: submissions.id,
        problemId: submissions.problemId,
        userId: submissions.userId,
        username: users.username,
        language: submissions.language,
        status: submissions.status,
        score: submissions.score,
        timeUsed: submissions.timeUsed,
        memoryUsed: submissions.memoryUsed,
        submittedAt: submissions.submittedAt,
        problemTitle: problems.title
    })
        .from(submissions)
        .innerJoin(users, eq(users.id, submissions.userId))
        .innerJoin(problems, eq(problems.id, submissions.problemId))
        .where(where)
        .orderBy(desc(submissions.id))
        .limit(pageSize)
        .offset((page - 1) * pageSize);
    return c.json({ code: 0, data: { list, total, page, pageSize } });
});
// 我的提交（学生快捷入口）
submissionRoutes.get('/mine', async (c) => {
    const userId = c.get('userId');
    const list = await db
        .select({
        id: submissions.id,
        problemId: submissions.problemId,
        problemTitle: problems.title,
        language: submissions.language,
        status: submissions.status,
        score: submissions.score,
        timeUsed: submissions.timeUsed,
        memoryUsed: submissions.memoryUsed,
        submittedAt: submissions.submittedAt
    })
        .from(submissions)
        .innerJoin(problems, eq(problems.id, submissions.problemId))
        .where(eq(submissions.userId, userId))
        .orderBy(desc(submissions.id))
        .limit(50);
    return c.json({ code: 0, data: list });
});
// 提交详情
submissionRoutes.get('/:id', async (c) => {
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id))
        return c.json({ code: 400, message: '参数不合法' }, 400);
    const [row] = await db
        .select({
        submission: submissions,
        problemTitle: problems.title,
        username: users.username
    })
        .from(submissions)
        .innerJoin(problems, eq(problems.id, submissions.problemId))
        .innerJoin(users, eq(users.id, submissions.userId))
        .where(eq(submissions.id, id))
        .limit(1);
    if (!row)
        return c.json({ code: 404, message: '提交不存在' }, 404);
    const role = c.get('role');
    const userId = c.get('userId');
    const isOwner = row.submission.userId === userId;
    const canViewCode = role === 'admin' || role === 'teacher' || isOwner;
    if (!canViewCode) {
        return c.json({ code: 403, message: '无权限查看该提交' }, 403);
    }
    return c.json({
        code: 0,
        data: {
            ...row.submission,
            problemTitle: row.problemTitle,
            username: row.username
        }
    });
});
