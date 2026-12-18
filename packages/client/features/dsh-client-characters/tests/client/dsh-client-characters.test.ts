import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { describe, expect, it, vi } from 'vitest'
import { dshClientPlugin } from '../../../../../../tests/helpers/dshClientPlugin'

const source = readFileSync(new URL('../../src/client.js', import.meta.url), 'utf8')
const settle = () => new Promise<void>(resolve => setImmediate(resolve))

interface Collection {
  active_character_id: string
  groups: string[]
  items: Array<{ id: string }>
}

const collection = (id: string): Collection => ({ active_character_id: id, groups: [], items: [{ id }] })

function recordChanges() {
  const queue: Array<{ kind: 'snapshot' } | { kind: 'records'; domain: 'characters' }> = [{ kind: 'snapshot' }]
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
            if (queue.length) yield queue.shift()!
            else await new Promise<void>(resolve => { wake = resolve })
          }
        } finally {
          signal?.removeEventListener('abort', stop)
          stop()
        }
      })()
    },
    emit() { queue.push({ kind: 'records', domain: 'characters' }); wake?.(); wake = undefined },
    isStopped: () => stopped
  }
}

describe('DSH ElecKoi character client model', () => {
  function exportCatalog(saveCharacterFile?: ReturnType<typeof vi.fn>) {
    let registration: any, catalog: any
    const remoteExport = vi.fn(), remotePrepare = vi.fn(), fetch = vi.fn()
    const anchor = { href: '', download: '', style: {}, click: vi.fn(), remove: vi.fn() }
    runInNewContext(source, {
      window: { ElecKoiPlatform: { saveCharacterFile }, __ModuleLoader__: { load: (item: any) => { registration = item } } },
      document: { body: { append: vi.fn() }, createElement: () => anchor }, fetch,
    })
    dshClientPlugin(registration).apply({
      remote: { eleckoiCharacters: { export: remoteExport, prepareImport: remotePrepare } },
      provide: (_name: string, value: any) => { catalog = value },
      effect: () => {},
    })
    return { catalog, remoteExport, remotePrepare, fetch, anchor }
  }

  it('posts each original File without reading it into JS and acknowledges only completed uploads', async () => {
    const test = exportCatalog()
    const files = [new File(['a'], 'a.png'), new File(['bc'], 'b.zip')]
    const signal = new AbortController().signal
    const preview = { token: 'preview', items: [{}, {}] }
    const url = '/api/eleckoi/character-import'
    const stream = {
      send: vi.fn(), end: vi.fn(), dispose: vi.fn(),
      async *[Symbol.asyncIterator]() {
        for (const [fileIndex, file] of files.entries()) {
          yield { kind: 'upload', fileIndex, ticket: file.name, url }
          expect(stream.send).toHaveBeenLastCalledWith(file.name)
        }
        yield { kind: 'end' }
        expect(stream.end).toHaveBeenCalledOnce()
        yield { kind: 'preview', preview }
      },
    }
    test.remotePrepare.mockReturnValue(stream)
    test.fetch.mockResolvedValue({ status: 204 })
    expect(await test.catalog.prepareImport('eleckoi', files, signal)).toBe(preview)
    expect(stream.dispose).toHaveBeenCalledOnce()
    expect(test.fetch).toHaveBeenCalledTimes(2)
    files.forEach((file, index) => {
      const [path, options] = test.fetch.mock.calls[index]!
      expect(path).toBe(url)
      expect(options.body).toBe(file)
      expect(options.signal).toBe(signal)
      expect(options.headers['X-ElecKoi-Upload']).toBe(file.name)
    })
  })

  it('cancels an in-flight upload without acknowledging it', async () => {
    const test = exportCatalog(), stop = new AbortController()
    const stream = {
      send: vi.fn(), dispose: vi.fn(),
      async *[Symbol.asyncIterator]() { yield { kind: 'upload', fileIndex: 0, ticket: 'a', url: '/api/eleckoi/character-import' } },
    }
    test.remotePrepare.mockReturnValue(stream)
    test.fetch.mockImplementation(async () => { stop.abort(); return { status: 204 } })
    await expect(test.catalog.prepareImport('eleckoi', [new File(['a'], 'a.png')], stop.signal)).rejects.toMatchObject({ name: 'AbortError' })
    expect(stream.send).not.toHaveBeenCalled()
    expect(stream.dispose).toHaveBeenCalledOnce()
  })

  const exported = (id: string, format: string) => ({ ok: true, value: {
    fileName: id + '.' + format, mimeType: format === 'png' ? 'image/png' : 'application/zip',
    url: '/api/eleckoi/character-export?id=' + id + '&format=' + format
  } })

  it.each(['png', 'zip'])('downloads a %s directly from the authenticated Host', async format => {
    const test = exportCatalog()
    const file = exported('a', format)
    test.remoteExport.mockResolvedValue(file)
    const result = await test.catalog.exportCharacters(['a', 'a'], format)
    expect(test.remoteExport).toHaveBeenCalledExactlyOnceWith('a', format)
    expect(test.anchor).toMatchObject({ href: file.value.url, download: file.value.fileName })
    expect(test.anchor.click).toHaveBeenCalledOnce()
    expect(test.anchor.remove).toHaveBeenCalledOnce()
    expect(result).toMatchObject({ canceled: false, written: [{ characterId: 'a', fileName: file.value.fileName }], failures: [] })
  })

  it('waits for native saving and stops on cancellation without downloading another card', async () => {
    const pending = Promise.withResolvers()
    const save = vi.fn().mockReturnValueOnce(pending.promise).mockResolvedValue({ cancelled: true })
    const test = exportCatalog(save)
    test.remoteExport.mockImplementation(exported)
    const result = test.catalog.exportCharacters(['a', 'b', 'c'], 'png')
    await settle()
    expect(test.remoteExport).toHaveBeenCalledOnce()
    expect(save).toHaveBeenCalledExactlyOnceWith('a.png', exported('a', 'png').value.url, 'image/png')
    pending.resolve({ cancelled: false })
    expect(await result).toMatchObject({ canceled: true, written: [{ characterId: 'a' }], failures: [] })
    expect(test.remoteExport).toHaveBeenCalledTimes(2)
  })

  it('reports remote and native write failures while still exporting other selected cards', async () => {
    const save = vi.fn().mockRejectedValueOnce(new Error('Synthetic write failure')).mockResolvedValue({ cancelled: false })
    const test = exportCatalog(save)
    test.remoteExport.mockRejectedValueOnce(new Error('Synthetic export failure')).mockImplementation(exported)
    const result = await test.catalog.exportCharacters(['a', 'b', 'c'], 'zip')
    expect(result.written).toEqual([{ characterId: 'c', fileName: 'c.zip' }])
    expect(result.failures).toEqual([{ characterId: 'a', message: 'Synthetic export failure' }, { characterId: 'b', message: 'Synthetic write failure' }])
  })

  it('uses the generated Character Remote and keeps a mutation ahead of an older read', async () => {
    const pending: Array<(result: { ok: true; value: Collection }) => void> = []
    let registration: { id: string; factory: () => { apply: (ctx: unknown) => void } } | undefined
    let cleanup = () => {}
    let catalog: {
      getSnapshot: () => { status: string; collection: Collection }
      subscribe: (listener: () => void) => () => void
      refresh: () => Promise<Collection>
      select: (id: string) => Promise<Collection>
      duplicate: (id: string) => Promise<{ characterId: string; collection: Collection }>
    } | undefined
    const remote = {
      eleckoiCharacters: {
        changes: (signal?: AbortSignal) => changeFeed.open(signal),
        list: vi.fn(() => new Promise<{ ok: true; value: Collection }>(resolve => pending.push(resolve))),
        select: vi.fn(async (id: string) => ({ ok: true as const, value: collection(id) })),
        duplicate: vi.fn(async (_id: string) => ({ ok: true as const, value: { characterId: 'copied', collection: collection('copied') } })),
      }
    }
    const changeFeed = recordChanges()
    runInNewContext(source, {
      AbortController,
      window: { __ModuleLoader__: { load: (item: typeof registration) => { registration = item } } },
      document: {}, URL, Blob, Uint8Array, atob, setTimeout
    })
    expect(registration?.id).toBe('@eleckoi/dsh-client-characters')
    dshClientPlugin(registration!).apply({
      remote,
      provide: (name: string, value: typeof catalog) => {
        expect(name).toBe('eleckoiCharacters')
        catalog = value
      },
      effect: (run: () => () => void) => { cleanup = run() },
      on: () => () => {},
      slots: { inject: () => {}, register: () => () => {} }
    })
    if (!catalog) throw new Error('Character catalog was not provided')
    let notifications = 0
    catalog.subscribe(() => { notifications += 1 })
    await settle()
    expect(remote.eleckoiCharacters.list).toHaveBeenCalledTimes(2)

    await catalog.select('saved')
    pending[0]!({ ok: true, value: collection('stale') })
    pending[1]!({ ok: true, value: collection('stale') })
    await settle()

    expect(remote.eleckoiCharacters.select).toHaveBeenCalledWith('saved')
    expect(catalog.getSnapshot().collection.active_character_id).toBe('saved')
    expect(notifications).toBe(1)
    expect((await catalog.duplicate('saved')).characterId).toBe('copied')
    expect(remote.eleckoiCharacters.duplicate).toHaveBeenCalledWith('saved')
    expect(catalog.getSnapshot().collection.active_character_id).toBe('copied')
    remote.eleckoiCharacters.duplicate.mockRejectedValueOnce(new Error('Synthetic duplication failure'))
    await expect(catalog.duplicate('saved')).rejects.toThrow('Synthetic duplication failure')
    expect(catalog.getSnapshot().collection.active_character_id).toBe('copied')
    cleanup()
    await expect(catalog.duplicate('saved')).rejects.toMatchObject({ code: 'eleckoi/lifecycle/disposed' })
    expect(changeFeed.isStopped()).toBe(true)
  })
})
