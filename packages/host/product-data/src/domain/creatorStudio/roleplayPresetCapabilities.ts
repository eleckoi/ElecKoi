import { createHash } from 'node:crypto'
import type { AgentPreset, ElecKoiProductDataStore, SettingLibraryEntry, SettingLibraryEntryUpdate } from '@eleckoi/dsh-product-api/types'
import { z } from 'zod'
import { ELECKOI_FAILURE_CODES } from '@shared/contracts/errors/codes'
import { isHiddenToolTimelineEntry } from '@shared/contracts/presets/builtIns'
import { settingLibraryEntryChangesSchema, settingLibraryEntryUpdateSchema } from '@shared/contracts/settingLibrary/schemas'
import { DesktopError } from '@shared/foundation/DesktopError'
import { emptyEntry } from '../settingLibraries/index'
import { defined, type CreatorCapability } from './capabilities'
import { entryTextEdit, entryTextEditFields } from './entryTextEdit'

export const roleplayPresetToolset = {
  id: 'roleplayPresets', title: '角色扮演预设', description: '发现角色扮演预设，查看和修改预设资料与提示词。',
  guide: [
    '本组在创作工作室使用，无需选择角色。先 list，使用返回的准确 presetId 或明确指定的 activePresetId。read 查看预设资料、文件夹、插入位置和提示词目录，read_entries 按准确条目编号读取完整原稿。',
    'update 修改预设名称、作者名称或使用说明。update_entries 批量修改已有提示词的字段；只改正文片段用 edit_entry。create_entry 新增提示词，默认停用触发规则；remove_entry 只移除明确指定的普通提示词。',
    '写入须提供最近 read、read_entries 或成功写入返回的 revision 作为 expectedRevision。冲突后重新读取。只提交需修改的字段；更改保存到指定预设的当前版本，并用于后续角色对话。共享的隐藏工具调用过程条目只读，创作预设提示词仍通过 presetPrompts 只读。',
  ],
}

const presetId = z.string().min(1).describe('roleplayPresets.list 返回的准确角色扮演预设编号。')
const entryId = z.string().min(1).describe('roleplayPresets.read 返回的准确提示词编号。')
const address = z.strictObject({ presetId })
const writeFields = { presetId, expectedRevision: z.string().regex(/^[a-f0-9]{64}$/)
  .describe('本预设最近一次 read、read_entries 或成功写入返回的 revision。') }
const metadataChanges = z.strictObject({
  name: z.string().trim().min(1).optional(),
  authorName: z.string().optional(),
  usageInstructions: z.string().optional(),
}).refine(changes => Object.keys(changes).length > 0, '修改不能为空。')

// Compare saved fields, including text edited by the regular preset editor. The
// shared timeline body does not belong to this preset or affect these writes.
function revision(preset: AgentPreset): string {
  const entries = preset.entries.map(({ createdAt: _createdAt, updatedAt: _updatedAt, ...entry }) =>
    isHiddenToolTimelineEntry(entry) ? { ...entry, content: '' } : entry)
  const positions = preset.promptPositions.map(({ createdAt: _createdAt, updatedAt: _updatedAt, ...position }) => position)
  return createHash('sha256').update(JSON.stringify([
    preset.id, preset.activeVersionId, preset.name, preset.profile.authorName, preset.profile.usageInstructions,
    preset.groups, positions, entries,
  ])).digest('hex')
}

function checkRevision(preset: AgentPreset, expectedRevision: string) {
  if (revision(preset) !== expectedRevision) throw new DesktopError(ELECKOI_FAILURE_CODES.conflictStaleRevision,
    '角色扮演预设已更新，请重新读取后再修改。', { what: '角色扮演预设' })
}

function requireRoleplay(preset: AgentPreset): AgentPreset {
  if (preset.purpose !== 'roleplay') throw new DesktopError(ELECKOI_FAILURE_CODES.inputInvalid,
    '此操作仅适用于角色扮演预设，请使用 roleplayPresets.list 返回的编号。', { field: 'presetId' })
  return preset
}

function requireEntry(entry: SettingLibraryEntry | undefined, id: string): SettingLibraryEntry {
  if (!entry) throw new DesktopError(ELECKOI_FAILURE_CODES.lookupNotFound, `此预设没有提示词：${id}`, { what: '预设提示词' })
  return entry
}

