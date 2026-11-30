import { decodeLegacyCharacterOpeningVersions } from '@shared/foundation/characterOpenings'
import { CharacterOpeningRepository } from '@product-data/domain/characterOpenings'
import { characterOpeningMessageSchema, characterOpeningsSchema } from '@shared/contracts/characterOpenings/schemas'
import { decodeLegacyOpeningSnapshot } from './legacyOpeningSnapshot'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { mkdir, open, unlink, type FileHandle } from 'node:fs/promises'
import { extname, join } from 'node:path'
import type {
  CharacterExportBatchResult,
  CharacterExportFormat,
  CharacterExportResult,
  CharacterImportFile,
  CharacterImportPreview,
  CharacterImportResult,
  CharacterImportSource
} from '@shared/contracts/characters/transfer'
import type { CharacterRecord } from '@shared/contracts/entities/persona'
import type { SettingLibrary } from '@shared/contracts/settingLibrary/schemas'
import type { VariableConfig } from '@shared/contracts/variables/schemas'
import { saveRegexScopeEnabled, type RegexRuleRepository } from '@product-data/domain/regexRules'
import { includeImportedRulesInActiveVersion } from '@shared/foundation/regex/RegexRuleProcessor'
import type { SettingLibraryRepository } from '@product-data/domain/settingLibraries'
import type { VariableConfigRepository } from '@product-data/domain/variables'
import type { ElecKoiSqliteStore } from '@product-data/storage/sqlite/SqliteDatabase'
import { characterExists, prepareLegacyCast, type CharacterRepository } from '@product-data/domain/personas'
import type { LocalMediaStore } from '@product-data/storage/media/LocalMediaStore'
import { ScriptLibraryRepository } from '@product-data/domain/scripts'
import { agentPresetExists } from '@product-data/domain/agentPresets'
import {
  decodeCharacterCard,
  encodeCharacterBundle,
  encodePortableCharacterPayload
} from './characterCardFormats'
import type { DecodedCharacterCard, PortableAsset } from './characterTransferTypes'
import {
  decodeSettingLibrarySnapshot,
  decodeVariableConfigSnapshot,
  encodeSettingLibrarySnapshot,
  encodeVariableConfigSnapshot
} from './portableSnapshots'
import { isPng, removePngText, writePngText, writePngArchive, removePngArchive } from '@product-data/storage/media/PngTextChunkCodec'
import { ELECKOI_FAILURE_CODES } from '@shared/contracts/errors/codes'
import { DesktopError } from '@shared/foundation/DesktopError'
import type { CharacterAssetRepository } from '@product-data/domain/characterAssets'
import type { FrontendProjectRepository } from '@product-data/domain/frontends'

const CARD_PAYLOAD_KEYWORDS = new Set(['eleckoi-card', 'chara', 'ccv3', 'eleckoi-bundle'])

interface PreparedItem {
  id: string
  displayName: string
  decoded?: DecodedCharacterCard
  errorMessage: string
  imageAvailable: boolean
}

export class CharacterTransferService {
  private prepared = new Map<string, PreparedItem[]>()

  constructor(
    store: ElecKoiSqliteStore,
    private readonly characters: CharacterRepository,
    private readonly settingLibraries: SettingLibraryRepository,
    private readonly variables: VariableConfigRepository,
    private readonly regexRules: RegexRuleRepository,
    private readonly mediaAssets?: LocalMediaStore,
    private readonly scripts = new ScriptLibraryRepository(store, { character: characterExists, preset: agentPresetExists }),
    private readonly openings = new CharacterOpeningRepository(store),
    private readonly libraryAssets?: CharacterAssetRepository,
    private readonly frontends?: FrontendProjectRepository,
  ) {}

