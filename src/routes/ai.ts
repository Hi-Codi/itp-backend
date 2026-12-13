import { and, asc, count, desc, eq, gte, inArray, isNull, type SQL } from 'drizzle-orm'
import { Hono, type Context } from 'hono'

import { db } from '../db/client.js'
import {
  assignmentProblems,
  classMembers,
  classes,
  contestProblems,
  problems,
  problemTags,
  settings,
  submissions,
  testCases,
  users
} from '../db/schema.js'
import { authMiddleware, type AuthVariables } from '../middleware/auth.js'
import { requireRole } from '../middleware/role.js'
import { AiError, AI_PROMPTS, callChat, getAiConfig, type AiConfig } from '../services/ai.js'
import { formatSampleCases, getSampleCases } from '../services/problemSamples.js'
import { writeAuditLog } from '../utils/audit.js'

export const aiRoutes = new Hono<{ Variables: AuthVariables }>()

type AiCtx = Context<{ Variables: AuthVariables }>

aiRoutes.use('*', authMiddleware)

// ==================== 限流（每用户每分钟最多 12 次 AI 调用） ====================
const RATE_LIMIT = 12
const WINDOW_MS = 60 * 1000
const usage = new Map<string, { count: number; resetAt: number }>()

function consume(userId: number): boolean {
  const now = Date.now()
  const key = `u${userId}`
  const rec = usage.get(key)
  if (!rec || rec.resetAt < now) {
    usage.set(key, { count: 1, resetAt: now + WINDOW_MS })
    return true
  }
  if (rec.count >= RATE_LIMIT) return false
  rec.count += 1
  return true
}

function getIp(c: AiCtx): string {
  return c.req.header('x-forwarded-for') ?? c.req.header('x-real-ip') ?? ''
}

// 统一处理 AI 调用：限流 + 错误映射 + 审计
async function runAi(c: AiCtx, scope: string, fn: () => Promise<string>) {
  if (!consume(c.get('userId'))) {
    return c.json({ code: 429, message: 'AI 调用过于频繁，请稍后再试' }, 429)
  }
  try {
    const content = await fn()
    void writeAuditLog(c.get('userId'), c.get('username'), `ai_${scope}`, scope, getIp(c))
    return c.json({ code: 0, data: { content } })
  } catch (e) {
    const err = e as AiError
    return c.json({ code: err.status ?? 500, message: err.message }, (err.status ?? 500) as never)
  }
}

// ==================== 配置（admin） ====================

// 读取 AI 配置（Key 脱敏）
aiRoutes.get('/config', requireRole('admin'), async (c) => {
  const cfg = await getAiConfig()
  return c.json({
    code: 0,
    data: { baseUrl: cfg.baseUrl, model: cfg.model, enabled: cfg.enabled, apiKeySet: !!cfg.apiKey }
  })
})

// 保存 AI 配置（空 Key 表示保留原值）
aiRoutes.put('/config', requireRole('admin'), async (c) => {
  const body = await c.req.json().catch(() => null)
  const sets: { key: string; value: string }[] = []
  if (typeof body?.baseUrl === 'string' && body.baseUrl.trim()) {
    sets.push({ key: 'ai_base_url', value: body.baseUrl.trim() })
  }
  if (typeof body?.apiKey === 'string' && body.apiKey.trim()) {
    sets.push({ key: 'ai_api_key', value: body.apiKey.trim() })
  }
  if (typeof body?.model === 'string' && body.model.trim()) {
    sets.push({ key: 'ai_model', value: body.model.trim() })
  }
  if (typeof body?.enabled === 'boolean') {
    sets.push({ key: 'ai_enabled', value: String(body.enabled) })
  }
  for (const s of sets) {
    await db
      .insert(settings)
      .values(s)
      .onConflictDoUpdate({ target: settings.key, set: { value: s.value } })
  }
  void writeAuditLog(c.get('userId'), c.get('username'), 'ai_config', '更新 AI 配置', getIp(c))
  return c.json({ code: 0, data: { ok: true } })
})

