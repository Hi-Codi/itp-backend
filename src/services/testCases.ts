export interface TestCaseInput {
  id?: number
  input: string
  expectedOutput: string
  isSample: boolean
}

export interface TestCaseRow extends TestCaseInput {
  sortOrder: number
}

/** 样例在前、隐藏测试点在后，并重新分配顺序 */
export function normalizeTestCases(cases: TestCaseInput[]): TestCaseInput[] {
  const samples = cases.filter((item) => item.isSample)
  const hidden = cases.filter((item) => !item.isSample)
  return [...samples, ...hidden]
}

export function buildTestRows(cases: TestCaseInput[]): TestCaseRow[] {
  return normalizeTestCases(cases).map((item, index) => ({
    id: item.id,
    input: item.input,
    expectedOutput: item.expectedOutput,
    isSample: item.isSample,
    sortOrder: index
  }))
}

export function primarySample(cases: TestCaseInput[]): {
  sampleInput: string
  sampleOutput: string
} {
  const first = normalizeTestCases(cases).find((item) => item.isSample)
  return {
    sampleInput: first?.input ?? '',
    sampleOutput: first?.expectedOutput ?? ''
  }
}

export function testCaseCounts(cases: TestCaseInput[]): {
  total: number
  sample: number
  hidden: number
} {
  const sample = cases.filter((item) => item.isSample).length
  return { total: cases.length, sample, hidden: cases.length - sample }
}
