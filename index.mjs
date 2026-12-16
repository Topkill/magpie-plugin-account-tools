import { createHash } from "node:crypto"
import { prepareProvider } from "./provider-id.mjs"

const SITES = Object.freeze({
  xingchi: Object.freeze({
    id: "xingchi", name: "星驰", panel: "https://xingchiapi.com", api: "https://api.xingchiapi.com/v1",
    checkin: { style: "panel", status: "/api/v1/user/checkin", claim: "/api/v1/user/checkin" },
  }),
  chatflowsai: Object.freeze({
    id: "chatflowsai", name: "ChatflowsAI", panel: "https://ai.chatflowsai.com", api: "https://ai.chatflowsai.com/v1",
    checkin: { style: "custom", status: "/api/checkin/status", claim: "/api/checkin" },
  }),
  omniai: Object.freeze({
    id: "omniai", name: "OmniAI", panel: "https://sub.omniai.cc", api: "https://sub.omniai.cc/v1",
    checkin: { style: "custom", status: "/api/checkin/status", claim: "/api/checkin" },
  }),
  apifuli: Object.freeze({
    id: "apifuli", name: "Apifuli", panel: "https://apifuli.com", api: "https://apifuli.com/v1",
    checkin: { style: "redeem", status: "/api/v1/redeem/checkin", claim: "/api/v1/redeem/checkin" },
  }),
  "apikey-casa": Object.freeze({
    id: "apikey-casa", name: "Apikey Casa", panel: "https://apikey.casa", api: "https://apikey.casa/v1",
    checkin: { style: "redeem", status: "/api/v1/redeem/checkin", claim: "/api/v1/redeem/checkin" },
  }),
  qingxiang: Object.freeze({
    id: "qingxiang", name: "轻享AI", panel: "https://gogo.aiqingxiang.xyz", api: "https://gogo.aiqingxiang.xyz/v1",
    checkin: { style: "signin", status: "/api/v1/check-in/status", claim: "/api/v1/check-in" },
  }),
  openminds: Object.freeze({
    id: "openminds", name: "OpenMinds", panel: "https://openminds.one", api: "https://openminds.one/v1",
  }),
  agi: Object.freeze({
    id: "agi", name: "AGI", panel: "https://agi.zyxzy.top", api: "https://agi.zyxzy.top/v1",
  }),
  keyruo: Object.freeze({
    id: "keyruo", name: "KEY RUO", panel: "https://api.keyruo.com", api: "https://api.keyruo.com/v1",
  }),
  jarvisai: Object.freeze({
    id: "jarvisai", name: "JarvisAI", panel: "https://jarvisai.to", api: "https://jarvisai.to/v1",
    checkin: { style: "perks", status: "/perks/api/status", claim: "/perks/api/checkin" },
  }),
})

const CHECKIN_ACTION = "manual-checkin"
const REFRESH_ACTION = "refresh-stats"
const ERR_NO_TOKEN = "缺少面板 access_token，请重新登录并填写网页令牌。"

function tokenOf(auth) {
  return String(auth?.metadata?.panelToken ?? auth?.key ?? auth?.access ?? "").trim()
}

function refreshTokenOf(auth) {
  return String(auth?.metadata?.refreshToken ?? auth?.refresh ?? "").trim()
}

function accountLabel(auth) {
  return String(auth?.accountId ?? auth?.metadata?.email ?? auth?.metadata?.accountId ?? "").trim()
}

function beijingMonth(now = Date.now()) {
  return new Date(now + 8 * 60 * 60 * 1000).toISOString().slice(0, 7)
}

function nextBeijingMidnight(now = Date.now()) {
  const shifted = new Date(now + 8 * 60 * 60 * 1000)
  shifted.setUTCHours(24, 0, 0, 0)
  return new Date(shifted.getTime() - 8 * 60 * 60 * 1000).toISOString()
}

function endpoint(site, path) {
  const target = new URL(path, site.panel)
  if (target.protocol !== "https:" || target.origin !== new URL(site.panel).origin) {
    throw new Error("拒绝向站点面板以外的地址发送请求")
  }
  return target
}

