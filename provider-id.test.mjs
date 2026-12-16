import test from "node:test"
import assert from "node:assert/strict"
import { mkdtemp, writeFile, readFile, mkdir, readdir, rm, realpath } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { execFile } from "node:child_process"
import { fileURLToPath } from "node:url"
import { promisify } from "node:util"
import { prepareProvider } from "./provider-id.mjs"
import { JarvisAIAccountTools } from "./index.mjs"
import * as plugins from "./index.mjs"

const exec = promisify(execFile)
const helper = new URL("./provider-id.mjs", import.meta.url).href
const record = directory => join(directory, "account-tools-provider-ids", "jarvisai.json")
const custom = id => ({ id, chat: "https://example.invalid/v1/chat/completions" })
const input = directory => ({ directory, magpie: { account() {} } })
const owned = id => ({ type: "api", key: "fixture-token", metadata: { accountTools: { siteId: "jarvisai", providerId: id } } })
async function fixture(t, providers = []) {
  const directory = await mkdtemp(join(tmpdir(), "account-tools-id-test-"))
  const expected = await realpath(directory)
  t.after(async () => {
    assert.equal(await realpath(directory), expected)
    assert.ok(expected.includes("account-tools-id-test-"))
    await rm(directory, { recursive: true })
  })
  await writeFile(join(directory, "providers.json"), JSON.stringify({ providers }))
  return directory
}
async function prepare(directory) { return prepareProvider(input(directory), "jarvisai") }

test("chosen suffix persists after custom provider removal, logout and process restart", async t => {
  const directory = await fixture(t, [custom("jarvisai"), custom("jarvisai-plugin")])
  assert.equal((await prepare(directory)).id, "jarvisai-plugin-2")
  await writeFile(join(directory, "providers.json"), '{"providers":[]}')
  await writeFile(join(directory, "plugin-auth.json"), '{}')
  const { stdout } = await exec(process.execPath, ["--input-type=module", "-e", `
    import {prepareProvider} from ${JSON.stringify(helper)};
    const result=await prepareProvider({directory:process.argv[1],magpie:{account(){}}},'jarvisai');
    console.log(result.id);
  `, directory])
  assert.equal(stdout.trim(), "jarvisai-plugin-2")
  assert.equal((await prepare(directory)).id, "jarvisai-plugin-2")
})

test("upgrade recovers marked accounts even when the original collision is gone", async t => {
  const directory = await fixture(t)
  const authPath = join(directory, "plugin-auth.json")
  const settingsPath = join(directory, "settings.json")
  const auth = JSON.stringify({"jarvisai-plugin#one": owned("jarvisai-plugin"), "jarvisai-plugin#two": owned("jarvisai-plugin")})
  const settings = '{"pluginCheckins":{"jarvisai-plugin":true},"checkinAtOf":{"plugin:jarvisai-plugin":"08:37"}}'
  await writeFile(authPath, auth)
  await writeFile(settingsPath, settings)
  const plugin = await JarvisAIAccountTools(input(directory))
  const config = {}
  await plugin.config(config)
  const login = await plugin.auth.methods[0].authorize({ accessToken: "fixture" })
  assert.equal(plugin.auth.provider, "jarvisai-plugin")
  assert.equal(plugin.provider.id, "jarvisai-plugin")
  assert.deepEqual(Object.keys(config.provider), ["jarvisai-plugin"])
  assert.equal(login.provider, "jarvisai-plugin")
  assert.equal(login.metadata.accountTools.providerId, "jarvisai-plugin")
  assert.equal(typeof plugin.auth.checkin, "function")
  assert.equal(await readFile(authPath, "utf8"), auth)
  assert.equal(await readFile(settingsPath, "utf8"), settings)
  assert.ok(!(await readFile(record(directory), "utf8")).includes("fixture-token"))
})

test("reported JarvisAI custom endpoint and settings-only record retain the existing account ID", async t => {
  const providers = [
    { id: "jarvisai", name: "Jarvisai", responses: "https://jarvisai.to/v1", baseAPI: "responses", models: ["fixture-model"] },
    { id: "jarvisai-plugin", name: "", key: "", edited: "2026-12-16T03:08:40.2032542Z" },
  ]
  const directory = await fixture(t, providers)
  const account = owned("jarvisai-plugin")
  account.metadata.accountId = "fixture-account"
  const originals = {
    "plugin-auth.json": { "jarvisai-plugin": account },
    "plugin-providers.json": [{ id: "jarvisai-plugin", spec: "D:\\magpie-plugin-account-tools", checkin: true, signedIn: true }],
    "settings.json": { pluginCheckins: { "jarvisai-plugin": true } },
  }
  for (const [name, value] of Object.entries(originals)) await writeFile(join(directory, name), JSON.stringify(value))
  assert.equal((await prepare(directory)).id, "jarvisai-plugin")
  // Removing the ordinary provider leaves the settings-only record, not a new collision.
  await writeFile(join(directory, "providers.json"), JSON.stringify({ providers: providers.slice(1) }))
  assert.equal((await prepare(directory)).id, "jarvisai-plugin")
  for (const [name, value] of Object.entries(originals)) assert.equal(await readFile(join(directory, name), "utf8"), JSON.stringify(value))
})

test("a later collision stops authorization and reload without changing the pinned ID", async t => {
  const directory = await fixture(t)
  const registration = await prepare(directory)
  const before = await readFile(record(directory), "utf8")
  await writeFile(join(directory, "providers.json"), JSON.stringify({ providers: [custom("jarvisai")] }))
  await assert.rejects(registration.beforeLogin(), /固定.*jarvisai/)
  await assert.rejects(prepare(directory), /固定.*jarvisai/)
  assert.equal(await readFile(record(directory), "utf8"), before)
  await writeFile(join(directory, "providers.json"), '{"providers":[{"id":"jarvisai","models":[]}]}')
  assert.equal((await prepare(directory)).id, "jarvisai")
})

