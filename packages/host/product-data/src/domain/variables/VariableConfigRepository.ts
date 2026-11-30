import { recordCharacterEdit } from '@product-data/domain/characterCatalog'
import { randomUUID } from 'node:crypto'
import { and, asc, eq, inArray, sql } from 'drizzle-orm'
import type { VariableConfig, VariableConfigVersion } from '@shared/contracts/variables/schemas'
import { variableConfigSchema } from '@shared/contracts/variables/schemas'
import { ELECKOI_FAILURE_CODES } from '@shared/contracts/errors/codes'
import { DesktopError } from '@shared/foundation/DesktopError'
import { errorMessage } from '@shared/foundation/errorMessage'
import { generatedInitialStateJson } from '@shared/foundation/variables/initialState'
import { requireCharacter } from '@product-data/domain/personas'
import type { ElecKoiDatabase, ElecKoiSqliteStore } from '@product-data/storage/sqlite/SqliteDatabase'
import {
  variableConfigs,
  variableConfigObjects,
  variableConfigVariables,
  variableConfigVersionContents,
  variableConfigVersions
} from '@product-data/storage/sqlite/schema/common'
import { readConversationVariableBinding } from '@product-data/domain/conversations'
import {
  readVariable,
  readVariableObject,
  VARIABLE_INITIAL_STATE_CONTENT_KIND,
  VARIABLE_SCHEMA_CODE_CONTENT_KIND,
  writeVariable,
  writeVariableObject
} from './variableConfigCodec'
import {
  activeVariableConfig,
  emptyVariableConfigVersion,
  normalizeVariableConfig
} from './variableConfigNormalization'

function persistedContent(value: VariableConfig): string {
  const withoutTimes = {
    ...value,
    objects: value.objects.map((item) => ({ ...item, updatedAt: '' })),
    variables: value.variables.map((item) => ({ ...item, updatedAt: '' })),
    versions: value.versions.map((version) => ({
      ...version,
      updatedAt: '',
      objects: version.objects.map((item) => ({ ...item, updatedAt: '' })),
      variables: version.variables.map((item) => ({ ...item, updatedAt: '' }))
    }))
  }
  return JSON.stringify(withoutTimes)
}

function expansionStateCorrupt(): DesktopError {
  return new DesktopError(ELECKOI_FAILURE_CODES.storageCorrupt, '变量配置的展开状态已损坏。', { what: '变量配置的展开状态' })
}

function parseStringList(raw: string): string[] {
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    throw expansionStateCorrupt()
  }
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) throw expansionStateCorrupt()
  return [...new Set(value)]
}

export class VariableConfigRepository {
  constructor(private readonly store: ElecKoiSqliteStore) {}

  private authoringState(characterId: string, db = this.store.db) {
    requireCharacter(db, characterId)
    const config = db.select({ activeVersionId: variableConfigs.activeVersionId, revision: variableConfigs.revision }).from(variableConfigs)
      .where(eq(variableConfigs.characterId, characterId)).get()
    if (config && !db.select({ id: variableConfigVersions.versionId }).from(variableConfigVersions)
      .where(and(eq(variableConfigVersions.characterId, characterId), eq(variableConfigVersions.versionId, config.activeVersionId))).get()) {
      throw new DesktopError(ELECKOI_FAILURE_CODES.lookupNotFound, '当前变量配置版本不存在。', { what: '当前变量配置版本' })
    }
    return config
  }

  authoringCatalog(characterId: string) {
    const state = this.authoringState(characterId)
    if (!state) {
      const { id, name, objects, variables, schemaCode, initialStateJson } = emptyVariableConfigVersion()
      return { activeVersionId: id, revision: 0, versions: [{ id, name }], objects, variables, schemaCode, initialStateJson }
    }
    const { activeVersionId, revision } = state
    const db = this.store.db
    const versions = db.select({ id: variableConfigVersions.versionId, name: variableConfigVersions.name })
      .from(variableConfigVersions).where(eq(variableConfigVersions.characterId, characterId))
      .orderBy(asc(variableConfigVersions.sortIndex)).all()
    const { objects, variables } = this.versionDefinitions(characterId, activeVersionId, db)
    const { initialStateJson, schemaCode } = this.authoringRuntime(characterId, activeVersionId, db)
    return { activeVersionId, revision, versions, objects, variables, schemaCode,
      initialStateJson: initialStateJson || generatedInitialStateJson(objects, variables) }
  }

