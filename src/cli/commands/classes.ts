import { and, count, eq } from 'drizzle-orm'

import { db } from '../../db/client.js'
import { classCourses, classMembers, classes, courses, users } from '../../db/schema.js'
import type { CliContext } from '../context.js'
import { CliError } from '../lib/errors.js'
import { mutate } from '../lib/safety.js'
import { resolveClass, resolveUser } from '../lib/resolve.js'
import { parseIntList } from '../lib/parse.js'

export async function classesListCommand(ctx: CliContext): Promise<void> {
  const rows = await ctx.pool.query<{
    id: number
    name: string
    teacher_username: string | null
    teacher_name: string | null
    student_count: number
    course_count: number
    assignment_count: number
    contest_count: number
  }>(
    `SELECT c.id, c.name,
            u.username AS teacher_username, u.name AS teacher_name,
            (SELECT count(*)::int FROM class_members cm WHERE cm.class_id = c.id) AS student_count,
            (SELECT count(*)::int FROM class_courses cc WHERE cc.class_id = c.id) AS course_count,
            (SELECT count(*)::int FROM assignments a
              WHERE a.class_id = c.id
                 OR EXISTS (SELECT 1 FROM assignment_classes ac WHERE ac.assignment_id = a.id AND ac.class_id = c.id)) AS assignment_count,
            (SELECT count(*)::int FROM contests ct
              WHERE ct.class_id = c.id
                 OR EXISTS (SELECT 1 FROM contest_classes ctc WHERE ctc.contest_id = ct.id AND ctc.class_id = c.id)) AS contest_count
     FROM classes c
     LEFT JOIN users u ON u.id = c.teacher_id
     ORDER BY c.id`
  )

  const data = rows.rows.map((row) => ({
    id: row.id,
    name: row.name,
    teacher: row.teacher_name || row.teacher_username || '',
    students: Number(row.student_count),
    courses: Number(row.course_count),
    assignments: Number(row.assignment_count),
    contests: Number(row.contest_count)
  }))

  if (ctx.json) {
    ctx.output.jsonOut(data)
    return
  }
  ctx.output.title('班级列表')
  ctx.output.table(data, [
    { key: 'id', label: 'ID', width: 6 },
    { key: 'name', label: '班级' },
    { key: 'teacher', label: '教师' },
    { key: 'students', label: '学生' },
    { key: 'courses', label: '课程' },
    { key: 'assignments', label: '作业' },
    { key: 'contests', label: '比赛' }
  ])
}

export async function classesShowCommand(ctx: CliContext, ref: string): Promise<void> {
  const cls = await resolveClass(ref)
  const [members, courseRows, assignmentResult, contestResult] = await Promise.all([
    db
      .select({
        studentId: users.id,
        username: users.username,
        name: users.name
      })
      .from(classMembers)
      .innerJoin(users, eq(users.id, classMembers.studentId))
      .where(eq(classMembers.classId, cls.id)),
    db
      .select({ id: courses.id, title: courses.title })
      .from(classCourses)
      .innerJoin(courses, eq(courses.id, classCourses.courseId))
      .where(eq(classCourses.classId, cls.id)),
    ctx.pool.query<{ id: number; title: string; start_time: Date; end_time: Date }>(
      `SELECT a.id, a.title, a.start_time, a.end_time
       FROM assignments a
       WHERE a.class_id = $1
          OR EXISTS (SELECT 1 FROM assignment_classes ac WHERE ac.assignment_id = a.id AND ac.class_id = $1)
       ORDER BY a.id DESC`,
      [cls.id]
    ),
    ctx.pool.query<{ id: number; title: string; start_time: Date; end_time: Date }>(
      `SELECT c.id, c.title, c.start_time, c.end_time
       FROM contests c
       WHERE c.class_id = $1
          OR EXISTS (SELECT 1 FROM contest_classes cc WHERE cc.contest_id = c.id AND cc.class_id = $1)
       ORDER BY c.id DESC`,
      [cls.id]
    )
  ])
  const assignmentRows = assignmentResult.rows.map((row) => ({
    id: row.id,
    title: row.title,
    startTime: row.start_time,
    endTime: row.end_time
  }))
  const contestRows = contestResult.rows.map((row) => ({
    id: row.id,
    title: row.title,
    startTime: row.start_time,
    endTime: row.end_time
  }))

  const data = { class: cls, members, courses: courseRows, assignments: assignmentRows, contests: contestRows }
  if (ctx.json) {
    ctx.output.jsonOut(data)
    return
  }
  ctx.output.title(`班级 #${cls.id} ${cls.name}`)
  ctx.output.kv({ 学生数: members.length, 课程数: courseRows.length, 作业数: assignmentRows.length, 比赛数: contestRows.length })
  ctx.output.title('成员')
  ctx.output.table(members, [
    { key: 'studentId', label: 'ID' },
    { key: 'username', label: '用户名' },
    { key: 'name', label: '姓名' }
  ])
  ctx.output.title('课程')
  ctx.output.table(courseRows, [
    { key: 'id', label: 'ID' },
    { key: 'title', label: '课程' }
  ])
}

