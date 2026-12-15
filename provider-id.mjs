import { readFile } from "node:fs/promises"
import { isAbsolute, join } from "node:path"

const hasEndpoint = p => Boolean(p.chat || p.responses || p.anthropic || p.gemini || p.decide || p.preset === "vertex")

async function providerIds(directory) {
  let text
  try { text = await readFile(join(directory, "providers.json"), "utf8") } catch (error) {
    if (error.code === "ENOENT") return new Set()
    throw error
  }
  const data = JSON.parse(text.replace(/^\uFEFF/, ""))
  if (!data || typeof data !== "object" || Array.isArray(data) ||
      (data.providers !== undefined && !Array.isArray(data.providers))) {
    throw new Error("Magpie providers.json has an invalid shape")
  }
  return new Set((data.providers ?? []).filter(p => p && hasEndpoint(p) && typeof p.id === "string").map(p => p.id))
}

function dataDirectory(input) {
  return typeof input?.magpie?.account === "function" &&
    typeof input.directory === "string" && isAbsolute(input.directory) ? input.directory : undefined
}

function freeProviderId(siteId, occupied) {
  if (!occupied.has(siteId)) return siteId
  for (let n = 1; ; n++) {
    const suffix = n === 1 ? "-plugin" : `-plugin-${n}`
    const candidate = siteId + suffix
    if (!occupied.has(candidate)) return candidate
  }
}

export async function prepareProvider(input, siteId) {
  const directory = dataDirectory(input)
  if (!directory) return { id: siteId, beforeLogin: async () => {} }

  const id = freeProviderId(siteId, await providerIds(directory))
  if (id !== siteId) console.info(`[account-tools] provider ID collision: ${siteId} -> ${id}`)

  return {
    id,
    async beforeLogin() {
      if ((await providerIds(directory)).has(id)) {
        // Hooks and the provider list are already registered. Changing auth.provider
        // during authorize would make Magpie save the login under the wrong hook.
        throw new Error(`Magpie 中的供应商 ID「${id}」已被占用。请重新加载插件后再登录，插件会自动选择下一个可用 ID。`)
      }
    },
  }
}