async function requestJson(site, path, { token, method = "GET", body, signal } = {}) {
  const headers = { accept: "application/json" }
  if (token) headers.authorization = `Bearer ${token}`
  if (body !== undefined) headers["content-type"] = "application/json"
  const response = await fetch(endpoint(site, path), {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: signal ?? AbortSignal.timeout(10_000),
    redirect: "error",
  })
  const text = await response.text()
  let parsed
  try { parsed = JSON.parse(text) } catch { parsed = undefined }
  const data = parsed && typeof parsed === "object" && "data" in parsed ? parsed.data : parsed
  return {
    ok: response.ok && !(site.checkin?.style === "perks" && typeof data?.error === "string" && data.error),
    status: response.status,
    code: parsed?.code,
    reason: parsed?.reason,
    message: parsed?.message ?? (site.checkin?.style === "perks" ? data?.error : undefined),
    data,
  }
}

function isSuccess(result) {
  return result.ok && (result.code === undefined || result.code === 0)
}

function numberOrUndefined(value) {
  if (value === null || value === undefined || value === "") return undefined
  const n = Number(value)
  return Number.isFinite(n) ? n : undefined
}

function formatAmount(value, unit = "") {
  const n = numberOrUndefined(value)
  if (n === undefined) return undefined
  return `${n.toFixed(2)}${unit ? ` ${unit}` : ""}`
}

function errorText(result, fallback) {
  return String(result?.message || result?.reason || fallback).slice(0, 300)
}

function createPanelClient(input, site, providerId, originalAuth) {
  let token = tokenOf(originalAuth)
  let refreshToken = refreshTokenOf(originalAuth)
  let refreshInFlight

  async function renew(signal) {
    if (!refreshToken) return false
    if (!refreshInFlight) {
      refreshInFlight = (async () => {
        const result = await requestJson(site, "/api/v1/auth/refresh", {
          method: "POST",
          body: { refresh_token: refreshToken },
          signal,
        })
        if (!isSuccess(result)) return false
        const access = String(result.data?.access_token ?? "").trim()
        if (!access) return false
        token = access
        refreshToken = String(result.data?.refresh_token ?? refreshToken).trim()
        const expires = numberOrUndefined(result.data?.expires_in)
        const nextAuth = {
          ...originalAuth,
          key: token,
          metadata: {
            ...(originalAuth?.metadata ?? {}),
            panelToken: token,
            refreshToken,
          },
          ...(expires ? { expires: Date.now() + expires * 1000 } : {}),
        }
        try {
          await input?.client?.auth?.set?.({ path: { id: providerId }, body: nextAuth })
        } catch {
          // The current operation can still finish even if the host cannot persist renewal.
        }
        return true
      })().finally(() => { refreshInFlight = undefined })
    }
    return refreshInFlight
  }

  return {
    async request(path, options = {}) {
      if (!token) return { ok: false, status: 401, message: ERR_NO_TOKEN }
      let result
      try {
        result = await requestJson(site, path, { ...options, token })
      } catch (error) {
        return { ok: false, status: 0, message: String(error?.message ?? error) }
      }
      if (result.status !== 401 || !refreshToken) return result
      try {
        if (!await renew(options.signal)) return result
        result = await requestJson(site, path, { ...options, token })
        return result
      } catch (error) {
        return { ok: false, status: 0, message: String(error?.message ?? error) }
      }
    },
  }
}

function checkinStatusPath(site, now = Date.now()) {
  if (site.checkin.style === "redeem") {
    return `${site.checkin.status}?month=${beijingMonth(now)}&page=1&page_size=1`
  }
  return site.checkin.status
}

function checkinState(site, data) {
  const value = data && typeof data === "object" ? data : {}
  const style = site.checkin?.style
  if (style === "panel") return {
    enabled: value.enabled !== false,
    checked: value.claimed_today === true,
    canCheck: true,
    credit: numberOrUndefined(value.amount),
    streak: numberOrUndefined(value.total_count),
  }
  if (style === "custom") return {
    enabled: value.enabled !== false,
    checked: value.checked_in === true,
    canCheck: value.can_checkin === true,
    credit: numberOrUndefined(value.amount),
    streak: numberOrUndefined(value.streak),
  }
  if (style === "redeem") return {
    enabled: value.enabled !== false,
    checked: value.checked_in === true,
    canCheck: true,
    credit: numberOrUndefined(value.reward),
    streak: numberOrUndefined(value.consecutive_days),
  }
  if (style === "signin") return {
    enabled: value.enabled !== false,
    checked: value.checked_in_today === true,
    canCheck: true,
    credit: numberOrUndefined(value.today_reward),
    streak: numberOrUndefined(value.current_streak),
  }
  if (style === "perks") {
    const status = value.checkin && typeof value.checkin === "object" ? value.checkin : value
    return {
      enabled: status.enabled !== false && value.user?.banned !== true,
      checked: status.done === true,
      canCheck: true,
      credit: numberOrUndefined(status.amount),
      streak: numberOrUndefined(status.streak),
      until: nextBeijingMidnight(),
    }
  }
  return undefined
}

