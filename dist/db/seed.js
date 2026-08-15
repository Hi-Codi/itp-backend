import { eq } from 'drizzle-orm';
import { hashPassword } from '../utils/password.js';
import { db } from './client.js';
import { assignments, assignmentProblems, classes, classMembers, contestProblems, contests, courseLessons, courses, problems, testCases, users } from './schema.js';
async function createUserIfMissing(username, password, role, name) {
    const [existing] = await db.select().from(users).where(eq(users.username, username)).limit(1);
    if (existing)
        return existing;
    const passwordHash = await hashPassword(password);
    const [created] = await db
        .insert(users)
        .values({ username, passwordHash, role, name })
        .returning();
    console.log(`[seed] 创建用户 ${username}`);
    return created;
}
async function createProblem(data, cases, createdBy) {
    const [problem] = await db
        .insert(problems)
        .values({
        ...data,
        hint: '',
        timeLimit: 1000,
        memoryLimit: 256,
        isPublic: true,
        status: 'approved',
        createdBy
    })
        .returning();
    await db.insert(testCases).values(cases.map((tc, idx) => ({
        problemId: problem.id,
        input: tc.input,
        expectedOutput: tc.expectedOutput,
        isSample: tc.isSample ?? false,
        sortOrder: idx
    })));
    console.log(`[seed] 创建题目 ${data.title} (${problem.id})`);
    return problem;
}
async function main() {
    console.log('[seed] 开始初始化数据...');
    const admin = await createUserIfMissing('admin', 'admin123', 'admin', '系统管理员');
    const teacher = await createUserIfMissing('teacher', 'teacher123', 'teacher', '张老师');
    const student = await createUserIfMissing('student', 'student123', 'student', '李同学');
    // 班级
    let clsId = null;
    const [existingClass] = await db
        .select()
        .from(classes)
        .where(eq(classes.name, '入门班'))
        .limit(1);
    if (existingClass) {
        clsId = existingClass.id;
    }
    else {
        const [cls] = await db
            .insert(classes)
            .values({ name: '入门班', teacherId: teacher.id })
            .returning();
        clsId = cls.id;
        console.log(`[seed] 创建班级 入门班 (${cls.id})`);
    }
    // 学生入班
    const [existingMember] = await db
        .select()
        .from(classMembers)
        .where(eq(classMembers.studentId, student.id))
        .limit(1);
    if (!existingMember && clsId) {
        await db.insert(classMembers).values({ classId: clsId, studentId: student.id });
    }
    await db.update(users).set({ classId: clsId }).where(eq(users.id, student.id));
    // 示例题目
    await createProblem({
        title: 'A + B Problem',
        description: '给定两个整数 a 和 b，计算并输出它们的和。',
        inputDesc: '一行两个整数 a 和 b，用空格分隔。',
        outputDesc: '输出一个整数，表示 a + b 的结果。',
        sampleInput: '1 2',
        sampleOutput: '3',
        difficulty: 3,
        tags: ['入门']
    }, [
        { input: '1 2', expectedOutput: '3', isSample: true },
        { input: '100 200', expectedOutput: '300' },
        { input: '-5 8', expectedOutput: '3' }
    ], teacher.id);
    await createProblem({
        title: '最大值',
        description: '给定三个整数，输出其中的最大值。',
        inputDesc: '一行三个整数 a、b、c。',
        outputDesc: '输出三个数中的最大值。',
        sampleInput: '3 1 2',
        sampleOutput: '3',
        difficulty: 3,
        tags: ['入门', '分支']
    }, [
        { input: '3 1 2', expectedOutput: '3', isSample: true },
        { input: '5 5 5', expectedOutput: '5' },
        { input: '10 20 15', expectedOutput: '20' }
    ], teacher.id);
    await createProblem({
        title: '奇偶判断',
        description: '给定一个正整数 n，判断它是奇数还是偶数。若为奇数输出 Odd，否则输出 Even。',
        inputDesc: '一个正整数 n。',
        outputDesc: '输出 Odd 或 Even。',
        sampleInput: '3',
        sampleOutput: 'Odd',
        difficulty: 3,
        tags: ['入门', '分支']
    }, [
        { input: '3', expectedOutput: 'Odd', isSample: true },
        { input: '4', expectedOutput: 'Even' },
        { input: '0', expectedOutput: 'Even' }
    ], teacher.id);
    await createProblem({
        title: '累加求和',
        description: '给定一个正整数 n，计算 1 + 2 + ... + n 的值。',
        inputDesc: '一个正整数 n。',
        outputDesc: '输出 1 到 n 的和。',
        sampleInput: '10',
        sampleOutput: '55',
        difficulty: 6,
        tags: ['循环']
    }, [
        { input: '10', expectedOutput: '55', isSample: true },
        { input: '100', expectedOutput: '5050' },
        { input: '1', expectedOutput: '1' }
    ], teacher.id);
    // 课程
    let courseId = null;
    const [existingCourse] = await db
        .select()
        .from(courses)
        .where(eq(courses.title, 'C++ 编程基础'))
        .limit(1);
    if (existingCourse) {
        courseId = existingCourse.id;
    }
    else {
        const [course] = await db
            .insert(courses)
            .values({ title: 'C++ 编程基础', description: '面向信息学竞赛零基础学员的 C++ 入门课程。', teacherId: teacher.id })
            .returning();
        courseId = course.id;
        console.log(`[seed] 创建课程 C++ 编程基础 (${course.id})`);
    }
    if (courseId) {
        const [existingLesson] = await db
            .select()
            .from(courseLessons)
            .where(eq(courseLessons.title, '第一课：认识 C++'))
            .limit(1);
        if (!existingLesson) {
            await db.insert(courseLessons).values({
                courseId,
                title: '第一课：认识 C++',
                content: 'C++ 是一种编译型语言，信息学竞赛中最常用的语言之一。\n\n```cpp\n#include <iostream>\nusing namespace std;\nint main() {\n    cout << "Hello, World!" << endl;\n    return 0;\n}\n```',
                sortOrder: 0
            });
            console.log('[seed] 创建课时 第一课：认识 C++');
        }
    }
    // 作业
    let assignmentId = null;
    const [existingAssignment] = await db
        .select()
        .from(assignments)
        .where(eq(assignments.title, '第一周作业'))
        .limit(1);
    if (existingAssignment) {
        assignmentId = existingAssignment.id;
    }
    else {
        const [assignment] = await db
            .insert(assignments)
            .values({
            title: '第一周作业',
            description: '完成入门题，巩固基础。',
            courseId,
            classId: clsId,
            teacherId: teacher.id,
            startTime: new Date(),
            endTime: new Date(Date.now() + 30 * 24 * 3600 * 1000)
        })
            .returning();
        assignmentId = assignment.id;
        console.log(`[seed] 创建作业 第一周作业 (${assignment.id})`);
    }
    if (assignmentId) {
        const problemRows = await db.select({ id: problems.id }).from(problems);
        if (problemRows.length) {
            const [existingLink] = await db
                .select()
                .from(assignmentProblems)
                .where(eq(assignmentProblems.assignmentId, assignmentId))
                .limit(1);
            if (!existingLink) {
                await db.insert(assignmentProblems).values(problemRows.map((p, idx) => ({ assignmentId: assignmentId, problemId: p.id, sortOrder: idx })));
                console.log('[seed] 绑定作业题目');
            }
        }
    }
    // 模拟赛
    const [existingContest] = await db
        .select()
        .from(contests)
        .where(eq(contests.title, '入门模拟赛'))
        .limit(1);
    if (!existingContest) {
        const [contest] = await db
            .insert(contests)
            .values({
            title: '入门模拟赛',
            description: '检验学习成果的入门级模拟赛。',
            startTime: new Date(),
            endTime: new Date(Date.now() + 7 * 24 * 3600 * 1000),
            isPublic: true,
            createdBy: teacher.id
        })
            .returning();
        console.log(`[seed] 创建模拟赛 入门模拟赛 (${contest.id})`);
        const problemRows = await db.select({ id: problems.id }).from(problems);
        await db.insert(contestProblems).values(problemRows.map((p, idx) => ({ contestId: contest.id, problemId: p.id, score: 100, sortOrder: idx })));
        console.log('[seed] 绑定比赛题目');
    }
    console.log('[seed] 初始化完成');
    console.log('========================================');
    console.log('默认账号：');
    console.log('  管理员: admin / admin123');
    console.log('  教师:   teacher / teacher123');
    console.log('  学生:   student / student123');
    console.log('========================================');
    process.exit(0);
}
main().catch((err) => {
    console.error('[seed] 初始化失败', err);
    process.exit(1);
});
