import { CardFile, metadataBytes } from '@product-data/storage/archive/CardFile'
import { createCharacterOpenings, characterOpeningsSchema } from '@shared/contracts/characterOpenings/schemas'
import { tavernEntryScanDepth, tavernEntryTriggerRule } from '@shared/foundation/tavernWorldBook'
import { gzipSync, gunzipSync } from 'node:zlib'
import { randomUUID } from 'node:crypto'
import type { RegexRule } from '@shared/contracts/regex/schemas'
import { regexRuleTargetSchema } from '@shared/contracts/regex/schemas'
import type { SettingLibrary, SettingLibraryEntry, SettingLibraryGroup } from '@shared/contracts/settingLibrary/schemas'
import { settingBodyMode } from '@shared/contracts/settingLibrary/schemas'
import { validateRegexRule } from '@shared/foundation/regex/RegexRuleProcessor'
import { decodeRegexDocuments } from '@shared/foundation/regexRuleTransfer'
import { emptyEntry, normalizeSettingLibrary } from '@product-data/domain/settingLibraries'
import { convertMvuVariables, type MvuVariableConversion } from './mvuImport'
import { decodePortableScriptLibrary } from '@product-data/domain/scripts'
import { isPng, readPngText, readPngArchive, removePngArchive } from '@product-data/storage/media/PngTextChunkCodec'
import { isZip, readBundle, writeBundle } from './characterBundle'
import { characterAssetSchema, characterAssetFolderSchema } from '@shared/contracts/characterAssets'
import { characterCastAssetIds, characterCastSchema } from '@shared/contracts/characters/cast'
import type { DecodedCharacterCard, PortableCharacterPackage } from './characterTransferTypes'
import { ELECKOI_FAILURE_CODES } from '@shared/contracts/errors/codes'
import { DesktopError } from '@shared/foundation/DesktopError'

type JsonObject = Record<string, unknown>


export function decodeCharacterCard(bytes: Uint8Array, source: 'eleckoi' | 'sillytavern'): DecodedCharacterCard {
  return source === 'sillytavern' ? decodeSillyTavern(bytes) : decodeElecKoi(bytes)
}

function decodeElecKoi(bytes: Uint8Array): DecodedCharacterCard {
  if (isZip(bytes)) {
    const packageData = decodePortableRoot(readBundle(bytes))
    return { packageData, complete: true, summary: 'ElecKoi 完整角色卡', regexRules: packageData.regexRules }
  }
  if (!isPng(bytes)) {
    const text = new TextDecoder().decode(bytes).trim()
    if (!text.startsWith('{')) throw new DesktopError(ELECKOI_FAILURE_CODES.inputUnsupported, '无法识别这个角色卡', { what: '角色卡的格式' })
    const packageData = decodePortableRoot(parseJsonObject(text, 'ElecKoi 角色卡 JSON 已损坏'))
    return {
      packageData,
      complete: true,
      summary: 'ElecKoi 完整角色卡',
      regexRules: packageData.regexRules
    }
  }
  const chunks = readPngText(bytes)
  const bundle = chunks.get('eleckoi-bundle')
  if (bundle) {
    if (bundle !== '1') throw new DesktopError(ELECKOI_FAILURE_CODES.inputUnsupported, '不支持这个 PNG 资源包版本。', { what: 'PNG 资源包' })
    const archive = readPngArchive(bytes)
    if (!archive) throw new DesktopError(ELECKOI_FAILURE_CODES.dataShapeInvalid, 'PNG 中的素材包缺失，图片可能被平台重新压缩，请传输原文件。', { what: 'PNG 素材包' })
    const packageData = decodePortableRoot(readBundle(archive))
    return { packageData, sourceImage: removePngArchive(bytes), complete: true, summary: 'ElecKoi 完整角色卡', regexRules: packageData.regexRules }
  }
  const portable = chunks.get('eleckoi-card')
  if (portable) {
    const packageData = decodePortablePackage(portable)
    return {
      packageData,
      sourceImage: bytes,
      complete: true,
      summary: 'ElecKoi 完整角色卡',
      regexRules: packageData.regexRules
    }
  }
  throw new DesktopError(ELECKOI_FAILURE_CODES.inputUnsupported, '图片里没有 ElecKoi 角色卡数据', { what: '图片里的 ElecKoi 角色卡数据' })
}

