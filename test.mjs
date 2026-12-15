import test from "node:test"
import assert from "node:assert/strict"
import {
  ApikeyCasaAccountTools,
  ApifuliAccountTools,
  JarvisAIAccountTools,
  _internal,
} from "./index.mjs"

const originalFetch = globalThis.fetch
const response = (data, status = 200) => new Response(JSON.stringify(data), {
  status,
  headers: { "content-type": "application/json" },
})

const assertBeijingReset = value => {
  assert.match(value, /T16:00:00\.000Z$/)
  const reset = Date.parse(value)
  const now = Date.now()
  assert.ok(reset > now - 1000 && reset <= now + 24 * 60 * 60 * 1000)
}

test.afterEach(() => { globalThis.fetch = originalFetch })

test("every provider asks for a required access token before optional login fields", async () => {
  for (const site of Object.values(_internal.SITES)) {
    const plugin = await _internal.createSitePlugin({}, site)
    const method = plugin.auth.methods[0]
    assert.deepEqual(method.prompts.map(prompt => prompt.key), ["accessToken", "refreshToken", "accountId"], site.id)
    const prompt = method.prompts[0]
    assert.equal(prompt.type, "password")
    assert.match(prompt.validate(" \t "), /access_token/)
    assert.equal(prompt.validate("panel-jwt"), undefined)
  }
})

test("panel login returns the access token as the account key without a network request", async () => {
  let requests = 0
  globalThis.fetch = async () => { requests++; throw new Error("unexpected fetch") }
  const plugin = await ApikeyCasaAccountTools({})
  const authorize = plugin.auth.methods[0].authorize
  const result = await authorize({
    accessToken: "  panel-jwt  ", refreshToken: "  refresh-jwt  ", accountId: "  user@example.test  ",
  })
  assert.equal(result.type, "success")
  assert.equal(result.key, "panel-jwt")
  assert.equal(result.provider, plugin.auth.provider)
  assert.deepEqual(result.metadata, {
    refreshToken: "refresh-jwt",
    accountId: "user@example.test",
    accountTools: { siteId: "apikey-casa", providerId: plugin.auth.provider },
  })
  const minimal = await authorize({ accessToken: "panel-jwt" })
  assert.equal(minimal.type, "success")
  assert.equal(minimal.key, "panel-jwt")
  assert.equal(minimal.metadata.refreshToken, "")
  assert.equal(minimal.metadata.accountId, "")
  assert.equal(requests, 0)
})

test("account ID or refresh token alone does not complete panel login", async () => {
  const plugin = await ApikeyCasaAccountTools({})
  const authorize = plugin.auth.methods[0].authorize
  for (const answers of [undefined, {}, { accountId: "user@example.test" }, { refreshToken: "refresh-jwt" }, { accessToken: " \t " }]) {
    const result = await authorize(answers)
    assert.equal(result.type, "failed")
    assert.match(result.error, /access_token/)
    assert.equal(result.key, undefined)
  }
})

test("model list is empty and loader blocks without making a network request", async () => {
  let requests = 0
  globalThis.fetch = async () => { requests++; throw new Error("unexpected fetch") }
  const plugin = await ApikeyCasaAccountTools({})
  assert.deepEqual(await plugin.provider.models({ models: { old: {} } }), {})
  const loader = await plugin.auth.loader(async () => ({ key: "panel-jwt" }))
  const blocked = await loader.fetch("https://apikey.casa/v1/responses", { method: "POST" })
  assert.equal(blocked.status, 403)
  assert.equal(requests, 0)
})

test("Apikey Casa check-in only calls panel status and claim endpoints", async () => {
  const requests = []
  globalThis.fetch = async (url, init = {}) => {
    const parsed = new URL(url)
    requests.push({ url: parsed, init })
    if (init.method === "POST") return response({ code: 0, data: { reward: 5, consecutive_days: 3 } })
    return response({ code: 0, data: { enabled: true, checked_in: false, reward: 5 } })
  }
  const result = await _internal.doCheckin(
    {}, _internal.SITES["apikey-casa"], "apikey-casa", { key: "panel-jwt" },
  )
  assert.equal(result.outcome, "claimed")
  assert.equal(requests.length, 2)
  assert.deepEqual(requests.map(x => x.url.hostname), ["apikey.casa", "apikey.casa"])
  assert.equal(requests[0].url.pathname, "/api/v1/redeem/checkin")
  assert.equal(requests[1].url.pathname, "/api/v1/redeem/checkin")
  assert.equal(requests[1].init.method, "POST")
  assert.equal(requests[0].init.headers.authorization, "Bearer panel-jwt")
  assert.ok(requests.every(x => !/\/models|\/responses|\/keys/.test(x.url.pathname)))
})