function alreadyClaimed(result) {
  return result.status === 409 || result.code === 409 ||
    result.reason === "CHECKIN_ALREADY_CLAIMED" || result.data?.already_checked_in === true ||
    /already|已签到|已签过|已领取/i.test(String(result.message ?? result.reason ?? ""))
}

function failedCheckin(result, fallback) {
  return {
    outcome: "failed",
    message: errorText(result, fallback),
  }
}

async function doCheckin(input, site, providerId, auth, signal) {
  if (!site.checkin) return { outcome: "inactive", message: `${site.name} 未提供签到活动` }
  const token = tokenOf(auth)
  if (!token) return { outcome: "ineligible", message: ERR_NO_TOKEN }
  const client = createPanelClient(input, site, providerId, auth)
  let stateResult = await client.request(checkinStatusPath(site), { signal })
  if (stateResult.status === 404) return { outcome: "inactive", message: `${site.name} 未提供签到接口` }
  if (!isSuccess(stateResult)) return failedCheckin(stateResult, "读取签到状态失败")

  const state = checkinState(site, stateResult.data)
  if (!state) return { outcome: "inactive", message: `${site.name} 未提供签到活动` }
  if (!state.enabled) return { outcome: "inactive", message: `${site.name} 当前未开启签到` }
  if (state.checked) {
    return {
      outcome: "done",
      ...(state.streak !== undefined ? { streak: state.streak } : {}),
      ...(state.until ? { until: state.until } : {}),
      message: site.checkin.style === "perks"
        ? `今天已签到${state.streak !== undefined ? `，连续 ${state.streak} 天` : ""}`
        : `今天已签到${state.streak !== undefined ? ` · 连续/累计 ${state.streak}` : ""}`,
    }
  }
  if (!state.canCheck) return { outcome: "inactive", message: "当前不在可签到时段" }

  const claim = await client.request(site.checkin.claim, { method: "POST", signal })
  if (alreadyClaimed(claim)) return {
    outcome: "done",
    ...(state.until ? { until: state.until } : {}),
    message: "今天已经签过",
  }
  if (!isSuccess(claim)) return failedCheckin(claim, "签到失败")

  const credit = numberOrUndefined(
    claim.data?.amount ?? claim.data?.reward ?? claim.data?.reward_amount ?? state.credit,
  )
  const streak = numberOrUndefined(
    claim.data?.total_count ?? claim.data?.consecutive_days ?? claim.data?.current_streak ??
    claim.data?.streak ?? state.streak,
  )
  const unit = site.checkin.style === "redeem" || site.checkin.style === "signin" ? "余额" : "额度"
  return {
    outcome: "claimed",
    ...(credit !== undefined ? { credit } : {}),
    ...(streak !== undefined ? { streak } : {}),
    ...(state.until ? { until: state.until } : {}),
    message: site.checkin.style === "perks"
      ? `签到成功${credit !== undefined ? ` · 奖励 $${credit}` : ""}${streak !== undefined ? ` · 连续 ${streak} 天` : ""}`
      : `签到成功${credit !== undefined ? ` · 奖励 ${credit}${unit}` : ""}`,
  }
}

const checkinInFlight = new Map()
function accountScope(site, auth) {
  const token = tokenOf(auth)
  return `${site.id}:${createHash("sha256").update(token).digest("hex")}`
}

function runCheckin(input, site, providerId, auth, signal) {
  const key = accountScope(site, auth)
  const current = checkinInFlight.get(key)
  if (current) return current
  const task = doCheckin(input, site, providerId, auth, signal)
    .catch(error => failedCheckin({ message: String(error?.message ?? error) }, "签到失败"))
    .finally(() => { if (checkinInFlight.get(key) === task) checkinInFlight.delete(key) })
  checkinInFlight.set(key, task)
  return task
}