  export(characterId: string, format: CharacterExportFormat): CharacterExportResult {
    const character = this.characters.get().items.find((item) => item.id === characterId)
    if (!character) throw new DesktopError(ELECKOI_FAILURE_CODES.characterNotFound, '找不到对应的角色卡。', { what: '角色卡' })
    const persona = record(character.persona)
    const assets = [
      this.portableAsset('avatar.circle', string(persona.assistant_avatar, string(character.avatar))),
      this.portableAsset('avatar.square', string(persona.assistant_square)),
      this.portableAsset('avatar.portrait', string(persona.assistant_cover)),
      this.portableAsset('author.avatar', string(character.authorAvatar))
    ].filter((asset): asset is PortableAsset => !!asset)
    const library = this.libraryAssets?.portableCatalog(characterId)
    const packageData = {
      character: {
        name: string(character.name, string(persona.assistant_name, '未命名角色')),
        authorName: string(character.authorName),
        frontendBeautyEnabled: boolean(character.frontendBeautyEnabled),
        profileAge: string(character.profileAge),
        profileSex: string(character.profileSex),
        profileHeight: string(character.profileHeight),
        profileBirthday: string(character.profileBirthday),
        profileLike: string(character.profileLike),
        imagePrompt: string(persona.image_prompt),
        opening: string(persona.opening),
        showOpening: boolean(persona.show_opening)
      },
      assets,
      cast: character.cast ?? [],
      libraryAssets: library?.items ?? [],
      libraryFolders: library?.folders ?? [],
      frontends: this.frontends?.portable(characterId),
      scriptLibrary: this.scripts.portable('character', characterId),
      regexEnabled: this.regexRules.scopeEnabled('character', characterId),
      characterOpeningsJson: JSON.stringify(this.openings.get(characterId)),
      settingLibraryJson: encodeSettingLibrarySnapshot(this.settingLibraries.get(characterId)),
      variableConfigJson: encodeVariableConfigSnapshot(this.variables.get(characterId)),
      regexRules: this.regexRules.get(characterId).characterRules
        .slice().sort((left, right) => left.order - right.order)
    }
    const safeName = safeExportFileStem(packageData.character.name)
    if (format === 'zip') return { fileName: `${safeName}.zip`, mimeType: 'application/zip', base64: Buffer.from(encodeCharacterBundle(packageData)).toString('base64') }
    const baseImage = assets.find((asset) => asset.key === 'avatar.portrait' && asset.mediaType === 'image/png')
      ?? assets.find((asset) => asset.key === 'avatar.square' && asset.mediaType === 'image/png')
      ?? assets.find((asset) => asset.key === 'avatar.circle' && asset.mediaType === 'image/png')
    const hasResources = packageData.libraryAssets.length > 0 || packageData.libraryFolders.length > 0 || !!packageData.frontends?.projects.length
    const png = hasResources
      ? writePngArchive(writePngText(removePngText(baseImage?.bytes ?? fallbackPng(), new Set([...CARD_PAYLOAD_KEYWORDS, 'eleckoi-bundle'])), new Map([['eleckoi-bundle', '1']])), encodeCharacterBundle(packageData))
      : writePngText(baseImage?.bytes ?? fallbackPng(), new Map([['eleckoi-card', encodePortableCharacterPayload(packageData)]]))
    return {
      fileName: `${safeName}.png`,
      mimeType: 'image/png',
      base64: Buffer.from(png).toString('base64')
    }
  }

  /** 批量导出到指定目录：一次选目录，逐个写盘；单个失败不打断其余。 */
  async exportMany(
    characterIds: string[],
    format: CharacterExportFormat,
    directory: string
  ): Promise<Pick<CharacterExportBatchResult, 'written' | 'failures'>> {
    const written: Array<{ characterId: string; fileName: string }> = []
    const failures: Array<{ characterId: string; message: string }> = []
    try {
      await mkdir(directory, { recursive: true })
    } catch (cause) {
      const message = exportFailureMessage(cause, '导出目录不可用。')
      return { written: [], failures: characterIds.map((characterId) => ({ characterId, message })) }
    }
    for (const characterId of new Set(characterIds)) {
      try {
        const exported = this.export(characterId, format)
        const fileName = await writeUniqueExportFile(directory, exported.fileName, Buffer.from(exported.base64, 'base64'))
        written.push({ characterId, fileName })
      } catch (cause) {
        failures.push({ characterId, message: exportFailureMessage(cause, '导出失败。') })
      }
    }
    return { written, failures }
  }