// 连通性测试（支持临时配置）
aiRoutes.post('/test', requireRole('admin'), async (c) => {
  const body = await c.req.json().catch(() => null)
  const cfg = await getAiConfig()
  const testCfg: AiConfig = {
    baseUrl: typeof body?.baseUrl === 'string' && body.baseUrl.trim() ? body.baseUrl.trim() : cfg.baseUrl,
    apiKey: typeof body?.apiKey === 'string' && body.apiKey.trim() ? body.apiKey.trim() : cfg.apiKey,
    model: typeof body?.model === 'string' && body.model.trim() ? body.model.trim() : cfg.model,
    enabled: true
  }
  if (!testCfg.apiKey) return c.json({ code: 400, message: '请先填写 API Key' }, 400)
  try {
    const reply = await callChat([{ role: 'user', content: '只回复四个字：连接成功' }], {
      config: testCfg,
      maxTokens: 20,
      temperature: 0
    })
    void writeAuditLog(c.get('userId'), c.get('username'), 'ai_test', 'AI 连通性测试', getIp(c))
    // 返回当前已保存的启用状态，便于前端提示"测试成功但未启用"
    return c.json({ code: 0, data: { ok: true, reply, enabled: cfg.enabled } })
  } catch (e) {
    const err = e as AiError
    return c.json({ code: err.status ?? 500, message: err.message }, (err.status ?? 500) as never)
  }
})

// ==================== 学习侧 ====================

// 组装题目文本（供 AI 上下文）
async function problemContext(problemId: number) {
  const [p] = await db
    .select()
    .from(problems)
    .where(and(eq(problems.id, problemId), isNull(problems.deletedAt)))
    .limit(1)
  if (!p) throw new AiError('题目不存在', 404)
  return p
}

// AI 题目解析 / 错题分析
aiRoutes.post('/explain', async (c) => {
  const body = await c.req.json().catch(() => null)
  const problemId = Number(body?.problemId)
  if (!Number.isInteger(problemId)) return c.json({ code: 400, message: '参数不合法' }, 400)
  const p = await problemContext(problemId)
  const submissionId = Number(body?.submissionId)
  const samples = await getSampleCases(p.id)
  const sampleText = formatSampleCases(samples, p.sampleInput, p.sampleOutput)

  let userContent = `【题目】#${p.id} ${p.title}\n难度：${p.difficulty}\n\n题目描述：${p.description}\n\n输入格式：${p.inputDesc}\n\n输出格式：${p.outputDesc}\n\n${sampleText}`

  if (Number.isInteger(submissionId)) {
    const [sub] = await db
      .select()
      .from(submissions)
      .where(eq(submissions.id, submissionId))
      .limit(1)
    if (sub) {
      const role = c.get('role')
      if (role === 'student' && sub.userId !== c.get('userId')) {
        return c.json({ code: 403, message: '无权限查看该提交' }, 403)
      }
      const detail = (sub.judgeDetail ?? [])
        .map((d: { caseId?: number; status?: string; detail?: string }) => {
          const st = d.status ?? ''
          const detailText = d.detail ? `（${d.detail}）` : ''
          return `测试点#${d.caseId ?? '?'} ${st}${detailText}`
        })
        .join('；')
      userContent += `\n\n【你的代码】（${sub.language}）\n\`\`\`\n${sub.code}\n\`\`\`\n\n【评测结果】状态：${sub.status}，得分：${sub.score}\n${detail || '（无测试点明细）'}`
    }
  }
  return runAi(c, 'explain', () =>
    callChat([
      { role: 'system', content: AI_PROMPTS.explain },
      { role: 'user', content: userContent }
    ])
  )
})