async function readStats(input, site, providerId, auth, magpieInput) {
  const token = tokenOf(auth)
  if (!token) return { error: ERR_NO_TOKEN, windows: [] }
  const client = createPanelClient(input, site, providerId, auth)

  let statsResult = await client.request("/api/v1/usage/dashboard/stats")
  let isDashboard = isSuccess(statsResult)
  if (!isDashboard) statsResult = await client.request("/api/v1/usage/stats?period=today")
  const stats = isSuccess(statsResult) && statsResult.data && typeof statsResult.data === "object"
    ? statsResult.data
    : undefined

  const profileResult = await client.request("/api/v1/user/profile")
  const profile = isSuccess(profileResult) && profileResult.data && typeof profileResult.data === "object"
    ? profileResult.data
    : undefined

  let checkinResult
  if (site.checkin) checkinResult = await client.request(checkinStatusPath(site))

  const unit = String(stats?.unit ?? "USD")
  const windows = []
  const totalCost = isDashboard
    ? numberOrUndefined(stats?.total_actual_cost ?? stats?.total_cost)
    : undefined
  const todayCost = numberOrUndefined(
    stats?.today_actual_cost ?? stats?.today_cost ?? (!isDashboard ? stats?.total_actual_cost ?? stats?.total_cost : undefined),
  )
  const todayRequests = numberOrUndefined(stats?.today_requests ?? stats?.total_requests)
  const todayTokens = numberOrUndefined(stats?.today_tokens ?? stats?.total_tokens)

  const quota = stats?.quota && typeof stats.quota === "object" ? stats.quota : undefined
  const quotaLimit = numberOrUndefined(quota?.limit)
  const quotaUsed = numberOrUndefined(quota?.used)
  if (quotaLimit !== undefined && quotaLimit > 0 && quotaUsed !== undefined) {
    windows.push({
      name: "额度",
      used: quotaUsed / quotaLimit * 100,
      amount: quotaUsed,
      limit: quotaLimit,
      unit: String(quota.unit ?? unit),
      display: `${quotaUsed.toFixed(2)} / ${quotaLimit.toFixed(2)} ${String(quota.unit ?? unit)}`,
    })
  }
  if (totalCost !== undefined) {
    windows.push({ name: "累计消费", display: `${formatAmount(totalCost, unit)}`, aside: true })
  }
  if (todayCost !== undefined || todayRequests !== undefined || todayTokens !== undefined) {
    const parts = []
    if (todayCost !== undefined) parts.push(formatAmount(todayCost, unit))
    if (todayRequests !== undefined) parts.push(`${todayRequests} 次请求`)
    if (todayTokens !== undefined) parts.push(`${todayTokens} tokens`)
    windows.push({ name: "今日统计", display: parts.join(" · "), aside: true })
  }

  const balance = numberOrUndefined(profile?.balance)
  const dedicated = numberOrUndefined(profile?.dedicated_balance)
  if (dedicated !== undefined) {
    windows.push({ name: "专属额度", display: `${formatAmount(dedicated, "额度")}`, aside: true })
  }
  if (site.checkin && isSuccess(checkinResult)) {
    const state = checkinState(site, checkinResult.data)
    if (state?.enabled) {
      const display = site.checkin.style === "perks"
        ? state.checked
          ? `今日已签到${state.streak !== undefined ? ` · 连续 ${state.streak} 天` : ""}`
          : `今日可签到${state.credit !== undefined ? ` · 奖励 $${state.credit}` : ""}`
        : state.checked
          ? `今日已签到${state.streak !== undefined ? ` · 连续/累计 ${state.streak}` : ""}`
          : state.canCheck
            ? `今日可签到${state.credit !== undefined ? ` · 奖励 ${state.credit}` : ""}`
            : "今日暂不可签到"
      windows.push({
        name: "每日签到", display,
        ...(state.until ? { resetsAt: state.until } : {}),
        aside: true,
      })
    }
  }

  if (!stats && !profile && windows.length === 0) {
    return {
      error: errorText(statsResult, errorText(profileResult, "面板统计暂不可用")),
      windows: [],
    }
  }

  const result = {
    plan: String(stats?.planName ?? stats?.plan ?? "面板用量"),
    user: accountLabel(auth) || undefined,
    windows,
    ...(balance !== undefined ? { balance: `${formatAmount(balance, unit)}` } : {}),
  }
  if (magpieInput?.cardActions === true) {
    result.actions = [
      ...(site.checkin ? [{ id: CHECKIN_ACTION, label: "手动签到" }] : []),
      { id: REFRESH_ACTION, label: "刷新统计" },
    ]
  }
  return result
}

