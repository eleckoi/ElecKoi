import { recordCharacterEdit } from '@product-data/domain/characterCatalog'
import { createHash, randomUUID } from 'node:crypto'
import { isGlobalSettingRuntimeId } from '@shared/contracts/settingLibrary/global'
import { and, asc, eq, inArray, sql } from 'drizzle-orm'
import type { SettingLibrary, SettingLibraryEntry, SettingLibraryEntryUpdate, SettingLibraryGroup } from '@shared/contracts/settingLibrary/schemas'
import { applySettingLibraryEntryUpdates } from '@shared/contracts/settingLibrary/entryUpdates'
import { settingLibraryEntrySchema, settingLibraryGroupSchema, settingLibrarySchema, settingLibraryStoredEntrySchema } from '@shared/contracts/settingLibrary/schemas'
import type { AgentSettingLibraryRuntimeContext } from '@shared/contracts/agent/runtime'
import { requireCharacter } from '@product-data/domain/personas'
import type { ElecKoiDatabase, ElecKoiSqliteStore } from '@product-data/storage/sqlite/SqliteDatabase'
import {
  settingEntryContents,
  settingLibraries,
  settingLibraryEntryLinks,
  settingLibraryGroups,
  settingLibraryVersionEntryLinks,
  settingLibraryVersionGroups,
  settingLibraryVersions
} from '@product-data/storage/sqlite/schema/common'
import { conversationSettingChanges } from '@product-data/storage/sqlite/schema/common'
import { readEntry, readGroup, readPromptPositions, writeEntry, writeGroup, writePromptPositions } from './settingLibraryCodec'
import { normalizeSettingLibrary } from './settingLibraryNormalization'
import { ELECKOI_FAILURE_CODES } from '@shared/contracts/errors/codes'
import { DesktopError } from '@shared/foundation/DesktopError'

type EntryRevision = { entry: SettingLibraryEntry; revisionId: string }
type RuntimeBaseline = {
  source: AgentSettingLibraryRuntimeContext
  projected: AgentSettingLibraryRuntimeContext
}

const AGENT_PRESET_RUNTIME_PREFIX = 'agent-preset:'
const settingLibraryContentSchema = settingLibrarySchema.pick({
  characterId: true, name: true, entries: true, groups: true, promptPositions: true
})

export class SettingLibraryRepository {
  constructor(private readonly store: ElecKoiSqliteStore) {}

  snapshotConversationRuntimeState(
    conversationId: string,
    db: ElecKoiDatabase = this.store.db
  ): string {
    const rows = db.select().from(conversationSettingChanges)
      .where(eq(conversationSettingChanges.sessionId, conversationId)).all()
      .sort((left, right) => (
        left.targetType.localeCompare(right.targetType) || left.targetId.localeCompare(right.targetId)
      ))
    return JSON.stringify(rows.map(({ targetType, targetId, operation, payloadJson, updatedAt }) => ({
      targetType,
      targetId,
      operation,
      payloadJson,
      updatedAt
    })))
  }

