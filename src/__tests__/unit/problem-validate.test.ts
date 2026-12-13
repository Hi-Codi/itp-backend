import { describe, expect, it } from 'vitest'

import { validateProblem, type ProblemValidationInput } from '../../cli/lib/validate.js'

function input(overrides: Partial<ProblemValidationInput> = {}): ProblemValidationInput {
  return {
    id: 1,
    title: 'A + B',
    status: 'approved',
    isPublic: true,
    deletedAt: null,
    timeLimit: 1000,
    memoryLimit: 256,
    tags: ['入门'],
    sampleInput: '1 2',
    sampleOutput: '3',
    lgPid: '',
    testCases: [
      { isSample: true, input: '1 2', expectedOutput: '3' },
      { isSample: false, input: '5 6', expectedOutput: '11' }
    ],
    knownTags: new Set(['入门']),
    lgEnabled: false,
    ...overrides
  }
}

describe('题目数据体检', () => {
  it('正常题目没有问题', () => {
    expect(validateProblem(input())).toEqual([])
  })

  it('公开题目没有测试点', () => {
    const issues = validateProblem(input({ testCases: [] }))
    expect(issues.some((item) => item.code === 'NO_TEST_CASES')).toBe(true)
  })

  it('没有样例测试点', () => {
    const issues = validateProblem(
      input({ testCases: [{ isSample: false, input: '5 6', expectedOutput: '11' }] })
    )
    expect(issues.some((item) => item.code === 'NO_SAMPLE')).toBe(true)
  })

  it('样例与题面不一致', () => {
    const issues = validateProblem(
      input({
        sampleInput: '9 9',
        testCases: [
          { isSample: true, input: '1 2', expectedOutput: '3' },
          { isSample: false, input: '5 6', expectedOutput: '11' }
        ]
      })
    )
    expect(issues.some((item) => item.code === 'SAMPLE_INPUT_MISMATCH')).toBe(true)
  })

  it('未知标签与洛谷 PID 警告', () => {
    const issues = validateProblem(
      input({ tags: ['未定义'], lgPid: 'P1001', lgEnabled: false })
    )
    expect(issues.some((item) => item.code === 'UNKNOWN_TAG')).toBe(true)
    expect(issues.some((item) => item.code === 'LG_DISABLED')).toBe(true)
  })

  it('非法时间与内存限制', () => {
    const issues = validateProblem(input({ timeLimit: 0, memoryLimit: 2048 }))
    expect(issues.some((item) => item.code === 'BAD_TIME_LIMIT')).toBe(true)
    expect(issues.some((item) => item.code === 'BAD_MEMORY_LIMIT')).toBe(true)
  })
})