  private authoringVersions(characterId: string, db: ElecKoiDatabase) {
    return db.select({ id: variableConfigVersions.versionId, name: variableConfigVersions.name,
      sortIndex: variableConfigVersions.sortIndex, expandedObjectIdsJson: variableConfigVersions.expandedObjectIdsJson })
      .from(variableConfigVersions).where(eq(variableConfigVersions.characterId, characterId))
      .orderBy(asc(variableConfigVersions.sortIndex)).all()
  }

  private versionDefinitions(characterId: string, versionId: string, db: ElecKoiDatabase) {
    const objects = db.select({ payload: variableConfigObjects.payloadJson }).from(variableConfigObjects)
      .where(and(eq(variableConfigObjects.characterId, characterId), eq(variableConfigObjects.versionId, versionId)))
      .orderBy(asc(variableConfigObjects.sortIndex)).all().map(row => readVariableObject(row.payload))
    const variables = db.select({ payload: variableConfigVariables.payloadJson }).from(variableConfigVariables)
      .where(and(eq(variableConfigVariables.characterId, characterId), eq(variableConfigVariables.versionId, versionId)))
      .orderBy(asc(variableConfigVariables.sortIndex)).all().map(row => readVariable(row.payload))
    return { objects, variables }
  }

  authoringEntries(characterId: string, ids: readonly string[]) {
    const versionId = this.authoringState(characterId)?.activeVersionId
    if (versionId === undefined) return []
    return this.store.db.select({ payload: variableConfigVariables.payloadJson }).from(variableConfigVariables)
      .where(and(eq(variableConfigVariables.characterId, characterId), eq(variableConfigVariables.versionId, versionId),
        inArray(variableConfigVariables.variableId, sql`(select value from json_each(${JSON.stringify(ids)}))`)))
      .all().map(row => readVariable(row.payload))
  }

  private authoringRuntime(characterId: string, versionId: string, db: ElecKoiDatabase) {
    const contents = db.select({ kind: variableConfigVersionContents.kind, content: variableConfigVersionContents.content })
      .from(variableConfigVersionContents)
      .where(and(eq(variableConfigVersionContents.characterId, characterId), eq(variableConfigVersionContents.versionId, versionId))).all()
    return {
      initialStateJson: contents.find(row => row.kind === VARIABLE_INITIAL_STATE_CONTENT_KIND)?.content ?? '{}',
      schemaCode: contents.find(row => row.kind === VARIABLE_SCHEMA_CODE_CONTENT_KIND)?.content ?? '',
    }
  }

  createVersion(characterId: string, { name, sourceVersionId, expectedRevision }: { name: string; sourceVersionId?: string | undefined; expectedRevision: number }) {
    return this.store.withWriteTx(db => {
      const state = this.authoringState(characterId, db)
      const revision = this.checkAuthoringRevision(state?.revision, expectedRevision)
      const empty = emptyVariableConfigVersion()
      const versions = state ? this.authoringVersions(characterId, db) : [{ id: empty.id, name: empty.name, sortIndex: 0, expandedObjectIdsJson: '[]' }]
      if (versions.some(version => version.name.trim() === name)) throw new DesktopError(ELECKOI_FAILURE_CODES.lookupDuplicate, '变量版本名称已存在。', { what: '变量版本名称' })
      const source = sourceVersionId === undefined ? undefined : versions.find(version => version.id === sourceVersionId)
      if (sourceVersionId !== undefined && !source) throw this.versionNotFound(sourceVersionId)
      const timestamp = new Date().toISOString()
      const version = {
        ...empty,
        ...(source && {
          ...this.versionDefinitions(characterId, source.id, db),
          ...this.authoringRuntime(characterId, source.id, db),
          expandedObjectIds: parseStringList(source.expandedObjectIdsJson),
        }),
        id: `variable-version-${randomUUID()}`, name,
      }
      this.writeActiveVersion(db, characterId, version.id, revision + 1, timestamp)
      if (!state) this.writeVersion(db, characterId, empty, 0, timestamp)
      this.writeVersion(db, characterId, version, (versions.at(-1)?.sortIndex ?? -1) + 1, timestamp)
      recordCharacterEdit(db, characterId)
      return { id: version.id, name, activeVersionId: version.id, revision: revision + 1 }
    })
  }