test("parallel processes publish one complete provider ID record", async t => {
  const directory = await fixture(t, [custom("jarvisai")])
  const runs = await Promise.all(Array.from({ length: 4 }, () => exec(process.execPath, ["--input-type=module", "-e", `
    import {prepareProvider} from ${JSON.stringify(helper)};
    console.log((await prepareProvider({directory:process.argv[1],magpie:{account(){}}},'jarvisai')).id);
  `, directory])))
  assert.ok(runs.every(run => run.stdout.trim() === "jarvisai-plugin"))
  assert.deepEqual(JSON.parse(await readFile(record(directory), "utf8")), { version: 1, siteId: "jarvisai", providerId: "jarvisai-plugin" })
  assert.deepEqual(await readdir(join(directory, "account-tools-provider-ids")), ["jarvisai.json"])
  const others = await Promise.all(["xingchi", "apifuli"].map(id => prepareProvider(input(directory), id)))
  assert.deepEqual(others.map(item => item.id), ["xingchi", "apifuli"])
})

test("legacy accounts use the ID attributed to this plugin by the provider cache", async t => {
  for (const spec of [fileURLToPath(new URL(".", import.meta.url)), "Topkill/magpie-plugin-account-tools", "magpie-plugin-account-tools@0.1.0"]) {
    const directory = await fixture(t)
    await writeFile(join(directory, "plugin-auth.json"), JSON.stringify({ "jarvisai-plugin": { type: "api", key: "legacy-fixture" } }))
    await writeFile(join(directory, "plugin-providers.json"), JSON.stringify([{ id: "jarvisai-plugin", spec, checkin: true }]))
    assert.equal((await prepare(directory)).id, "jarvisai-plugin")
  }
})

test("another plugin's cache entry cannot establish legacy account ownership", async t => {
  const directory = await fixture(t)
  await writeFile(join(directory, "plugin-auth.json"), JSON.stringify({ jarvisai: { type: "api", key: "legacy-fixture" } }))
  await writeFile(join(directory, "plugin-providers.json"), JSON.stringify([{ id: "jarvisai", spec: "kaipol/magpie-plugin-xingchi" }]))
  await assert.rejects(prepare(directory), /未标记归属/)
  assert.deepEqual(await readdir(join(directory, "account-tools-provider-ids")), [])
})

test("an abandoned initialization lock never changes the existing ID", async t => {
  const directory = await fixture(t, [custom("jarvisai")])
  await prepare(directory)
  await mkdir(join(directory, "account-tools-provider-ids", "jarvisai.lock"))
  await writeFile(join(directory, "providers.json"), '{"providers":[]}')
  assert.equal((await prepare(directory)).id, "jarvisai-plugin")
})

test("ambiguous or unmarked legacy accounts are not silently reassigned", async t => {
  const directory = await fixture(t)
  for (const [auth, message] of [
    [{ jarvisai: owned("jarvisai"), "jarvisai-plugin": owned("jarvisai-plugin") }, /多个 ID/],
    [{ jarvisai: { type: "api", key: "fixture-other-plugin" } }, /未标记归属/],
  ]) {
    await writeFile(join(directory, "plugin-auth.json"), JSON.stringify(auth))
    await assert.rejects(prepare(directory), message)
    await assert.rejects(readFile(record(directory)), { code: "ENOENT" })
  }
})

test("corrupt mapping fails instead of allocating again; credential errors redact contents", async t => {
  const directory = await fixture(t)
  await mkdir(join(directory, "account-tools-provider-ids"))
  for (const value of ['{', '{"version":1,"siteId":"jarvisai","providerId":"xingchi"}']) {
    await writeFile(record(directory), value)
    await assert.rejects(prepare(directory), /JSON|固定 ID/)
    assert.equal(await readFile(record(directory), "utf8"), value)
  }
  const another = await fixture(t)
  await writeFile(join(another, "plugin-auth.json"), '{"key":"DO-NOT-ECHO-THIS",')
  await assert.rejects(prepare(another), error => error.message.includes("JSON") && !error.message.includes("DO-NOT-ECHO"))
})

test("one site's identity failure does not prevent the other nine exports from loading", async t => {
  const directory = await fixture(t)
  // A pre-marker account with no provenance must not take down unrelated sites.
  await writeFile(join(directory, "plugin-auth.json"), JSON.stringify({ xingchi: { type: "api", key: "fixture-secret" } }))
  const messages = []
  t.mock.method(console, "error", message => messages.push(message))
  const hooks = []
  for (const factory of Object.values(plugins).filter(value => typeof value === "function")) hooks.push(await factory(input(directory)))
  assert.equal(hooks.filter(hook => hook.auth).length, 9)
  assert.ok(hooks.some(hook => hook.auth?.provider === "jarvisai"))
  assert.ok(!hooks.some(hook => hook.auth?.provider === "xingchi"))
  assert.equal(messages.length, 1)
  assert.match(messages[0], /xingchi 未注册/)
  assert.ok(!messages[0].includes("fixture-secret"))
})

test("no Magpie data directory keeps compatibility and validates site paths", async () => {
  assert.equal((await prepareProvider({}, "jarvisai")).id, "jarvisai")
  await assert.rejects(prepareProvider({}, "../escape"), /Invalid/)
})