// AI 代码点评（仅本人提交或教师/管理）
aiRoutes.post('/code-review', async (c) => {
  const body = await c.req.json().catch(() => null)
  const submissionId = Number(body?.submissionId)
  if (!Number.isInteger(submissionId)) return c.json({ code: 400, message: '参数不合法' }, 400)
  const [sub] = await db
    .select()
    .from(submissions)
    .where(eq(submissions.id, submissionId))
    .limit(1)
  if (!sub) return c.json({ code: 404, message: '提交不存在' }, 404)
  const role = c.get('role')
  if (role === 'student' && sub.userId !== c.get('userId')) {
    return c.json({ code: 403, message: '无权限查看该提交' }, 403)
  }
  const [p] = await db.select().from(problems).where(eq(problems.id, sub.problemId)).limit(1)
  const userContent = `【题目标题】${p?.title ?? `#${sub.problemId}`}\n【评测状态】${sub.status}，得分 ${sub.score}\n\n【代码】（${sub.language}）\n\`\`\`\n${sub.code}\n\`\`\``
  return runAi(c, 'code_review', () =>
    callChat([
      { role: 'system', content: AI_PROMPTS.codeReview },
      { role: 'user', content: userContent }
    ])
  )
})

// AI 学习问答（携带题目上下文）
aiRoutes.post('/chat', async (c) => {
  const body = await c.req.json().catch(() => null)
  const question = String(body?.question ?? '').trim()
  if (!question) return c.json({ code: 400, message: '请输入问题' }, 400)
  let context = ''
  const problemId = Number(body?.problemId)
  if (Number.isInteger(problemId)) {
    const p = await problemContext(problemId)
    const samples = await getSampleCases(p.id)
    const sampleText = formatSampleCases(samples, p.sampleInput, p.sampleOutput)
    context = `【当前题目】#${p.id} ${p.title}（难度 ${p.difficulty}）\n题目描述：${p.description}\n输入格式：${p.inputDesc}\n输出格式：${p.outputDesc}\n${sampleText}\n\n`
  }
  const userContent = `${context}【学生提问】${question}`
  return runAi(c, 'chat', () =>
    callChat([
      { role: 'system', content: AI_PROMPTS.chat },
      { role: 'user', content: userContent }
    ])
  )
})

// AI 个性化推荐语（基于推荐题目列表）
aiRoutes.post('/recommend', async (c) => {
  const body = await c.req.json().catch(() => null)
  const ids: number[] = Array.isArray(body?.problemIds) ? body.problemIds : []
  if (!ids.length) return c.json({ code: 400, message: '缺少推荐题目' }, 400)
  const rows = await db
    .select({ id: problems.id, title: problems.title, difficulty: problems.difficulty })
    .from(problems)
    .where(inArray(problems.id, ids))
  if (!rows.length) return c.json({ code: 404, message: '推荐题目不存在' }, 404)
  const listText = rows.map((p) => `#${p.id} ${p.title}（难度 ${p.difficulty}/10）`).join('；')
  const userContent = `为我推荐了以下题目，请用简短友好的语言（120 字内）说明推荐理由与建议的练习顺序：\n${listText}`
  return runAi(c, 'recommend', () =>
    callChat([
      { role: 'system', content: '你是信息学竞赛学习教练，回答简洁、鼓励性强、使用简体中文。' },
      { role: 'user', content: userContent }
    ])
  )
})

// AI 错题复习计划（基于学生错题本）
aiRoutes.post('/review-plan', async (c) => {
  const body = await c.req.json().catch(() => null)
  const items: { id: number; title: string; difficulty: number; tags?: string[] }[] = Array.isArray(
    body?.items
  )
    ? body.items
    : []
  if (!items.length) return c.json({ code: 400, message: '错题本为空，暂无可复习的错题' }, 400)
  const listText = items
    .slice(0, 30)
    .map(
      (p) =>
        `#${p.id} ${p.title}（难度 ${p.difficulty}/10${
          p.tags?.length ? `，标签：${p.tags.join('/')}` : ''
        }）`
    )
    .join('\n')
  const userContent = `我的错题本中有以下题目，请生成一份 5~7 天的错题复习计划：\n${listText}`
  return runAi(c, 'review_plan', () =>
    callChat([
      { role: 'system', content: AI_PROMPTS.reviewPlan },
      { role: 'user', content: userContent }
    ])
  )
})