  prepare(files: CharacterImportFile[], source: CharacterImportSource): CharacterImportPreview {
    if (!files.length) throw new DesktopError(ELECKOI_FAILURE_CODES.statePrecondition, '请至少选择一张角色卡', { what: '选择至少一张角色卡' })
    const items = files.map((file, index): PreparedItem => {
      let imageAvailable = false
      try {
        const bytes = decodeInput(file.base64)
        imageAvailable = isPng(bytes)
        const decoded = decodeCharacterCard(bytes, source)
        return { id: `card-${index + 1}`, displayName: file.displayName, decoded, errorMessage: '', imageAvailable }
      } catch (error) {
        return {
          id: `card-${index + 1}`,
          displayName: file.displayName,
          errorMessage: error instanceof Error ? error.message : '无法读取这张角色卡',
          imageAvailable
        }
      }
    })
    const token = randomUUID()
    this.prepared.clear()
    this.prepared.set(token, items)
    return {
      token,
      items: items.map((item, index) => ({
        id: item.id,
        name: item.decoded?.packageData.character.name || fileStem(item.displayName) || `第 ${index + 1} 张角色卡`,
        summary: item.decoded?.summary || '',
        warnings: item.decoded?.warnings ?? [],
        imageAvailable: item.imageAvailable,
        errorMessage: item.errorMessage,
        importable: !!item.decoded && !item.errorMessage
      }))
    }
  }

  commit(token: string): CharacterImportResult {
    const items = this.prepared.get(token)
    this.prepared.delete(token)
    if (!items) throw new DesktopError(ELECKOI_FAILURE_CODES.statePrecondition, '角色卡已失效，请重新选择', { what: '重新选择角色卡' })
    const importedCharacterIds: string[] = []
    const failedMessages: string[] = []
    for (const item of items) {
      if (!item.decoded) continue
      try {
        const characterId = this.importOne(item.decoded)
        importedCharacterIds.push(characterId)
      } catch (error) {
        failedMessages.push(`${item.decoded.packageData.character.name}：${error instanceof Error ? error.message : '导入失败'}`)
      }
    }
    if (!importedCharacterIds.length) throw new DesktopError(ELECKOI_FAILURE_CODES.dataShapeInvalid, failedMessages[0] || '没有可导入的角色卡', { what: '角色卡' })
    const collection = this.characters.select(importedCharacterIds[0]!)
    return { collection, importedCharacterIds, failedMessages }
  }

  discard(token: string): void {
    this.prepared.delete(token)
  }

  /** Import a single explicitly chosen source without using the UI's pending preview. */
  importCard(bytes: Uint8Array, source: CharacterImportSource): { id: string; name: string; warnings: string[] } {
    const decoded = decodeCharacterCard(bytes, source)
    const id = this.importOne(decoded)
    return { id, name: decoded.packageData.character.name, warnings: decoded.warnings ?? [] }
  }

  private importOne(decoded: DecodedCharacterCard): string {
    const characterId = `character-${randomUUID()}`
    const scripts = decoded.packageData.scriptLibrary
    const character = this.characterRecord(characterId, decoded)
    const libraryAssets = decoded.packageData.libraryAssets ?? []
    // RETIRE WHEN: native files without a cast roster and single-role Tavern
    // imports are no longer supported. Remove this adapter and legacy import tests.
    if (decoded.packageData.cast === undefined && this.libraryAssets) {
      const persona = record(character.persona)
      const legacy = prepareLegacyCast(decoded.packageData.character.name, {
        portrait: string(persona.assistant_cover), circle: string(persona.assistant_avatar), square: string(persona.assistant_square)
      }, undefined, libraryAssets)
      character.cast = [legacy.member]
      libraryAssets.push(...legacy.additions)
    }
    try {
      const withAssets = (operation: (commit: () => void) => void) => this.libraryAssets
        ? this.libraryAssets.withNewOwner(characterId, libraryAssets, operation, decoded.packageData.libraryFolders ?? []) : operation(() => {})
      const withFrontends = (operation: (commit: () => void) => void) => this.frontends
        ? this.frontends.withImportedCharacterOwner(characterId, decoded.packageData.frontends, operation) : operation(() => {})
      withAssets(copyAssets => withFrontends(copyFrontends => this.scripts.transaction((db) => {
        copyAssets()
        this.characters.createInTransaction(character, db)
        if (decoded.packageData.regexEnabled !== undefined) saveRegexScopeEnabled(db, 'character', characterId, decoded.packageData.regexEnabled)
        if (scripts) this.scripts.importInTransaction('character', characterId, scripts, db)
        const library = this.importedLibrary(characterId, decoded)
        const variables = this.importedVariables(characterId, decoded)
        if (variables) this.variables.restoreInTransaction(characterId, variables, db)
        if (library) this.settingLibraries.saveInTransaction(characterId, library, db)
        const openingSnapshot = decoded.packageData.characterOpeningsJson
        const rawOpenings = openingSnapshot ? JSON.parse(openingSnapshot) : undefined
        // RETIRE WHEN: 停止支持含开场白 versions 的早期 v2 文件后，删除该旧结构导入分支。
        const openings = openingSnapshot ? rawOpenings && typeof rawOpenings === 'object' && Object.hasOwn(rawOpenings, 'versions')
          ? decodeLegacyCharacterOpeningVersions({ ...rawOpenings, characterId }, () => `opening-${randomUUID()}`)
          : characterOpeningsSchema.parse({ ...rawOpenings, characterId,
            openingMessages: Array.isArray(rawOpenings?.openingMessages)
              ? rawOpenings.openingMessages.map((message: unknown) => characterOpeningMessageSchema.strip().parse(message))
              : rawOpenings?.openingMessages })
          : decoded.openings ? { ...decoded.openings, characterId }
            : decoded.packageData.settingLibraryJson ? decodeLegacyOpeningSnapshot(decoded.packageData.settingLibraryJson, characterId) : undefined
        if (openings) this.openings.saveInTransaction(characterId, openings, db)
        if (decoded.regexRules.length) {
          const current = this.regexRules.get(characterId, db)
          const imported = decoded.regexRules.map((rule) => ({ scope: 'Character' as const, rule }))
          const merged = includeImportedRulesInActiveVersion({
            ...current,
            characterRules: [...current.characterRules, ...decoded.regexRules]
          }, imported)
          this.regexRules.saveInTransaction(characterId, merged, current.revision, db)
        }
        copyFrontends()
      })))
      this.characters.commitMediaChanges()
    } catch (error) {
      this.characters.rollbackMediaChanges()
      throw error
    }
    return characterId
  }

