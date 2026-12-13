import { eq } from 'drizzle-orm'

import { db } from '../../db/client.js'
import {
  assignmentProblems,
  assignments,
  classMembers,
  classes,
  courses,
  problems,
  submissions,
  testCases,
  users
} from '../../db/schema.js'
import { hashPassword } from '../../utils/password.js'
import { signToken } from '../../utils/token.js'

export type TestRole = 'student' | 'teacher' | 'admin'

export async function createUser(input: {
  username: string
  role?: TestRole
  classId?: number | null
  name?: string
}) {
  const passwordHash = await hashPassword('test123')
  const [user] = await db
    .insert(users)
    .values({
      username: input.username,
      passwordHash,
      role: input.role ?? 'student',
      name: input.name ?? input.username,
      classId: input.classId ?? null
    })
    .returning()
  return user
}

export async function createClass(input: { name: string; teacherId?: number | null }) {
  const [cls] = await db
    .insert(classes)
    .values({ name: input.name, teacherId: input.teacherId ?? null })
    .returning()
  return cls
}

export async function addClassMember(classId: number, studentId: number) {
  await db.insert(classMembers).values({ classId, studentId })
  await db.update(users).set({ classId }).where(eq(users.id, studentId))
}

export async function createCourse(input: { title?: string; teacherId?: number }) {
  const [course] = await db
    .insert(courses)
    .values({
      title: input.title ?? 'CLI 测试课程',
      description: '测试课程',
      teacherId: input.teacherId ?? null
    })
    .returning()
  return course
}

export async function createProblem(input: {
  title?: string
  createdBy: number
  status?: 'draft' | 'pending' | 'approved' | 'rejected'
  isPublic?: boolean
}) {
  const [problem] = await db
    .insert(problems)
    .values({
      title: input.title ?? 'P0 测试题',
      description: '题目描述',
      inputDesc: '输入描述',
      outputDesc: '输出描述',
      sampleInput: '1 2',
      sampleOutput: '3',
      difficulty: 1,
      tags: ['测试'],
      timeLimit: 1000,
      memoryLimit: 256,
      isPublic: input.isPublic ?? true,
      status: input.status ?? 'approved',
      createdBy: input.createdBy
    })
    .returning()
  return problem
}

export async function createTestCase(input: {
  problemId: number
  input: string
  expectedOutput: string
  isSample?: boolean
  sortOrder?: number
}) {
  const [testCase] = await db
    .insert(testCases)
    .values({
      problemId: input.problemId,
      input: input.input,
      expectedOutput: input.expectedOutput,
      isSample: input.isSample ?? false,
      sortOrder: input.sortOrder ?? 0
    })
    .returning()
  return testCase
}

export async function createAssignment(input: {
  title?: string
  teacherId: number
  problemIds: number[]
  classId?: number | null
  startTime?: Date
  endTime?: Date
}) {
  const [assignment] = await db
    .insert(assignments)
    .values({
      title: input.title ?? 'P0 测试作业',
      description: '作业描述',
      teacherId: input.teacherId,
      classId: input.classId ?? null,
      startTime: input.startTime ?? new Date(Date.now() - 60_000),
      endTime: input.endTime ?? new Date(Date.now() + 60 * 60_000)
    })
    .returning()
  if (input.problemIds.length) {
    await db.insert(assignmentProblems).values(
      input.problemIds.map((problemId, index) => ({
        assignmentId: assignment.id,
        problemId,
        sortOrder: index
      }))
    )
  }
  return assignment
}

export async function createSubmission(input: {
  problemId: number
  userId: number
  assignmentId?: number | null
  contestId?: number | null
  status?: string
  score?: number
  code?: string
  judgeDetail?: unknown[]
}) {
  const [submission] = await db
    .insert(submissions)
    .values({
      problemId: input.problemId,
      userId: input.userId,
      assignmentId: input.assignmentId ?? null,
      contestId: input.contestId ?? null,
      status: input.status ?? 'wrong_answer',
      score: input.score ?? 0,
      code: input.code ?? 'int main() { return 0; }',
      language: 'cpp',
      judgeDetail: (input.judgeDetail ?? []) as never
    })
    .returning()
  return submission
}

export async function authHeaders(user: { id: number; username: string; role: string }) {
  const token = await signToken({
    userId: user.id,
    username: user.username,
    role: user.role
  })
  return { Authorization: `Bearer ${token}` }
}