// ==================== 教学侧 ====================

// 教师是否可查看该班级（仅本人所带班级，admin 不限）
async function canAccessClass(c: AiCtx, classId: number): Promise<boolean> {
  const role = c.get('role')
  if (role === 'admin') return true
  const [cls] = await db.select().from(classes).where(eq(classes.id, classId)).limit(1)
  return !!cls && cls.teacherId === c.get('userId')
}

// AI 班级学情报告
aiRoutes.post('/class-report', requireRole('teacher', 'admin'), async (c) => {
  const body = await c.req.json().catch(() => null)
  const classId = Number(body?.classId)
  if (!Number.isInteger(classId)) return c.json({ code: 400, message: '参数不合法' }, 400)
  if (!(await canAccessClass(c, classId))) return c.json({ code: 403, message: '无权限查看该班级' }, 403)
  const [cls] = await db.select().from(classes).where(eq(classes.id, classId)).limit(1)
  if (!cls) return c.json({ code: 404, message: '班级不存在' }, 404)

  const members = await db
    .select({ studentId: classMembers.studentId })
    .from(classMembers)
    .where(eq(classMembers.classId, classId))
  const studentIds = members.map((m) => m.studentId)
  const since = new Date(Date.now() - 30 * 24 * 3600 * 1000)
  const subs = studentIds.length
    ? await db
        .select({ status: submissions.status, score: submissions.score, submittedAt: submissions.submittedAt })
        .from(submissions)
        .where(and(inArray(submissions.userId, studentIds), gte(submissions.submittedAt, since)))
    : []
  const total = subs.length
  const acUsers = new Set<number>()
  const acSubs = subs.filter((s) => s.status === 'accepted')
  // 获取 AC 用户数需要 userId
  const subRows = studentIds.length
    ? await db
        .select({ userId: submissions.userId, status: submissions.status })
        .from(submissions)
        .where(and(inArray(submissions.userId, studentIds), eq(submissions.status, 'accepted')))
    : []
  subRows.forEach((r) => acUsers.add(r.userId))
  const statusCount: Record<string, number> = {}
  for (const s of subs) statusCount[s.status] = (statusCount[s.status] ?? 0) + 1

  const userContent = `【班级】${cls.name}（教师 ID ${cls.teacherId ?? '—'}）\n【学生数】${studentIds.length}\n【近 30 天】总提交 ${total} 次，AC 提交 ${acSubs.length} 次，通过提交覆盖学生 ${acUsers.size} 人，提交状态分布：${Object.entries(statusCount)
    .map(([k, v]) => `${k}=${v}`)
    .join(', ') || '无'}`
  return runAi(c, 'class_report', () =>
    callChat([
      { role: 'system', content: AI_PROMPTS.classReport },
      { role: 'user', content: userContent }
    ])
  )
})

