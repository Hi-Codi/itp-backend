import { describe, expect, it } from 'vitest'

import type { JudgeResult } from '../../db/schema.js'
import { redactJudgeDetail } from '../../services/judgeRedaction.js'

const detail: JudgeResult[] = [
  {
    caseId: 1,
    status: 'accepted',
    timeMs: 1,
    memoryKb: 100,
    isSample: true,
    input: '1 2',
    expected: '3',
    actual: '3'
  },
  {
    caseId: 2,
    status: 'wrong_answer',
    timeMs: 1,
    memoryKb: 100,
    isSample: false,
    input: '5 6',
    expected: '11',
    actual: '12'
  },
  {
    caseId: 3,
    status: 'wrong_answer',
    timeMs: 1,
    memoryKb: 100,
    input: '7 8',
    expected: '15',
    actual: '16'
  }
]

describe('redactJudgeDetail', () => {
  it('教师视角原样返回', () => {
    expect(redactJudgeDetail(detail, new Set([1]), true)).toEqual(detail)
  })

  it('学生视角保留样例数据，隐藏测试点只保留基础信息', () => {
    const result = redactJudgeDetail(detail, new Set([1]), false)

    expect(result[0]).toMatchObject({
      caseId: 1,
      isSample: true,
      input: '1 2',
      expected: '3',
      actual: '3'
    })

    expect(result[1]).toMatchObject({ caseId: 2, isSample: false })
    expect(result[1]?.input).toBeUndefined()
    expect(result[1]?.expected).toBeUndefined()
    expect(result[1]?.actual).toBeUndefined()
  })

  it('旧数据没有 isSample 时通过样例 ID 集合判断', () => {
    const result = redactJudgeDetail(detail, new Set([1]), false)
    expect(result[2]).toMatchObject({ caseId: 3, isSample: false })
    expect(result[2]?.input).toBeUndefined()
  })

  it('空数据返回空数组', () => {
    expect(redactJudgeDetail(null, new Set(), false)).toEqual([])
    expect(redactJudgeDetail([], new Set(), false)).toEqual([])
  })
})
