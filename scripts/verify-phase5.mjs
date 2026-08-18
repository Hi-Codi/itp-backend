// 验证第五期新增接口（需后端运行在 3000 端口）
const BASE = 'http://localhost:3000/api'

async function call(method, path, body, token) {
  const res = await fetch(BASE + path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  })
  const text = await res.text()
  let json = null
  try {
    json = JSON.parse(text)
  } catch {
    /* ignore */
  }
  return { status: res.status, json }
}

const login = await call('POST', '/auth/login', { username: 'admin', password: 'admin123' })
const token = login?.json?.data?.token
console.log('login:', login.status, token ? 'token OK' : JSON.stringify(login.json))

const checks = [
  ['GET', '/stats/achievements'],
  ['GET', '/stats/trends?days=14'],
  ['GET', '/stats/judge/detail'],
  ['GET', '/stats/grouping'],
  ['GET', '/assignments/1/submissions'],
  ['GET', '/contests/1/submissions'],
]
for (const [m, p] of checks) {
  const r = await call(m, p, undefined, token)
  const data = r.json?.data
  let brief = ''
  if (Array.isArray(data)) brief = `len=${data.length}`
  else if (data && typeof data === 'object')
    brief = `keys=${Object.keys(data).slice(0, 8).join(',')}`
  console.log(`${m} ${p}: status=${r.status} code=${r.json?.code} ${brief}`)
}

// 验证新语言 rust 被提交 schema 接受（题目 1 不存在时为 404，属预期）
const sub = await call(
  'POST',
  '/submissions',
  { problemId: 1, language: 'rust', code: 'fn main() { println!("hello"); }' },
  token
)
console.log(
  'POST /submissions rust: status=',
  sub.status,
  'code=',
  sub.json?.code,
  sub.json?.message ?? ''
)
