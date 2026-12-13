import AdmZip from 'adm-zip'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'

import { app } from '../../app.js'
import { db } from '../../db/client.js'
import { problems, testCases } from '../../db/schema.js'
import { signToken } from '../../utils/token.js'
import { createUser } from '../helpers/factory.js'

async function headersFor(user: { id: number; username: string; role: string }) {
  const token = await signToken({ userId: user.id, username: user.username, role: user.role })
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`
  }
}

function buildZip(files: Record<string, string>): Buffer {
  const zip = new AdmZip()
  for (const [name, content] of Object.entries(files)) {
    zip.addFile(name, Buffer.from(content))
  }
  return zip.toBuffer()
}

describe('题目多组样例与 ZIP 导入', () => {
  it('创建多组样例，按 id 差量更新，并支持 ZIP 替换隐藏数据', async () => {
    const teacher = await createUser({ username: 'tc_teacher', role: 'teacher' })
    const headers = await headersFor(teacher)

    const createRes = await app.request('/api/problems', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        title: '多样例测试题',
        description: '测试',
        sampleInput: 'legacy',
        sampleOutput: 'legacy',
        testCases: [
          { input: '1 2', expectedOutput: '3', isSample: true },
          { input: '4 5', expectedOutput: '9', isSample: true },
          { input: '6 7', expectedOutput: '13', isSample: false }
        ]
      })
    })
    expect(createRes.status).toBe(200)
    const created = (await createRes.json()) as {
      data: { id: number; sampleCount: number; hiddenCount: number; sampleInput: string }
    }
    expect(created.data.sampleCount).toBe(2)
    expect(created.data.hiddenCount).toBe(1)
    expect(created.data.sampleInput).toBe('1 2')

    const problemId = created.data.id
    const [problem] = await db.select().from(problems).where(eq(problems.id, problemId))
    expect(problem?.sampleInput).toBe('1 2')
    expect(problem?.sampleOutput).toBe('3')

    const before = await db
      .select()
      .from(testCases)
      .where(eq(testCases.problemId, problemId))
    expect(before).toHaveLength(3)
    const firstSample = before.find((item) => item.isSample && item.input === '1 2')!
    const hidden = before.find((item) => !item.isSample)!

    // 保留第一组样例和隐藏测试点，删除第二组样例，新增一组样例
    const updateRes = await app.request(`/api/problems/${problemId}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({
        testCases: [
          { id: firstSample.id, input: '1 2', expectedOutput: '3', isSample: true },
          { input: '8 9', expectedOutput: '17', isSample: true },
          { id: hidden.id, input: '6 7', expectedOutput: '13', isSample: false }
        ]
      })
    })
    expect(updateRes.status).toBe(200)
    const updated = (await updateRes.json()) as {
      data: { sampleCount: number; hiddenCount: number }
    }
    expect(updated.data.sampleCount).toBe(2)
    expect(updated.data.hiddenCount).toBe(1)

    const afterUpdate = await db
      .select()
      .from(testCases)
      .where(eq(testCases.problemId, problemId))
    expect(afterUpdate.some((item) => item.id === firstSample.id)).toBe(true)
    expect(afterUpdate.some((item) => item.id === hidden.id)).toBe(true)
    expect(afterUpdate).toHaveLength(3)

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
      headers: { Authorization: headers.Authorization },
      body: previewForm
    })
    expect(previewRes.status).toBe(200)
    const preview = (await previewRes.json()) as {
      data: { total: number; errors: string[]; sampleCount: number; hiddenCount: number }
    }
    expect(preview.data.total).toBe(3)
    expect(preview.data.errors).toEqual([])
    expect(preview.data.hiddenCount).toBe(3)

    const afterPreview = await db
      .select()
      .from(testCases)
      .where(eq(testCases.problemId, problemId))
    expect(afterPreview).toHaveLength(3)

    const applyForm = new FormData()
    applyForm.append('file', new File([new Uint8Array(zipBuffer)], 'tests.zip', { type: 'application/zip' }))
    applyForm.append('mode', 'replace-hidden')
    applyForm.append('dryRun', '0')
    const applyRes = await app.request(`/api/problems/${problemId}/test-cases/import`, {
      method: 'POST',
      headers: { Authorization: headers.Authorization },
      body: applyForm
    })
    expect(applyRes.status).toBe(200)
    const applied = (await applyRes.json()) as {
      data: { imported: number; sampleCount: number; hiddenCount: number }
    }
    expect(applied.data.imported).toBe(3)
    expect(applied.data.sampleCount).toBe(2)
    expect(applied.data.hiddenCount).toBe(3)

    const afterApply = await db
      .select()
      .from(testCases)
      .where(eq(testCases.problemId, problemId))
    expect(afterApply.filter((item) => item.isSample)).toHaveLength(2)
    expect(afterApply.filter((item) => !item.isSample)).toHaveLength(3)
    expect(afterApply.some((item) => item.id === firstSample.id)).toBe(true)

    const otherTeacher = await createUser({ username: 'tc_other', role: 'teacher' })
    const forbiddenRes = await app.request(`/api/problems/${problemId}/test-cases`, {
      headers: await headersFor(otherTeacher)
    })
    expect(forbiddenRes.status).toBe(403)
  })
})