function requireEditableEntry(entry: SettingLibraryEntry) {
  if (isHiddenToolTimelineEntry(entry)) throw new DesktopError(ELECKOI_FAILURE_CODES.inputUnsupported,
    '隐藏工具调用过程是各角色扮演预设共用的条目，在此工具中只读。', { what: '共享的隐藏工具调用过程' })
}

export function roleplayPresetCapabilities(
  data: ElecKoiProductDataStore,
  publish: (presetId: string, catalogChanged: boolean) => void
): CreatorCapability[] {
  const read = (id: string) => requireRoleplay(data.readAgentPreset(id))
  const receipt = (preset: AgentPreset) => ({ presetId: preset.id, revision: revision(preset) })
  const readForWrite = (input: z.output<typeof address> & { expectedRevision: string }) => {
    const current = read(input.presetId)
    checkRevision(current, input.expectedRevision)
    return current
  }
  const save = (preset: AgentPreset) => {
    // This patch was built from the current preset in the same synchronous
    // operation. The regular editor supplies its own regex baseline.
    const saved = data.saveAgentPreset(preset, undefined)
    publish(saved.id, true)
    return saved
  }
  const updateEntries = (
    input: { presetId: string; expectedRevision: string },
    buildUpdates: (entries: ReadonlyMap<string, SettingLibraryEntry>) => SettingLibraryEntryUpdate[],
  ) => {
    let current!: AgentPreset
    const changed = data.updateAgentPresetEntries(input.presetId, preset => {
      current = requireRoleplay(preset)
      checkRevision(current, input.expectedRevision)
      const entries = new Map(current.entries.map(entry => [entry.id, entry]))
      const seen = new Set<string>()
      return buildUpdates(entries).filter(({ id, changes }) => {
        if (seen.has(id)) throw new DesktopError(ELECKOI_FAILURE_CODES.lookupDuplicate, `提示词编号重复：${id}`, { what: '预设提示词' })
        seen.add(id)
        const entry = requireEntry(entries.get(id), id)
        requireEditableEntry(entry)
        return Object.entries(changes).some(([key, value]) =>
          JSON.stringify(entry[key as keyof SettingLibraryEntry]) !== JSON.stringify(value))
      })
    })
    if (!changed.length) return { presetId: current.id, revision: input.expectedRevision, updatedIds: [] }
    publish(current.id, false)
    const byId = new Map(changed.map(entry => [entry.id, entry]))
    const saved = { ...current, entries: current.entries.map(entry => byId.get(entry.id) ?? entry) }
    return { ...receipt(saved), updatedIds: changed.map(entry => entry.id) }
  }
  function operation<T extends z.ZodType>(
    name: string, title: string, effect: CreatorCapability['effect'], schema: T, execute: (input: z.output<T>) => unknown
  ): CreatorCapability {
    return {
      id: `roleplayPresets.${name}`, toolsetId: roleplayPresetToolset.id, title, effect, target: 'roleplay-preset',
      inputSchema: { ...z.toJSONSchema(schema) },
      execute(_characterId, input, signal) {
        signal?.throwIfAborted()
        return execute(schema.parse(input))
      },
    }
  }
  return [
    operation('list', '列出角色扮演预设及当前全局选择', 'read', z.strictObject({}), () => {
      const catalog = data.readAgentPresetCatalog()
      return { activePresetId: catalog.activePresetIds.roleplay,
        presets: catalog.presets.filter(preset => preset.purpose === 'roleplay').map(preset => ({
          id: preset.id, name: preset.name, libraryGroupId: preset.libraryGroupId,
          activeVersionNumber: preset.activeVersionNumber, entryCount: preset.entryCount,
        })),
        groups: catalog.groups.filter(group => group.purpose === 'roleplay') }
    }),
    operation('read', '读取角色扮演预设资料和提示词目录', 'read', address, ({ presetId }) => {
      const preset = read(presetId)
      return { ...receipt(preset), name: preset.name, profile: preset.profile, activeVersionId: preset.activeVersionId,
        activeVersionNumber: preset.activeVersionNumber, groups: preset.groups, promptPositions: preset.promptPositions,
        entries: preset.entries.map(({ id, title, groupId, kind, enabled, triggerMode, position, promptPositionId }) =>
          ({ id, title, groupId, kind, enabled, triggerMode, position, promptPositionId, editable: kind !== 'hidden_tool_timeline' })) }
    }),
    operation('read_entries', '读取指定角色扮演预设的完整提示词原稿', 'read',
      address.extend({ ids: z.array(entryId).min(1) }), ({ presetId, ids }) => {
        const preset = read(presetId)
        const entries = new Map(preset.entries.map(entry => [entry.id, entry]))
        return { ...receipt(preset), entries: ids.map(id => requireEntry(entries.get(id), id)) }
      }),
    operation('update', '修改角色扮演预设资料', 'write',
      z.strictObject({ ...writeFields, changes: metadataChanges }), input => {
        const current = readForWrite(input)
        const name = input.changes.name ?? current.name
        const authorName = input.changes.authorName?.trim() ?? current.profile.authorName
        const usageInstructions = input.changes.usageInstructions ?? current.profile.usageInstructions
        const saved = name === current.name && authorName === current.profile.authorName && usageInstructions === current.profile.usageInstructions
          ? current : save({ ...current, name, profile: { ...current.profile, authorName, usageInstructions } })
        return { ...receipt(saved), name: saved.name, profile: saved.profile }
      }),
    operation('update_entries', '原子修改一组角色扮演预设提示词', 'write',
      z.strictObject({ ...writeFields, updates: z.array(settingLibraryEntryUpdateSchema.extend({ id: entryId })).min(1) }),
      input => updateEntries(input, () => input.updates.map(({ id, changes }) => ({ id, changes: defined(changes) })))),
    operation('edit_entry', '精确替换角色扮演预设提示词的一段正文', 'write',
      z.strictObject({ ...writeFields, id: entryId, ...entryTextEditFields }), input => updateEntries(input, entries => {
        const entry = requireEntry(entries.get(input.id), input.id)
        requireEditableEntry(entry)
        return [{ id: entry.id, changes: { content: entryTextEdit(entry.content, input).content } }]
      })),
    operation('create_entry', '新增角色扮演预设的普通提示词', 'write',
      z.strictObject({ ...writeFields, entry: settingLibraryEntryChangesSchema.safeExtend({
        title: z.string().trim().min(1), content: z.string(),
      }) }), input => {
        const current = readForWrite(input)
        const order = current.entries.reduce((highest, entry) => Math.max(highest, entry.order), 0) + 1
        const treeViewOrder = [...current.entries, ...current.groups].reduce((highest, item) => Math.max(highest, item.treeViewOrder), 0) + 1
        const entry = { ...emptyEntry(), openingMessages: [], enabled: false, order, treeViewOrder, ...defined(input.entry) }
        if (entry.groupId && !current.groups.some(group => group.id === entry.groupId)) throw new DesktopError(ELECKOI_FAILURE_CODES.lookupNotFound,
          '提示词文件夹必须属于此预设。', { what: '预设提示词文件夹' })
        if (entry.promptPositionId ? !current.promptPositions.some(position => position.id === entry.promptPositionId && position.anchor === entry.position)
          : entry.triggerMode === 'always' && entry.position !== 'instructions') throw new DesktopError(ELECKOI_FAILURE_CODES.inputInvalid,
          '请选择此预设的插入位置，并填写对应锚点；常驻在系统指令时可只填 position=instructions。', { field: 'promptPositionId' })
        return { ...receipt(save({ ...current, entries: [...current.entries, entry] })), createdId: entry.id }
      }),
    operation('remove_entry', '移除指定的普通提示词', 'write',
      z.strictObject({ ...writeFields, id: entryId }), input => {
        const current = readForWrite(input)
        const entry = requireEntry(current.entries.find(entry => entry.id === input.id), input.id)
        if (entry.kind !== 'normal') throw new DesktopError(ELECKOI_FAILURE_CODES.inputUnsupported,
          '只可移除普通提示词。', { what: '移除固定预设条目' })
        return { ...receipt(save({ ...current, entries: current.entries.filter(item => item !== entry) })), removedId: entry.id }
      }),
  ]
}