  private characterRecord(characterId: string, decoded: DecodedCharacterCard): CharacterRecord {
    const source = decoded.packageData.character
    const assets = decoded.packageData.assets
    const explicit = assets.length > 0
    const fallback = !explicit && decoded.sourceImage ? dataUrl('image/png', decoded.sourceImage) : ''
    const circle = assetUrl(assets, 'avatar.circle') || fallback
    const square = assetUrl(assets, 'avatar.square') || (!explicit ? fallback : '')
    const portrait = assetUrl(assets, 'avatar.portrait') || (!explicit ? fallback : '')
    return {
      id: characterId,
      name: source.name,
      ...(decoded.packageData.cast === undefined ? {} : { cast: decoded.packageData.cast }),
      authorName: source.authorName ?? '',
      authorAvatar: assetUrl(assets, 'author.avatar'),
      avatar: circle,
      group: '',
      folder: '',
      frontendBeautyEnabled: source.frontendBeautyEnabled,
      profileAge: source.profileAge,
      profileSex: source.profileSex,
      profileHeight: source.profileHeight,
      profileBirthday: source.profileBirthday,
      profileLike: source.profileLike,
      chatBackground: '',
      persona: {
        assistant_name: source.name,
        assistant_avatar: circle,
        assistant_square: square,
        assistant_cover: portrait,
        image_prompt: source.imagePrompt,
        opening: source.opening,
        show_opening: source.showOpening,
        user_name: '', user_avatar: '', user_square: '', user_portrait: ''
      }
    }
  }

  private importedLibrary(characterId: string, decoded: DecodedCharacterCard): SettingLibrary | undefined {
    const snapshot = decoded.packageData.settingLibraryJson
    if (snapshot) return decodeSettingLibrarySnapshot(snapshot, characterId)
    if (!decoded.settingLibrary) return undefined
    return retargetLibrary(decoded.settingLibrary, characterId)
  }

  private importedVariables(characterId: string, decoded: DecodedCharacterCard): VariableConfig | undefined {
    const snapshot = decoded.packageData.variableConfigJson
    if (snapshot) return decodeVariableConfigSnapshot(snapshot, characterId)
    if (!decoded.variableConfig) return undefined
    return retargetVariables(decoded.variableConfig, characterId)
  }

  private portableAsset(key: string, reference: string): PortableAsset | undefined {
    if (!reference) return undefined
    const data = decodeImageDataUrl(reference)
    if (data) return { key, mediaType: data.mediaType, bytes: portableImageBytes(data.mediaType, data.bytes) }
    const path = this.mediaAssets?.pathForReference(reference)
    if (!path) return undefined
    const mediaType = mediaTypeFromExtension(extname(path))
    return mediaType ? { key, mediaType, bytes: portableImageBytes(mediaType, readFileSync(path)) } : undefined
  }
}