function decodeSillyTavern(bytes: Uint8Array): DecodedCharacterCard {
  const { raw, isImage } = readSillyTavernCard(bytes)
  const decoded = convertSillyTavernCard(raw)
  return isImage ? { ...decoded, sourceImage: bytes } : decoded
}

/** Read the original authoring material, including extensions the importer does not execute. */
export function readSillyTavernCard(bytes: Uint8Array): { raw: JsonObject; isImage: boolean } {
  if (!isPng(bytes)) {
    const text = new TextDecoder().decode(bytes).trim()
    if (!text.startsWith('{')) throw new DesktopError(ELECKOI_FAILURE_CODES.inputUnsupported, '酒馆角色卡必须是 PNG 或 JSON 文件', { what: '角色卡文件格式', expected: 'PNG 或 JSON' })
    const raw = parseJsonObject(text, '酒馆角色卡 JSON 已损坏')
    sillyTavernData(raw)
    return { raw, isImage: false }
  }
  const chunks = readPngText(bytes)
  const encoded = chunks.get('ccv3')?.trim() || chunks.get('chara')?.trim()
  if (!encoded) throw new DesktopError(ELECKOI_FAILURE_CODES.inputUnsupported, '图片里没有酒馆角色卡数据', { what: '图片里的酒馆角色卡数据' })
  const raw = parseEncodedJson(encoded, '酒馆角色卡数据无法解码')
  sillyTavernData(raw)
  return { raw, isImage: true }
}

function sillyTavernData(root: JsonObject) {
  // RETIRE WHEN: SillyTavern V1 JSON and PNG imports have been removed from
  // the supported file formats. Remove this flat-root branch and its import cases together.
  const isFlatCard = !Object.hasOwn(root, 'spec') && !Object.hasOwn(root, 'data') && !Object.hasOwn(root, 'format')
    && !Object.hasOwn(root, 'entries') && Boolean(cleanString(root.name).trim())
  const data = record(root.data) ?? (isFlatCard ? root : undefined)
  if (!data) throw new DesktopError(ELECKOI_FAILURE_CODES.dataShapeInvalid, '酒馆角色卡缺少角色数据', { what: '酒馆角色卡的角色数据' })
  return { data, isFlatCard }
}

