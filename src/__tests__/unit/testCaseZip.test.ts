import AdmZip from 'adm-zip'
import { describe, expect, it } from 'vitest'

import { parseTestDataZip } from '../../services/testCaseZip.js'

function buildZip(files: Record<string, string | Buffer>): Buffer {
  const zip = new AdmZip()
  for (const [name, content] of Object.entries(files)) {
    zip.addFile(name, Buffer.isBuffer(content) ? content : Buffer.from(content))
  }
  return zip.toBuffer()
}

describe('ZIP 测试数据解析', () => {
  it('按数字顺序配对 1.in/1.out', () => {
    const buffer = buildZip({
      '2.in': '2 3',
      '2.out': '5',
      '1.out': '3',
      '1.in': '1 2'
    })
    const result = parseTestDataZip(buffer)
    expect(result.errors).toEqual([])
    expect(result.pairs.map((item) => item.no)).toEqual([1, 2])
    expect(result.pairs[0]).toMatchObject({
      no: 1,
      input: '1 2',
      expectedOutput: '3'
    })
  })

  it('缺少 .out 时返回错误', () => {
    const result = parseTestDataZip(buildZip({ '1.in': '1 2' }))
    expect(result.errors.some((error) => error.includes('1.out'))).toBe(true)
    expect(result.pairs).toHaveLength(0)
  })

  it('缺少 .in 时返回错误', () => {
    const result = parseTestDataZip(buildZip({ '1.out': '3' }))
    expect(result.errors.some((error) => error.includes('1.in'))).toBe(true)
  })

  it('重复编号时返回错误', () => {
    const result = parseTestDataZip(
      buildZip({
        '1.in': '1 2',
        '001.in': '1 2',
        '1.out': '3'
      })
    )
    expect(result.errors.some((error) => error.includes('重复'))).toBe(true)
  })

  it('路径文件名不会被当作目录穿越处理', () => {
    const result = parseTestDataZip(
      buildZip({
        '../1.in': '1 2',
        '../1.out': '3'
      })
    )
    // AdmZip 会规范化 entryName；即使保留原始路径，解析器也只用 basename 且不会写磁盘
    expect(result.errors).toEqual([])
    expect(result.pairs).toHaveLength(1)
    expect(result.pairs[0]?.no).toBe(1)
  })

  it('忽略 __MACOSX 与无关文件', () => {
    const result = parseTestDataZip(
      buildZip({
        '__MACOSX/._1.in': 'x',
        'readme.txt': 'hello',
        '1.in': '1 2',
        '1.out': '3'
      })
    )
    expect(result.errors).toEqual([])
    expect(result.pairs).toHaveLength(1)
    expect(result.warnings.some((warning) => warning.includes('readme.txt'))).toBe(true)
  })

  it('拒绝非法 UTF-8', () => {
    const result = parseTestDataZip(
      buildZip({
        '1.in': Buffer.from([0xff, 0xfe]),
        '1.out': '3'
      })
    )
    expect(result.errors.some((error) => error.includes('UTF-8'))).toBe(true)
  })

  it('拒绝非 ZIP 文件', () => {
    const result = parseTestDataZip(Buffer.from('not a zip'))
    expect(result.errors.some((error) => error.includes('ZIP'))).toBe(true)
  })
})