  parseConversationRuntimeState(raw: string) {
    let value: unknown
    try { value = JSON.parse(raw) } catch (error) {
      throw new DesktopError(ELECKOI_FAILURE_CODES.storageCorrupt, '设定状态快照不是合法 JSON。', { what: '设定状态快照' })
    }
    if (!Array.isArray(value)) throw new DesktopError(ELECKOI_FAILURE_CODES.dataShapeInvalid, '设定状态快照格式不正确。', { what: '设定状态快照' })
    const rows = value.map((item) => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) throw new DesktopError(ELECKOI_FAILURE_CODES.dataShapeInvalid, '设定状态快照格式不正确。', { what: '设定状态快照' })
      const row = item as Record<string, unknown>
      const targetType = row.targetType === 'entry' || row.targetType === 'group' ? row.targetType : ''
      const operation = row.operation === 'upsert' || row.operation === 'delete' ? row.operation : ''
      const targetId = typeof row.targetId === 'string' ? row.targetId : ''
      const payloadJson = typeof row.payloadJson === 'string' ? row.payloadJson : ''
      const updatedAt = typeof row.updatedAt === 'string' ? row.updatedAt : ''
      if (!targetType || !operation || !targetId || !payloadJson || !updatedAt) {
        throw new DesktopError(ELECKOI_FAILURE_CODES.dataShapeInvalid, '设定状态快照格式不正确。', { what: '设定状态快照' })
      }
      JSON.parse(payloadJson)
      return { targetType, targetId, operation, payloadJson, updatedAt }
    })
    return rows
  }

  restoreConversationRuntimeState(
    conversationId: string,
    raw: string,
    db?: ElecKoiDatabase
  ): void {
    const rows = this.parseConversationRuntimeState(raw)
    const restore = (database: ElecKoiDatabase) => {
      database.delete(conversationSettingChanges).where(eq(conversationSettingChanges.sessionId, conversationId)).run()
      for (const row of rows) database.insert(conversationSettingChanges).values({ ...row, sessionId: conversationId }).run()
    }
    if (db) restore(db)
    else this.store.withWriteTx(restore)
  }

  authoringSnapshot(characterId: string) {
    const library = this.get(characterId)
    const stored = this.store.db.select({ characterId: settingLibraries.characterId }).from(settingLibraries).where(eq(settingLibraries.characterId, characterId)).get()
    return { library, revision: createHash('sha256').update(JSON.stringify(stored ? library : { characterId, state: 'uninitialized' })).digest('hex') }
  }

  /** Read only the current revisions of the requested entries. */
  authoringEntries(characterId: string, ids: readonly string[]): SettingLibraryEntry[] {
    const db = this.store.db
    requireCharacter(db, characterId)
    const rows = db.select({ id: settingLibraryEntryLinks.entryId, payload: settingEntryContents.payloadJson })
      .from(settingLibraryEntryLinks)
      .leftJoin(settingEntryContents, and(
        eq(settingEntryContents.characterId, settingLibraryEntryLinks.characterId),
        eq(settingEntryContents.entryId, settingLibraryEntryLinks.entryId),
        eq(settingEntryContents.revisionId, settingLibraryEntryLinks.revisionId)
      ))
      .where(and(eq(settingLibraryEntryLinks.characterId, characterId), inArray(settingLibraryEntryLinks.entryId,
        sql`(select value from json_each(${JSON.stringify(ids)}))`)))
      .all()
    return rows.map(({ id, payload }) => {
      if (payload === null) throw new DesktopError(ELECKOI_FAILURE_CODES.internal, `设定“${id}”缺少内容版本。`, { what: '设定内容版本' })
      return readEntry(payload)
    })
  }

  authoringCatalog(characterId: string) {
    const db = this.store.db
    requireCharacter(db, characterId)
    const metadata = db.select({ activeVersionId: settingLibraries.activeVersionId, promptPositions: settingLibraries.promptPositionsJson })
      .from(settingLibraries).where(eq(settingLibraries.characterId, characterId)).get()
    if (!metadata) {
      const empty = normalizeSettingLibrary(characterId)
      return { entries: empty.entries, groups: empty.groups, promptPositions: empty.promptPositions,
        activeVersionId: empty.activeVersionId, versions: empty.versions.map(({ id, name }) => ({ id, name })), characterId }
    }
    const entries = db.select({ id: settingLibraryEntryLinks.entryId,
      payload: sql<string | null>`json_object('id', ${settingLibraryEntryLinks.entryId}, 'title', ${settingEntryContents.payloadJson} -> '$.title',
        'group_id', ${settingEntryContents.payloadJson} -> '$.group_id', 'kind', ${settingEntryContents.payloadJson} -> '$.kind',
        'agent_read_strategy', ${settingEntryContents.payloadJson} -> '$.agent_read_strategy', 'content_mode', ${settingEntryContents.payloadJson} -> '$.content_mode',
        'enabled', ${settingEntryContents.payloadJson} -> '$.enabled', 'trigger_mode', ${settingEntryContents.payloadJson} -> '$.trigger_mode')`,
      exists: settingEntryContents.revisionId })
      .from(settingLibraryEntryLinks)
      .leftJoin(settingEntryContents, and(
        eq(settingEntryContents.characterId, settingLibraryEntryLinks.characterId),
        eq(settingEntryContents.entryId, settingLibraryEntryLinks.entryId),
        eq(settingEntryContents.revisionId, settingLibraryEntryLinks.revisionId)
      ))
      .where(eq(settingLibraryEntryLinks.characterId, characterId)).orderBy(asc(settingLibraryEntryLinks.sortIndex)).all()
      .map(({ id, payload, exists }) => {
        if (exists === null || payload === null) throw new DesktopError(ELECKOI_FAILURE_CODES.internal, `设定“${id}”缺少内容版本。`, { what: '设定内容版本' })
        return readEntry(payload)
      })
    const groups = db.select({ payload: settingLibraryGroups.payloadJson }).from(settingLibraryGroups)
      .where(eq(settingLibraryGroups.characterId, characterId)).orderBy(asc(settingLibraryGroups.sortIndex)).all().map(({ payload }) => readGroup(payload))
    const versions = db.select({ id: settingLibraryVersions.versionId, name: settingLibraryVersions.name }).from(settingLibraryVersions)
      .where(eq(settingLibraryVersions.characterId, characterId)).orderBy(asc(settingLibraryVersions.sortIndex)).all()
    return { entries, groups, versions, characterId, activeVersionId: metadata.activeVersionId, promptPositions: readPromptPositions(metadata.promptPositions) }
  }

  get(characterId: string, db: ElecKoiDatabase = this.store.db): SettingLibrary {
    requireCharacter(db, characterId)
    const metadata = db.select().from(settingLibraries).where(eq(settingLibraries.characterId, characterId)).get()
    if (!metadata) return normalizeSettingLibrary(characterId)
    const contents = db.select().from(settingEntryContents).where(eq(settingEntryContents.characterId, characterId)).all()
    const byRevision = new Map(contents.map((row) => [`${row.entryId}\u0000${row.revisionId}`, row.payloadJson]))
    const resolveEntry = (entryId: string, revisionId: string): SettingLibraryEntry => {
      const payload = byRevision.get(`${entryId}\u0000${revisionId}`)
      if (!payload) throw new DesktopError(ELECKOI_FAILURE_CODES.internal, `设定“${entryId}”缺少内容版本。`, { what: '设定内容版本' })
      return readEntry(payload)
    }
    const entries = db.select().from(settingLibraryEntryLinks)
      .where(eq(settingLibraryEntryLinks.characterId, characterId))
      .orderBy(asc(settingLibraryEntryLinks.sortIndex)).all()
      .map((row) => resolveEntry(row.entryId, row.revisionId))
    const groups = db.select().from(settingLibraryGroups)
      .where(eq(settingLibraryGroups.characterId, characterId))
      .orderBy(asc(settingLibraryGroups.sortIndex)).all().map((row) => readGroup(row.payloadJson))
    const versionLinks = db.select().from(settingLibraryVersionEntryLinks)
      .where(eq(settingLibraryVersionEntryLinks.characterId, characterId)).all()
    const versionGroups = db.select().from(settingLibraryVersionGroups)
      .where(eq(settingLibraryVersionGroups.characterId, characterId)).all()
    const versions = db.select().from(settingLibraryVersions)
      .where(eq(settingLibraryVersions.characterId, characterId))
      .orderBy(asc(settingLibraryVersions.sortIndex)).all().map((version) => ({
        id: version.versionId,
        name: version.name,
        entries: versionLinks.filter((row) => row.versionId === version.versionId)
          .sort((a, b) => a.sortIndex - b.sortIndex).map((row) => resolveEntry(row.entryId, row.revisionId)),
        groups: versionGroups.filter((row) => row.versionId === version.versionId)
          .sort((a, b) => a.sortIndex - b.sortIndex).map((row) => readGroup(row.payloadJson)),
        promptPositions: readPromptPositions(version.promptPositionsJson),
        listAllExpanded: !!version.listAllExpanded,
        expandedGroupIds: JSON.parse(version.expandedGroupIdsJson) as string[],
        createdAt: version.createdAt,
        updatedAt: version.updatedAt
      }))
    return settingLibrarySchema.parse({
      characterId, name: metadata.name, entries, groups,
      promptPositions: readPromptPositions(metadata.promptPositionsJson),
      activeVersionId: metadata.activeVersionId, versions,
      listAllExpanded: !!metadata.listAllExpanded,
      expandedGroupIds: JSON.parse(metadata.expandedGroupIdsJson)
    })
  }

  /** Resolves the effective story library for one conversation without changing the author library. */
  runtimeContext(
    conversationId: string,
    context: { characterId: string },
    db: ElecKoiDatabase = this.store.db
  ): AgentSettingLibraryRuntimeContext | undefined {
    if (!context.characterId) return undefined
    const base = this.get(context.characterId, db)
    const rows = db.select().from(conversationSettingChanges)
      .where(eq(conversationSettingChanges.sessionId, conversationId)).all()
    const entries = new Map(base.entries.map((entry) => [entry.id, entry]))
    const groups = new Map(base.groups.map((group) => [group.id, group]))
    for (const row of rows) {
      if (row.operation === 'delete') {
        if (row.targetType === 'entry' && entries.get(row.targetId)?.kind !== 'opening') entries.delete(row.targetId)
        if (row.targetType === 'group') groups.delete(row.targetId)
        continue
      }
      try {
        if (row.targetType === 'entry') {
          const entry = settingLibraryStoredEntrySchema.parse(JSON.parse(row.payloadJson))
          if (entry.kind !== 'opening') entries.set(row.targetId, { ...entry, id: row.targetId })
        } else if (row.targetType === 'group') {
          const group = settingLibraryGroupSchema.parse(JSON.parse(row.payloadJson))
          groups.set(row.targetId, { ...group, id: row.targetId })
        }
      } catch {
        throw new DesktopError(ELECKOI_FAILURE_CODES.storageCorrupt, `当前对话的设定库差异已损坏：${row.targetType}/${row.targetId}`, { what: '设定库差异' })
      }
    }
    const groupIds = new Set(groups.keys())
    const removedGroups = new Set<string>()
    let changed = true
    while (changed) {
      changed = false
      for (const group of groups.values()) {
        if (removedGroups.has(group.id)) continue
        if (group.parentId && !groupIds.has(group.parentId)) {
          removedGroups.add(group.id)
          changed = true
        }
        if (removedGroups.has(group.parentId)) {
          removedGroups.add(group.id)
          changed = true
        }
      }
    }
    for (const id of removedGroups) groups.delete(id)
    const effectiveGroups = [...groups.values()]
    const effectiveEntries = [...entries.values()].filter((entry) => !entry.groupId || groups.has(entry.groupId))
    return {
      characterId: context.characterId,
      name: base.name,
      entries: effectiveEntries,
      groups: effectiveGroups,
      promptPositions: base.promptPositions
    }
  }

  /** Returns the effective library only when this conversation owns persisted overrides. */
  conversationLibrary(
    characterId: string,
    conversationId: string,
    db: ElecKoiDatabase = this.store.db
  ): SettingLibrary | undefined {
    requireCharacter(db, characterId)
    const changes = db.select({ targetId: conversationSettingChanges.targetId })
      .from(conversationSettingChanges)
      .where(eq(conversationSettingChanges.sessionId, conversationId)).all()
    if (!changes.length) return undefined
    return this.effectiveConversationLibrary(characterId, conversationId, db)
  }

  replaceContent(
    characterId: string,
    input: Pick<SettingLibrary, 'characterId' | 'name' | 'entries' | 'groups' | 'promptPositions'>
  ): SettingLibrary {
    return this.store.withWriteTx((db) => {
      const content = settingLibraryContentSchema.parse(input)
      const current = this.get(characterId, db)
      return this.saveInTransaction(characterId, { ...current, ...content }, db)
    })
  }

  updateEntries(
    characterId: string,
    updates: SettingLibraryEntryUpdate[]
  ): SettingLibraryEntry[] {
    return this.store.withWriteTx(db => {
      const current = this.get(characterId, db), timestamp = new Date().toISOString()
      const next = applySettingLibraryEntryUpdates(current.entries, updates, timestamp)
      if (!next.changed.length) return []
      for (const entry of next.changed) if (entry.kind !== 'normal') {
        throw new DesktopError(ELECKOI_FAILURE_CODES.inputInvalid, '开场白请通过完整角色设定库的开场白配置编辑。', { field: 'opening' })
      }
      const normalized = normalizeSettingLibrary(characterId, { ...current, entries: next.entries })
      const changed = next.changed.map(entry => ({ ...normalized.entries.find(item => item.id === entry.id)!, updatedAt: timestamp }))
      // Only the edited entries and their active version change; story overrides stay untouched.
      for (const entry of changed) {
        const revisionId = this.ensureRevision(db, characterId, entry)
        const currentWrite = db.update(settingLibraryEntryLinks).set({ revisionId }).where(and(
          eq(settingLibraryEntryLinks.characterId, characterId), eq(settingLibraryEntryLinks.entryId, entry.id)
        )).run()
        const versionWrite = db.update(settingLibraryVersionEntryLinks).set({ revisionId }).where(and(
          eq(settingLibraryVersionEntryLinks.characterId, characterId),
          eq(settingLibraryVersionEntryLinks.versionId, current.activeVersionId),
          eq(settingLibraryVersionEntryLinks.entryId, entry.id)
        )).run()
        if (currentWrite.changes !== 1 || versionWrite.changes !== 1) throw new DesktopError(ELECKOI_FAILURE_CODES.internal, `设定条目缺少保存数据：${entry.id}`, { what: '设定条目' })
      }
      db.update(settingLibraries).set({ updatedAt: timestamp }).where(eq(settingLibraries.characterId, characterId)).run()
      db.update(settingLibraryVersions).set({ updatedAt: timestamp }).where(and(
        eq(settingLibraryVersions.characterId, characterId), eq(settingLibraryVersions.versionId, current.activeVersionId)
      )).run()
      this.pruneEntryContents(characterId)
      recordCharacterEdit(db, characterId)
      return changed
    })
  }

  /** Replaces one conversation overlay while preserving the author's active library. */
  replaceConversationLibrary(
    characterId: string,
    conversationId: string,
    input: SettingLibrary
  ): SettingLibrary {
    return this.store.withWriteTx((db) => {
      const desired = settingLibrarySchema.parse(input)
      const base = this.get(characterId, db)
      return this.writeConversationLibrary(characterId, conversationId, desired, base, db)
    })
  }

  private writeConversationLibrary(
    characterId: string,
    conversationId: string,
    desired: SettingLibrary,
    base: SettingLibrary,
    db: ElecKoiDatabase
  ): SettingLibrary {
    if (desired.characterId !== characterId) throw new DesktopError(ELECKOI_FAILURE_CODES.stateMismatch, '分支设定与当前角色不匹配。', { what: '分支设定与角色' })
    validateConversationLibrary(base, desired)
    db.delete(conversationSettingChanges)
      .where(eq(conversationSettingChanges.sessionId, conversationId)).run()
    const timestamp = new Date().toISOString()
    const desiredEntries = new Map(desired.entries.map((entry) => [entry.id, entry]))
    const baseEntries = new Map(base.entries.map((entry) => [entry.id, entry]))
    for (const id of unionKeys(baseEntries, desiredEntries)) {
      const baseline = baseEntries.get(id)
      const next = desiredEntries.get(id)
      if (sameValue(baseline, next)) continue
      if (!next) this.writeConversationChange(conversationId, 'entry', id, 'delete', null, timestamp, db)
      else this.writeConversationChange(conversationId, 'entry', id, 'upsert', next, timestamp, db)
    }

    const desiredGroups = new Map(desired.groups.map((group) => [group.id, group]))
    const baseGroups = new Map(base.groups.map((group) => [group.id, group]))
    for (const id of unionKeys(baseGroups, desiredGroups)) {
      const baseline = baseGroups.get(id)
      const next = desiredGroups.get(id)
      if (sameValue(baseline, next)) continue
      if (!next) this.writeConversationChange(conversationId, 'group', id, 'delete', null, timestamp, db)
      else this.writeConversationChange(conversationId, 'group', id, 'upsert', next, timestamp, db)
    }
    return this.effectiveConversationLibrary(characterId, conversationId, db)
  }

  deleteConversationChanges(characterId: string, conversationId: string): void {
    this.store.withWriteTx((db) => {
      requireCharacter(db, characterId)
      const existing = db.select({ targetId: conversationSettingChanges.targetId })
        .from(conversationSettingChanges)
        .where(eq(conversationSettingChanges.sessionId, conversationId)).get()
      if (!existing) throw new DesktopError(ELECKOI_FAILURE_CODES.lookupNotFound, '找不到这段对话的分支设定。', { what: '对话的分支设定' })
      db.delete(conversationSettingChanges)
        .where(eq(conversationSettingChanges.sessionId, conversationId)).run()
    })
  }

  saveConversationAsVersion(characterId: string, conversationId: string, name: string): SettingLibrary {
    return this.store.withWriteTx((db) => {
      const normalizedName = name.trim()
      if (!normalizedName) throw new DesktopError(ELECKOI_FAILURE_CODES.inputInvalid, '请输入版本名称。', { field: 'name' })
      const effective = this.conversationLibrary(characterId, conversationId, db)
      if (!effective) throw new DesktopError(ELECKOI_FAILURE_CODES.lookupNotFound, '找不到这段对话的分支设定。', { what: '对话的分支设定' })
      const base = this.get(characterId, db)
      if (base.versions.some((version) => version.name.trim() === normalizedName)) {
        throw new DesktopError(ELECKOI_FAILURE_CODES.lookupDuplicate, '版本名称已存在，请换一个名称。', { what: '版本名称' })
      }
      const timestamp = new Date().toISOString()
      const version = {
        id: `library-${randomUUID()}`,
        name: normalizedName,
        entries: effective.entries,
        groups: effective.groups,
        promptPositions: effective.promptPositions,
        listAllExpanded: effective.listAllExpanded,
        expandedGroupIds: effective.expandedGroupIds,
        createdAt: timestamp,
        updatedAt: timestamp
      }
      db.insert(settingLibraryVersions).values({
        characterId,
        versionId: version.id,
        sortIndex: base.versions.length,
        name: version.name,
        listAllExpanded: version.listAllExpanded ? 1 : 0,
        expandedGroupIdsJson: JSON.stringify(version.expandedGroupIds),
        promptPositionsJson: writePromptPositions(version.promptPositions),
        createdAt: version.createdAt,
        updatedAt: version.updatedAt
      }).run()
      this.persistVersionEntries(db, characterId, version.id, version.entries)
      this.persistVersionGroups(db, characterId, version.id, version.groups)
      return this.get(characterId, db)
    })
  }

  private effectiveConversationLibrary(
    characterId: string,
    conversationId: string,
    db: ElecKoiDatabase
  ): SettingLibrary {
    const base = this.get(characterId, db)
    const effective = this.runtimeContext(conversationId, { characterId }, db)
    if (!effective) throw new DesktopError(ELECKOI_FAILURE_CODES.statePrecondition, '无法读取这段对话的分支设定。', { what: '选择一个角色' })
    return settingLibrarySchema.parse({
      ...base,
      entries: effective.entries,
      groups: effective.groups,
      versions: []
    })
  }

  /** Commits a successful setting tool change as a conversation overlay, never into the author library. */
  replaceConversationRuntimeState(
    conversationId: string,
    raw: string,
    context: { characterId: string },
    baseline: RuntimeBaseline,
    db: ElecKoiDatabase = this.store.db
  ): string {
    let value: unknown
    try { value = JSON.parse(raw) } catch (error) { throw new DesktopError(ELECKOI_FAILURE_CODES.dataShapeInvalid, '设定库运行时返回了无效 JSON。', { what: '设定库运行时结果' }) }
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new DesktopError(ELECKOI_FAILURE_CODES.dataShapeInvalid, '设定库运行时返回值必须是 object。', { what: '设定库运行时结果' })
    const record = value as Record<string, unknown>
    const entries = settingLibraryEntrySchema.array().parse(record.entries)
    const groups = settingLibraryGroupSchema.array().parse(record.groups)
    // Shared resources are read in the conversation, authored only through their independent editor.
    for (const [before, after] of [[baseline.projected.entries, entries], [baseline.projected.groups, groups]] as const) {
      const protectedBefore = before.filter(item => isGlobalSettingRuntimeId(item.id))
      const protectedAfter = after.filter(item => isGlobalSettingRuntimeId(item.id))
      const byId = new Map(protectedAfter.map(item => [item.id, item]))
      if (protectedBefore.length !== protectedAfter.length || protectedBefore.some(item => JSON.stringify(item) !== JSON.stringify(byId.get(item.id)))) {
        throw new DesktopError(ELECKOI_FAILURE_CODES.inputUnsupported, '全局设定库是共享资源，请在全局设定库编辑器修改。', { what: '聊天修改全局设定库', expected: '全局设定库编辑器' })
      }
    }
    if (entries.some(entry => !isGlobalSettingRuntimeId(entry.id) && isGlobalSettingRuntimeId(entry.groupId))
      || groups.some(group => !isGlobalSettingRuntimeId(group.id) && isGlobalSettingRuntimeId(group.parentId))) {
      throw new DesktopError(ELECKOI_FAILURE_CODES.inputUnsupported, '聊天新增设定不能放入全局设定库。', { what: '聊天修改全局设定库', expected: '角色设定库' })
    }
    if (!context.characterId || record.characterId !== context.characterId) throw new DesktopError(ELECKOI_FAILURE_CODES.stateMismatch, '设定库运行时结果与当前角色不匹配。', { what: '设定库运行时结果与角色' })
    if (baseline.source.characterId !== context.characterId || baseline.projected.characterId !== context.characterId) {
      throw new DesktopError(ELECKOI_FAILURE_CODES.stateMismatch, '设定库运行时基线与当前角色不匹配。', { what: '设定库运行时基线与角色' })
    }

    const base = this.get(context.characterId, db)
    const baseEntries = new Map(base.entries.filter((entry) => entry.kind === 'normal').map((entry) => [entry.id, entry]))
    const baseGroups = new Map(base.groups.map((group) => [group.id, group]))
    const timestamp = new Date().toISOString()
    const persistedChanges = db.select().from(conversationSettingChanges)
      .where(eq(conversationSettingChanges.sessionId, conversationId)).all()

    const sourceEntries = new Map(baseline.source.entries.map((entry) => [entry.id, entry]))
    const projectedEntries = new Map(baseline.projected.entries.map((entry) => [entry.id, entry]))
    const finalEntries = new Map(entries.map((entry) => [entry.id, entry]))
    const entryIds = new Set([...unionKeys(projectedEntries, finalEntries),
      ...persistedChanges.filter(row => row.targetType === 'entry').map(row => row.targetId)])
    for (const id of entryIds) {
      const projected = projectedEntries.get(id)
      const final = finalEntries.get(id)
      if (isAgentPresetRuntimeId(id) || isGlobalSettingRuntimeId(id)) continue
      const source = sourceEntries.get(id)
      if (!final) {
        if (source && source.kind !== 'normal') continue
        if (baseEntries.has(id)) this.writeConversationChange(conversationId, 'entry', id, 'delete', null, timestamp, db)
        else this.deleteConversationChange(conversationId, 'entry', id, db)
        continue
      }
      const rebased = source && projected
        ? rebaseSettingEntry(source, projected, final)
        : final
      if (rebased.kind !== 'normal' || isAgentPresetRuntimeId(rebased.groupId)) continue
      if (sameValue(baseEntries.get(id), rebased)) this.deleteConversationChange(conversationId, 'entry', id, db)
      else this.writeConversationChange(conversationId, 'entry', id, 'upsert', rebased, timestamp, db)
    }

    const sourceGroups = new Map(baseline.source.groups.map((group) => [group.id, group]))
    const projectedGroups = new Map(baseline.projected.groups.map((group) => [group.id, group]))
    const finalGroups = new Map(groups.map((group) => [group.id, group]))
    const groupIds = new Set([...unionKeys(projectedGroups, finalGroups),
      ...persistedChanges.filter(row => row.targetType === 'group').map(row => row.targetId)])
    for (const id of groupIds) {
      const projected = projectedGroups.get(id)
      const final = finalGroups.get(id)
      if (isAgentPresetRuntimeId(id) || isGlobalSettingRuntimeId(id)) continue
      if (!final) {
        if (baseGroups.has(id)) this.writeConversationChange(conversationId, 'group', id, 'delete', null, timestamp, db)
        else this.deleteConversationChange(conversationId, 'group', id, db)
        continue
      }
      const source = sourceGroups.get(id)
      const rebased = source && projected
        ? rebaseSettingGroup(source, projected, final)
        : final
      if (isAgentPresetRuntimeId(rebased.parentId)) continue
      if (sameValue(baseGroups.get(id), rebased)) this.deleteConversationChange(conversationId, 'group', id, db)
      else this.writeConversationChange(conversationId, 'group', id, 'upsert', rebased, timestamp, db)
    }
    return JSON.stringify({ ...record, entries, groups }, null, 2)
  }

  private writeConversationChange(
    sessionId: string,
    targetType: string,
    targetId: string,
    operation: 'upsert' | 'delete',
    value: SettingLibraryEntry | SettingLibraryGroup | null,
    updatedAt: string,
    db: ElecKoiDatabase
  ): void {
    const payloadJson = JSON.stringify(value)
    db.insert(conversationSettingChanges).values({ sessionId, targetType, targetId, operation, payloadJson, updatedAt })
      .onConflictDoUpdate({
        target: [conversationSettingChanges.sessionId, conversationSettingChanges.targetType, conversationSettingChanges.targetId],
        set: { operation, payloadJson, updatedAt }
      }).run()
  }

  private deleteConversationChange(sessionId: string, targetType: string, targetId: string, db: ElecKoiDatabase): void {
    db.delete(conversationSettingChanges).where(and(
      eq(conversationSettingChanges.sessionId, sessionId),
      eq(conversationSettingChanges.targetType, targetType),
      eq(conversationSettingChanges.targetId, targetId)
    )).run()
  }

  save(characterId: string, input: SettingLibrary): SettingLibrary {
    this.store.withWriteTx((db) => this.saveInTransaction(characterId, input, db))
    return this.get(characterId)
  }

  saveInTransaction(characterId: string, input: SettingLibrary, db: ElecKoiDatabase): SettingLibrary {
    if (input.characterId !== characterId) throw new DesktopError(ELECKOI_FAILURE_CODES.stateMismatch, '设定库与角色不匹配。', { what: '设定库与角色' })
    const normalized = normalizeSettingLibrary(characterId, input)
    this.persist(db, normalized)
    recordCharacterEdit(db, characterId)
    return normalized
  }

  saveViewState(characterId: string, expandedGroupIds: string[]): string[] {
    return this.store.withWriteTx((db) => {
      const current = this.get(characterId, db)
      const validGroupIds = new Set(current.groups.map((group) => group.id))
      const normalized = [...new Set(expandedGroupIds)].filter((id) => validGroupIds.has(id))
      const values = { listAllExpanded: 0, expandedGroupIdsJson: JSON.stringify(normalized) }
      db.update(settingLibraries).set(values).where(eq(settingLibraries.characterId, characterId)).run()
      db.update(settingLibraryVersions).set(values).where(and(
        eq(settingLibraryVersions.characterId, characterId),
        eq(settingLibraryVersions.versionId, current.activeVersionId)
      )).run()
      return normalized
    })
  }

  private persist(db: ElecKoiDatabase, library: SettingLibrary): void {
    requireCharacter(db, library.characterId)
    const timestamp = new Date().toISOString()
    db.insert(settingLibraries).values({
      characterId: library.characterId, name: library.name, activeVersionId: library.activeVersionId,
      listAllExpanded: library.listAllExpanded ? 1 : 0,
      expandedGroupIdsJson: JSON.stringify(library.expandedGroupIds),
      promptPositionsJson: writePromptPositions(library.promptPositions), updatedAt: timestamp
    }).onConflictDoUpdate({ target: settingLibraries.characterId, set: {
      name: library.name, activeVersionId: library.activeVersionId,
      listAllExpanded: library.listAllExpanded ? 1 : 0,
      expandedGroupIdsJson: JSON.stringify(library.expandedGroupIds),
      promptPositionsJson: writePromptPositions(library.promptPositions), updatedAt: timestamp
    } }).run()

    const currentRevisions = this.persistCurrentEntries(db, library.characterId, library.entries)
    this.persistGroups(db, library.characterId, library.groups)
    const retainedVersions = new Set(library.versions.map((version) => version.id))
    for (const row of db.select().from(settingLibraryVersions).where(eq(settingLibraryVersions.characterId, library.characterId)).all()) {
      if (!retainedVersions.has(row.versionId)) db.delete(settingLibraryVersions).where(and(eq(settingLibraryVersions.characterId, library.characterId), eq(settingLibraryVersions.versionId, row.versionId))).run()
    }
    library.versions.forEach((version, versionIndex) => {
      db.insert(settingLibraryVersions).values({
        characterId: library.characterId, versionId: version.id, sortIndex: versionIndex, name: version.name,
        listAllExpanded: version.listAllExpanded ? 1 : 0, expandedGroupIdsJson: JSON.stringify(version.expandedGroupIds),
        promptPositionsJson: writePromptPositions(version.promptPositions), createdAt: version.createdAt, updatedAt: version.updatedAt
      }).onConflictDoUpdate({ target: [settingLibraryVersions.characterId, settingLibraryVersions.versionId], set: {
        sortIndex: versionIndex, name: version.name, listAllExpanded: version.listAllExpanded ? 1 : 0,
        expandedGroupIdsJson: JSON.stringify(version.expandedGroupIds), promptPositionsJson: writePromptPositions(version.promptPositions),
        createdAt: version.createdAt, updatedAt: version.updatedAt
      } }).run()
      this.persistVersionEntries(db, library.characterId, version.id, version.entries, version.id === library.activeVersionId ? currentRevisions : undefined)
      this.persistVersionGroups(db, library.characterId, version.id, version.groups)
    })
    this.pruneEntryContents(library.characterId)
  }

  private pruneEntryContents(characterId: string): void {
    this.store.native.prepare(`DELETE FROM setting_entry_contents AS content
      WHERE content.characterId = ?
        AND NOT EXISTS (SELECT 1 FROM setting_library_entry_links current_link WHERE current_link.characterId = content.characterId AND current_link.entryId = content.entryId AND current_link.revisionId = content.revisionId)
        AND NOT EXISTS (SELECT 1 FROM setting_library_version_entry_links version_link WHERE version_link.characterId = content.characterId AND version_link.entryId = content.entryId AND version_link.revisionId = content.revisionId)`).run(characterId)
  }

  private ensureRevision(db: ElecKoiDatabase, characterId: string, entry: SettingLibraryEntry, preferred?: string): string {
    const payloadJson = writeEntry(entry)
    if (preferred) {
      const row = db.select().from(settingEntryContents).where(and(
        eq(settingEntryContents.characterId, characterId), eq(settingEntryContents.entryId, entry.id), eq(settingEntryContents.revisionId, preferred)
      )).get()
      if (row?.payloadJson === payloadJson) return preferred
    }
    const existing = db.select().from(settingEntryContents).where(and(
      eq(settingEntryContents.characterId, characterId), eq(settingEntryContents.entryId, entry.id)
    )).all().find((row) => row.payloadJson === payloadJson)
    if (existing) return existing.revisionId
    const revisionId = randomUUID()
    db.insert(settingEntryContents).values({ characterId, entryId: entry.id, revisionId, payloadJson }).run()
    return revisionId
  }

  private persistCurrentEntries(db: ElecKoiDatabase, characterId: string, entries: SettingLibraryEntry[]): Map<string, EntryRevision> {
    const previous = db.select().from(settingLibraryEntryLinks).where(eq(settingLibraryEntryLinks.characterId, characterId)).all()
    const retained = new Set(entries.map((entry) => entry.id))
    for (const row of previous) if (!retained.has(row.entryId)) db.delete(settingLibraryEntryLinks).where(and(eq(settingLibraryEntryLinks.characterId, characterId), eq(settingLibraryEntryLinks.entryId, row.entryId))).run()
    const revisions = new Map<string, EntryRevision>()
    entries.forEach((entry, sortIndex) => {
      const revisionId = this.ensureRevision(db, characterId, entry, previous.find((row) => row.entryId === entry.id)?.revisionId)
      revisions.set(entry.id, { entry, revisionId })
      db.insert(settingLibraryEntryLinks).values({ characterId, entryId: entry.id, sortIndex, revisionId })
        .onConflictDoUpdate({ target: [settingLibraryEntryLinks.characterId, settingLibraryEntryLinks.entryId], set: { sortIndex, revisionId } }).run()
    })
    return revisions
  }

  private persistGroups(db: ElecKoiDatabase, characterId: string, groups: SettingLibraryGroup[]): void {
    const retained = new Set(groups.map((group) => group.id))
    for (const row of db.select().from(settingLibraryGroups).where(eq(settingLibraryGroups.characterId, characterId)).all()) if (!retained.has(row.groupId)) db.delete(settingLibraryGroups).where(and(eq(settingLibraryGroups.characterId, characterId), eq(settingLibraryGroups.groupId, row.groupId))).run()
    groups.forEach((group, sortIndex) => db.insert(settingLibraryGroups).values({ characterId, groupId: group.id, sortIndex, payloadJson: writeGroup(group) })
      .onConflictDoUpdate({ target: [settingLibraryGroups.characterId, settingLibraryGroups.groupId], set: { sortIndex, payloadJson: writeGroup(group) } }).run())
  }

  private persistVersionEntries(db: ElecKoiDatabase, characterId: string, versionId: string, entries: SettingLibraryEntry[], active?: Map<string, EntryRevision>): void {
    const previous = db.select().from(settingLibraryVersionEntryLinks).where(and(eq(settingLibraryVersionEntryLinks.characterId, characterId), eq(settingLibraryVersionEntryLinks.versionId, versionId))).all()
    const retained = new Set(entries.map((entry) => entry.id))
    for (const row of previous) if (!retained.has(row.entryId)) db.delete(settingLibraryVersionEntryLinks).where(and(eq(settingLibraryVersionEntryLinks.characterId, characterId), eq(settingLibraryVersionEntryLinks.versionId, versionId), eq(settingLibraryVersionEntryLinks.entryId, row.entryId))).run()
    entries.forEach((entry, sortIndex) => {
      const activeRevision = active?.get(entry.id)
      const revisionId = activeRevision && writeEntry(activeRevision.entry) === writeEntry(entry)
        ? activeRevision.revisionId
        : this.ensureRevision(db, characterId, entry, previous.find((row) => row.entryId === entry.id)?.revisionId)
      db.insert(settingLibraryVersionEntryLinks).values({ characterId, versionId, entryId: entry.id, sortIndex, revisionId })
        .onConflictDoUpdate({ target: [settingLibraryVersionEntryLinks.characterId, settingLibraryVersionEntryLinks.versionId, settingLibraryVersionEntryLinks.entryId], set: { sortIndex, revisionId } }).run()
    })
  }

  private persistVersionGroups(db: ElecKoiDatabase, characterId: string, versionId: string, groups: SettingLibraryGroup[]): void {
    const previous = db.select().from(settingLibraryVersionGroups).where(and(eq(settingLibraryVersionGroups.characterId, characterId), eq(settingLibraryVersionGroups.versionId, versionId))).all()
    const retained = new Set(groups.map((group) => group.id))
    for (const row of previous) if (!retained.has(row.groupId)) db.delete(settingLibraryVersionGroups).where(and(eq(settingLibraryVersionGroups.characterId, characterId), eq(settingLibraryVersionGroups.versionId, versionId), eq(settingLibraryVersionGroups.groupId, row.groupId))).run()
    groups.forEach((group, sortIndex) => db.insert(settingLibraryVersionGroups).values({ characterId, versionId, groupId: group.id, sortIndex, payloadJson: writeGroup(group) })
      .onConflictDoUpdate({ target: [settingLibraryVersionGroups.characterId, settingLibraryVersionGroups.versionId, settingLibraryVersionGroups.groupId], set: { sortIndex, payloadJson: writeGroup(group) } }).run())
  }
}

