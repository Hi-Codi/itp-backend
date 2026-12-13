import { readFileSync } from 'node:fs'
const dir = '../frontend/node_modules/.vite/deps'
for (const f of ['@codemirror_lang-java.js', '@codemirror_lang-go.js', '@codemirror_state.js']) {
  const s = readFileSync(`${dir}/${f}`, 'utf8')
  const imports = [...s.matchAll(/from\s+["']([^"']+)["']/g)].map((m) => m[1])
  console.log(`--- ${f} (${s.length} bytes)`)
  console.log('imports:', imports.filter((i) => i.includes('@codemirror') || i.includes('state') || i.includes('.vite')).join(', '))
}