export interface ClassesCreateOptions {
  name: string
  teacher?: string
  courseIds?: number[]
}

export async function classesCreateCommand(
  ctx: CliContext,
  options: ClassesCreateOptions
): Promise<void> {
  const teacher = options.teacher ? await resolveUser(options.teacher) : null
  if (teacher && teacher.role !== 'teacher' && teacher.role !== 'admin') {
    throw new CliError('教师账号必须是 teacher 或 admin', 2)
  }

  const result = await mutate(
    ctx,
    {
      summary: `创建班级 ${options.name}`,
      details: [`教师：${teacher?.username ?? '未分配'}`, `课程：${options.courseIds?.join(',') ?? '无'}`],
      affected: 1
    },
    async () =>
      db.transaction(async (tx) => {
        const [created] = await tx
          .insert(classes)
          .values({ name: options.name, teacherId: teacher?.id ?? null })
          .returning()
        if (created && options.courseIds?.length) {
          await tx
            .insert(classCourses)
            .values(options.courseIds.map((courseId) => ({ classId: created.id, courseId })))
        }
        return created
      }),
    { action: 'cli_classes_create', detail: `创建班级 ${options.name}` }
  )
  if (result && ctx.json) ctx.output.jsonOut(result)
}

export async function classesRenameCommand(
  ctx: CliContext,
  ref: string,
  newName: string
): Promise<void> {
  const cls = await resolveClass(ref)
  const result = await mutate(
    ctx,
    { summary: `重命名班级 ${cls.name} -> ${newName}`, affected: 1 },
    async () => {
      await db.update(classes).set({ name: newName }).where(eq(classes.id, cls.id))
      return { id: cls.id, name: newName }
    },
    { action: 'cli_classes_rename', detail: `班级 ${cls.name} 重命名为 ${newName}` }
  )
  if (result && ctx.json) ctx.output.jsonOut(result)
}

export async function classesAddStudentsCommand(
  ctx: CliContext,
  ref: string,
  refs: string[]
): Promise<void> {
  const cls = await resolveClass(ref)
  const students = await Promise.all(refs.map((item) => resolveUser(item)))
  for (const student of students) {
    if (student.role !== 'student') throw new CliError(`${student.username} 不是学生`, 2)
  }

  const result = await mutate(
    ctx,
    {
      summary: `将 ${students.length} 名学生加入班级 ${cls.name}`,
      details: students.map((student) => `${student.username}（${student.name}）`),
      affected: students.length
    },
    async () =>
      db.transaction(async (tx) => {
        let added = 0
        for (const student of students) {
          const inserted = await tx
            .insert(classMembers)
            .values({ classId: cls.id, studentId: student.id })
            .onConflictDoNothing()
            .returning({ id: classMembers.id })
          if (inserted.length) added++
          await tx.update(users).set({ classId: cls.id }).where(eq(users.id, student.id))
        }
        return { added, total: students.length }
      }),
    { action: 'cli_classes_add_students', detail: `班级 ${cls.name} 加入 ${students.length} 名学生` }
  )
  if (result && ctx.json) ctx.output.jsonOut(result)
}

