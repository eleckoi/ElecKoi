import { join } from 'node:path'
import { z } from 'zod'
import { HIDDEN_TOOL_TIMELINE_DEFAULT_PLACEMENT, HIDDEN_TOOL_TIMELINE_PROMPT_POSITION_ID, isHiddenToolTimelineEntry } from '@shared/contracts/presets/builtIns'
import { settingLibraryEntrySchema, settingLibraryPromptPositionSchema } from '@shared/contracts/settingLibrary/schemas'
import type { SettingLibraryEntry, SettingLibraryPromptPosition } from '@shared/contracts/settingLibrary/schemas'
import type { ElecKoiDatabase, ElecKoiSqliteStore } from '@product-data/storage/sqlite/SqliteDatabase'
import { readOptionalPromptFile, replacePromptFile } from '../../HiddenToolTimelineFile'

const entrySettings = settingLibraryEntrySchema.pick({ position: true, promptPositionId: true })
const settingsSchema = z.object({
  entry: entrySettings,
  slot: settingLibraryPromptPositionSchema
})
const recordsSchema = z.record(z.string(), z.record(z.string(), settingsSchema))
const shippedPlacement = `${HIDDEN_TOOL_TIMELINE_DEFAULT_PLACEMENT.anchor}:${HIDDEN_TOOL_TIMELINE_DEFAULT_PLACEMENT.side}`
export const hiddenTimelineSettingsSchema = z.object({
  records: recordsSchema,
  migrationPending: z.literal(true).optional(),
  defaultPlacement: z.string().optional()
})
export const hiddenTimelineSettingsPath = (directory: string) => join(directory, 'hidden-tool-timeline-settings.json')

export type HiddenToolTimelineSettings = z.output<typeof settingsSchema>
export type HiddenToolTimelineSettingsRecords = z.output<typeof recordsSchema>
export type ReadHiddenToolTimelineSettings = (id: string, versionId: string) => HiddenToolTimelineSettings | undefined

export const isHiddenToolTimelinePosition = (position: SettingLibraryPromptPosition) => position.id === HIDDEN_TOOL_TIMELINE_PROMPT_POSITION_ID

export function hiddenToolTimelineSettings(entries: SettingLibraryEntry[], positions: SettingLibraryPromptPosition[]): HiddenToolTimelineSettings {
  return settingsSchema.parse({ entry: entries.find(isHiddenToolTimelineEntry), slot: positions.find(isHiddenToolTimelinePosition) })
}

export class HiddenToolTimelineSettingsFile {
  private readonly path: string
  private pending: HiddenToolTimelineSettingsRecords | undefined

  constructor(directory: string, private readonly store: ElecKoiSqliteStore) {
    this.path = hiddenTimelineSettingsPath(directory)
  }

  /** Reuse the settings within one operation and load fresh settings for the next. */
  reader(): ReadHiddenToolTimelineSettings {
    let records = this.pending
    return (id, versionId) => (records ??= this.load())[id]?.[versionId]
  }

  set(id: string, versionId: string, settings: HiddenToolTimelineSettings): void {
    const pending = this.pending!
    pending[id] = { ...pending[id], [versionId]: settings }
  }

  delete(id: string): void {
    delete this.pending![id]
  }

  transaction<T>(operation: (db: ElecKoiDatabase) => T, snapshot?: HiddenToolTimelineSettingsRecords): T {
    if (this.pending) return this.store.withWriteTx(operation)
    const before = snapshot ?? this.load()
    const pending = structuredClone(before)
    this.pending = pending
    let installed = false
    try {
      return this.store.withWriteTx(db => {
        const result = operation(db)
        if (JSON.stringify(pending) !== JSON.stringify(before)) {
          writeHiddenTimelineSettings(this.path, pending)
          installed = true
        }
        return result
      })
    } catch (error) {
      if (installed) {
        try { writeHiddenTimelineSettings(this.path, before) }
        catch (restoreError) { throw new AggregateError([error, restoreError], '恢复隐藏工具调用过程设置失败。') }
      }
      throw error
    } finally {
      this.pending = undefined
    }
  }

  private load(): HiddenToolTimelineSettingsRecords {
    const data = readOptionalPromptFile(this.path)
    return data === undefined ? {} : hiddenTimelineSettingsSchema.parse(JSON.parse(data)).records
  }
}

export function writeHiddenTimelineSettings(path: string, records: HiddenToolTimelineSettingsRecords): void {
  replacePromptFile(path, JSON.stringify({ records, defaultPlacement: shippedPlacement }, null, 2))
}

/** Refresh the built-in placement when the shipped value changes. */
export function refreshHiddenTimelinePlacement(path: string, settings: z.output<typeof hiddenTimelineSettingsSchema>): HiddenToolTimelineSettingsRecords {
  if (settings.defaultPlacement === shippedPlacement) return settings.records
  for (const versions of Object.values(settings.records)) {
    for (const { entry, slot } of Object.values(versions)) {
      entry.position = HIDDEN_TOOL_TIMELINE_DEFAULT_PLACEMENT.anchor
      entry.promptPositionId = HIDDEN_TOOL_TIMELINE_PROMPT_POSITION_ID
      Object.assign(slot, HIDDEN_TOOL_TIMELINE_DEFAULT_PLACEMENT)
    }
  }
  writeHiddenTimelineSettings(path, settings.records)
  return settings.records
}
