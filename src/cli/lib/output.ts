import { styleText } from 'node:util'

export interface TableColumn {
  key: string
  label: string
  width?: number
}

function displayWidth(text: string): number {
  let width = 0
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0
    const wide =
      (code >= 0x1100 && code <= 0x115f) ||
      (code >= 0x2e80 && code <= 0xa4cf) ||
      (code >= 0xac00 && code <= 0xd7a3) ||
      (code >= 0xf900 && code <= 0xfaff) ||
      (code >= 0xfe10 && code <= 0xfe6f) ||
      (code >= 0xff00 && code <= 0xff60) ||
      (code >= 0x1f300 && code <= 0x1faff)
    width += wide ? 2 : 1
  }
  return width
}

function padRight(text: string, width: number): string {
  return text + ' '.repeat(Math.max(0, width - displayWidth(text)))
}

function cell(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (value instanceof Date) return value.toISOString().slice(0, 19).replace('T', ' ')
  if (typeof value === 'boolean') return value ? '是' : '否'
  if (typeof value === 'object') return JSON.stringify(value)
  return String(value)
}

export class Output {
  constructor(
    public readonly json: boolean,
    public readonly verbose: boolean
  ) {}

  jsonOut(value: unknown): void {
    process.stdout.write(JSON.stringify(value, null, 2) + '\n')
  }

  info(message: string): void {
    if (!this.json) console.log(message)
  }

  title(message: string): void {
    if (!this.json) console.log('\n' + styleText('bold', message))
  }

  success(message: string): void {
    if (!this.json) console.log(styleText('green', `✔ ${message}`))
  }

  warn(message: string): void {
    if (!this.json) console.log(styleText('yellow', `⚠ ${message}`))
  }

  error(message: string): void {
    if (!this.json) console.error(styleText('red', `✖ ${message}`))
  }

  debug(message: string): void {
    if (!this.json && this.verbose) console.log(styleText('gray', `· ${message}`))
  }

  kv(values: Record<string, unknown>): void {
    if (this.json) return
    const entries = Object.entries(values)
    const width = Math.max(...entries.map(([key]) => displayWidth(key)), 0)
    for (const [key, value] of entries) {
      console.log(`${padRight(key, width)}  ${cell(value)}`)
    }
  }

  table(rows: Record<string, unknown>[], columns: TableColumn[]): void {
    if (this.json) {
      this.jsonOut(rows)
      return
    }
    if (!rows.length) {
      console.log(styleText('gray', '（无数据）'))
      return
    }

    const widths = columns.map((column) => {
      const values = rows.map((row) => displayWidth(cell(row[column.key])))
      return Math.max(displayWidth(column.label), ...values, column.width ?? 0)
    })

    const header = columns.map((column, index) => padRight(column.label, widths[index]!)).join('  ')
    console.log(styleText('bold', header))
    console.log(widths.map((width) => '─'.repeat(width)).join('  '))
    for (const row of rows) {
      console.log(
        columns.map((column, index) => padRight(cell(row[column.key]), widths[index]!)).join('  ')
      )
    }
  }
}