function sameValue(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right)
}

function unionKeys<Key, Value>(left: Map<Key, Value>, right: Map<Key, Value>): Key[] {
  return [...new Set([...left.keys(), ...right.keys()])]
}

function isAgentPresetRuntimeId(value: string | null | undefined): boolean {
  return typeof value === 'string' && value.startsWith(AGENT_PRESET_RUNTIME_PREFIX)
}

function rebaseSettingEntry(
  source: SettingLibraryEntry,
  projected: SettingLibraryEntry,
  final: SettingLibraryEntry
): SettingLibraryEntry {
  return settingLibraryEntrySchema.parse(rebaseProjectedRecord(source, projected, final))
}

function rebaseSettingGroup(
  source: SettingLibraryGroup,
  projected: SettingLibraryGroup,
  final: SettingLibraryGroup
): SettingLibraryGroup {
  return settingLibraryGroupSchema.parse(rebaseProjectedRecord(source, projected, final))
}

function rebaseProjectedRecord(
  source: object,
  projected: object,
  final: object
): Record<string, unknown> {
  const sourceRecord = source as Record<string, unknown>
  const projectedRecord = projected as Record<string, unknown>
  const finalRecord = final as Record<string, unknown>
  const result: Record<string, unknown> = {}
  const keys = new Set([...Object.keys(sourceRecord), ...Object.keys(projectedRecord), ...Object.keys(finalRecord)])
  for (const key of keys) {
    result[key] = sameValue(finalRecord[key], projectedRecord[key])
      ? sourceRecord[key]
      : finalRecord[key]
  }
  return result
}

