import { db } from '../db/client.js'
import { settings } from '../db/schema.js'

// ==================== AI 服务封装层（OpenAI 兼容接口） ====================

export interface AiConfig {
  baseUrl: string
  apiKey: string
  model: string
  enabled: boolean
}

const DEFAULT_BASE_URL = 'https://api.deepseek.com/v1'
const DEFAULT_MODEL = 'deepseek-chat'

// 从 settings 表读取 AI 配置（未配置时用环境变量兜底）
export async function getAiConfig(): Promise<AiConfig> {
  const rows = await db.select().from(settings)
  const map = new Map(rows.map((r) => [r.key, r.value]))
  return {
    baseUrl: map.get('ai_base_url') ?? process.env.AI_BASE_URL ?? DEFAULT_BASE_URL,
    apiKey: map.get('ai_api_key') ?? process.env.AI_API_KEY ?? '',
    model: map.get('ai_model') ?? process.env.AI_MODEL ?? DEFAULT_MODEL,
    enabled: (map.get('ai_enabled') ?? process.env.AI_ENABLED ?? 'false') === 'true'
  }
}

export function isAiConfigured(cfg: AiConfig): boolean {
  return cfg.enabled && !!cfg.baseUrl && !!cfg.apiKey
}

export class AiError extends Error {
  status: number
  constructor(message: string, status = 500) {
    super(message)
    this.status = status
  }
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

export interface ChatOptions {
  temperature?: number
  maxTokens?: number
  timeoutMs?: number
  json?: boolean
  // 覆盖配置（用于管理端测试连接时传入临时配置）
  config?: AiConfig
}

// 调用 OpenAI 兼容 /chat/completions，返回生成文本
export async function callChat(messages: ChatMessage[], opts: ChatOptions = {}): Promise<string> {
  const cfg = opts.config ?? (await getAiConfig())
  if (!isAiConfigured(cfg)) {
    throw new AiError('AI 服务未配置，请在管理端「系统配置 - AI 智能服务」中启用并填写接口地址与 API Key', 501)
  }
  const { temperature = 0.4, maxTokens = 2048, timeoutMs = 60000, json = false } = opts
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(`${cfg.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cfg.apiKey}`
      },
      body: JSON.stringify({
        model: cfg.model,
        messages,
        temperature,
        max_tokens: maxTokens,
        ...(json ? { response_format: { type: 'json_object' } } : {})
      }),
      signal: controller.signal
    })
    if (!res.ok) {
      const text = await res.text().catch(() => '')
      throw new AiError(`AI 服务调用失败（${res.status}）：${text.slice(0, 300)}`, res.status)
    }
    const data = await res.json()
    const content = data?.choices?.[0]?.message?.content
    if (typeof content !== 'string') {
      throw new AiError('AI 服务返回格式异常')
    }
    return content.trim()
  } catch (e) {
    if (e instanceof AiError) throw e
    if ((e as Error).name === 'AbortError') {
      throw new AiError('AI 服务响应超时，请稍后重试', 504)
    }
    throw new AiError(`AI 服务连接失败：${(e as Error).message}`, 502)
  } finally {
    clearTimeout(timer)
  }
}

// ==================== 各场景 System Prompt（集中定义，便于调整） ====================

const BASE = `你是「嗨扣迪」信息学竞赛教学与练习平台的 AI 助手，面对信息学竞赛（OI）学生与教师。
请始终使用简体中文，输出规范 Markdown，条理清晰、语言精炼、面向对应读者。`

export const AI_PROMPTS = {
  explain: `${BASE}
用户会提供一道题（题目描述、输入/输出格式、样例），以及可选的用户代码与评测结果（含错误测试点）。
请输出：
## 题目理解
## 解题思路
## 错误分析（结合提供的代码与评测结果，指出错误原因）
## 正确做法（关键实现要点）
## 复杂度分析
若未提供代码，则省略「错误分析」，重点讲解解题思路。`,

  codeReview: `${BASE}
用户会提供一段 OI 竞赛代码及题面要点。请从以下角度点评：
## 代码风格（命名、结构、可读性）
## 算法与复杂度（是否正确、是否有更优方案）
## 潜在问题（边界情况、溢出、性能隐患）
## 优化建议
最后给出一个简短的总体评价（1~5 星）。`,

  chat: `${BASE}
学生正在学习当前题目或知识点并提问。请结合题目上下文，用通俗易懂的方式讲解，适当给出示例与小练习建议。`,

  classReport: `${BASE}
用户会提供某个班级的学习统计数据（学生数、总提交、通过情况、作业/比赛完成度、平均分等）。
请生成本班的学情总结报告，输出：
## 总体概况
## 亮点
## 存在的问题
## 教学建议（可操作）`,

  problemAnalysis: `${BASE}
用户会提供某道题在本班/平台的做题统计（提交人数、AC 人数、错误类型分布、难度等）。
请评估该题并输出：
## 难度评估（与标注难度是否匹配，1~10 分制）
## 区分度分析
## 常见错误与教学重点
## 改进建议`,

  studentAlert: `${BASE}
用户会提供一个学生的学习数据（近期提交趋势、通过率变化、作业完成情况、薄弱标签等）。
请判断该生是否存在学习异常，输出：
## 学习状态评估
## 风险点（如退步、停滞、偏科）
## 干预建议（针对教师可执行的下一步）`,

  platformReport: `${BASE}
用户会提供平台一段时间的运营统计数据（用户/教师/学生数、题目数、提交数、通过率、作业比赛活跃度等）。
请生成本平台的运营报告，输出：
## 运营概览
## 亮点与增长
## 风险与问题
## 下一阶段建议`,

  auditAssist: `${BASE}
用户会提供一道待审核题目（标题、描述、输入输出格式、样例、测试数据说明、标注难度）。
请从质量角度评估并输出：
## 题目质量评分（满分 10）
## 优点
## 存在的问题（描述歧义、边界缺失、样例不足、难度标注等）
## 审核建议（通过 / 退回修改及理由）`,

  tagSuggest: `${BASE}
用户会提供一道题（标题、描述、输入输出、样例）以及系统现有的预定义标签列表。
请从现有标签中挑选 2~5 个最贴合的标签，仅输出 JSON，格式：{"tags": ["标签1", "标签2"]}
不要自行发明不在现有列表中的标签；若都不合适，输出 {"tags": []}`,

  paper: `${BASE}
用户会提供候选题目列表（编号/标题/难度/标签）与组卷要求（题目数量、难度范围、目标说明）。
请从候选题目中挑选合适题目组成一套练习卷，仅输出 JSON，格式：
{"problems": [{"id": 编号, "score": 分值}], "note": "组卷思路说明（80 字内）"}
要求：只使用候选列表中存在的题目 id；不重复；题目数量尽量满足要求；难度分布合理。`,

  reviewPlan: `${BASE}
用户会提供其错题本中的题目列表（编号/标题/难度/标签）。请为其生成一份可执行的信息学竞赛错题复习计划，输出：
## 总体建议
## 每日安排（按天列出：第X天复习哪些题目 #id，并给出每题复习重点/建议，安排 5~7 天）
## 复习方法提示
要求：计划具体可执行，按难度与标签合理排序，优先安排近期未复习的高价值题目。`
} as const

export type AiPromptKey = keyof typeof AI_PROMPTS
