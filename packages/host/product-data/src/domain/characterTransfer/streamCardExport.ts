import { createReadStream } from 'node:fs'
import { createHash } from 'node:crypto'
import { crc32 } from 'node:zlib'
import { Zip, ZipDeflate } from 'fflate'
import { CardFile } from '@product-data/storage/archive/CardFile'
import { DesktopError } from '@shared/foundation/DesktopError'
import { ELECKOI_FAILURE_CODES as codes } from '@shared/contracts/errors/codes'
import { bundlePath } from './characterBundle'
import { portableRoot } from './characterCardFormats'
import type { PortableCharacterPackage } from './characterTransferTypes'

type Binary = CardFile | Uint8Array
type Json = Record<string, unknown>
function invalid(message: string): never {
  throw new DesktopError(codes.dataShapeInvalid, message, { what: '角色卡资源包' })
}

/** Build the same v1 directory, without cloning binary files into the JSON document. */
function filesForCard(card: PortableCharacterPackage) {
  const root = portableRoot(card, true)
  const files = new Map<string, Binary>()
  function add(name: string, data: unknown) {
    if (files.has(name) || !(data instanceof CardFile || data instanceof Uint8Array)) invalid('角色卡资源重复或内容无效。')
    files.set(name, data)
    return { file: name }
  }
  root.assets = (root.assets as Json[]).map((item, i) => ({ ...item, data: add('portraits/' + i, item.data) }))
  root.library_assets = card.libraryAssets?.map((item, i) => ({ ...item, data: add('assets/' + i, item.data) }))
  if (card.frontends) root.frontends = {
    ...card.frontends,
    projects: card.frontends.projects.map((project, i) => ({
      ...project, files: project.files.map(file => ({
        ...file, content: add(bundlePath('frontends/' + i + '/' + file.path), file.content)
      }))
    }))
  }
  files.set('character.json', Buffer.from(JSON.stringify(root)))
  return files
}

async function* blocks(data: Binary, signal: AbortSignal) {
  const block = 256 * 1024
  if (data instanceof CardFile) {
    yield* createReadStream(data.path, { highWaterMark: block, signal })
  } else {
    for (let offset = 0; offset < data.length; offset += block) yield data.subarray(offset, offset + block)
  }
}

export async function* streamBundle(card: PortableCharacterPackage, signal: AbortSignal): AsyncGenerator<Uint8Array> {
  const files = filesForCard(card)
  const manifest = { format: 'eleckoi.character-bundle', version: 1, files: [] as { path: string; size: number; sha256: string }[] }
  const pending: Uint8Array[] = []
  let complete = false
  const zip = new Zip((error, bytes, final) => {
    if (error) throw error
    pending.push(bytes)
    complete = final
  })
  // ZipDeflate runs synchronously. Drain every push before reading from disk again:
  // a slow download must not queue the rest of the asset in the WebView or Host.
  try {
    for (const [name, data] of files) {
      signal.throwIfAborted()
      const file = new ZipDeflate(name, { level: 0 })
      zip.add(file)
      let size = 0
      const hash = createHash('sha256')
      for await (const chunk of blocks(data, signal)) {
        signal.throwIfAborted()
        size += chunk.length
        hash.update(chunk)
        file.push(chunk)
        yield* pending.splice(0)
      }
      const sha256 = hash.digest('hex')
      if (data instanceof CardFile && (size !== data.size || (data.hash && data.hash !== sha256))) invalid('导出期间资源文件发生变化或已损坏。')
      file.push(new Uint8Array(), true)
      yield* pending.splice(0)
      manifest.files.push({ path: name, size, sha256 })
    }
    const last = new ZipDeflate('manifest.json', { level: 0 })
    zip.add(last)
    last.push(Buffer.from(JSON.stringify(manifest)), true)
    zip.end()
    if (!complete) invalid('资源包没有完成写入。')
    yield* pending
  } finally { if (!complete) zip.terminate() }
}

/** Keep the established 16 MiB ekZa layout. Only one PNG chunk is buffered. */
export async function* streamPng(cover: Uint8Array, archive: AsyncIterable<Uint8Array>) {
  yield cover.subarray(0, -12)
  const capacity = 16 * 1024 * 1024
  let chunk = Buffer.allocUnsafe(capacity + 12), length = 0
  function finish() {
    chunk.writeUInt32BE(length)
    chunk.write('ekZa', 4, 'ascii')
    chunk.writeUInt32BE(crc32(chunk.subarray(4, 8 + length)), 8 + length)
    return chunk.subarray(0, 12 + length)
  }
  for await (const bytes of archive) {
    for (let offset = 0; offset < bytes.length;) {
      const n = Math.min(capacity - length, bytes.length - offset)
      chunk.set(bytes.subarray(offset, offset + n), 8 + length)
      offset += n
      length += n
      if (length === capacity) {
        yield finish()
        chunk = Buffer.allocUnsafe(capacity + 12)
        length = 0
      }
    }
  }
  if (length) yield finish()
  yield cover.subarray(-12)
}
