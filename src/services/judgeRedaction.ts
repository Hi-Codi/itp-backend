import type { JudgeResult } from '../db/schema.js'

/**
 * 隐藏测试点脱敏（纯函数，便于单元测试）
 * - 教师/管理员：原样返回
 * - 学生：样例测试点保留输入/期望/实际输出，隐藏测试点只保留状态、耗时、内存与说明
 * - 旧数据没有 isSample 时，通过样例测试点 ID 集合回退判断
 */
export function redactJudgeDetail(
  detail: JudgeResult[] | null | undefined,
  sampleIds: Set<number>,
  canViewHidden: boolean
): JudgeResult[] {
  if (canViewHidden) return detail ?? []
  if (!detail?.length) return []

  return detail.map((item) => {
    const isSample = item.isSample ?? sampleIds.has(item.caseId)
    if (isSample) return { ...item, isSample: true }
    return {
      caseId: item.caseId,
      status: item.status,
      timeMs: item.timeMs,
      memoryKb: item.memoryKb,
      detail: item.detail,
      isSample: false
    }
  })
}