function validateConversationLibrary(base: SettingLibrary, desired: SettingLibrary): void {
  const groups = new Map(desired.groups.map((group) => [group.id, group]))
  if (groups.size !== desired.groups.length) throw new DesktopError(ELECKOI_FAILURE_CODES.inputInvalid, '分支设定的文件夹编号不能重复。', { field: 'groups' })
  if (new Set(desired.entries.map((entry) => entry.id)).size !== desired.entries.length) {
    throw new DesktopError(ELECKOI_FAILURE_CODES.inputInvalid, '分支设定的条目编号不能重复。', { field: 'entries' })
  }
  for (const group of desired.groups) {
    if (!group.name.trim()) throw new DesktopError(ELECKOI_FAILURE_CODES.inputInvalid, '分支设定的文件夹名称不能为空。', { field: 'group.name' })
    if (group.parentId && !groups.has(group.parentId)) throw new DesktopError(ELECKOI_FAILURE_CODES.lookupNotFound, `文件夹“${group.name}”的上级不存在。`, { what: '上级文件夹' })
    const visited = new Set([group.id])
    let parentId = group.parentId
    while (parentId) {
      if (visited.has(parentId)) throw new DesktopError(ELECKOI_FAILURE_CODES.inputInvalid, '分支设定的文件夹不能形成循环。', { field: 'groups' })
      visited.add(parentId)
      parentId = groups.get(parentId)?.parentId ?? ''
    }
  }
  const groupNames = new Set<string>()
  for (const group of desired.groups) {
    const key = `${group.parentId}\u0000${group.name.trim().toLocaleLowerCase()}`
    if (groupNames.has(key)) throw new DesktopError(ELECKOI_FAILURE_CODES.lookupDuplicate, `同一位置已存在文件夹“${group.name}”。`, { what: '文件夹名称' })
    groupNames.add(key)
  }
  const removedBaseGroupIds = new Set(base.groups.filter((group) => !groups.has(group.id)).map((group) => group.id))
  let expandedRemovedGroups = true
  while (expandedRemovedGroups) {
    expandedRemovedGroups = false
    for (const group of base.groups) {
      if (removedBaseGroupIds.has(group.parentId) && !removedBaseGroupIds.has(group.id)) {
        removedBaseGroupIds.add(group.id)
        expandedRemovedGroups = true
      }
    }
  }
  const entryNames = new Set<string>()
  for (const entry of desired.entries) {
    if (entry.groupId && !groups.has(entry.groupId)) throw new DesktopError(ELECKOI_FAILURE_CODES.lookupNotFound, `设定“${entry.title}”所在的文件夹不存在。`, { what: '设定所在的文件夹' })
    if (entry.kind === 'normal') {
      const key = `${entry.groupId}\u0000${entry.title.trim().toLocaleLowerCase()}`
      if (entryNames.has(key)) throw new DesktopError(ELECKOI_FAILURE_CODES.lookupDuplicate, `同一位置已存在设定“${entry.title}”。`, { what: '设定名称' })
      entryNames.add(key)
    }
    const baseline = base.entries.find((item) => item.id === entry.id)
    if (!baseline) {
      if (!isConversationMutableEntry(entry)) throw new DesktopError(ELECKOI_FAILURE_CODES.inputInvalid, '分支设定只能新增普通设定。', { field: 'entries' })
      if (!entry.title.trim() || !entry.content.trim()) throw new DesktopError(ELECKOI_FAILURE_CODES.inputInvalid, '分支设定的标题和正文不能为空。', { field: 'title' })
      continue
    }
    if (!isConversationMutableEntry(baseline)) {
      if (!sameValue(baseline, entry)) throw new DesktopError(ELECKOI_FAILURE_CODES.securityDenied, `设定“${baseline.title}”只允许查看，不能在分支设定中修改。`, { what: '只读设定' })
      continue
    }
    if (!isConversationMutableEntry(entry)) throw new DesktopError(ELECKOI_FAILURE_CODES.securityDenied, `设定“${baseline.title}”不能更改类型。`, { what: '设定类型' })
    if (!entry.title.trim() || !entry.content.trim()) throw new DesktopError(ELECKOI_FAILURE_CODES.inputInvalid, '分支设定的标题和正文不能为空。', { field: 'title' })
    if (!sameValue(conversationImmutableEntryFields(baseline), conversationImmutableEntryFields(entry))) {
      throw new DesktopError(ELECKOI_FAILURE_CODES.securityDenied, `设定“${baseline.title}”不能修改条目身份或固定设定内容。`, { what: '设定身份或固定内容' })
    }
  }
  for (const entry of base.entries) {
    if (
      !desired.entries.some((item) => item.id === entry.id) &&
      !isConversationMutableEntry(entry) &&
      !removedBaseGroupIds.has(entry.groupId)
    ) {
      throw new DesktopError(ELECKOI_FAILURE_CODES.securityDenied, `设定“${entry.title}”只允许查看，不能从分支设定中删除。`, { what: '只读设定' })
    }
  }
}

function isConversationMutableEntry(entry: SettingLibraryEntry): boolean {
  return entry.kind === 'normal'
}

function conversationImmutableEntryFields(entry: SettingLibraryEntry): Record<string, unknown> {
  return {
    id: entry.id, kind: entry.kind, createdAt: entry.createdAt,
    openingMessages: entry.openingMessages, defaultOpeningMessageId: entry.defaultOpeningMessageId
  }
}