export async function classesRemoveStudentsCommand(
  ctx: CliContext,
  ref: string,
  refs: string[]
): Promise<void> {
  const cls = await resolveClass(ref)
  const students = await Promise.all(refs.map((item) => resolveUser(item)))

  const result = await mutate(
    ctx,
    {
      summary: `从班级 ${cls.name} 移除 ${students.length} 名学生`,
      details: students.map((student) => `${student.username}（${student.name}）`),
      affected: students.length,
      danger: true,
      confirmText: cls.name
    },
    async () =>
      db.transaction(async (tx) => {
        for (const student of students) {
          await tx
            .delete(classMembers)
            .where(and(eq(classMembers.classId, cls.id), eq(classMembers.studentId, student.id)))
          await tx
            .update(users)
            .set({ classId: null })
            .where(and(eq(users.id, student.id), eq(users.classId, cls.id)))
        }
        return { removed: students.length }
      }),
    { action: 'cli_classes_remove_students', detail: `班级 ${cls.name} 移除 ${students.length} 名学生` }
  )
  if (result && ctx.json) ctx.output.jsonOut(result)
}

export async function classesSetCoursesCommand(
  ctx: CliContext,
  ref: string,
  courseIdsRaw: string
): Promise<void> {
  const cls = await resolveClass(ref)
  const courseIds = parseIntList(courseIdsRaw, '课程 ID')
  const result = await mutate(
    ctx,
    {
      summary: `设置班级 ${cls.name} 的课程`,
      details: [`课程 ID：${courseIds.join(',') || '无'}`],
      affected: courseIds.length
    },
    async () =>
      db.transaction(async (tx) => {
        await tx.delete(classCourses).where(eq(classCourses.classId, cls.id))
        if (courseIds.length) {
          await tx
            .insert(classCourses)
            .values(courseIds.map((courseId) => ({ classId: cls.id, courseId })))
        }
        return { classId: cls.id, courseIds }
      }),
    { action: 'cli_classes_set_courses', detail: `班级 ${cls.name} 设置课程 ${courseIds.join(',')}` }
  )
  if (result && ctx.json) ctx.output.jsonOut(result)
}

export async function classesDeleteCommand(ctx: CliContext, ref: string): Promise<void> {
  const cls = await resolveClass(ref)
  const [memberCount, courseCount, assignmentResult, contestResult] = await Promise.all([
    db.select({ value: count() }).from(classMembers).where(eq(classMembers.classId, cls.id)),
    db.select({ value: count() }).from(classCourses).where(eq(classCourses.classId, cls.id)),
    ctx.pool.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM assignments a
       WHERE a.class_id = $1
          OR EXISTS (SELECT 1 FROM assignment_classes ac WHERE ac.assignment_id = a.id AND ac.class_id = $1)`,
      [cls.id]
    ),
    ctx.pool.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM contests c
       WHERE c.class_id = $1
          OR EXISTS (SELECT 1 FROM contest_classes cc WHERE cc.contest_id = c.id AND cc.class_id = $1)`,
      [cls.id]
    )
  ])
  const assignmentCount = assignmentResult.rows[0]?.count ?? 0
  const contestCount = contestResult.rows[0]?.count ?? 0

  const result = await mutate(
    ctx,
    {
      summary: `删除班级 ${cls.name}`,
      details: [
        `学生：${memberCount[0]?.value ?? 0}`,
        `课程：${courseCount[0]?.value ?? 0}`,
        `作业：${assignmentCount}`,
        `比赛：${contestCount}`
      ],
      affected: 1,
      danger: true,
      confirmText: cls.name
    },
    async () => {
      await db.delete(classes).where(eq(classes.id, cls.id))
      return { id: cls.id, name: cls.name }
    },
    { action: 'cli_classes_delete', detail: `删除班级 ${cls.name}` }
  )
  if (result && ctx.json) ctx.output.jsonOut(result)
}
