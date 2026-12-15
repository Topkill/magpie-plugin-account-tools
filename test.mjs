import test from "node:test"
import assert from "node:assert/strict"
import {
  ApikeyCasaAccountTools,
  ApifuliAccountTools,
  _internal,
} from "./index.mjs"

const originalFetch = globalThis.fetch
const response = (data, status = 200) => new Response(JSON.stringify(data), {
  status,
  headers: { "content-type": "application/json" },
})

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

test("providers without check-in report inactive and issue no request", async () => {
  let requests = 0
  globalThis.fetch = async () => { requests++; throw new Error("unexpected fetch") }
  const result = await _internal.doCheckin(
    {}, _internal.SITES.openminds, "openminds", { key: "panel-jwt" },
  )
  assert.equal(result.outcome, "inactive")
  assert.equal(requests, 0)
})
