import { randomUUID } from "node:crypto"
import { readFile, mkdir, writeFile, rename, unlink, rmdir, realpath } from "node:fs/promises"
import { isAbsolute, join, dirname } from "node:path"
import { fileURLToPath } from "node:url"
import { setTimeout as delay } from "node:timers/promises"

const pluginDirectory = dirname(fileURLToPath(import.meta.url))

const hasEndpoint = p => Boolean(p.chat || p.responses || p.anthropic || p.gemini || p.decide || p.preset === "vertex")
const object = value => value !== null && typeof value === "object" && !Array.isArray(value)

async function readJSON(path) {
  let text
  try { text = await readFile(path, "utf8") } catch (error) {
    if (error.code === "ENOENT") return undefined
    throw new Error(`读取 ${path} 失败（${error.code ?? "IO"}）`)
  }
  // Do not include file contents (which can contain credentials) in parse errors.
  try { return JSON.parse(text.replace(/^\uFEFF/, "")) } catch {
    throw new Error(`${path} 不是有效 JSON；请修复后重新加载插件`)
  }
}

async function providerIds(directory) {
  const data = await readJSON(join(directory, "providers.json"))
  if (data === undefined) return new Set()
  if (!object(data) || (data.providers !== undefined && !Array.isArray(data.providers))) {
    throw new Error("Magpie providers.json has an invalid shape")
  }
  return new Set((data.providers ?? []).filter(p => p && hasEndpoint(p) && typeof p.id === "string").map(p => p.id))
}

function dataDirectory(input) {
  return typeof input?.magpie?.account === "function" &&
    typeof input.directory === "string" && isAbsolute(input.directory) ? input.directory : undefined
}

function belongsToSite(id, siteId) {
  return id === siteId || id === `${siteId}-plugin` ||
    (typeof id === "string" && id.startsWith(`${siteId}-plugin-`) && /^(?:[2-9]|[1-9]\d+)$/.test(id.slice(siteId.length + 8)))
}

function freeProviderId(siteId, occupied) {
  if (!occupied.has(siteId)) return siteId
  for (let n = 1; ; n++) {
    const candidate = siteId + (n === 1 ? "-plugin" : `-plugin-${n}`)
    if (!occupied.has(candidate)) return candidate
  }
}

async function ownSpec(spec) {
  if (typeof spec !== "string") return false
  if (/^(?:npm:)?magpie-plugin-(?:xingchi-)?account-tools(?:@[^/]+)?$/.test(spec)) return true
  if (/^(?:github:|https:\/\/github\.com\/)?Topkill\/magpie-plugin-account-tools(?:\.git)?(?:#[^\s]+)?$/.test(spec)) return true
  if (!isAbsolute(spec)) return false
  try { return await realpath(spec) === await realpath(pluginDirectory) } catch { return false }
}

// 0.1.1+ accounts identify their owning plugin and the chosen provider ID.
// Read only: credentials and Magpie check-in settings stay in their namespaces.
async function previousProviderId(directory, siteId) {
  const auth = await readJSON(join(directory, "plugin-auth.json"))
  if (auth === undefined) return undefined
  if (!object(auth)) throw new Error("Magpie plugin-auth.json has an invalid shape")
  const owned = new Set(), unmarked = new Set()
  for (const [key, account] of Object.entries(auth)) {
    const id = key.split("#", 1)[0]
    if (!belongsToSite(id, siteId)) continue
    const marker = account?.metadata?.accountTools
    if (marker?.siteId === siteId && marker.providerId === id) owned.add(id)
    else unmarked.add(id)
  }
  if (unmarked.size) {
    const listed = await readJSON(join(directory, "plugin-providers.json"))
    if (listed !== undefined && !Array.isArray(listed)) throw new Error("Magpie plugin-providers.json has an invalid shape")
    for (const id of unmarked) {
      const matches = (listed ?? []).filter(p => p?.id === id)
      if (matches.length && (await Promise.all(matches.map(p => ownSpec(p.spec)))).every(Boolean)) owned.add(id)
    }
  }
  if (owned.size > 1) throw new Error(`站点 ${siteId} 的旧账号分布在多个 ID：${[...owned].join("、")}；请先确认保留的注册 ID，插件不会自动迁移账号`)
  if (owned.size === 1) return [...owned][0]
  if (unmarked.size) throw new Error(`站点 ${siteId} 存在未标记归属的旧账号 ID：${[...unmarked].join("、")}；请先确认账号所属插件，避免改用新 ID 或接管其他插件账号`)
  return undefined
}

function checkStored(value, siteId) {
  if (!object(value) || value.version !== 1 || value.siteId !== siteId || !belongsToSite(value.providerId, siteId)) {
    throw new Error(`站点 ${siteId} 的固定 ID 记录无效；请修复记录后重新加载，插件不会重新分配 ID`)
  }
  return value.providerId
}

function assertAvailable(id, occupied) {
  if (occupied.has(id)) {
    throw new Error(`固定的插件供应商 ID「${id}」已被普通供应商占用。请在 Magpie 中修改冲突的普通供应商 ID 后重新加载；插件不会更换固定 ID，原账号和签到设置保留。`)
  }
}

async function pinnedProviderId(directory, siteId) {
  const stateDir = join(directory, "account-tools-provider-ids")
  const path = join(stateDir, `${siteId}.json`)
  const stored = await readJSON(path)
  if (stored !== undefined) return checkStored(stored, siteId)

  await mkdir(stateDir, { recursive: true, mode: 0o700 })
  const lock = join(stateDir, `${siteId}.lock`)
  const deadline = Date.now() + 5000
  for (;;) {
    try { await mkdir(lock, { mode: 0o700 }); break } catch (error) {
      if (error.code !== "EEXIST") throw error
      const published = await readJSON(path)
      if (published !== undefined) return checkStored(published, siteId)
      if (Date.now() >= deadline) throw new Error(`固定 ID 初始化锁仍被占用：${lock}。请等待其他实例完成；若进程已退出，请确认后清理此锁目录再重载`)
      await delay(50)
    }
  }
  const temporary = join(stateDir, `${siteId}.${randomUUID()}.tmp`)
  let created = false
  try {
    // Recheck after taking the lock: another process may have already published.
    const published = await readJSON(path)
    if (published !== undefined) return checkStored(published, siteId)
    const occupied = await providerIds(directory)
    const id = await previousProviderId(directory, siteId) ?? freeProviderId(siteId, occupied)
    assertAvailable(id, occupied)
    await writeFile(temporary, JSON.stringify({ version: 1, siteId, providerId: id }) + "\n", { flag: "wx", mode: 0o600 })
    created = true
    // Same-directory rename publishes the complete file, including on Windows.
    await rename(temporary, path)
    created = false
    return id
  } finally {
    try { if (created) await unlink(temporary) } finally {
      // Only remove the empty lock acquired by this call; never steal another lock.
      await rmdir(lock)
    }
  }
}

export async function prepareProvider(input, siteId) {
  if (typeof siteId !== "string" || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(siteId)) throw new Error("Invalid account-tools site ID")
  const directory = dataDirectory(input)
  if (!directory) return { id: siteId, beforeLogin: async () => {} }

  const id = await pinnedProviderId(directory, siteId)
  const beforeLogin = async () => assertAvailable(id, await providerIds(directory))
  // Stop before registration too, so Magpie cannot silently append another suffix.
  await beforeLogin()
  return { id, beforeLogin }
}