function convertSillyTavernCard(root: JsonObject): DecodedCharacterCard {
  const { data, isFlatCard } = sillyTavernData(root)
  const name = cleanString(data.name) || '未命名角色'
  const openings = [cleanString(data.first_mes), ...stringList(data.alternate_greetings)].map((item) => item.trim()).filter(Boolean)
    .filter((value, index, values) => values.indexOf(value) === index)
  const worldBook = record(data.character_book)
  const extensions = record(data.extensions)
  let variableConversion: MvuVariableConversion
  try { variableConversion = convertMvuVariables(extensions, worldBook, openings) }
  catch (error) {
    variableConversion = { openingVersionIds: [], consumedEntries: new Set(),
      warnings: [`变量配置未导入，原始初始化内容保留在设定和开场白中：${error instanceof Error ? error.message : String(error)}`] }
  }
  const settingLibrary = convertedSettingLibrary(name, cleanString(data.description), worldBook, variableConversion.consumedEntries)
  const regexRules = convertedRegexRules(extensions)
  const worldBookCount = settingLibrary.entries.filter((entry) => entry.id.startsWith('tavern-world-entry-')).length
  const result: DecodedCharacterCard = {
    packageData: {
      character: portableCharacter({
        name,
        author_name: cleanString(data.creator),
        profile_like: cleanString(isFlatCard ? data.creatorcomment ?? data.creator_notes : data.creator_notes),
        opening: openings[0] ?? '',
        show_opening: openings.length > 0
      }),
      assets: [], settingLibraryJson: '', variableConfigJson: '', regexRules: []
    },
    complete: false,
    warnings: variableConversion.warnings,
    summary: `剧情小说模式 · 世界书 ${worldBookCount} · 开场白 ${openings.length} · 正则 ${regexRules.length} · 变量 ${variableConversion.config?.variables.length ?? 0}`,
    settingLibrary,
    regexRules
  }
  const openingConfig = createCharacterOpenings('pending-character', openings[0] ?? '', openings.length > 0)
  if (openings.length) {
    openingConfig.openingMessages = openings.map((content, index) => ({ id: `tavern-opening-${index + 1}`,
      title: index === 0 ? '默认开场' : `备用开场 ${index}`, content,
      variableVersionId: variableConversion.openingVersionIds[index] ?? '' }))
    openingConfig.defaultOpeningMessageId = openingConfig.openingMessages[0]!.id
  }
  result.openings = characterOpeningsSchema.parse(openingConfig)
  if (variableConversion.config) result.variableConfig = variableConversion.config
  return result
}

function convertedSettingLibrary(
  cardName: string,
  description: string,
  worldBook: JsonObject | undefined,
  consumedEntries: Set<JsonObject>
): SettingLibrary {
  const timestamp = new Date().toISOString()
  const groups: SettingLibraryGroup[] = []
  const entries: SettingLibraryEntry[] = []
  if (description) {
    groups.push(settingGroup('tavern-character-basics', '角色基础设定', 1, timestamp))
    entries.push({
      ...emptyEntry('tavern-character-description', timestamp),
      title: '角色描述',
      groupId: 'tavern-character-basics',
      content: description,
      agentSelectionHint: '酒馆角色卡中的角色基础描述',
      agentReadStrategy: 'required',
      triggerMode: 'agent_tool'
    })
  }
  const worldEntries = convertWorldBookEntries(worldBook, timestamp, consumedEntries)
  if (worldEntries.length) {
    const requestedName = cleanString(worldBook?.name) || '酒馆世界书'
    const groupName = description && requestedName === '角色基础设定' ? '酒馆世界书' : requestedName
    groups.push(settingGroup('tavern-world-book', groupName, groups.length + 1, timestamp))
    entries.push(...worldEntries)
  }
  const versionId = `library-${randomUUID()}`
  return normalizeSettingLibrary('pending-character', {
    characterId: 'pending-character',
    name: cleanString(worldBook?.name) || `${cardName} 设定库`,
    entries,
    groups,
    promptPositions: [],
    activeVersionId: versionId,
    versions: [],
    listAllExpanded: true,
    expandedGroupIds: groups.map((group) => group.id)
  })
}

