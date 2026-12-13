import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'

import { db } from '../../db/client.js'
import { problems } from '../../db/schema.js'
import {
  problemsPublishCommand,
  problemsValidateCommand
} from '../../cli/commands/problems.js'
import { createProblem, createTestCase, createUser } from '../helpers/factory.js'
import { cliContext } from '../helpers/cli.js'

describe('CLI 题目命令', () => {
  it('体检通过正常题目', async () => {
    const ctx = await cliContext()
    const teacher = await createUser({ username: 'cli_problem_teacher', role: 'teacher' })
    const problem = await createProblem({ createdBy: teacher.id, status: 'draft', isPublic: false })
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

    await expect(problemsValidateCommand(ctx, { id: problem.id })).resolves.toBeUndefined()
  })

  it('体检发现公开题目没有测试点', async () => {
    const ctx = await cliContext()
    const teacher = await createUser({ username: 'cli_problem_teacher2', role: 'teacher' })
    const problem = await createProblem({ createdBy: teacher.id })
    await expect(problemsValidateCommand(ctx, { id: problem.id })).rejects.toThrow('体检未通过')
  })

  it('发布题目会校验并设置 approved/public', async () => {
    const ctx = await cliContext({ apply: true, yes: true })
    const teacher = await createUser({ username: 'cli_problem_teacher3', role: 'teacher' })
    const problem = await createProblem({ createdBy: teacher.id, status: 'draft', isPublic: false })
    await createTestCase({
      problemId: problem.id,
      input: '1 2',
      expectedOutput: '3',
      isSample: true
    })

    await problemsPublishCommand(ctx, [problem.id])
    const [row] = await db.select().from(problems).where(eq(problems.id, problem.id))
    expect(row?.status).toBe('approved')
    expect(row?.isPublic).toBe(true)
  })
})
