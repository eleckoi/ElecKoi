import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { describe, expect, it, vi } from 'vitest'
import { dshClientPlugin } from '../../../../../../tests/helpers/dshClientPlugin'

const source = readFileSync(new URL('../../src/client.js', import.meta.url), 'utf8')
const settle = () => new Promise<void>(resolve => setImmediate(resolve))

interface Catalog {
  activePresetIds: { roleplay: string; creator: string }
  groups: Array<{ id: string; purpose: 'roleplay' | 'creator' }>
  presets: Array<{ id: string; purpose: 'roleplay' | 'creator' }>
}

const catalog = (id: string): Catalog => ({ activePresetIds: { roleplay: id, creator: 'synthetic-creator' }, groups: [], presets: [{ id, purpose: 'roleplay' }] })

function presetChanges() {
  type Change = { kind: 'snapshot' } | { kind: 'configuration'; domain: 'agentPresets' }
    | { kind: 'agentPresetDetails'; presetId: string; catalogChanged: boolean }
  const queue: Change[] = [{ kind: 'snapshot' }]
  let wake: (() => void) | undefined
  let stopped = false
  return {
    open(signal?: AbortSignal): AsyncIterable<(typeof queue)[number]> {
      const stop = () => { stopped = true; wake?.(); wake = undefined }
      if (signal?.aborted) stop()
      else signal?.addEventListener('abort', stop, { once: true })
      return (async function* () {
        try {
          while (!stopped) {
            if (queue.length > 0) yield queue.shift()!
            else await new Promise<void>(resolve => { wake = resolve })
          }
        } finally {
          signal?.removeEventListener('abort', stop)
          stop()
        }
      })()
    },
    emit(change: Change = { kind: 'configuration', domain: 'agentPresets' }) { queue.push(change); wake?.(); wake = undefined },
    isStopped: () => stopped
  }
}

