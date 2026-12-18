import { randomUUID } from 'node:crypto'
import type {} from '@deepseek-ai/dsh-client-connection'
import type { Context } from '@deepseek-ai/cordis'
import { ELECKOI_FAILURE_CODES as codes } from './errorCodes.generated.js'
import { productFailure } from './productFailure.js'
import type { CharacterImportFrame, CharacterImportSelection, CharacterImportSource, CharacterExportFormat, ElecKoiProductDataStore } from './types.js'

async function* uploadBytes(request: Request, signal: AbortSignal) {
  const reader = request.body?.getReader()
  if (!reader) return
  const abort = () => { void reader.cancel(signal.reason) }
  signal.addEventListener('abort', abort, { once: true })
  try {
    for (;;) {
      signal.throwIfAborted()
      const { done, value } = await reader.read()
      if (done) return
      yield value
    }
  } finally {
    signal.removeEventListener('abort', abort)
    reader.releaseLock()
  }
}

const downloadPath = '/api/eleckoi/character-export'
const uploadPath = '/api/eleckoi/character-import'
const invalid = (message: string) => productFailure(codes.inputInvalid, message, { field: '角色卡文件' })

/** Typert owns selection, cancellation and preview. Only file bodies use the
 * official Connection streaming routes, behind its owner authentication. */
export class CharacterFileTransfers {
  private readonly pending = new Map<string, (request: Request) => Promise<void>>()

  constructor(ctx: Context, private readonly data: ElecKoiProductDataStore) {
    ctx.inject(['connection'], scope => {
      scope.connection.fetch.register({
        path: downloadPath, methods: ['GET'], requestBody: 'streaming',
        fetch: async (request: Request) => {
          const params = new URL(request.url).searchParams
          const id = params.get('id'), format = params.get('format')
          if (!id || (format !== 'zip' && format !== 'png')) return new Response(null, { status: 400 })
          const { fileName, mimeType } = data.describeCharacterExport(id, format)
          const output = data.streamCharacterExport(id, format, request.signal)
          // A web stream pulls a single block at a time; a disconnected reader closes the generator.
          const iterator = output[Symbol.asyncIterator]()
          return new Response(new ReadableStream({
            async pull(controller) {
              const block = await iterator.next()
              if (block.done) controller.close()
              else controller.enqueue(block.value)
            },
            async cancel() { await iterator.return?.() }
          }), { headers: {
            'Content-Type': mimeType, 'Cache-Control': 'no-store',
            'Content-Disposition': "attachment; filename*=UTF-8''" + encodeURIComponent(fileName).replace(/'/g, '%27'),
            'X-Content-Type-Options': 'nosniff'
          } })
        }
      })
      scope.connection.fetch.register({
        path: uploadPath, methods: ['POST'], requestBody: 'streaming',
        fetch: async (request: Request) => {
          const ticket = request.headers.get('X-ElecKoi-Upload') ?? ''
          const receive = this.pending.get(ticket)
          if (!receive) return new Response(null, { status: 404 })
          this.pending.delete(ticket)
          await receive(request)
          return new Response(null, { status: 204 })
        }
      })
    })
  }

  describe(id: string, format: CharacterExportFormat) {
    return { ...this.data.describeCharacterExport(id, format), url: downloadPath + '?' + new URLSearchParams({ id, format }) }
  }

  async *prepare(files: CharacterImportSelection[], source: CharacterImportSource, input: AsyncIterable<string>, signal: AbortSignal): AsyncGenerator<CharacterImportFrame> {
    if (!files.length || files.some(file => !file.displayName || !Number.isSafeInteger(file.size) || file.size < 0)) {
      throw invalid('角色卡文件名或字节数无效。')
    }
    const iterator = input[Symbol.asyncIterator]()
    const upload = this.data.startCharacterUpload(source)
    const stop = new AbortController()
    try {
      for (const [fileIndex, file] of files.entries()) {
        signal.throwIfAborted()
        const ticket = randomUUID()
        let received = false
        let active: Promise<void> | undefined
        this.pending.set(ticket, request => {
          const transfer = AbortSignal.any([signal, request.signal, stop.signal])
          active = upload.receive(file.displayName, file.size, uploadBytes(request, transfer), transfer).then(() => { received = true })
          return active
        })
        try {
          yield { kind: 'upload', fileIndex, ticket, url: uploadPath }
          const ack = await iterator.next()
          signal.throwIfAborted()
          if (ack.done || ack.value !== ticket || !received) throw invalid('角色卡上传未完成。')
        } finally {
          this.pending.delete(ticket)
          if (!received) stop.abort()
          await active
        }
      }
      yield { kind: 'end' }
      if (!(await iterator.next()).done) throw invalid('角色卡传输结束后收到额外数据。')
      signal.throwIfAborted()
      const preview = upload.preview()
      try { yield { kind: 'preview', preview } }
      finally { if (signal.aborted) this.data.discardCharacterImports(preview.token) }
    } finally {
      upload.dispose()
      await iterator.return?.()
    }
  }
}
