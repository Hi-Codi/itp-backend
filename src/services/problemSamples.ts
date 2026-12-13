import { and, asc, eq } from 'drizzle-orm'

import { db } from '../db/client.js'
import { testCases } from '../db/schema.js'

export interface SampleCase {
  input: string
  expectedOutput: string
}

export async function getSampleCases(problemId: number): Promise<SampleCase[]> {
  return db
    .select({
      input: testCases.input,
      expectedOutput: testCases.expectedOutput
    })
    .from(testCases)
    .where(and(eq(testCases.problemId, problemId), eq(testCases.isSample, true)))
    .orderBy(asc(testCases.sortOrder))
}

export function formatSampleCases(
  cases: SampleCase[],
  fallbackInput: string,
  fallbackOutput: string
): string {
  const list = cases.length
    ? cases
    : [{ input: fallbackInput, expectedOutput: fallbackOutput }]
  return list
    .map(
      (item, index) =>
        `样例 ${index + 1} 输入：\n${item.input}\n样例 ${index + 1} 输出：\n${item.expectedOutput}`
    )
    .join('\n\n')
}
