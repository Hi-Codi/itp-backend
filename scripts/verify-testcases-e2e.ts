import AdmZip from 'adm-zip'
import { eq } from 'drizzle-orm'

import { app } from '../src/app.js'
import { db } from '../src/db/client.js'
import { problems, testCases, users } from '../src/db/schema.js'
import { signToken } from '../src/utils/token.js'
import { createUser } from '../src/__tests__/helpers/factory.js'

function buildZip(files: Record<string, string>): Buffer {
  const zip = new AdmZip()
  for (const [name, content] of Object.entries(files)) zip.addFile(name, Buffer.from(content))
  return zip.toBuffer()
}

async function main() {
  const teacher = await createUser({
    username: `e2e_teacher_${Date.now()}`,
    role: 'teacher',
    name: 'E2E 教师'
  })
  let problemId: number | null = null
  try {
    const token = await signToken({
      userId: teacher.id,
      username: teacher.username,
      role: teacher.role
    })
    const headers = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`
    }

    const createRes = await app.request('/api/problems', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        title: 'E2E 多样例题目',
        testCases: [
          { input: '1 2', expectedOutput: '3', isSample: true },
          { input: '4 5', expectedOutput: '9', isSample: true },
          { input: '6 7', expectedOutput: '13', isSample: false }
        ]
      })
    })
    const created = (await createRes.json()) as {
      data: { id: number; sampleCount: number; hiddenCount: number; sampleInput: string }
    }
    if (createRes.status !== 200) throw new Error(`创建题目失败：${JSON.stringify(created)}`)
    problemId = created.data.id
    console.log('create:', created.data)

    const before = await db
      .select()
      .from(testCases)
      .where(eq(testCases.problemId, problemId))
    const firstSample = before.find((item) => item.isSample)!
    const hidden = before.find((item) => !item.isSample)!

    const patchRes = await app.request(`/api/problems/${problemId}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({
        testCases: [
          { id: firstSample.id, input: firstSample.input, expectedOutput: firstSample.expectedOutput, isSample: true },
          { input: '8 9', expectedOutput: '17', isSample: true },
          { id: hidden.id, input: hidden.input, expectedOutput: hidden.expectedOutput, isSample: false }
        ]
      })
    })
    const patched = (await patchRes.json()) as {
      data: { sampleCount: number; hiddenCount: number }
    }
    console.log('patch:', patchRes.status, patched.data)

    const zipBuffer = buildZip({
      '1.in': '10 20',
      '1.out': '30',
      '2.in': '5 5',
      '2.out': '10',
      '3.in': '7 8',
      '3.out': '15'
    })

    const previewForm = new FormData()
    previewForm.append('file', new File([new Uint8Array(zipBuffer)], 'tests.zip', { type: 'application/zip' }))
    previewForm.append('mode', 'replace-hidden')
    previewForm.append('dryRun', '1')
    const previewRes = await app.request(`/api/problems/${problemId}/test-cases/import`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: previewForm
    })
    const preview = (await previewRes.json()) as {
      data: { total: number; errors: string[]; sampleCount: number; hiddenCount: number }
    }
    console.log('preview:', previewRes.status, preview.data)

    const applyForm = new FormData()
    applyForm.append('file', new File([new Uint8Array(zipBuffer)], 'tests.zip', { type: 'application/zip' }))
    applyForm.append('mode', 'replace-hidden')
    applyForm.append('dryRun', '0')
    const applyRes = await app.request(`/api/problems/${problemId}/test-cases/import`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: applyForm
    })
    const applied = (await applyRes.json()) as {
      data: { imported: number; sampleCount: number; hiddenCount: number }
    }
    console.log('apply:', applyRes.status, applied.data)

    const finalCases = await db
      .select()
      .from(testCases)
      .where(eq(testCases.problemId, problemId))
    console.log('final:', {
      total: finalCases.length,
      samples: finalCases.filter((item) => item.isSample).length,
      hidden: finalCases.filter((item) => !item.isSample).length,
      sampleIdPreserved: finalCases.some((item) => item.id === firstSample.id)
    })
  } finally {
    if (problemId) await db.delete(problems).where(eq(problems.id, problemId))
    await db.delete(users).where(eq(users.id, teacher.id))
    console.log('cleanup done')
    process.exit(0)
  }
}

main().catch((error) => {
  console.error('[verify] 失败:', error)
  process.exit(1)
})
