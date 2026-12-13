export interface ProblemValidationInput {
  id: number
  title: string
  status: string
  isPublic: boolean
  deletedAt: Date | null
  timeLimit: number
  memoryLimit: number
  tags: string[]
  sampleInput: string
  sampleOutput: string
  lgPid: string
  testCases: { isSample: boolean; input: string; expectedOutput: string }[]
  knownTags: Set<string>
  lgEnabled: boolean
}

export interface ValidationIssue {
  level: 'error' | 'warning'
  code: string
  message: string
}

export function validateProblem(input: ProblemValidationInput): ValidationIssue[] {
  const issues: ValidationIssue[] = []
  const sampleCases = input.testCases.filter((testCase) => testCase.isSample)
  const hiddenCount = input.testCases.length - sampleCases.length

  if (input.status === 'approved' && input.isPublic && input.testCases.length === 0) {
    issues.push({ level: 'error', code: 'NO_TEST_CASES', message: '公开题目没有任何测试点' })
  }
  if (input.testCases.length > 0 && sampleCases.length === 0) {
    issues.push({ level: 'error', code: 'NO_SAMPLE', message: '没有样例测试点' })
  }
  if (sampleCases.length > 0) {
    const first = sampleCases[0]!
    if (input.sampleInput.trim() && first.input.trim() !== input.sampleInput.trim()) {
      issues.push({
        level: 'warning',
        code: 'SAMPLE_INPUT_MISMATCH',
        message: '样例测试点输入与题面 sampleInput 不一致'
      })
    }
    if (input.sampleOutput.trim() && first.expectedOutput.trim() !== input.sampleOutput.trim()) {
      issues.push({
        level: 'warning',
        code: 'SAMPLE_OUTPUT_MISMATCH',
        message: '样例测试点输出与题面 sampleOutput 不一致'
      })
    }
  }
  if (input.timeLimit <= 0 || input.timeLimit > 30000) {
    issues.push({ level: 'error', code: 'BAD_TIME_LIMIT', message: `时间限制异常：${input.timeLimit}ms` })
  }
  if (input.memoryLimit <= 0 || input.memoryLimit > 1024) {
    issues.push({
      level: 'error',
      code: 'BAD_MEMORY_LIMIT',
      message: `内存限制异常：${input.memoryLimit}MB`
    })
  }
  for (const tag of input.tags) {
    if (!input.knownTags.has(tag)) {
      issues.push({ level: 'warning', code: 'UNKNOWN_TAG', message: `标签不在预定义标签中：${tag}` })
    }
  }
  if (input.lgPid && !input.lgEnabled) {
    issues.push({
      level: 'warning',
      code: 'LG_DISABLED',
      message: `题目绑定了洛谷 PID ${input.lgPid}，但洛谷评测未启用`
    })
  }
  if (input.deletedAt && input.status === 'approved') {
    issues.push({
      level: 'warning',
      code: 'DELETED_BUT_APPROVED',
      message: '题目已软删除但状态仍为 approved'
    })
  }
  if (input.testCases.length > 0 && hiddenCount === 0) {
    issues.push({ level: 'warning', code: 'NO_HIDDEN_CASES', message: '没有隐藏测试点' })
  }

  return issues
}
