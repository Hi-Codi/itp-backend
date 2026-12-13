import { describe, expect, it } from 'vitest'

import { app } from '../../app.js'
import {
  authHeaders,
  createProblem,
  createTestCase,
  createUser
} from '../helpers/factory.js'

describe('P0-1 公开题目接口隐藏测试点', () => {
  it('只返回样例测试点，并返回隐藏测试点数量', async () => {
    const teacher = await createUser({ username: 'p1_teacher', role: 'teacher' })
    const student = await createUser({ username: 'p1_student', role: 'student' })
    const problem = await createProblem({ createdBy: teacher.id })

    await createTestCase({
      problemId: problem.id,
      input: '1 2',
      expectedOutput: '3',
      isSample: true
    })
    await createTestCase({
      problemId: problem.id,
      input: '5 6',
      expectedOutput: '11',
      isSample: false
    })
    await createTestCase({
      problemId: problem.id,
      input: '7 8',
      expectedOutput: '15',
      isSample: false
    })

    const res = await app.request(`/api/problems/${problem.id}`, {
      headers: await authHeaders(student)
    })

    expect(res.status).toBe(200)
    const body = (await res.json()) as {
      data: { testCases: { input: string }[]; hiddenCaseCount: number }
    }
    expect(body.data.testCases).toHaveLength(1)
    expect(body.data.testCases[0]?.input).toBe('1 2')
    expect(body.data.hiddenCaseCount).toBe(2)
    expect(JSON.stringify(body.data)).not.toContain('5 6')
    expect(JSON.stringify(body.data)).not.toContain('7 8')
  })

  it('教师管理接口仍返回全部测试点', async () => {
    const teacher = await createUser({ username: 'p1_teacher_manage', role: 'teacher' })
    const problem = await createProblem({ createdBy: teacher.id })

    await createTestCase({
      problemId: problem.id,
      input: '1 2',
      expectedOutput: '3',
      isSample: true
    })
    await createTestCase({
      problemId: problem.id,
      input: '5 6',
      expectedOutput: '11',
      isSample: false
    })

    const res = await app.request(`/api/problems/${problem.id}/manage`, {
      headers: await authHeaders(teacher)
    })

    expect(res.status).toBe(200)
    const body = (await res.json()) as { data: { testCases: unknown[] } }
    expect(body.data.testCases).toHaveLength(2)
  })

  it('学生不能访问教师管理接口', async () => {
    const teacher = await createUser({ username: 'p1_teacher_guard', role: 'teacher' })
    const student = await createUser({ username: 'p1_student_guard', role: 'student' })
    const problem = await createProblem({ createdBy: teacher.id })

    const res = await app.request(`/api/problems/${problem.id}/manage`, {
      headers: await authHeaders(student)
    })

    expect(res.status).toBe(403)
  })
})
