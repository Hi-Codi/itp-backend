import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'

import { db } from '../../db/client.js'
import { submissions } from '../../db/schema.js'
import {
  submissionsRequeueCommand,
  submissionsRequeueStuckCommand
} from '../../cli/commands/submissions.js'
import { createProblem, createSubmission, createUser } from '../helpers/factory.js'
import { cliContext } from '../helpers/cli.js'

describe('CLI 提交重判命令', () => {
  it('dry-run 不修改提交状态', async () => {
    const ctx = await cliContext({ apply: false, yes: true })
    const teacher = await createUser({ username: 'cli_sub_teacher', role: 'teacher' })
    const student = await createUser({ username: 'cli_sub_student', role: 'student' })
    const problem = await createProblem({ createdBy: teacher.id })
    const submission = await createSubmission({
      problemId: problem.id,
      userId: student.id,
      status: 'wrong_answer',
      score: 0
    })

    await submissionsRequeueCommand(ctx, [submission.id])
    const [row] = await db.select().from(submissions).where(eq(submissions.id, submission.id))
    expect(row?.status).toBe('wrong_answer')
  })

  it('--apply 重置本地提交为 pending', async () => {
    const ctx = await cliContext({ apply: true, yes: true })
    const teacher = await createUser({ username: 'cli_sub_teacher2', role: 'teacher' })
    const student = await createUser({ username: 'cli_sub_student2', role: 'student' })
    const problem = await createProblem({ createdBy: teacher.id })
    const submission = await createSubmission({
      problemId: problem.id,
      userId: student.id,
      status: 'wrong_answer',
      score: 20
    })

    await submissionsRequeueCommand(ctx, [submission.id])
    const [row] = await db.select().from(submissions).where(eq(submissions.id, submission.id))
    expect(row?.status).toBe('pending')
    expect(row?.score).toBe(0)
    expect(row?.judgeDetail).toEqual([])
    expect(row?.judgingStartedAt).toBeNull()
  })

  it('重置卡住超过阈值的 judging 提交', async () => {
    const ctx = await cliContext({ apply: true, yes: true })
    const teacher = await createUser({ username: 'cli_sub_teacher3', role: 'teacher' })
    const student = await createUser({ username: 'cli_sub_student3', role: 'student' })
    const problem = await createProblem({ createdBy: teacher.id })
    const submission = await createSubmission({
      problemId: problem.id,
      userId: student.id,
      status: 'judging'
    })
    await db
      .update(submissions)
      .set({ judgingStartedAt: new Date(Date.now() - 20 * 60 * 1000) })
      .where(eq(submissions.id, submission.id))

    await submissionsRequeueStuckCommand(ctx, 10 * 60 * 1000)
    const [row] = await db.select().from(submissions).where(eq(submissions.id, submission.id))
    expect(row?.status).toBe('pending')
    expect(row?.judgingStartedAt).toBeNull()
  })
})