async function createSitePlugin(input, site) {
  let registration
  try {
    registration = await prepareProvider(input, site.id)
  } catch (error) {
    // Magpie initializes all exports together. One site's identity problem must
    // not prevent the other providers from loading or register a different ID.
    console.error(`[account-tools] ${site.id} 未注册：${String(error?.message ?? error)}`)
    return {}
  }
  const providerId = registration.id
  return {
    config: async cfg => {
      cfg.provider ??= {}
      cfg.provider[providerId] ??= {
        name: `${site.name}（签到）`,
        npm: "@ai-sdk/openai-compatible",
        api: site.api,
        models: {},
      }
    },
    auth: {
      provider: providerId,
      methods: [{
        type: "api",
        label: `${site.name} 面板令牌`,
        placeholder: "网页 access_token / auth_token",
        prompts: [
          {
            type: "password",
            key: "accessToken",
            message: "面板 access_token / auth_token（必填）",
            placeholder: "网页 access_token / auth_token",
            validate: value => String(value ?? "").trim() ? undefined : ERR_NO_TOKEN,
          },
          {
            type: "password",
            key: "refreshToken",
            message: "refresh_token（可选，用于面板会话续期）",
            placeholder: "网页 refresh_token",
          },
          {
            type: "text",
            key: "accountId",
            message: "账号标识（可选，例如邮箱）",
            placeholder: "name@example.com",
          },
        ],
        async authorize(answers = {}) {
          try {
            const key = String(answers.accessToken ?? "").trim()
            if (!key) return { type: "failed", error: ERR_NO_TOKEN }
            await registration.beforeLogin()
            return {
              type: "success",
              provider: providerId,
              key,
              metadata: {
                refreshToken: String(answers.refreshToken ?? "").trim(),
                accountId: String(answers.accountId ?? "").trim(),
                accountTools: { siteId: site.id, providerId },
              },
            }
          } catch (error) {
            return { type: "failed", error: String(error.message ?? error) }
          }
        },
      }],
      // The panel token is stored as the API-method account key without remote validation.
      async loader() {
        return {
          baseURL: site.api,
          fetch: async () => new Response(JSON.stringify({
            error: { code: "account_tools_only", message: "此插件仅支持面板签到和统计，不提供模型请求。" },
          }), { status: 403, headers: { "content-type": "application/json" } }),
        }
      },
      async usage(getAuth) {
        return readStats(input, site, providerId, await getAuth(), input?.magpie)
      },
      async checkin(getAuth, _provider) {
        return runCheckin(input, site, providerId, await getAuth())
      },
      async action(getAuth, _provider, { id, signal } = {}) {
        if (id === REFRESH_ACTION) return { message: "统计已刷新" }
        if (id !== CHECKIN_ACTION) return { message: "未知操作" }
        const result = await runCheckin(input, site, providerId, await getAuth(), signal)
        return { message: result.message ?? "签到操作完成" }
      },
    },
    provider: {
      id: providerId,
      // Deliberately empty and network-free; no /models or tool-capability probes.
      async models() { return {} },
    },
  }
}

export const XingchiAccountTools = async input => createSitePlugin(input, SITES.xingchi)
export const ChatflowsAIAccountTools = async input => createSitePlugin(input, SITES.chatflowsai)
export const OmniAIAccountTools = async input => createSitePlugin(input, SITES.omniai)
export const ApifuliAccountTools = async input => createSitePlugin(input, SITES.apifuli)
export const ApikeyCasaAccountTools = async input => createSitePlugin(input, SITES["apikey-casa"])
export const QingxiangAccountTools = async input => createSitePlugin(input, SITES.qingxiang)
export const OpenMindsAccountTools = async input => createSitePlugin(input, SITES.openminds)
export const AGIAccountTools = async input => createSitePlugin(input, SITES.agi)
export const KeyRuoAccountTools = async input => createSitePlugin(input, SITES.keyruo)
export const JarvisAIAccountTools = async input => createSitePlugin(input, SITES.jarvisai)

// Kept as a non-function export: Magpie treats exported functions as plugins.
export const _internal = Object.freeze({
  SITES,
  requestJson,
  checkinStatusPath,
  checkinState,
  doCheckin,
  readStats,
  createSitePlugin,
})