function convertWorldBookEntries(worldBook: JsonObject | undefined, timestamp: string, consumedEntries: Set<JsonObject>): SettingLibraryEntry[] {
  const usedTitles = new Set<string>()
  const raw = worldBookEntries(worldBook).flatMap((item, index) => {
    const keys = stringList(item.keys ?? item.key).map((key) => key.trim()).filter(Boolean)
    const rawTitle = cleanString(item.name) || cleanString(item.comment) || keys[0] || `世界书条目 ${index + 1}`
    if (consumedEntries.has(item)) return []
    return [{ item, index, keys, title: uniqueTitle(rawTitle, usedTitles), id: `tavern-world-entry-${randomUUID()}` }]
  })
  return raw.map(({ item, index, keys, title, id }) => {
    const content = string(item.content)
    const contentMode = settingBodyMode(content)
    const constant = boolean(item.constant)
    const secondary = stringList(item.secondary_keys ?? item.keysecondary).map((key) => key.trim()).filter(Boolean)
    const selectiveLogic = integer(record(item.extensions)?.selectiveLogic)
    return {
      ...emptyEntry(id, timestamp), title, groupId: 'tavern-world-book', content, contentMode,
      ...tavernEntryTriggerRule(constant, enabledFrom(item)),
      keywords: constant ? [] : keys,
      conditionKeywords: constant ? [] : secondary,
      keywordCondition: constant || !secondary.length ? 'none' : selectiveLogic === 2 ? 'not_any' : selectiveLogic === 3 ? 'all' : 'any',
      keywordUseRegex: !constant && boolean(item.use_regex),
      keywordIgnoreCase: !boolean(item.case_sensitive, boolean(record(item.extensions)?.case_sensitive)),
      keywordWholeWord: boolean(item.match_whole_words, boolean(record(item.extensions)?.match_whole_words)),
      keywordScanDepth: tavernEntryScanDepth(item, worldBook),
      triggerMode: 'agent_tool', order: index + 1, treeViewOrder: index + 1
    }
  })
}

function convertedRegexRules(extensions: JsonObject | undefined): RegexRule[] {
  const scripts = extensions?.regex_scripts
  if (!Array.isArray(scripts) || !scripts.length) return []
  const decoded = decodeRegexDocuments([{
    displayName: '酒馆角色卡',
    json: JSON.stringify({ regex_scripts: scripts })
  }], 'Character')
  if (decoded.failedFileNames.length) throw new DesktopError(ELECKOI_FAILURE_CODES.inputUnsupported, '角色卡正则包含不支持的应用目标或无效格式，未导入。', { what: '角色卡正则的应用目标或格式' })
  return decoded.rules.map(({ rule }) => rule)
    .filter((rule) => validateRegexRule(rule) === null)
    .map((rule, order) => ({ ...rule, order }))
}

export function encodePortableCharacterPayload(value: PortableCharacterPackage): string {
  return gzipSync(Buffer.from(JSON.stringify(portableRoot(value)), 'utf8')).toString('base64')
}
export function encodeCharacterBundle(value: PortableCharacterPackage): Uint8Array { return writeBundle(portableRoot(value)) }

export function decodePortablePackage(encoded: string): PortableCharacterPackage {
  let expanded: Buffer
  try { expanded = gunzipSync(Buffer.from(encoded, 'base64')) }
  catch (error) { throw new DesktopError(ELECKOI_FAILURE_CODES.dataShapeInvalid, 'ElecKoi 角色卡数据损坏', { what: 'ElecKoi 角色卡数据' }) }
  const root = parseJsonObject(expanded.toString('utf8'), 'ElecKoi 角色卡数据损坏')
  return decodePortableRoot(root)
}

