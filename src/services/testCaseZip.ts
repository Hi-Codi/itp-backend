import AdmZip from 'adm-zip'

const MAX_ZIP_BYTES = 50 * 1024 * 1024
const MAX_TOTAL_UNCOMPRESSED = 100 * 1024 * 1024
const MAX_SINGLE_FILE = 16 * 1024 * 1024
const MAX_ENTRIES = 2000
const MAX_PAIRS = 1000

export interface ParsedTestCase {
  no: number
  input: string
  expectedOutput: string
  inputBytes: number
  outputBytes: number
}

export interface ParseZipResult {
  pairs: ParsedTestCase[]
  warnings: string[]
  errors: string[]
}

function isZipMagic(buffer: Buffer): boolean {
  return (
    buffer.length >= 4 &&
    buffer[0] === 0x50 &&
    buffer[1] === 0x4b &&
    buffer[2] === 0x03 &&
    buffer[3] === 0x04
  )
}

function safeBasename(entryName: string): string {
  return entryName.split('/').pop() ?? entryName
}

function decodeUtf8(data: Buffer): string {
  const text = new TextDecoder('utf-8', { fatal: true }).decode(data)
  if (text.includes('\u0000')) throw new Error('包含 NUL 字节，不是文本测试数据')
  return text
}

/**
 * 解析 ZIP 测试数据：
 * - 文件名为 1.in / 1.out、2.in / 2.out，按数字配对
 * - 只处理文件 basename，忽略目录
 * - 拒绝路径穿越、重复编号、缺失配对、超大文件
 */
export function parseTestDataZip(buffer: Buffer): ParseZipResult {
  const errors: string[] = []
  const warnings: string[] = []

  if (buffer.length > MAX_ZIP_BYTES) {
    return {
      pairs: [],
      warnings,
      errors: [`ZIP 文件不能超过 ${MAX_ZIP_BYTES / 1024 / 1024}MB`]
    }
  }
  if (!isZipMagic(buffer)) {
    return { pairs: [], warnings, errors: ['文件不是有效的 ZIP 格式'] }
  }

  let zip: AdmZip
  try {
    zip = new AdmZip(buffer)
  } catch (error) {
    return {
      pairs: [],
      warnings,
      errors: [`ZIP 解析失败：${(error as Error).message}`]
    }
  }

  const entries = zip.getEntries()
  if (entries.length > MAX_ENTRIES) {
    return {
      pairs: [],
      warnings,
      errors: [`ZIP 条目过多，最多 ${MAX_ENTRIES} 个`]
    }
  }

  const inputEntries = new Map<number, { data: Buffer; name: string }>()
  const outputEntries = new Map<number, { data: Buffer; name: string }>()
  let totalUncompressed = 0

  for (const entry of entries) {
    if (entry.isDirectory) continue
    const entryName = entry.entryName.replace(/\\/g, '/')
    const rawEntryName = entry.rawEntryName
      ? entry.rawEntryName.toString('utf8').replace(/\\/g, '/')
      : entryName
    if (
      entryName.includes('..') ||
      rawEntryName.includes('..') ||
      entryName.startsWith('/') ||
      rawEntryName.startsWith('/') ||
      /^[a-zA-Z]:/.test(entryName) ||
      /^[a-zA-Z]:/.test(rawEntryName)
    ) {
      errors.push(`非法路径：${entry.entryName}`)
      continue
    }
    if (entryName.startsWith('__MACOSX/') || safeBasename(entryName) === '.DS_Store') continue

    const basename = safeBasename(entryName)
    const match = /^(\d+)\.(in|out)$/i.exec(basename)
    if (!match) {
      warnings.push(`忽略非测试数据文件：${entry.entryName}`)
      continue
    }

    const no = Number(match[1])
    if (!Number.isSafeInteger(no) || no <= 0) {
      errors.push(`测试点编号不合法：${entry.entryName}`)
      continue
    }
    const size = Number(entry.header.size ?? 0)
    if (size > MAX_SINGLE_FILE) {
      errors.push(`${entry.entryName} 超过单文件 ${MAX_SINGLE_FILE / 1024 / 1024}MB 限制`)
      continue
    }

    const target = match[2].toLowerCase() === 'in' ? inputEntries : outputEntries
    if (target.has(no)) {
      errors.push(`测试点编号重复：${no}（${entry.entryName}）`)
      continue
    }
    try {
      const data = entry.getData()
      if (data.length > MAX_SINGLE_FILE) {
        errors.push(`${entry.entryName} 超过单文件 ${MAX_SINGLE_FILE / 1024 / 1024}MB 限制`)
        continue
      }
      totalUncompressed += data.length
      if (totalUncompressed > MAX_TOTAL_UNCOMPRESSED) {
        return {
          pairs: [],
          warnings,
          errors: [`ZIP 解压后总大小超过 ${MAX_TOTAL_UNCOMPRESSED / 1024 / 1024}MB 限制`]
        }
      }
      target.set(no, { data, name: entry.entryName })
    } catch (error) {
      errors.push(`${entry.entryName} 解压失败：${(error as Error).message}`)
    }
  }

  const allNumbers = [...new Set([...inputEntries.keys(), ...outputEntries.keys()])].sort(
    (a, b) => a - b
  )
  if (!allNumbers.length) {
    errors.push('ZIP 中没有找到形如 1.in / 1.out 的文件')
  }
  if (allNumbers.length > MAX_PAIRS) {
    errors.push(`测试点数量超过 ${MAX_PAIRS} 组限制`)
  }

  const pairs: ParsedTestCase[] = []
  for (const no of allNumbers) {
    const input = inputEntries.get(no)
    const output = outputEntries.get(no)
    if (!input) {
      errors.push(`测试点 ${no} 缺少 ${no}.in`)
      continue
    }
    if (!output) {
      errors.push(`测试点 ${no} 缺少 ${no}.out`)
      continue
    }

    let inputText = ''
    let outputText = ''
    try {
      inputText = decodeUtf8(input.data)
    } catch (error) {
      errors.push(`${input.name} 不是合法 UTF-8 文本：${(error as Error).message}`)
      continue
    }
    try {
      outputText = decodeUtf8(output.data)
    } catch (error) {
      errors.push(`${output.name} 不是合法 UTF-8 文本：${(error as Error).message}`)
      continue
    }
    if (!inputText) warnings.push(`测试点 ${no} 的输入为空`)
    if (!outputText) warnings.push(`测试点 ${no} 的期望输出为空`)

    pairs.push({
      no,
      input: inputText,
      expectedOutput: outputText,
      inputBytes: input.data.length,
      outputBytes: output.data.length
    })
  }

  return { pairs, warnings, errors }
}
