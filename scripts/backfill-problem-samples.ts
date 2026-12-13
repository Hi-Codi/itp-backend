import { and, asc, eq, isNull, ne } from 'drizzle-orm'

import { db } from '../src/db/client.js'
import { problems, testCases } from '../src/db/schema.js'

const apply = process.argv.includes('--apply')

async function main() {
  const rows = await db
    .select()
    .from(problems)
    .where(and(isNull(problems.deletedAt), ne(problems.sampleInput, '')))
    .orderBy(asc(problems.id))

  let scanned = 0
  let updated = 0
  let inserted = 0

  for (const problem of rows) {
    if (!problem.sampleInput && !problem.sampleOutput) continue
    const cases = await db
      .select()
      .from(testCases)
      .where(eq(testCases.problemId, problem.id))
      .orderBy(asc(testCases.sortOrder))
    if (cases.some((item) => item.isSample)) continue
    scanned++

    const match = cases.find(
      (item) =>
        item.input.trim() === problem.sampleInput.trim() &&
        item.expectedOutput.trim() === problem.sampleOutput.trim()
    )

    if (!apply) {
      if (match) updated++
      else inserted++
      console.log(
        `[dry-run] 题目 #${problem.id} ${problem.title}：${
          match ? `将隐藏测试点 #${match.id} 标记为样例` : '将插入一条样例测试点'
        }`
      )
      continue
    }

    await db.transaction(async (tx) => {
      if (match) {
        await tx.update(testCases).set({ isSample: true }).where(eq(testCases.id, match.id))
        updated++
      } else {
        for (const item of cases) {
          await tx
            .update(testCases)
            .set({ sortOrder: item.sortOrder + 1 })
            .where(eq(testCases.id, item.id))
        }
        await tx.insert(testCases).values({
          problemId: problem.id,
          input: problem.sampleInput,
          expectedOutput: problem.sampleOutput,
          isSample: true,
          sortOrder: 0
        })
        inserted++
      }
      await tx
        .update(problems)
        .set({ updatedAt: new Date() })
        .where(eq(problems.id, problem.id))
    })
    console.log(`[apply] 题目 #${problem.id} ${problem.title}：已补齐样例测试点`)
  }

  console.log(
    `\n完成：扫描 ${rows.length} 道题，需要处理 ${scanned} 道，标记样例 ${updated} 条，新增样例 ${inserted} 条${
      apply ? '' : '（dry-run，追加 --apply 执行）'
    }`
  )
  process.exit(0)
}

main().catch((error) => {
  console.error('[backfill] 失败:', error)
  process.exit(1)
})
