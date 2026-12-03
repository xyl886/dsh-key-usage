/** 同源只读端点的取数封装：任何失败都返回 null，由调用方决定空态。 */

import type {
  Channel,
  FxResponse,
  HeatmapDay,
  HeatmapResponse,
  HourlyResponse,
  ModelsResponse,
  PricingRefreshResult,
  PricingResponse,
  ProjectsResponse,
  PromptsResponse,
  QuotaProvider,
  RatesResponse,
  SessionDetailResponse,
  SessionsResponse,
  SnapshotResponse,
  SummaryResponse,
  ToolsResponse,
  TurnsResponse,
  UsageResponse,
  UpdateInfo,
} from './types.ts'
import { t } from './i18n.ts'
import { logWarn } from './log.ts'

/** 最近一次请求失败的原因，按路径记住（空态文案据此指向「要重启宿主」）。 */
const failureReasons = new Map<string, string>()

export function failureReasonOf(path: string): string | null {
  return failureReasons.get(path) ?? null
}

/** 404 单独说清「要重启宿主」：刷新页面不会让服务端新端点出现。 */
function failureTextOf(status: number): string {
  return status === 404
    ? t('api.notFound')
    : 'HTTP ' + String(status)
}

async function fetchJson<T>(path: string, failureKey: string = path): Promise<T | null> {
  try {
    const response = await fetch(path, { headers: { Accept: 'application/json' } })
    if (!response.ok) {
      const text = failureTextOf(response.status)
      failureReasons.set(failureKey, text)
      // 端点失败一律进系统日志：界面只留空态，原因（路径 + HTTP 状态）要能查
      logWarn('api', t('api.requestFailed') + ' · ' + failureKey, text)
      return null
    }
    failureReasons.delete(failureKey)
    return await response.json() as T
  } catch (error) {
    const text = t('api.requestFailed') + (error instanceof Error ? error.message : String(error))
    failureReasons.set(failureKey, text)
    logWarn('api', t('api.requestFailed') + ' · ' + failureKey, text)
    return null
  }
}

export async function loadChannels(): Promise<Channel[] | null> {
  const result = await fetchJson<{ channels: Channel[] }>('/dsh-key-usage/channels')
  return result === null ? null : result.channels
}

/** 顶部筛选的三个多选值：空串 = 不限；项目空串元素 = 「未归入工作区」。 */
export interface UsageScopeFilter {
  provider?: string
  project?: string
  model?: string
}

function scopedParams(from: string, to: string, filter: UsageScopeFilter): URLSearchParams {
  const params = new URLSearchParams({ from, to })
  if (filter.provider !== undefined && filter.provider !== '' && filter.provider !== 'ALL') params.set('provider', filter.provider)
  if (filter.project !== undefined && filter.project !== '') params.set('project', filter.project)
  if (filter.model !== undefined && filter.model !== '') params.set('model', filter.model)
  return params
}

export async function loadUsage(from: string, to: string, provider: string, filter: UsageScopeFilter = {}): Promise<UsageResponse | null> {
  const params = scopedParams(from, to, { ...filter, provider })
  return fetchJson<UsageResponse>('/dsh-key-usage/usage?' + params.toString())
}

export async function loadHeatmap(): Promise<HeatmapResponse | null> {
  return fetchJson<HeatmapResponse>('/dsh-key-usage/heatmap')
}

/** 余额与订阅窗口：服务端实时优先、失败回落本机快照；`fresh` = 用户手动刷新时强制重查官方接口。 */
export async function loadQuota(fresh = false): Promise<QuotaProvider[] | null> {
  const query = fresh ? '?fresh=1' : ''
  const result = await fetchJson<{ providers: QuotaProvider[] }>('/dsh-key-usage/quota' + query)
  return result === null ? null : result.providers
}

export function loadSummary(): Promise<SummaryResponse | null> {
  return fetchJson<SummaryResponse>('/dsh-key-usage/summary')
}

export function loadSessions(limit = 300): Promise<SessionsResponse | null> {
  return fetchJson<SessionsResponse>('/dsh-key-usage/sessions?limit=' + String(limit))
}

/** 单会话详情的请求路径：界面要按同一串查失败原因，所以路径由这里统一拼。 */
export function sessionDetailPath(id: string): string {
  return '/dsh-key-usage/session?id=' + encodeURIComponent(id)
}

export function loadSessionDetail(id: string): Promise<SessionDetailResponse | null> {
  return fetchJson<SessionDetailResponse>(sessionDetailPath(id))
}

/**
 * 每轮费用：同一会话只取一次（轮次编号在会话内稳定），失败不缓存、下次重试。
 * 对话区每条回答都会读它，所以必须按 sessionId 去重，不能每条消息各发一次请求。
 */
const turnsCache = new Map<string, Promise<TurnsResponse | null>>()