test("already checked-in account is not claimed again", async () => {
  const requests = []
  globalThis.fetch = async (url, init = {}) => {
    requests.push({ url: new URL(url), init })
    return response({ code: 0, data: { enabled: true, checked_in: true, consecutive_days: 8 } })
  }
  const result = await _internal.doCheckin(
    {}, _internal.SITES.apifuli, "apifuli", { key: "panel-jwt" },
  )
  assert.equal(result.outcome, "done")
  assert.equal(requests.length, 1)
  assert.equal(requests[0].init.method ?? "GET", "GET")
})

test("Apifuli usage loads on demand from panel only and exposes card actions", async () => {
  const requests = []
  globalThis.fetch = async (url, init = {}) => {
    const parsed = new URL(url)
    requests.push({ url: parsed, init })
    if (parsed.pathname.endsWith("/usage/dashboard/stats")) {
      return response({ code: 0, data: {
        today_actual_cost: 1.25, total_actual_cost: 12.5,
        today_requests: 4, today_tokens: 900, unit: "USD",
      } })
    }
    if (parsed.pathname.endsWith("/user/profile")) {
      return response({ code: 0, data: { balance: 20, dedicated_balance: 3 } })
    }
    if (parsed.pathname.endsWith("/redeem/checkin")) {
      return response({ code: 0, data: { enabled: true, checked_in: false, reward: 1 } })
    }
    throw new Error(`Unexpected route ${parsed.pathname}`)
  }

  const plugin = await ApifuliAccountTools({ magpie: { cardActions: true } })
  const result = await plugin.auth.usage(async () => ({
    key: "panel-jwt", accountId: "user@example.test", metadata: {},
  }))
  assert.equal(result.user, "user@example.test")
  assert.equal(result.balance, "20.00 USD")
  assert.ok(result.windows.some(row => row.name === "累计消费" && row.display === "12.50 USD"))
  assert.ok(result.windows.some(row => row.name === "今日统计" && row.display.includes("4 次请求") && row.display.includes("900 tokens")))
  assert.ok(result.windows.some(row => row.name === "专属额度"))
  assert.ok(result.actions.some(action => action.id === "manual-checkin"))
  assert.ok(result.actions.some(action => action.id === "refresh-stats"))
  assert.equal(requests.length, 3)
  assert.ok(requests.every(x => x.url.hostname === "apifuli.com"))
  assert.ok(requests.every(x => !/\/models|\/responses|\/keys/.test(x.url.pathname)))
})

test("JarvisAI usage reads panel balance and perks check-in state", async () => {
  const requests = []
  globalThis.fetch = async (url, init = {}) => {
    const parsed = new URL(url)
    requests.push({ url: parsed, init })
    if (parsed.pathname.endsWith("/usage/dashboard/stats")) {
      return response({ code: 0, data: { unit: "USD", total_actual_cost: 4.25 } })
    }
    if (parsed.pathname.endsWith("/user/profile")) {
      return response({ code: 0, data: { balance: 12.5, dedicated_balance: 3 } })
    }
    if (parsed.pathname === "/perks/api/status") {
      return response({ user: { banned: false }, checkin: { done: false, amount: 0.25, streak: 7 } })
    }
    throw new Error(`Unexpected route ${parsed.pathname}`)
  }

  const plugin = await JarvisAIAccountTools({ magpie: { cardActions: true } })
  const result = await plugin.auth.usage(async () => ({ key: "panel-jwt", accountId: "jarvis@example.test" }))
  assert.equal(plugin.auth.provider, "jarvisai")
  assert.equal(plugin.provider.id, "jarvisai")
  assert.equal(result.balance, "12.50 USD")
  assert.ok(result.windows.some(row => row.name === "累计消费" && row.display === "4.25 USD"))
  assert.ok(result.windows.some(row => row.name === "每日签到" && row.display === "今日可签到 · 奖励 $0.25"))
  assertBeijingReset(result.windows.find(row => row.name === "每日签到").resetsAt)
  assert.ok(result.actions.some(action => action.id === "manual-checkin"))
  assert.equal(requests.length, 3)
  assert.deepEqual(requests.map(item => item.url.pathname), [
    "/api/v1/usage/dashboard/stats", "/api/v1/user/profile", "/perks/api/status",
  ])
  assert.ok(requests.every(item => item.init.headers.authorization === "Bearer panel-jwt"))
  assert.ok(requests.every(item => item.url.origin === "https://jarvisai.to" && (item.init.method ?? "GET") === "GET"))
})