// AI 单题学情分析
aiRoutes.post('/problem-analysis', requireRole('teacher', 'admin'), async (c) => {
  const body = await c.req.json().catch(() => null)
  const problemId = Number(body?.problemId)
  if (!Number.isInteger(problemId)) return c.json({ code: 400, message: '参数不合法' }, 400)
  const p = await problemContext(problemId)
  const role = c.get('role')
  const myClasses = role === 'admin' ? null : await db.select({ id: classes.id }).from(classes).where(eq(classes.teacherId, c.get('userId')))
  const studentIds = myClasses
    ? [
        ...new Set(
          myClasses.length
            ? (
                await db
                  .select({ studentId: classMembers.studentId })
                  .from(classMembers)
                  .where(inArray(classMembers.classId, myClasses.map((x) => x.id)))
              ).map((r) => r.studentId)
            : []
        )
      ]
    : null

  const conditions: SQL[] = [eq(submissions.problemId, problemId)]
  if (studentIds && studentIds.length) conditions.push(inArray(submissions.userId, studentIds))
  const rows = await db
    .select({ userId: submissions.userId, status: submissions.status })
    .from(submissions)
    .where(and(...conditions))
  const submitUsers = new Set<number>()
  const acUsers = new Set<number>()
  const statusCount: Record<string, number> = {}
  for (const r of rows) {
    submitUsers.add(r.userId)
    if (r.status === 'accepted') acUsers.add(r.userId)
    statusCount[r.status] = (statusCount[r.status] ?? 0) + 1
  }
  const userContent = `【题目】#${p.id} ${p.title}（标注难度 ${p.difficulty}/10）\n【统计范围】${studentIds ? '教师所带班级学生' : '平台全部'}（学生 ${studentIds?.length ?? '全部'} 人）\n【已提交】${submitUsers.size} 人，【已通过】${acUsers.size} 人\n【提交状态分布】${Object.entries(statusCount)
    .map(([k, v]) => `${k}=${v}`)
    .join(', ') || '无'}\n【通过率】${submitUsers.size ? Math.round((acUsers.size / submitUsers.size) * 100) : 0}%`
  return runAi(c, 'problem_analysis', () =>
    callChat([
      { role: 'system', content: AI_PROMPTS.problemAnalysis },
      { role: 'user', content: userContent }
    ])
  )
})

// AI 学生异常预警
aiRoutes.post('/student-alert', requireRole('teacher', 'admin'), async (c) => {
  const body = await c.req.json().catch(() => null)
  const studentId = Number(body?.studentId)
  if (!Number.isInteger(studentId)) return c.json({ code: 400, message: '参数不合法' }, 400)
  const [stu] = await db.select().from(users).where(eq(users.id, studentId)).limit(1)
  if (!stu) return c.json({ code: 404, message: '学生不存在' }, 404)
  const role = c.get('role')
  if (role === 'teacher') {
    const myClasses = await db.select({ id: classes.id }).from(classes).where(eq(classes.teacherId, c.get('userId')))
    const member = myClasses.length
      ? await db
          .select({ id: classMembers.id })
          .from(classMembers)
          .where(and(eq(classMembers.studentId, studentId), inArray(classMembers.classId, myClasses.map((x) => x.id))))
          .limit(1)
      : []
    if (!member.length) return c.json({ code: 403, message: '无权限查看该学生' }, 403)
  }
  const since = new Date(Date.now() - 30 * 24 * 3600 * 1000)
  const subs = await db
    .select({ status: submissions.status, submittedAt: submissions.submittedAt, problemId: submissions.problemId })
    .from(submissions)
    .where(and(eq(submissions.userId, studentId), gte(submissions.submittedAt, since)))
    .orderBy(desc(submissions.submittedAt))
  const total = subs.length
  const ac = subs.filter((s) => s.status === 'accepted').length
  const dayMap = new Map<string, number>()
  for (const s of subs) {
    const d = new Date(s.submittedAt).toISOString().slice(0, 10)
    dayMap.set(d, (dayMap.get(d) ?? 0) + 1)
  }
  const activeDays = [...dayMap.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))
  const last = subs[0] ? new Date(subs[0].submittedAt).toISOString().slice(0, 10) : '无'
  const userContent = `【学生】${stu.name || stu.username}（#${stu.id}）\n【近 30 天】提交 ${total} 次，AC ${ac} 次，通过率 ${total ? Math.round((ac / total) * 100) : 0}%\n【最后提交】${last}\n【每日提交】${activeDays.map(([d, n]) => `${d}:${n}`).join('、') || '无'}`
  return runAi(c, 'student_alert', () =>
    callChat([
      { role: 'system', content: AI_PROMPTS.studentAlert },
      { role: 'user', content: userContent }
    ])
  )
})