function portableImageBytes(mediaType: string, bytes: Uint8Array): Uint8Array {
  return mediaType === 'image/png' ? removePngArchive(removePngText(bytes, CARD_PAYLOAD_KEYWORDS)) : bytes
}

function retargetLibrary(library: SettingLibrary, characterId: string): SettingLibrary {
  return { ...library, characterId }
}

function retargetVariables(config: VariableConfig, characterId: string): VariableConfig {
  return { ...config, characterId }
}

function decodeInput(base64: string): Uint8Array {
  const normalized = base64.trim()
  if (!normalized) throw new DesktopError(ELECKOI_FAILURE_CODES.inputInvalid, '角色卡文件为空', { field: 'file' })
  const bytes = Buffer.from(normalized, 'base64')
  if (!bytes.length) throw new DesktopError(ELECKOI_FAILURE_CODES.inputInvalid, '角色卡文件为空', { field: 'file' })
  return bytes
}

function assetUrl(assets: PortableAsset[], key: string): string {
  const asset = assets.find((item) => item.key === key)
  return asset ? dataUrl(asset.mediaType.startsWith('image/') ? asset.mediaType : 'image/png', asset.bytes) : ''
}

function dataUrl(mediaType: string, bytes: Uint8Array): string {
  return `data:${mediaType};base64,${Buffer.from(bytes).toString('base64')}`
}

function fileStem(name: string): string {
  const leaf = name.replace(/\\/g, '/').split('/').at(-1) ?? ''
  return leaf.replace(/\.[^.]+$/, '').trim()
}

function decodeImageDataUrl(value: string): { mediaType: string; bytes: Uint8Array } | undefined {
  const match = /^data:(image\/(?:png|jpeg|webp|gif));base64,([a-z0-9+/=\r\n]+)$/i.exec(value)
  if (!match) return undefined
  const bytes = Buffer.from(match[2]!.replace(/\s+/g, ''), 'base64')
  return bytes.length ? { mediaType: match[1]!.toLowerCase(), bytes } : undefined
}

function mediaTypeFromExtension(extension: string): string {
  return ({ '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif' } as Record<string, string>)[extension.toLowerCase()] ?? ''
}

function fallbackPng(): Uint8Array {
  return Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64')
}

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function string(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback
}

function boolean(value: unknown): boolean {
  return value === true || value === 1
}

const RESERVED_FILE_STEMS = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i
/** 导出文件名采用简短前缀；完整角色名始终写入导出内容。 */
const MAX_FILE_STEM_LENGTH = 80

/**
 * 角色名会直接变成文件名，所以统一在这里做一次规范化（导出与批量落盘共用）：
 * 去掉路径分隔符、Windows 保留字符与控制字符，截断长度，避开 Windows 保留设备名。
 */
function safeExportFileStem(name: string): string {
  const cleaned = Array.from(name
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-')
    .replace(/[. ]+$/, '')
    .trim())
    .slice(0, MAX_FILE_STEM_LENGTH)
    .join('')
    .replace(/[. ]+$/, '')
  if (cleaned.length === 0) return 'ElecKoi角色'
  return RESERVED_FILE_STEMS.test(cleaned) ? `_${cleaned}` : cleaned
}

/** 独占创建文件，防止两次导出同时选择同一目录时覆盖已有文件。 */
async function writeUniqueExportFile(directory: string, fileName: string, bytes: Buffer): Promise<string> {
  const extension = extname(fileName)
  const stem = extension.length > 0 ? fileName.slice(0, -extension.length) : fileName
  for (let index = 1; ; index += 1) {
    const candidateName = index === 1 ? fileName : `${stem} (${index})${extension}`
    const target = join(directory, candidateName)
    let file: FileHandle
    try {
      file = await open(target, 'wx')
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code === 'EEXIST') continue
      throw cause
    }
    try {
      await file.writeFile(bytes)
      await file.close()
      return candidateName
    } catch (cause) {
      await file.close().catch(() => undefined)
      await unlink(target).catch(() => undefined)
      throw cause
    }
  }
}

function exportFailureMessage(cause: unknown, fallback: string): string {
  return cause instanceof Error ? cause.message : fallback
}
