import { describe, expect, it } from 'vitest'

import { app } from '../../app.js'
import {
  authHeaders,
  createProblem,
  createSubmission,
  createTestCase,
  createUser
} from '../helpers/factory.js'

interface JudgeItem {
  caseId: number
  status: string
  timeMs: number
  memoryKb: number
  isSample?: boolean
  input?: string
  expected?: string
  actual?: string
}

async function detailOf(response: Response): Promise<JudgeItem[]> {
  const body = (await response.json()) as { data: { judgeDetail: JudgeItem[] } }
  return body.data.judgeDetail
}

describe('P0-1 提交详情隐藏测试点脱敏', () => {
  it('学生只能看到样例测试点的输入输出，教师可看到完整数据', async () => {
    const teacher = await createUser({ username: 'p1_redact_teacher', role: 'teacher' })
    const student = await createUser({ username: 'p1_redact_student', role: 'student' })
    const otherStudent = await createUser({ username: 'p1_redact_other', role: 'student' })
    const problem = await createProblem({ createdBy: teacher.id })

    const sample = await createTestCase({
      problemId: problem.id,
      input: '1 2',
      expectedOutput: '3',
      isSample: true
    })
    const hidden = await createTestCase({
      problemId: problem.id,
      input: '5 6',
      expectedOutput: '11',
      isSample: false
    })
    const legacyHidden = await createTestCase({
      problemId: problem.id,
      input: '7 8',
      expectedOutput: '15',
      isSample: false
    })

    const submission = await createSubmission({
      problemId: problem.id,
      userId: student.id,
      judgeDetail: [
        {
          caseId: sample.id,
          status: 'accepted',
          timeMs: 1,
          memoryKb: 100,
          isSample: true,
          input: '1 2',
          expected: '3',
          actual: '3'
        },
        {
          caseId: hidden.id,
          status: 'wrong_answer',
          timeMs: 1,
          memoryKb: 100,
          isSample: false,
          input: '5 6',
          expected: '11',
          actual: '12'
        },
        {
          caseId: legacyHidden.id,
          status: 'wrong_answer',
          timeMs: 1,
          memoryKb: 100,
          input: '7 8',
          expected: '15',
          actual: '16'
        }
      ]
    })

    const studentRes = await app.request(`/api/submissions/${submission.id}`, {
      headers: await authHeaders(student)
    })
    expect(studentRes.status).toBe(200)
    const studentDetails = await detailOf(studentRes)

    const studentSample = studentDetails.find((item) => item.caseId === sample.id)
    expect(studentSample?.isSample).toBe(true)
    expect(studentSample?.input).toBe('1 2')

    const studentHidden = studentDetails.find((item) => item.caseId === hidden.id)
    expect(studentHidden?.isSample).toBe(false)
    expect(studentHidden?.input).toBeUndefined()
    expect(studentHidden?.expected).toBeUndefined()
    expect(studentHidden?.actual).toBeUndefined()

    // 旧数据没有 isSample 字段时，通过样例 ID 集合回退判断
    const studentLegacy = studentDetails.find((item) => item.caseId === legacyHidden.id)
    expect(studentLegacy?.isSample).toBe(false)
    expect(studentLegacy?.input).toBeUndefined()
    expect(studentLegacy?.expected).toBeUndefined()
    expect(studentLegacy?.actual).toBeUndefined()

    const teacherRes = await app.request(`/api/submissions/${submission.id}`, {
      headers: await authHeaders(teacher)
    })
    expect(teacherRes.status).toBe(200)
    const teacherDetails = await detailOf(teacherRes)
    const teacherHidden = teacherDetails.find((item) => item.caseId === hidden.id)
    expect(teacherHidden?.input).toBe('5 6')
    expect(teacherHidden?.expected).toBe('11')
    expect(teacherHidden?.actual).toBe('12')

    const otherRes = await app.request(`/api/submissions/${submission.id}`, {
      headers: await authHeaders(otherStudent)
    })
    expect(otherRes.status).toBe(403)
  })
})