export function loadTurns(sessionId: string): Promise<TurnsResponse | null> {
  const cached = turnsCache.get(sessionId)
  if (cached !== undefined) return cached
  const request = fetchJson<TurnsResponse>('/dsh-key-usage/turns?id=' + encodeURIComponent(sessionId))
  turnsCache.set(sessionId, request)
  void request.then((result) => {
    if (result === null && turnsCache.get(sessionId) === request) turnsCache.delete(sessionId)
  })
  return request
}

export function loadProjects(limit = 200): Promise<ProjectsResponse | null> {  return fetchJson<ProjectsResponse>('/dsh-key-usage/projects?limit=' + String(limit))
}

export function loadModels(limit = 200): Promise<ModelsResponse | null> {
  return fetchJson<ModelsResponse>('/dsh-key-usage/models?limit=' + String(limit))
}

/** 分布页 / 概览排行跟随顶部范围与通道、模型、项目：服务端按窗口切会话后重算。 */
export function loadProjectsWindow(from: string, to: string, limit = 200, filter: UsageScopeFilter = {}): Promise<ProjectsResponse | null> {
  const params = scopedParams(from, to, filter)
  params.set('limit', String(limit))
  return fetchJson<ProjectsResponse>('/dsh-key-usage/projects?' + params.toString())
}

export function loadModelsWindow(from: string, to: string, limit = 200, filter: UsageScopeFilter = {}): Promise<ModelsResponse | null> {
  const params = scopedParams(from, to, filter)
  params.set('limit', String(limit))
  return fetchJson<ModelsResponse>('/dsh-key-usage/models?' + params.toString())
}

/** 按时段矩阵（星期 × 小时）：跟随窗口 + 通道 / 模型 / 项目筛选。 */
export function loadHourly(from: string, to: string, filter: UsageScopeFilter = {}): Promise<HourlyResponse | null> {
  const params = scopedParams(from, to, filter)
  return fetchJson<HourlyResponse>('/dsh-key-usage/hourly?' + params.toString())
}

/** 工具 / 技能 / MCP 参数化端点：窗口 + 项目 / 模型多选（空串筛选值留给「未归入工作区」）。 */
export const TOOLS_PATH = '/dsh-key-usage/tools'

/**
 * 按当前筛选取工具统计。服务端索引还没建好（老版本 / 构建中）时回 `null`，
 * 调用方保留快照里的全量段作为回落。
 * `projectFilter` 传 `null` = 不筛；传空串 = 只筛「未归入工作区」（服务端按 workspace 空串匹配）。
 */
export function loadTools(from: string, to: string, projectFilter: string | null, modelFilter: string): Promise<ToolsResponse | null> {
  const params = new URLSearchParams({ from, to })
  if (projectFilter !== null) params.set('project', projectFilter)
  if (modelFilter !== '') params.set('model', modelFilter)
  return fetchJson<ToolsResponse>(TOOLS_PATH + '?' + params.toString(), TOOLS_PATH)
}

/** 提问词云参数化端点：窗口 + 项目 / 模型 / 通道多选（空串筛选值留给「未归入工作区」）。 */
export const PROMPTS_PATH = '/dsh-key-usage/prompts'

/**
 * 按当前筛选取提问词云。服务端索引还没建好（老版本 / 构建中）时回 `null`，
 * 调用方保留快照里的 `prompts` 段作为回落。
 * `projectFilter` 传 `null` = 不筛；传空串 = 只筛「未归入工作区」（服务端按 workspace 空串匹配）。
 */
export function loadPrompts(
  from: string,
  to: string,
  projectFilter: string | null,
  modelFilter: string,
  channelFilter: string,
): Promise<PromptsResponse | null> {
  const params = new URLSearchParams({ from, to })
  if (projectFilter !== null) params.set('project', projectFilter)
  if (modelFilter !== '') params.set('model', modelFilter)
  if (channelFilter !== '') params.set('provider', channelFilter)
  return fetchJson<PromptsResponse>(PROMPTS_PATH + '?' + params.toString(), PROMPTS_PATH)
}

export function loadPricing(): Promise<PricingResponse | null> {
  return fetchJson<PricingResponse>('/dsh-key-usage/pricing')
}

export const RATES_PATH = '/dsh-key-usage/rates'

/** 汇率端点：`?refresh=1` 强制走上游。 */
export const FX_PATH = '/dsh-key-usage/fx'

/**
 * 单价表：窗口与顶部筛选一起传（与 `/usage` 同一套口径），
 * `provider` 只在需要单通道时传；不传则返回全部通道（卡片上的「未计价」计数要用）。
 */
export interface RatesQuery {
  from?: string
  to?: string
  provider?: string
  model?: string
  project?: string
  limit?: number
}

export function loadRates(query: RatesQuery = {}): Promise<RatesResponse | null> {
  const params = new URLSearchParams()
  if (query.from !== undefined && query.from !== '') params.set('from', query.from)
  if (query.to !== undefined && query.to !== '') params.set('to', query.to)
  if (query.provider !== undefined && query.provider !== '') params.set('provider', query.provider)
  if (query.model !== undefined && query.model !== '') params.set('model', query.model)
  if (query.project !== undefined && query.project !== '') params.set('project', query.project)
  if (query.limit !== undefined) params.set('limit', String(query.limit))
  return fetchJson<RatesResponse>(RATES_PATH + '?' + params.toString(), RATES_PATH)
}

