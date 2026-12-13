import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'

import { db } from '../../db/client.js'
import { classCourses, classMembers, classes, users } from '../../db/schema.js'
import {
  classesAddStudentsCommand,
  classesCreateCommand,
  classesRemoveStudentsCommand,
  classesSetCoursesCommand
} from '../../cli/commands/classes.js'
import { createCourse, createUser } from '../helpers/factory.js'
import { cliContext } from '../helpers/cli.js'

describe('CLI 班级命令', () => {
  it('创建班级、批量入班、设置课程、移出学生', async () => {
    const ctx = await cliContext({ apply: true, yes: true })
    const teacher = await createUser({ username: 'cli_class_teacher', role: 'teacher' })
    const student1 = await createUser({ username: 'cli_class_s1', role: 'student' })
    const student2 = await createUser({ username: 'cli_class_s2', role: 'student' })
    const course1 = await createCourse({ title: 'CLI 课程 1', teacherId: teacher.id })
    const course2 = await createCourse({ title: 'CLI 课程 2', teacherId: teacher.id })

    await classesCreateCommand(ctx, {
      name: 'CLI 入门班',
      teacher: teacher.username
    })
    const [cls] = await db.select().from(classes).where(eq(classes.name, 'CLI 入门班')).limit(1)
    expect(cls).toBeTruthy()

    await classesAddStudentsCommand(ctx, String(cls!.id), [student1.username, student2.username])
    const members = await db.select().from(classMembers).where(eq(classMembers.classId, cls!.id))
    expect(members).toHaveLength(2)

    const [afterAdd] = await db.select().from(users).where(eq(users.id, student1.id))
    expect(afterAdd?.classId).toBe(cls!.id)

    await classesSetCoursesCommand(ctx, String(cls!.id), `${course1.id},${course2.id}`)
    const courses = await db
      .select()
      .from(classCourses)
      .where(eq(classCourses.classId, cls!.id))
    expect(courses).toHaveLength(2)

    await classesRemoveStudentsCommand(ctx, String(cls!.id), [student2.username])
    const afterRemove = await db.select().from(classMembers).where(eq(classMembers.classId, cls!.id))
    expect(afterRemove).toHaveLength(1)
  })
})