  switchVersion(characterId: string, versionId: string, expectedRevision: number) {
    return this.store.withWriteTx(db => {
      const state = this.authoringState(characterId, db)
      const revision = this.checkAuthoringRevision(state?.revision, expectedRevision)
      const empty = emptyVariableConfigVersion()
      const version = state
        ? db.select({ name: variableConfigVersions.name }).from(variableConfigVersions)
          .where(and(eq(variableConfigVersions.characterId, characterId), eq(variableConfigVersions.versionId, versionId))).get()
        : versionId === empty.id ? empty : undefined
      if (!version) throw this.versionNotFound(versionId)
      const changed = versionId !== (state?.activeVersionId ?? empty.id)
      if (changed) {
        this.writeActiveVersion(db, characterId, versionId, revision + 1, new Date().toISOString())
        recordCharacterEdit(db, characterId)
      }
      return { id: versionId, name: version.name, activeVersionId: versionId, revision: revision + Number(changed) }
    })
  }

  private checkAuthoringRevision(current: number | undefined, expected: number) {
    const revision = current ?? 0
    if (expected !== revision) throw new DesktopError(ELECKOI_FAILURE_CODES.conflictStaleRevision, '变量配置已被修改，请重新读取后再操作。', { what: '变量配置' })
    return revision
  }

  private versionNotFound(versionId: string) {
    return new DesktopError(ELECKOI_FAILURE_CODES.lookupNotFound, `当前角色没有变量版本：${versionId}`, { what: '变量配置版本' })
  }

  get(characterId: string, db: ElecKoiDatabase = this.store.db): VariableConfig {
    requireCharacter(db, characterId)
    const metadata = db.select().from(variableConfigs).where(eq(variableConfigs.characterId, characterId)).get()
    if (!metadata) {
      const version = emptyVariableConfigVersion()
      return activeVariableConfig(characterId, version, [version])
    }
    const contentRows = db.select().from(variableConfigVersionContents)
      .where(eq(variableConfigVersionContents.characterId, characterId)).all()
    const contents = new Map(contentRows.map((row) => [`${row.versionId}\u0000${row.kind}`, row.content]))
    const objectRows = db.select().from(variableConfigObjects)
      .where(eq(variableConfigObjects.characterId, characterId)).orderBy(asc(variableConfigObjects.sortIndex)).all()
    const variableRows = db.select().from(variableConfigVariables)
      .where(eq(variableConfigVariables.characterId, characterId)).orderBy(asc(variableConfigVariables.sortIndex)).all()
    const versions: VariableConfigVersion[] = db.select().from(variableConfigVersions)
      .where(eq(variableConfigVersions.characterId, characterId)).orderBy(asc(variableConfigVersions.sortIndex)).all()
      .map((row) => ({
        id: row.versionId,
        name: row.name,
        initialStateJson: contents.get(`${row.versionId}\u0000${VARIABLE_INITIAL_STATE_CONTENT_KIND}`) ?? '{}',
        schemaCode: contents.get(`${row.versionId}\u0000${VARIABLE_SCHEMA_CODE_CONTENT_KIND}`) ?? '',
        objects: objectRows.filter((item) => item.versionId === row.versionId).map((item) => readVariableObject(item.payloadJson)),
        variables: variableRows.filter((item) => item.versionId === row.versionId).map((item) => readVariable(item.payloadJson)),
        expandedObjectIds: parseStringList(row.expandedObjectIdsJson),
        createdAt: row.createdAt,
        updatedAt: row.updatedAt
      }))
    const active = versions.find((item) => item.id === metadata.activeVersionId)
    if (!active) throw new DesktopError(ELECKOI_FAILURE_CODES.lookupNotFound, '当前变量配置版本不存在。', { what: '当前变量配置版本' })
    return variableConfigSchema.parse(activeVariableConfig(characterId, active, versions))
  }