export function decodePortableRoot(root: JsonObject): PortableCharacterPackage {
  if (root.format !== 'eleckoi.character-card') throw new DesktopError(ELECKOI_FAILURE_CODES.inputUnsupported, '这不是 ElecKoi 角色卡', { what: '角色卡格式' })
  if (root.version !== 1 && root.version !== 2 && root.version !== 3 && root.version !== 4) throw new DesktopError(ELECKOI_FAILURE_CODES.inputUnsupported, '暂不支持这个角色卡版本', { what: '角色卡版本', expected: '1 / 2 / 3 / 4' })
  if (root.version !== 1 && (typeof root.character_openings !== 'string' || !root.character_openings)) {
    throw new DesktopError(ELECKOI_FAILURE_CODES.dataShapeInvalid, '角色卡缺少独立开场白。', { what: '角色卡的独立开场白' })
  }
  if (root.library_assets !== undefined && (!Array.isArray(root.library_assets) || root.library_assets.some(item => !record(item) || (typeof item.data !== 'string' && !(item.data instanceof CardFile))))) throw new DesktopError(ELECKOI_FAILURE_CODES.dataShapeInvalid, '角色卡资产目录无效。', { what: '角色卡资产' })
  const character = portableCharacter(record(root.character) ?? {})
  if (root.regex_enabled !== undefined && typeof root.regex_enabled !== 'boolean') throw new DesktopError(ELECKOI_FAILURE_CODES.dataShapeInvalid, '角色卡正则库开关必须是布尔值。', { what: '角色卡正则库开关' })
  const assets = objectList(root.assets).map((asset) => ({
    key: string(asset.key),
    mediaType: string(asset.media_type),
    bytes: asset.data instanceof CardFile ? metadataBytes(asset.data) : decodeBase64(string(asset.data), '角色卡附件损坏')
  }))
  const libraryAssets = root.library_assets === undefined ? undefined : objectList(root.library_assets).map(raw => {
    const { data, ...metadata } = raw
    return { ...characterAssetSchema.parse(metadata), data: data instanceof CardFile ? data : string(data) }
  })
  const cast = root.version === 4 ? characterCastSchema.parse(root.cast) : undefined
  if (cast) {
    const imageIds = new Set(libraryAssets?.filter(asset => asset.type === 'image').map(asset => asset.id))
    if (cast.some(member => characterCastAssetIds(member).some(id => !imageIds.has(id)))) {
      throw new DesktopError(ELECKOI_FAILURE_CODES.dataShapeInvalid, '角色卡缺少登场角色的头像文件。', { what: '登场角色头像' })
    }
  }
  return {
    character,
    assets,
    ...(cast === undefined ? {} : { cast }),
    ...(root.library_folders === undefined ? {} : { libraryFolders: objectList(root.library_folders).map(raw => characterAssetFolderSchema.parse(raw)) }),
    ...(libraryAssets === undefined ? {} : { libraryAssets }),
    ...(root.frontends === undefined ? {} : { frontends: decodeFrontendWorkspace(root.frontends) }),
    ...(root.character_openings === undefined ? {} : { characterOpeningsJson: string(root.character_openings) }),
    settingLibraryJson: string(root.setting_library),
    variableConfigJson: string(root.variable_config),
    regexRules: decodePortableRegexRules(root.regex_rules),
    regexEnabled: root.regex_enabled === undefined ? true : root.regex_enabled as boolean,
    ...(root.script_library === undefined ? {} : { scriptLibrary: decodePortableScriptLibrary(root.script_library) }),
  }
}

export function portableRoot(value: PortableCharacterPackage, binary = false): JsonObject {
  return {
    format: 'eleckoi.character-card',
    version: value.cast !== undefined ? 4 : value.libraryAssets?.length || value.libraryFolders?.length || value.frontends?.projects.length ? 3 : value.characterOpeningsJson ? 2 : 1,
    ...(value.cast === undefined ? {} : { cast: value.cast }),
    ...(value.libraryFolders ? { library_folders: value.libraryFolders } : {}),
    ...(value.libraryAssets ? { library_assets: value.libraryAssets } : {}),
    ...(value.frontends ? { frontends: value.frontends } : {}),
    ...(value.characterOpeningsJson ? { character_openings: value.characterOpeningsJson } : {}),
    character: {
      name: value.character.name,
      author_name: value.character.authorName ?? '',
      frontend_beauty_enabled: value.character.frontendBeautyEnabled,
      profile_age: value.character.profileAge,
      profile_sex: value.character.profileSex,
      profile_height: value.character.profileHeight,
      profile_birthday: value.character.profileBirthday,
      profile_like: value.character.profileLike,
      image_prompt: value.character.imagePrompt,
      opening: value.character.opening,
      show_opening: value.character.showOpening
    },
    assets: value.assets.map((asset) => ({
      key: asset.key,
      media_type: asset.mediaType,
      data: binary ? asset.bytes : Buffer.from(asset.bytes).toString('base64')
    })),
    setting_library: value.settingLibraryJson,
    variable_config: value.variableConfigJson,
    regex_enabled: value.regexEnabled ?? true,
    ...(value.scriptLibrary ? { script_library: {
      trees: value.scriptLibrary.trees, variables: value.scriptLibrary.variables, enabled: value.scriptLibrary.enabled,
      files: value.scriptLibrary.files ?? []
    } } : {}),
    regex_rules: value.regexRules.map((rule) => ({
      id: rule.id,
      name: rule.name,
      pattern: rule.pattern,
      replacement: rule.replacement,
      targets: rule.targets,
      enabled: rule.enabled,
      display_only: rule.displayOnly,
      prompt_only: rule.promptOnly,
      run_on_edit: rule.runOnEdit,
      trim_strings: rule.trimStrings ?? [],
      min_depth: rule.minDepth ?? null,
      max_depth: rule.maxDepth ?? null,
      substitute_regex: rule.substituteRegex ?? 0,
      order: rule.order
    }))
  }
}

