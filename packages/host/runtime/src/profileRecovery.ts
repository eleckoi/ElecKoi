import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseEntryYaml, stringifyEntryYaml } from '@deepseek-ai/cordis-plugin-include'
import { PROFILE_PATCH_FILENAME, readProfileManifest, sanitizeProfile } from '@deepseek-ai/dsh-app-boot'
import { writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import { OPTIONAL_BUNDLES } from '@deepseek-ai/dsh-official-bundles'

const modelEntries = new Set([
  'llm-pi-ai', 'llm-deepseek', 'llm-deepseek-account', 'eleckoi-client-models', 'agent-default-model'
])

function modelPatch(source: string): string | undefined {
  let patches: unknown
  try {
    patches = parseEntryYaml(source)
  } catch {
    // Recovery must still work for broken YAML. Parser errors can echo private headers.
    console.warn('Profile recovery: invalid YAML, model settings remain in the original backup.')
    return
  }
  if (!Array.isArray(patches)) {
    console.warn('Profile recovery: expected a patch list, retaining the original backup only.')
    return
  }
  const retained: { id: string, name?: string, config: object }[] = []
  for (const item of patches) {
    if (!item || typeof item !== 'object' || !modelEntries.has(item.id) || 'insert' in item || !item.config
      || (item.name !== undefined && typeof item.name !== 'string')
      || typeof item.config !== 'object' || Array.isArray(item.config)) continue
    // Keep Cordis' name guard and patch order. Never replay plugin installation,
    // loading options, disabled flags or other changes bundled with a config edit.
    retained.push({ id: item.id, ...(item.name === undefined ? {} : { name: item.name }), config: item.config })
  }
  return retained.length ? stringifyEntryYaml(retained) : undefined
}

/** Called only after Host shutdown. The managed credential file is never read or rewritten. */
export async function recoverPluginProfile(profile: string, bundles: readonly string[]): Promise<string | undefined> {
  const selected = existsSync(join(profile, 'package.json'))
    ? readProfileManifest('eleckoi', profile).dsh?.profile?.bundles ?? [] : []
  const path = join(profile, PROFILE_PATCH_FILENAME)
  const original = existsSync(path) ? readFileSync(path) : undefined
  const models = original && modelPatch(original.toString('utf8'))
  try {
    const backup = sanitizeProfile('eleckoi', profile, [
      ...bundles, ...selected.filter(name => OPTIONAL_BUNDLES.includes(name))
    ])
    if (backup && models) await writeFileAtomic(path, models, { mode: 0o600 })
    return backup
  } catch (error) {
    // DSH renames the patch before writing the manifest. Keep the backup and
    // make a retry see the original settings even if either write failed.
    if (original && !existsSync(path)) writeFileSync(path, original, { flag: 'wx', mode: 0o600 })
    throw error
  }
}
