import { and, asc, count, desc, eq, gte, inArray } from 'drizzle-orm';
import { Hono } from 'hono';
import { db } from '../db/client.js';
import { auditLogs, classes, classMembers, problems, submissions, users } from '../db/schema.js';
import { authMiddleware } from '../middleware/auth.js';
import { requireRole } from '../middleware/role.js';
export const statsRoutes = new Hono();
statsRoutes.use('*', authMiddleware);
// 教师是否教授该学生（学生属于教师所带班级）
async function isTeacherOfStudent(teacherId, studentId) {
    const myClasses = await db
        .select({ id: classes.id })
        .from(classes)
        .where(eq(classes.teacherId, teacherId));
    if (!myClasses.length)
        return false;
    const member = await db
        .select({ id: classMembers.id })
        .from(classMembers)
        .where(and(eq(classMembers.studentId, studentId), inArray(classMembers.classId, myClasses.map((c) => c.id))))
        .limit(1);
    return !!member.length;
}
// 管理端：平台概览统计
statsRoutes.get('/overview', async (c) => {
    const userCount = await db.select({ value: count() }).from(users);
    const problemCount = await db.select({ value: count() }).from(problems);
    const submissionCount = await db.select({ value: count() }).from(submissions);
    const acCount = await db
        .select({ value: count() })
        .from(submissions)
        .where(eq(submissions.status, 'accepted'));
    const roleCounts = await db
        .select({ role: users.role, cnt: count() })
        .from(users)
        .groupBy(users.role);
    return c.json({
        code: 0,
        data: {
            users: userCount[0]?.value ?? 0,
            problems: problemCount[0]?.value ?? 0,
            submissions: submissionCount[0]?.value ?? 0,
            accepted: acCount[0]?.value ?? 0,
            roleCounts
        }
    });
});
// 学生端：我的做题统计
statsRoutes.get('/me', async (c) => {
    const userId = c.get('userId');
    const total = await db
        .select({ value: count() })
        .from(submissions)
        .where(eq(submissions.userId, userId));
    const accepted = await db
        .select({ value: count() })
        .from(submissions)
        .where(and(eq(submissions.userId, userId), eq(submissions.status, 'accepted')));
    const solvedProblems = await db
        .select({ problemId: submissions.problemId })
        .from(submissions)
        .where(and(eq(submissions.userId, userId), eq(submissions.status, 'accepted')))
        .groupBy(submissions.problemId);
    // 近 14 天提交趋势
    const since = new Date(Date.now() - 13 * 24 * 3600 * 1000);
    const trendRows = await db
        .select({ submittedAt: submissions.submittedAt })
        .from(submissions)
        .where(and(eq(submissions.userId, userId), gte(submissions.submittedAt, since)));
    const trendMap = new Map();
    for (let i = 13; i >= 0; i--) {
        const d = new Date(Date.now() - i * 24 * 3600 * 1000);
        trendMap.set(d.toISOString().slice(0, 10), 0);
    }
    for (const r of trendRows) {
        const key = new Date(r.submittedAt).toISOString().slice(0, 10);
        if (trendMap.has(key))
            trendMap.set(key, (trendMap.get(key) ?? 0) + 1);
    }
    const trend = [...trendMap.entries()].map(([date, count]) => ({ date, count }));
    // 已通过题目的难度分布
    const solvedIds = solvedProblems.map((r) => r.problemId);
    const difficultyCount = {};
    if (solvedIds.length) {
        const diffRows = await db
            .select({ difficulty: problems.difficulty })
            .from(problems)
            .where(inArray(problems.id, solvedIds));
        for (const r of diffRows) {
            difficultyCount[r.difficulty] = (difficultyCount[r.difficulty] ?? 0) + 1;
        }
    }
    const difficulty = Array.from({ length: 10 }, (_, i) => ({
        level: i + 1,
        count: difficultyCount[i + 1] ?? 0
    }));
    const totalCount = total[0]?.value ?? 0;
    const acceptedCount = accepted[0]?.value ?? 0;
    // 语言分布
    const langRows = await db
        .select({ language: submissions.language, cnt: count() })
        .from(submissions)
        .where(eq(submissions.userId, userId))
        .groupBy(submissions.language);
    const language = langRows.map((r) => ({ language: r.language, count: r.cnt }));
    return c.json({
        code: 0,
        data: {
            submissions: totalCount,
            accepted: acceptedCount,
            solvedProblems: solvedProblems.length,
            acceptRate: totalCount ? Math.round((acceptedCount / totalCount) * 100) : 0,
            trend,
            difficulty,
            language
        }
    });
});
// 教师端：我的学生列表（教师只返回自己带的班级的学生；管理员返回全部学生）
statsRoutes.get('/students', requireRole('teacher', 'admin'), async (c) => {
    const role = c.get('role');
    const userId = c.get('userId');
    if (role === 'admin') {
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
    }
    const myClasses = await db
        .select({ id: classes.id })
        .from(classes)
        .where(eq(classes.teacherId, userId));
    const classIds = myClasses.map((c) => c.id);
    if (!classIds.length)
        return c.json({ code: 0, data: [] });
    const rows = await db
        .select({
        id: users.id,
        username: users.username,
        name: users.name,
        classId: users.classId
    })
        .from(classMembers)
        .innerJoin(users, eq(users.id, classMembers.studentId))
        .where(inArray(classMembers.classId, classIds))
        .orderBy(asc(users.id));
    return c.json({ code: 0, data: rows });
});
// 教师端：学生统计（教师仅可查看自己带的班级的学生）
statsRoutes.get('/student/:id', async (c) => {
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id))
        return c.json({ code: 400, message: '参数不合法' }, 400);
    const role = c.get('role');
    if (role === 'student')
        return c.json({ code: 403, message: '无权限' }, 403);
    if (role === 'teacher' && !(await isTeacherOfStudent(c.get('userId'), id))) {
        return c.json({ code: 403, message: '无权限查看该学生的统计' }, 403);
    }
    const total = await db
        .select({ value: count() })
        .from(submissions)
        .where(eq(submissions.userId, id));
    const accepted = await db
        .select({ value: count() })
        .from(submissions)
        .where(and(eq(submissions.userId, id), eq(submissions.status, 'accepted')));
    const solvedRows = await db
        .select({ problemId: submissions.problemId })
        .from(submissions)
        .where(and(eq(submissions.userId, id), eq(submissions.status, 'accepted')))
        .groupBy(submissions.problemId);
    return c.json({
        code: 0,
        data: {
            submissions: total[0]?.value ?? 0,
            accepted: accepted[0]?.value ?? 0,
            solvedProblems: solvedRows.length
        }
    });
});
// 管理端：操作日志（审计）
statsRoutes.get('/audit-logs', requireRole('admin'), async (c) => {
    const list = await db
        .select()
        .from(auditLogs)
        .orderBy(desc(auditLogs.id))
        .limit(200);
    return c.json({ code: 0, data: list });
});
// 教师端：单学生完整档案（基础信息 + 统计 + 最近提交）
statsRoutes.get('/student/:id/archive', requireRole('teacher', 'admin'), async (c) => {
    const studentId = Number(c.req.param('id'));
    if (!Number.isInteger(studentId))
        return c.json({ code: 400, message: '参数不合法' }, 400);
    const role = c.get('role');
    if (role === 'teacher' && !(await isTeacherOfStudent(c.get('userId'), studentId))) {
        return c.json({ code: 403, message: '无权限查看该学生档案' }, 403);
    }
    const [stu] = await db.select().from(users).where(eq(users.id, studentId)).limit(1);
    if (!stu)
        return c.json({ code: 404, message: '学生不存在' }, 404);
    const total = await db
        .select({ value: count() })
        .from(submissions)
        .where(eq(submissions.userId, studentId));
    const accepted = await db
        .select({ value: count() })
        .from(submissions)
        .where(and(eq(submissions.userId, studentId), eq(submissions.status, 'accepted')));
    const solved = await db
        .select({ problemId: submissions.problemId })
        .from(submissions)
        .where(and(eq(submissions.userId, studentId), eq(submissions.status, 'accepted')))
        .groupBy(submissions.problemId);
    const recent = await db
        .select({
        problemId: submissions.problemId,
        status: submissions.status,
        score: submissions.score,
        submittedAt: submissions.submittedAt
    })
        .from(submissions)
        .where(eq(submissions.userId, studentId))
        .orderBy(desc(submissions.id))
        .limit(20);
    return c.json({
        code: 0,
        data: {
            user: { id: stu.id, username: stu.username, name: stu.name, email: stu.email, classId: stu.classId, createdAt: stu.createdAt },
            stats: {
                submissions: total[0]?.value ?? 0,
                accepted: accepted[0]?.value ?? 0,
                solvedProblems: solved.length
            },
            recent
        }
    });
});
// 管理端：判题队列状态
statsRoutes.get('/judge', requireRole('admin'), async (c) => {
    const pending = await db
        .select({ value: count() })
        .from(submissions)
        .where(eq(submissions.status, 'pending'));
    const judging = await db
        .select({ value: count() })
        .from(submissions)
        .where(eq(submissions.status, 'judging'));
    return c.json({
        code: 0,
        data: { pending: pending[0]?.value ?? 0, judging: judging[0]?.value ?? 0 }
    });
});
// 教师端：班级横向对比（本班学生数/提交/AC）
statsRoutes.get('/classes/compare', requireRole('teacher', 'admin'), async (c) => {
    const role = c.get('role');
    const classesWhere = role === 'admin' ? undefined : eq(classes.teacherId, c.get('userId'));
    const cls = await db.select().from(classes).where(classesWhere);
    const result = [];
    for (const cl of cls) {
        const memberRows = await db
            .select({ studentId: classMembers.studentId })
            .from(classMembers)
            .where(eq(classMembers.classId, cl.id));
        const studentIds = memberRows.map((m) => m.studentId);
        const subs = studentIds.length
            ? await db
                .select({ userId: submissions.userId, status: submissions.status })
                .from(submissions)
                .where(inArray(submissions.userId, studentIds))
            : [];
        const acUsers = new Set(subs.filter((s) => s.status === 'accepted').map((s) => s.userId));
        result.push({
            id: cl.id,
            name: cl.name,
            studentCount: studentIds.length,
            submissionCount: subs.length,
            acCount: acUsers.size
        });
    }
    return c.json({ code: 0, data: result });
});
// 管理端：一键备份关键数据
statsRoutes.get('/backup', requireRole('admin'), async (c) => {
    const [usersAll, problemsAll, subsAll] = await Promise.all([
        db.select().from(users).orderBy(asc(users.id)),
        db.select().from(problems).orderBy(asc(problems.id)),
        db.select().from(submissions).orderBy(asc(submissions.id))
    ]);
    return c.json({
        code: 0,
        data: {
            users: usersAll,
            problems: problemsAll,
            submissions: subsAll,
            exportedAt: new Date().toISOString()
        }
    });
});
// 管理端：导出全部用户（数据备份）
statsRoutes.get('/export/users', requireRole('admin'), async (c) => {
    const list = await db
        .select({
        id: users.id,
        username: users.username,
        name: users.name,
        role: users.role,
        email: users.email,
        classId: users.classId,
        createdAt: users.createdAt
    })
        .from(users)
        .orderBy(asc(users.id));
    return c.json({ code: 0, data: list });
});
// 管理端：导出全部题目（数据备份）
statsRoutes.get('/export/problems', requireRole('admin'), async (c) => {
    const list = await db.select().from(problems).orderBy(asc(problems.id));
    return c.json({ code: 0, data: list });
});
// 教师本班学生 ID 列表
async function getTeacherStudentIds(teacherId) {
    const myClasses = await db
        .select({ id: classes.id })
        .from(classes)
        .where(eq(classes.teacherId, teacherId));
    if (!myClasses.length)
        return [];
    const memberRows = await db
        .select({ studentId: classMembers.studentId })
        .from(classMembers)
        .where(inArray(classMembers.classId, myClasses.map((c) => c.id)));
    return [...new Set(memberRows.map((m) => m.studentId))];
}
// 教师端：单题学情统计（本班对该题的提交/AC/错误类型分布）
statsRoutes.get('/problem/:id', requireRole('teacher', 'admin'), async (c) => {
    const problemId = Number(c.req.param('id'));
    if (!Number.isInteger(problemId))
        return c.json({ code: 400, message: '参数不合法' }, 400);
    const role = c.get('role');
    const userId = c.get('userId');
    const studentIds = role === 'admin' ? null : await getTeacherStudentIds(userId);
    const conditions = [eq(submissions.problemId, problemId)];
    if (studentIds)
        conditions.push(inArray(submissions.userId, studentIds));
    const subs = await db
        .select({ userId: submissions.userId, status: submissions.status })
        .from(submissions)
        .where(and(...conditions));
    const submitUserIds = new Set();
    const acUserIds = new Set();
    const statusCount = {};
    for (const s of subs) {
        submitUserIds.add(s.userId);
        if (s.status === 'accepted')
            acUserIds.add(s.userId);
        statusCount[s.status] = (statusCount[s.status] ?? 0) + 1;
    }
    return c.json({
        code: 0,
        data: {
            totalStudents: studentIds?.length ?? null,
            submittedCount: submitUserIds.size,
            acCount: acUserIds.size,
            statusCount
        }
    });
});
// 教师端：学生提交记录（教师仅可查看自己带的班级的学生）
statsRoutes.get('/student/:id/submissions', async (c) => {
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id))
        return c.json({ code: 400, message: '参数不合法' }, 400);
    const role = c.get('role');
    if (role === 'student')
        return c.json({ code: 403, message: '无权限' }, 403);
    if (role === 'teacher' && !(await isTeacherOfStudent(c.get('userId'), id))) {
        return c.json({ code: 403, message: '无权限查看该学生的提交' }, 403);
    }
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
        .where(eq(submissions.userId, id))
        .orderBy(desc(submissions.id))
        .limit(100);
    return c.json({ code: 0, data: list });
});