// ==================== 管理侧 ====================

// AI 平台运营报告
aiRoutes.post('/platform-report', requireRole('admin'), async (c) => {
  const [userCnt, probCnt, subCnt, acCnt] = await Promise.all([
    db.select({ value: count() }).from(users),
    db.select({ value: count() }).from(problems).where(isNull(problems.deletedAt)),
    db.select({ value: count() }).from(submissions),
    db.select({ value: count() }).from(submissions).where(eq(submissions.status, 'accepted'))
  ])
  const roleCounts = await db.select({ role: users.role, cnt: count() }).from(users).groupBy(users.role)
  const since = new Date(Date.now() - 30 * 24 * 3600 * 1000)
  const activeSubs = await db
    .select({ value: count() })
    .from(submissions)
    .where(gte(submissions.submittedAt, since))
  const userContent = `【平台统计】用户总数 ${userCnt[0]?.value ?? 0}（${roleCounts.map((r) => `${r.role}=${r.cnt}`).join('，')}）\n【题库】${probCnt[0]?.value ?? 0} 题\n【提交】总 ${subCnt[0]?.value ?? 0} 次，AC ${acCnt[0]?.value ?? 0} 次，整体通过率 ${subCnt[0]?.value ? Math.round(((acCnt[0]?.value ?? 0) / subCnt[0]?.value) * 100) : 0}%\n【近 30 天】活跃提交 ${activeSubs[0]?.value ?? 0} 次`
  return runAi(c, 'platform_report', () =>
    callChat([
      { role: 'system', content: AI_PROMPTS.platformReport },
      { role: 'user', content: userContent }
    ])
  )
})

// AI 审核辅助
aiRoutes.post('/audit-assist', requireRole('admin'), async (c) => {
  const body = await c.req.json().catch(() => null)
  const problemId = Number(body?.problemId)
  if (!Number.isInteger(problemId)) return c.json({ code: 400, message: '参数不合法' }, 400)
  const p = await problemContext(problemId)
  const cases = await db.select().from(testCases).where(eq(testCases.problemId, problemId))
  const sampleCount = cases.filter((tc) => tc.isSample).length
  const sampleText = formatSampleCases(
    cases.filter((tc) => tc.isSample),
    p.sampleInput,
    p.sampleOutput
  )
  const userContent = `【标题】${p.title}\n【标注难度】${p.difficulty}/10\n【题目描述】${p.description}\n【输入格式】${p.inputDesc}\n【输出格式】${p.outputDesc}\n${sampleText}\n【测试数据】共 ${cases.length} 组（其中样例 ${sampleCount} 组）`
  return runAi(c, 'audit_assist', () =>
    callChat([
      { role: 'system', content: AI_PROMPTS.auditAssist },
      { role: 'user', content: userContent }
    ])
  )
})

// AI 自动打标签（从现有预定义标签中推荐）
aiRoutes.post('/tag-suggest', requireRole('teacher', 'admin'), async (c) => {
  const body = await c.req.json().catch(() => null)
  const problemId = Number(body?.problemId)
  if (!Number.isInteger(problemId)) return c.json({ code: 400, message: '参数不合法' }, 400)
  const p = await problemContext(problemId)
  const tags = await db.select({ name: problemTags.name }).from(problemTags).orderBy(asc(problemTags.id))
  const tagList = tags.map((t) => t.name)
  const samples = await getSampleCases(p.id)
  const sampleText = formatSampleCases(samples, p.sampleInput, p.sampleOutput)
  const userContent = `【标题】${p.title}\n【难度】${p.difficulty}/10\n【题目描述】${p.description}\n【输入格式】${p.inputDesc}\n【输出格式】${p.outputDesc}\n【样例】\n${sampleText}\n\n【系统现有预定义标签】${tagList.join('、') || '（暂无）'}`
  return runAi(
    c,
    'tag_suggest',
    () =>
      callChat(
        [
          { role: 'system', content: AI_PROMPTS.tagSuggest },
          { role: 'user', content: userContent }
        ],
        { json: true, temperature: 0 }
      ).then((content) => {
        try {
          const parsed = JSON.parse(content) as { tags?: string[] }
          const valid = (parsed.tags ?? []).filter((t) => tagList.includes(t)).slice(0, 5)
          return JSON.stringify({ tags: valid })
        } catch {
          return JSON.stringify({ tags: [] })
        }
      })
  )
})