  forConversation(conversationId: string, characterId: string): VariableConfig | null {
    const binding = readConversationVariableBinding(conversationId, this.store.db)
    if (binding.characterId !== characterId) throw new DesktopError(ELECKOI_FAILURE_CODES.stateMismatch, '变量配置与聊天所属角色不匹配。', { what: '变量配置与聊天所属角色' })
    if (!binding.versionId) return null
    const config = this.get(characterId)
    const version = config.versions.find((item) => item.id === binding.versionId)
    if (!version) return null
    return activeVariableConfig(characterId, version, config.versions)
  }

  save(characterId: string, input: VariableConfig): VariableConfig {
    const previous = this.get(characterId)
    const saved = this.store.withWriteTx((db) => this.saveInTransaction(characterId, input, db))
    if (persistedContent(previous) === persistedContent(saved)) return previous
    return this.get(characterId)
  }

  saveInTransaction(characterId: string, input: VariableConfig, db: ElecKoiDatabase): VariableConfig {
    if (input.characterId !== characterId) throw new DesktopError(ELECKOI_FAILURE_CODES.stateMismatch, '变量配置与角色不匹配。', { what: '变量配置与角色' })
    const previous = this.get(characterId, db)
    const normalized = normalizeVariableConfig(characterId, variableConfigSchema.parse(input), previous)
    if (persistedContent(previous) !== persistedContent(normalized)) { this.persist(db, normalized); recordCharacterEdit(db, characterId) }
    return normalized
  }

  /** Imported snapshots contain the evaluated state, including populated dynamic dictionaries. */
  restoreInTransaction(characterId: string, input: VariableConfig, db: ElecKoiDatabase): VariableConfig {
    const config = variableConfigSchema.parse(input)
    if (config.characterId !== characterId) throw new DesktopError(ELECKOI_FAILURE_CODES.stateMismatch, '变量备份与角色不匹配。', { what: '变量备份与角色' })
    requireCharacter(db, characterId)
    const active = config.versions.find(version => version.id === config.activeVersionId)
    if (!active) throw new DesktopError(ELECKOI_FAILURE_CODES.lookupNotFound, '变量备份的当前版本不存在。', { what: '变量备份的当前版本' })
    for (const version of config.versions) {
      let state: unknown
      try { state = JSON.parse(version.initialStateJson) }
      catch (error) {
        throw new DesktopError(ELECKOI_FAILURE_CODES.dataShapeInvalid,
          `变量备份“${version.id}”的初始状态不是合法 JSON：${errorMessage(error)}`,
          { what: '变量备份的初始状态', path: 'initialStateJson' })
      }
      if (!state || typeof state !== 'object' || Array.isArray(state)) throw new DesktopError(ELECKOI_FAILURE_CODES.dataShapeInvalid, `变量备份“${version.id}”的初始状态不是对象。`, { what: '变量备份的初始状态', path: 'initialStateJson' })
    }
    this.persist(db, config)
    recordCharacterEdit(db, characterId)
    return this.get(characterId, db)
  }

  saveViewState(characterId: string, expandedObjectIds: string[]): string[] {
    return this.store.withWriteTx((db) => {
      const current = this.get(characterId, db)
      const validObjectIds = new Set(current.objects.map((item) => item.id))
      const normalized = [...new Set(expandedObjectIds)].filter((id) => validObjectIds.has(id))
      db.update(variableConfigVersions).set({
        expandedObjectIdsJson: JSON.stringify(normalized)
      }).where(and(
        eq(variableConfigVersions.characterId, characterId),
        eq(variableConfigVersions.versionId, current.activeVersionId)
      )).run()
      return normalized
    })
  }