function decodeFrontendWorkspace(value: unknown): NonNullable<PortableCharacterPackage['frontends']> {
  const root = record(value)
  if (!root || !Array.isArray(root.projects) || typeof root.messageRendererEnabled !== 'boolean' || (root.selectedProjectId !== null && typeof root.selectedProjectId !== 'string')) throw new DesktopError(ELECKOI_FAILURE_CODES.dataShapeInvalid, '角色卡前端配置无效。', { what: '角色卡前端' })
  const projects = root.projects.map(value => {
    const item = record(value)
    if (!item || typeof item.id !== 'string' || !Array.isArray(item.files)) throw new DesktopError(ELECKOI_FAILURE_CODES.dataShapeInvalid, '角色卡前端项目无效。', { what: '角色卡前端' })
    const files = item.files.map(value => {
      const file = record(value)
      if (!file || typeof file.path !== 'string' || (typeof file.content !== 'string' && !(file.content instanceof CardFile)) || file.encoding !== 'base64') throw new DesktopError(ELECKOI_FAILURE_CODES.dataShapeInvalid, '角色卡前端文件无效。', { what: '角色卡前端文件' })
      return { path: file.path, content: file.content, encoding: 'base64' as const }
    })
    return { id: item.id, files }
  })
  if (new Set(projects.map(item => item.id)).size !== projects.length || root.selectedProjectId !== null && !projects.some(item => item.id === root.selectedProjectId)) throw new DesktopError(ELECKOI_FAILURE_CODES.dataShapeInvalid, '角色卡前端选择无效。', { what: '角色卡前端' })
  return { projects, selectedProjectId: root.selectedProjectId, messageRendererEnabled: root.messageRendererEnabled }
}

function decodePortableRegexRules(value: unknown): RegexRule[] {
  return objectList(value).map((source, index) => {
    const rule: RegexRule = {
      id: string(source.id).trim() || `regex-${randomUUID()}`,
      name: string(source.name),
      pattern: string(source.pattern),
      replacement: string(source.replacement),
      targets: regexRuleTargetSchema.array().parse(stringList(source.targets)),
      enabled: boolean(source.enabled, true),
      displayOnly: boolean(source.display_only),
      promptOnly: boolean(source.prompt_only),
      runOnEdit: boolean(source.run_on_edit),
      trimStrings: stringList(source.trim_strings),
      minDepth: source.min_depth == null ? null : integer(source.min_depth, 0),
      maxDepth: source.max_depth == null ? null : integer(source.max_depth, 0),
      substituteRegex: source.substitute_regex === 1 ? 1 : source.substitute_regex === 2 ? 2 : 0,
      order: Math.max(0, integer(source.order, index))
    }
    const validationMessage = validateRegexRule(rule)
    if (validationMessage) throw new DesktopError(ELECKOI_FAILURE_CODES.inputInvalid, `角色卡正则“${rule.name || rule.id}”无效：${validationMessage}`, { field: 'regexRules' })
    return rule
  }).sort((left, right) => left.order - right.order)
}