describe('DSH ElecKoi preset client model', () => {
  it('returns the committed import and keeps its detail and catalog row when the list refresh fails', async () => {
    let registration: any, model: any
    const imported = { id: 'synthetic-imported', purpose: 'roleplay', name: 'Synthetic import', entries: [{ id: 'synthetic-entry' }], regexRules: [] }
    const result = { preset: imported }
    const failure = new Error('Synthetic post-import catalog failure')
    const remote = { import: vi.fn(async () => ({ ok: true, value: result })),
      catalog: vi.fn(async () => ({ ok: true, value: catalog('synthetic-existing') })) }
    runInNewContext(source, { AbortController, window: { __ModuleLoader__: { load: (value: unknown) => { registration = value } } } })
    dshClientPlugin(registration).apply({ remote: { eleckoiAgentPresets: remote }, provide: (_name: string, value: unknown) => { model = value }, effect: () => {}, on: () => () => {} })
    await model.refresh()
    const fault = new Error('Synthetic preset detail subscriber failure')
    const other = vi.fn()
    model.subscribeDetail(imported.id, () => { throw fault })
    model.subscribeDetail(imported.id, other)
    remote.catalog.mockRejectedValueOnce(failure)
    await expect(model.import('eleckoi', { displayName: 'synthetic.json' })).resolves.toEqual(result)
    await settle()
    expect(other).toHaveBeenCalledOnce()
    expect(remote.import).toHaveBeenCalledOnce()
    expect(model.getDetailSnapshot(imported.id).preset).toEqual(imported)
    expect(model.getSnapshot()).toMatchObject({ status: 'error', error: failure.message,
      catalog: { presets: [{ id: 'synthetic-existing' }, { id: imported.id, entryCount: 1 }] } })
  })
  it('sends group ordering with its purpose and adopts only a successful catalog response', async () => {
    let registration: any, model: any
    const next = { ...catalog('synthetic-preset'), groups:[{id:'group-b',purpose:'roleplay'},{id:'group-a',purpose:'roleplay'}] }
    const reorderGroups = vi.fn(async () => ({ok:true,value:next}))
    runInNewContext(source, {AbortController,window:{__ModuleLoader__:{load:(value:unknown)=>{registration=value}}}})
    dshClientPlugin(registration).apply({remote:{eleckoiAgentPresets:{reorderGroups}},provide:(_name:string,value:unknown)=>{model=value},effect:()=>()=>{},on:()=>()=>{}})
    await model.reorderGroups(['group-b','group-a'],'roleplay')
    expect(reorderGroups).toHaveBeenCalledWith(['group-b','group-a'],'roleplay')
    expect(model.getSnapshot().catalog.groups).toEqual(next.groups)
    reorderGroups.mockRejectedValueOnce(new Error('Synthetic ordering failure'))
    await expect(model.reorderGroups(['group-a','group-b'],'roleplay')).rejects.toThrow('Synthetic ordering failure')
    expect(model.getSnapshot().catalog.groups).toEqual(next.groups)
  })

  it('publishes the persisted create response before a delayed catalog refresh and reads only observed details on change', async () => {
    const pending: Array<(value: unknown) => void> = []
    let registration: any, model: any, cleanup = () => {}
    const created = { id: 'synthetic-created', purpose: 'roleplay', name: 'Synthetic created', modelFamily: 'general', modelTags: [],
      libraryGroupId: '', activeVersionId: 'synthetic-v1', activeVersionNumber: 1, profile: { authorName: '', authorAvatarPath: '', usageInstructions: '', timeline: [] }, entries: [], regexRules: [] }
    const remote = {
      catalog: vi.fn(() => new Promise(resolve => pending.push(resolve))),
      create: vi.fn(async () => ({ ok: true, value: created })),
      read: vi.fn(async (id: string) => ({ ok: true, value: { ...created, id } })),
      delete: vi.fn(async () => { throw new Error('Synthetic delete failure') }),
    }
    const feed = presetChanges()
    runInNewContext(source, { AbortController, window: { __ModuleLoader__: { load: (value: unknown) => { registration = value } } } })
    dshClientPlugin(registration).apply({ remote: { eleckoiAgentPresets: remote, eleckoiCharacterConfiguration: { changes: (signal: AbortSignal) => feed.open(signal) } },
      provide: (_name: string, value: unknown) => { model = value }, effect: (run: () => () => void) => { cleanup = run() }, on: () => () => {} })
    try {
      await settle(); pending[0]!({ ok: true, value: catalog('synthetic-existing') }); await settle()
      let complete = false
      const creating = model.create('Synthetic created').then(() => { complete = true })
      await settle()
      expect(complete).toBe(true)
      expect(model.getSnapshot().catalog.presets.map((preset: { id: string }) => preset.id)).toEqual(['synthetic-existing', created.id])
      expect(model.getSnapshot().catalog.presets[1]).not.toHaveProperty('entries')
      await creating
      await expect(model.delete(created.id)).rejects.toThrow('Synthetic delete failure')
      expect(model.getDetailSnapshot(created.id).preset).toEqual(created)
      model.adoptDetail({ ...created, id: 'synthetic-unobserved' })
      const stop = model.subscribeDetail('synthetic-observed', () => {})
      feed.emit(); await settle()
      expect(remote.read).toHaveBeenCalledExactlyOnceWith('synthetic-observed')
      stop(); feed.emit(); await settle()
      expect(remote.read).toHaveBeenCalledTimes(1)
      const authoritative = { ...catalog('synthetic-existing'), presets: [catalog('synthetic-existing').presets[0], { ...created, name: 'Synthetic external update' }] }
      pending.at(-1)!({ ok: true, value: authoritative }); await settle()
      expect(model.getSnapshot().catalog.presets.at(-1).name).toBe('Synthetic external update')
      pending[1]!({ ok: true, value: catalog('stale') }); await settle()
      expect(model.getSnapshot().catalog.presets.at(-1).name).toBe('Synthetic external update')
      const promptListener = vi.fn(), otherListener = vi.fn()
      model.subscribeDetail(created.id, promptListener)
      model.subscribeDetail('synthetic-other', otherListener)
      remote.read.mockClear()
      const catalogReads = remote.catalog.mock.calls.length
      for (let i = 0; i < 3; i++) {
        feed.emit({ kind: 'agentPresetDetails', presetId: created.id, catalogChanged: false })
        await settle()
      }
      expect(remote.read.mock.calls).toEqual([[created.id], [created.id], [created.id]])
      expect(remote.catalog).toHaveBeenCalledTimes(catalogReads)
      expect(promptListener).toHaveBeenCalledTimes(3)
      expect(otherListener).not.toHaveBeenCalled()
      feed.emit({ kind: 'agentPresetDetails', presetId: 'synthetic-unobserved', catalogChanged: true })
      await settle()
      expect(remote.read).toHaveBeenCalledTimes(3)
      expect(remote.catalog).toHaveBeenCalledTimes(catalogReads + 1)
      pending.at(-1)!({ ok: true, value: authoritative }); await settle()
    } finally { cleanup() }
    expect(feed.isStopped()).toBe(true)
  })

  it('preserves a newer catalog while an older Remote refresh is pending', async () => {
    const pending: Array<(result: { ok: boolean; value: Catalog }) => void> = []
    let registration: { id: string; factory: () => { apply: (ctx: unknown) => void } } | undefined
    let cleanup = () => {}
    let catalogModel: {
      getSnapshot: () => { status: string; catalog: Catalog | null }
      subscribe: (listener: () => void) => () => void
      adopt: (value: Catalog) => void
      refresh: () => Promise<Catalog>
    } | undefined
    const remote = {
      catalog: () => new Promise<{ ok: boolean; value: Catalog }>(resolve => pending.push(resolve))
    }
    const changeFeed = presetChanges()
    runInNewContext(source, {
      AbortController,
      window: { __ModuleLoader__: { load: (item: typeof registration) => { registration = item } } }
    })
    expect(registration?.id).toBe('@eleckoi/dsh-client-presets')
    dshClientPlugin(registration!).apply({
      remote: {
        eleckoiAgentPresets: remote,
        eleckoiCharacterConfiguration: { changes: (signal?: AbortSignal) => changeFeed.open(signal) }
      },
      provide: (name: string, value: typeof catalogModel) => {
        expect(name).toBe('eleckoiPresets')
        catalogModel = value
      },
      effect: (run: () => () => void) => { cleanup = run() },
      on: () => () => {}
    })
    if (!catalogModel) throw new Error('Preset catalog was not provided')
    await settle()
    let changes = 0
    catalogModel.subscribe(() => { changes += 1 })
    pending[0]!({ ok: true, value: catalog('first') })
    await settle()
    expect(catalogModel.getSnapshot().catalog?.activePresetIds.roleplay).toBe('first')
    void catalogModel.refresh()
    expect(pending).toHaveLength(2)
    catalogModel.adopt(catalog('saved'))
    pending[1]!({ ok: true, value: catalog('stale') })
    await settle()
    expect(catalogModel.getSnapshot().catalog?.activePresetIds.roleplay).toBe('saved')
    expect(changes).toBe(2)
    cleanup()
    expect(changeFeed.isStopped()).toBe(true)
  })

  it('keeps the latest preset detail after an older read and publishes a save', async () => {
    let registration: { factory: () => { apply: (ctx: unknown) => void } } | undefined
    let resolveFirst: ((value: unknown) => void) | undefined
    const first = new Promise(resolve => { resolveFirst = resolve })
    let reads = 0
    let model: any
    let cleanup = () => {}
    const detail = (name: string) => ({ id: 'preset-1', name, regexRules: [] })
    const remote = {
      catalog: () => Promise.resolve({ ok: true, value: catalog('preset-1') }),
      read: () => {
          reads += 1
          return reads === 1 ? first : Promise.resolve({ ok: true, value: detail('newer') })
      },
      save: vi.fn(async (..._args: unknown[]) => ({ ok: true, value: detail('saved') }))
    }
    const changeFeed = presetChanges()
    runInNewContext(source, {
      AbortController,
      window: { __ModuleLoader__: { load: (item: typeof registration) => { registration = item } } }
    })
    dshClientPlugin(registration!).apply({
      remote: {
        eleckoiAgentPresets: remote,
        eleckoiCharacterConfiguration: { changes: (signal?: AbortSignal) => changeFeed.open(signal) }
      },
      provide: (_name: string, value: unknown) => { model = value },
      effect: (run: () => () => void) => { cleanup = run() },
      on: () => () => {}
    })
    await settle()
    const pending = model.read('preset-1')
    await model.read('preset-1')
    resolveFirst?.({ ok: true, value: detail('older') })
    await pending
    expect(model.getDetailSnapshot('preset-1').preset.name).toBe('newer')
    await model.save(detail('edited'), [])
    expect(remote.save.mock.calls[0]).toStrictEqual([detail('edited'), [], undefined])
    expect(model.getDetailSnapshot('preset-1').preset.name).toBe('saved')
    for (const originalPrompt of ['', '原来的共享提示词']) {
      await model.save(detail('edited'), [], originalPrompt)
      expect(remote.save.mock.lastCall).toStrictEqual([detail('edited'), [], originalPrompt])
    }
    cleanup()
    expect(changeFeed.isStopped()).toBe(true)
  })
})