// AI 智能组卷（教师/管理员，基于自己的题目）
aiRoutes.post('/paper', requireRole('teacher', 'admin'), async (c) => {
  const body = await c.req.json().catch(() => null)
  const count = Math.min(20, Math.max(1, Number(body?.count ?? 5)))
  const minDiff = Math.max(1, Math.min(10, Number(body?.minDiff ?? 1)))
  const maxDiff = Math.max(1, Math.min(10, Number(body?.maxDiff ?? 10)))
  const target: string = String(body?.target ?? '').trim()
  const role = c.get('role')
  const userId = c.get('userId')

  const conditions: SQL[] = [isNull(problems.deletedAt)]
  if (role !== 'admin') conditions.push(eq(problems.createdBy, userId))
  const candidates = await db
    .select({
      id: problems.id,
      title: problems.title,
      difficulty: problems.difficulty,
      tags: problems.tags
    })
    .from(problems)
    .where(and(...conditions))
  const filtered = candidates.filter((p) => p.difficulty >= minDiff && p.difficulty <= maxDiff)
  if (!filtered.length) return c.json({ code: 400, message: '当前条件下无可用题目' }, 400)

  const titles = new Map(candidates.map((p) => [p.id, p.title]))
  try {
    const listText = filtered
      .map((p) => `#${p.id} ${p.title}（难度 ${p.difficulty}，标签：${p.tags.join('/') || '无'}）`)
      .join('\n')
    const userContent = `【组卷要求】题目数量：${count}，难度范围：${minDiff}~${maxDiff}${target ? `，目标：${target}` : ''}\n【候选题目】\n${listText}`
    const content = await callChat(
      [
        { role: 'system', content: AI_PROMPTS.paper },
        { role: 'user', content: userContent }
      ],
      { json: true, temperature: 0.3 }
    )
    const parsed = JSON.parse(content) as {
      problems?: { id: number; score?: number }[]
      note?: string
    }
    const validIds = new Set(filtered.map((p) => p.id))
    const picked = (parsed.problems ?? [])
      .map((p) => ({
        id: Number(p.id),
        score: Number.isInteger(Number(p.score)) ? Number(p.score) : 100
      }))
      .filter((p) => Number.isInteger(p.id) && validIds.has(p.id))
      .slice(0, count)
    if (picked.length) {
      void writeAuditLog(userId, c.get('username'), 'ai_paper', 'AI 智能组卷', getIp(c))
      return c.json({
        code: 0,
        data: {
          problems: picked.map((p) => ({
            id: p.id,
            title: titles.get(p.id) ?? `#${p.id}`,
            score: p.score
          })),
          note: parsed.note ?? ''
        }
      })
    }
    throw new Error('AI 未返回有效题目')
  } catch {
    // AI 不可用时降级：按难度从低到高选取
    const picked = [...filtered].sort((a, b) => a.difficulty - b.difficulty).slice(0, count)
    return c.json({
      code: 0,
      data: {
        problems: picked.map((p) => ({ id: p.id, title: p.title, score: 100 })),
        note: '（AI 暂不可用，已按难度从低到高自动选题）'
      }
    })
  }
})