function portableCharacter(value: JsonObject): PortableCharacterPackage['character'] {
  return {
    name: string(value.name) || '导入角色',
    authorName: string(value.author_name),
    frontendBeautyEnabled: boolean(value.frontend_beauty_enabled),
    profileAge: string(value.profile_age), profileSex: string(value.profile_sex),
    profileHeight: string(value.profile_height), profileBirthday: string(value.profile_birthday),
    profileLike: string(value.profile_like), imagePrompt: string(value.image_prompt),
    opening: string(value.opening), showOpening: boolean(value.show_opening)
  }
}

function parseEncodedJson(value: string, message: string): JsonObject {
  const trimmed = value.trim()
  if (trimmed.startsWith('{')) return parseJsonObject(trimmed, message)
  try { return parseJsonObject(Buffer.from(trimmed, 'base64').toString('utf8'), message) }
  catch { throw new DesktopError(ELECKOI_FAILURE_CODES.dataShapeInvalid, message, { what: '角色卡数据' }) }
}

function parseJsonObject(value: string, message: string): JsonObject {
  try {
    const parsed: unknown = JSON.parse(value)
    const result = record(parsed)
    if (!result) throw new DesktopError(ELECKOI_FAILURE_CODES.dataShapeInvalid, message, { what: '角色卡数据' })
    return result
  } catch { throw new DesktopError(ELECKOI_FAILURE_CODES.dataShapeInvalid, message, { what: '角色卡数据' }) }
}

function decodeBase64(value: string, message: string): Uint8Array {
  try {
    const bytes = Buffer.from(value, 'base64')
    if (!bytes.length && value) throw new DesktopError(ELECKOI_FAILURE_CODES.dataShapeInvalid, message, { what: '角色卡数据' })
    return bytes
  } catch { throw new DesktopError(ELECKOI_FAILURE_CODES.dataShapeInvalid, message, { what: '角色卡数据' }) }
}

function settingGroup(id: string, name: string, order: number, timestamp: string): SettingLibraryGroup {
  return { id, name, parentId: '', order, treeViewOrder: order, createdAt: timestamp, updatedAt: timestamp }
}

function worldBookEntries(worldBook: JsonObject | undefined): JsonObject[] {
  const entries = worldBook?.entries
  if (Array.isArray(entries)) return entries.map(record).filter((item): item is JsonObject => !!item)
  const values = record(entries)
  return values ? Object.keys(values).sort((a, b) => (Number(a) || Number.MAX_SAFE_INTEGER) - (Number(b) || Number.MAX_SAFE_INTEGER))
    .map((key) => record(values[key])).filter((item): item is JsonObject => !!item) : []
}

function uniqueTitle(requested: string, used: Set<string>): string {
  const base = requested.trim() || '未命名设定'
  if (!used.has(base.toLocaleLowerCase())) { used.add(base.toLocaleLowerCase()); return base }
  let suffix = 2
  while (used.has(`${base} (${suffix})`.toLocaleLowerCase())) suffix += 1
  const candidate = `${base} (${suffix})`
  used.add(candidate.toLocaleLowerCase())
  return candidate
}

function enabledFrom(item: JsonObject): boolean { return Object.hasOwn(item, 'enabled') ? boolean(item.enabled, true) : !boolean(item.disable) }
function cleanString(value: unknown): string { return value === null || value === undefined || value === 'null' ? '' : string(value) }
function record(value: unknown): JsonObject | undefined { return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as JsonObject : undefined }
function objectList(value: unknown): JsonObject[] { return Array.isArray(value) ? value.map(record).filter((item): item is JsonObject => !!item) : [] }
function string(value: unknown): string { return typeof value === 'string' ? value : '' }
function stringList(value: unknown): string[] { return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [] }
function boolean(value: unknown, fallback = false): boolean { return typeof value === 'boolean' ? value : fallback }
function integer(value: unknown, fallback = 0): number { return Number.isInteger(value) ? value as number : fallback }