  private persist(db: ElecKoiDatabase, config: VariableConfig): void {
    requireCharacter(db, config.characterId)
    const timestamp = new Date().toISOString()
    const previous = db.select().from(variableConfigs).where(eq(variableConfigs.characterId, config.characterId)).get()
    this.writeActiveVersion(db, config.characterId, config.activeVersionId, (previous?.revision ?? 0) + 1, timestamp)

    const retained = new Set(config.versions.map((version) => version.id))
    for (const row of db.select().from(variableConfigVersions).where(eq(variableConfigVersions.characterId, config.characterId)).all()) {
      if (!retained.has(row.versionId)) {
        db.delete(variableConfigVersions).where(and(
          eq(variableConfigVersions.characterId, config.characterId),
          eq(variableConfigVersions.versionId, row.versionId)
        )).run()
      }
    }

    config.versions.forEach((version, sortIndex) => this.writeVersion(db, config.characterId, version, sortIndex, timestamp))
  }

  private writeActiveVersion(db: ElecKoiDatabase, characterId: string, activeVersionId: string, revision: number, timestamp: string) {
    const values = { activeVersionId, revision, updatedAt: timestamp }
    db.insert(variableConfigs).values({ characterId, ...values })
      .onConflictDoUpdate({ target: variableConfigs.characterId, set: values }).run()
  }

  private writeVersion(db: ElecKoiDatabase, characterId: string, version: VariableConfigVersion, sortIndex: number, timestamp: string) {
    const values = {
      sortIndex, name: version.name, expandedObjectIdsJson: JSON.stringify(version.expandedObjectIds),
      createdAt: version.createdAt || timestamp, updatedAt: version.updatedAt || timestamp,
    }
    db.insert(variableConfigVersions).values({ characterId, versionId: version.id, ...values })
      .onConflictDoUpdate({ target: [variableConfigVersions.characterId, variableConfigVersions.versionId], set: values }).run()
    this.replaceVersionContents(db, characterId, version)
  }

  private replaceVersionContents(db: ElecKoiDatabase, characterId: string, version: VariableConfigVersion): void {
    db.delete(variableConfigVersionContents).where(and(
      eq(variableConfigVersionContents.characterId, characterId),
      eq(variableConfigVersionContents.versionId, version.id)
    )).run()
    db.delete(variableConfigObjects).where(and(
      eq(variableConfigObjects.characterId, characterId),
      eq(variableConfigObjects.versionId, version.id)
    )).run()
    db.delete(variableConfigVariables).where(and(
      eq(variableConfigVariables.characterId, characterId),
      eq(variableConfigVariables.versionId, version.id)
    )).run()
    db.insert(variableConfigVersionContents).values([
      { characterId, versionId: version.id, kind: VARIABLE_INITIAL_STATE_CONTENT_KIND, content: version.initialStateJson },
      { characterId, versionId: version.id, kind: VARIABLE_SCHEMA_CODE_CONTENT_KIND, content: version.schemaCode },
    ]).run()
    // Reuse one statement inside the existing transaction so the library size
    // does not become the number of parameters in a single SQLite statement.
    if (version.objects.length) {
      const insertObject = db.insert(variableConfigObjects).values({
        characterId,
        versionId: version.id,
        objectId: sql.placeholder('objectId'),
        sortIndex: sql.placeholder('sortIndex'),
        payloadJson: sql.placeholder('payloadJson')
      }).prepare()
      version.objects.forEach((item, sortIndex) => insertObject.run({ objectId: item.id, sortIndex, payloadJson: writeVariableObject(item) }))
    }
    if (version.variables.length) {
      const insertVariable = db.insert(variableConfigVariables).values({
        characterId,
        versionId: version.id,
        variableId: sql.placeholder('variableId'),
        sortIndex: sql.placeholder('sortIndex'),
        payloadJson: sql.placeholder('payloadJson')
      }).prepare()
      version.variables.forEach((item, sortIndex) => insertVariable.run({ variableId: item.id, sortIndex, payloadJson: writeVariable(item) }))
    }
  }
}