/** 取 USD→CNY 汇率：服务端 12 小时内走缓存；`force` = 用户点「刷新汇率」时强制走上游，失败返回 null。 */
export function loadFxRate(force = false): Promise<FxResponse | null> {
  return fetchJson<FxResponse>(force ? FX_PATH + '?refresh=1' : FX_PATH, FX_PATH)
}

/** 刷新价目端点（404 = 服务端还是旧版本）。 */
export const MODEL_PRICE_REFRESH_PATH = '/dsh-key-usage/pricing/refresh'

/** 刷新超时 30 秒：必须大于服务端 20 秒下载预算，否则会「文件已写成功、界面却报超时」。 */
export const MODEL_PRICE_REFRESH_TIMEOUT_MS = 30000

/**
 * 拉取上游最新聚合价目：`null` = 请求失败，`{ok:false}` = 服务端拒绝（中文原因可直接展示）。
 */
export async function refreshModelPrices(): Promise<PricingRefreshResult | null> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), MODEL_PRICE_REFRESH_TIMEOUT_MS)
  try {
    // 没有请求体，因此不设 Content-Type
    const response = await fetch(MODEL_PRICE_REFRESH_PATH, {
      method: 'POST',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    })
    if (!response.ok) {
      failureReasons.set(MODEL_PRICE_REFRESH_PATH, failureTextOf(response.status))
      return null
    }
    failureReasons.delete(MODEL_PRICE_REFRESH_PATH)
    return await response.json() as PricingRefreshResult
  } catch (error) {
    failureReasons.set(MODEL_PRICE_REFRESH_PATH, controller.signal.aborted
      ? t('api.refreshTimeout') + String(MODEL_PRICE_REFRESH_TIMEOUT_MS / 1000) + t('api.refreshTimeoutTail')
      : t('api.requestFailed') + (error instanceof Error ? error.message : String(error)))
    return null
  } finally {
    clearTimeout(timer)
  }
}

/** 统一快照端点：6 个 Tab 的唯一数据来源（服务端每 5 分钟重建本地段）。 */
export const SNAPSHOT_PATH = '/dsh-key-usage/snapshot'

/** 手动刷新端点：重算全部本地段 + 查配额（联网）+ 写快照。 */
export const REFRESH_PATH = '/dsh-key-usage/refresh'

/**
 * 读快照。`fresh: true`（页面打开时用）让服务端先保证数据是最新的：
 * 本地段超过防抖下限就重算一次再返回，配额段超时就**后台**补查（返回体标 `quotaRefreshing`）。
 */
export function loadSnapshot(fresh = false, sections?: readonly string[]): Promise<SnapshotResponse | null> {
  const query: string[] = []
  if (fresh) query.push('fresh=1')
  // 只取当前页面需要的段：会话段近 200 KB，没必要首屏就传（切 Tab 时再取）
  if (sections !== undefined && sections.length > 0) query.push('sections=' + sections.join(','))
  return fetchJson<SnapshotResponse>(SNAPSHOT_PATH + (query.length === 0 ? '' : '?' + query.join('&')))
}

/** 手动刷新：服务端自己串行化（撞上重建会等，最多 10 秒），超时才回 `{ok:false}`。 */
export async function refreshAll(): Promise<SnapshotResponse | null> {
  try {
    const response = await fetch(REFRESH_PATH, { method: 'POST', headers: { Accept: 'application/json' } })
    if (!response.ok) {
      failureReasons.set(REFRESH_PATH, failureTextOf(response.status))
      return null
    }
    failureReasons.delete(REFRESH_PATH)
    const result = await response.json() as SnapshotResponse & { ok?: boolean; error?: string }
    if (result.ok !== true) {
      failureReasons.set(REFRESH_PATH, typeof result.error === 'string' ? result.error : t('api.refreshRejected'))
      return null
    }
    return result
  } catch (error) {
    failureReasons.set(REFRESH_PATH, t('api.requestFailed') + (error instanceof Error ? error.message : String(error)))
    return null
  }
}

/** 更新检查：打开页面时调一次（服务端 24 小时节流）；refresh=true 强制联网。 */
export async function loadUpdate(refresh = false): Promise<UpdateInfo | null> {
  try {
    const response = await fetch('/dsh-key-usage/update' + (refresh ? '?refresh=1' : ''), {
      headers: { Accept: 'application/json' },
    })
    if (!response.ok) return null
    return await response.json() as UpdateInfo
  } catch {
    return null
  }
}

/** 忽略某个版本：写服务端 app_meta，同版本不再提示。 */
export async function skipUpdate(version: string): Promise<boolean> {
  try {
    const response = await fetch('/dsh-key-usage/update/skip', {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ version }),
    })
    if (!response.ok) return false
    const body = await response.json() as { ok?: unknown }
    return body.ok === true
  } catch {
    return false
  }
}