test("JarvisAI check-in claims perks and preserves streak", async () => {
  const requests = []
  globalThis.fetch = async (url, init = {}) => {
    const parsed = new URL(url)
    requests.push({ url: parsed, init })
    if (init.method === "POST") return response({ amount: 0.25, streak: 8 })
    return response({ user: { banned: false }, checkin: { done: false, amount: 0.25, streak: 7 } })
  }

  const plugin = await JarvisAIAccountTools({})
  const result = await plugin.auth.checkin(async () => ({ key: "panel-jwt" }))
  assert.equal(result.outcome, "claimed")
  assert.equal(result.credit, 0.25)
  assert.equal(result.streak, 8)
  assertBeijingReset(result.until)
  assert.match(result.message, /奖励 \$0\.25/)
  assert.deepEqual(requests.map(item => [item.url.pathname, item.init.method ?? "GET"]), [
    ["/perks/api/status", "GET"], ["/perks/api/checkin", "POST"],
  ])
})

test("JarvisAI does not claim again or claim for a banned account", async () => {
  const requests = []
  globalThis.fetch = async (url, init = {}) => {
    requests.push({ url: new URL(url), init })
    if (requests.length === 1) return response({ user: { banned: false }, checkin: { done: true, streak: 8 } })
    return response({ user: { banned: true }, checkin: { done: false, amount: 0.25, streak: 0 } })
  }

  const alreadyDone = await _internal.doCheckin(
    {}, _internal.SITES.jarvisai, "jarvisai", { key: "panel-jwt" },
  )
  const banned = await _internal.doCheckin(
    {}, _internal.SITES.jarvisai, "jarvisai", { key: "panel-jwt" },
  )
  assert.equal(alreadyDone.outcome, "done")
  assert.equal(alreadyDone.streak, 8)
  assertBeijingReset(alreadyDone.until)
  assert.equal(banned.outcome, "inactive")
  assert.equal(requests.length, 2)
  assert.ok(requests.every(item => item.init.method !== "POST"))
})

test("JarvisAI distinguishes duplicate claims from expired sessions and service failures", async () => {
  for (const [status, error, outcome] of [
    [409, "今天已签过", "done"],
    [401, "请先登录", "failed"],
    [200, "请先登录", "failed"],
    [500, "福利服务暂不可用", "failed"],
  ]) {
    const paths = []
    globalThis.fetch = async (url, init = {}) => {
      paths.push(new URL(url).pathname)
      if (init.method === "POST") return response({ error }, status)
      return response({ user: { banned: false }, checkin: { done: false, amount: 0.25 } })
    }
    const plugin = await JarvisAIAccountTools({})
    const result = await plugin.auth.checkin(async () => ({ key: "panel-jwt" }))
    assert.equal(result.outcome, outcome, `${status}: ${error}`)
    if (outcome === "done") assertBeijingReset(result.until)
    else assert.equal(result.message, error)
    assert.deepEqual(paths, ["/perks/api/status", "/perks/api/checkin"])
  }
})

test("JarvisAI reports a status error without claiming or showing a check-in window", async () => {
  const paths = []
  globalThis.fetch = async (url, init = {}) => {
    const path = new URL(url).pathname
    paths.push(path)
    assert.notEqual(init.method, "POST")
    if (path === "/perks/api/status") return response({ error: "请先登录" })
    if (path === "/api/v1/usage/dashboard/stats") return response({ code: 0, data: { today_cost: 0 } })
    if (path === "/api/v1/user/profile") return response({ code: 0, data: { balance: 0 } })
    throw new Error(`Unexpected route ${path}`)
  }
  const plugin = await JarvisAIAccountTools({})
  const getAuth = async () => ({ key: "panel-jwt" })
  const result = await plugin.auth.checkin(getAuth)
  assert.equal(result.outcome, "failed")
  assert.equal(result.message, "请先登录")
  const usage = await plugin.auth.usage(getAuth)
  assert.equal(usage.balance, "0.00 USD")
  assert.ok(!usage.windows.some(row => row.name === "每日签到"))
  assert.equal(paths.length, 4)
})

test("providers without check-in report inactive and issue no request", async () => {
  let requests = 0
  globalThis.fetch = async () => { requests++; throw new Error("unexpected fetch") }
  const result = await _internal.doCheckin(
    {}, _internal.SITES.openminds, "openminds", { key: "panel-jwt" },
  )
  assert.equal(result.outcome, "inactive")
  assert.equal(requests, 0)
})
