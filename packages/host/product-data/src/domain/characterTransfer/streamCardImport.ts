import { createHash, randomUUID } from 'node:crypto'
import { closeSync, createReadStream, createWriteStream, openSync, readSync, statSync } from 'node:fs'
import { readFile, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { crc32, createInflateRaw } from 'node:zlib'
import { CardFile } from '@product-data/storage/archive/CardFile'
import { zipDirectory } from '@product-data/storage/archive/readZipEntries'
import { isPng, readPngText } from '@product-data/storage/media/PngTextChunkCodec'
import type { CharacterImportSource } from '@shared/contracts/characters/transfer'
import { DesktopError } from '@shared/foundation/DesktopError'
import { ELECKOI_FAILURE_CODES as codes } from '@shared/contracts/errors/codes'
import { bundlePath, isZip, restoreBundle } from './characterBundle'
import { decodeCharacterCard, decodePortableRoot } from './characterCardFormats'
import type { DecodedCharacterCard } from './characterTransferTypes'

function invalid(message: string): never {
  throw new DesktopError(codes.dataShapeInvalid, message, { what: '角色卡资源包' })
}

async function expand(path: string, root: string, signal: AbortSignal) {
  // Only the central directory and entry headers need random access. The media
  // itself streams through inflation, CRC and SHA-256 once, into private files.
  const fd = openSync(path, 'r')
  let entries
  try {
    entries = zipDirectory(statSync(path).size, (offset, length) => {
      const data = Buffer.allocUnsafe(length)
      for (let n = 0; n < length;) {
        const count = readSync(fd, data, n, length - n, offset + n)
        if (!count) invalid('ZIP 目录不完整。')
        n += count
      }
      return data
    })
  } finally { closeSync(fd) }
  const files = new Map<string, CardFile>()
  for (const [name, entry] of entries) {
    signal.throwIfAborted()
    bundlePath(name)
    const target = join(root, randomUUID())
    const hash = createHash('sha256')
    let size = 0, crc = 0
    const input = entry.compressed ? createReadStream(path, {
      start: entry.start, end: entry.start + entry.compressed - 1, highWaterMark: 256 * 1024
    }) : Readable.from([])
    async function* verify(source: AsyncIterable<Buffer>) {
      for await (const block of source) {
        size += block.length
        if (size > entry.size) invalid('ZIP 文件超过声明大小。')
        hash.update(block)
        crc = crc32(block, crc)
        yield block
      }
    }
    const output = createWriteStream(target, { flags: 'wx' })
    if (entry.method === 8) await pipeline(input, createInflateRaw({ chunkSize: 256 * 1024 }), verify, output, { signal })
    else await pipeline(input, verify, output, { signal })
    if (size !== entry.size || crc !== entry.crc) invalid('ZIP 文件长度或校验值无效。')
    files.set(name, new CardFile(target, size, hash.digest('hex')))
  }
  return decodePortableRoot(restoreBundle(files))
}

export async function receiveCard(
  root: string, input: AsyncIterable<Uint8Array>, size: number, source: CharacterImportSource,
  signal: AbortSignal, image: (ranges?: { start: number; end: number }[]) => void,
): Promise<DecodedCharacterCard> {
  const iterator = input[Symbol.asyncIterator]()
  let available: Buffer = Buffer.alloc(0)
  let remaining = size
  async function next(length: number) {
    signal.throwIfAborted()
    while (!available.length) {
      const part = await iterator.next()
      if (part.done) invalid('文件内容不完整。')
      available = Buffer.from(part.value.buffer, part.value.byteOffset, part.value.byteLength)
    }
    const block = available.subarray(0, length)
    available = available.subarray(block.length)
    remaining -= block.length
    return block
  }
  async function header(length: number) {
    if (length > remaining) invalid('PNG 文件头不完整。')
    const bytes = Buffer.allocUnsafe(length)
    for (let at = 0; at < length;) at += (await next(length - at)).copy(bytes, at)
    return bytes
  }
  const path = join(root, randomUUID())
  const cover: Buffer[] = []
  let archive = false
  async function* separate() {
    const signature = await header(Math.min(8, size))
    if (source !== 'eleckoi' || !isPng(signature)) {
      if (isPng(signature)) image()
      archive = source === 'eleckoi' && isZip(signature)
      yield signature
      while (remaining) yield await next(remaining)
    } else {
      // An upload boundary may split even a PNG length or CRC. Strip the ekZa
      // bodies as they arrive; never reassemble the embedded ZIP in memory.
      // Reuse the chunk scan for the preview. Adjacent ekZa chunks form one
      // gap, so a gigabyte card still needs just two File.slice() calls.
      const ranges: { start: number; end: number }[] = []
      let start = 0
      cover.push(signature)
      while (remaining) {
        const head = await header(8)
        let length = head.readUInt32BE()
        if (length > 0x7fffffff || length + 4 > remaining) invalid('PNG 数据块不完整。')
        const type = head.subarray(4)
        const binary = type.equals(Buffer.from('ekZa'))
        if (binary) {
          archive = true
          const end = size - remaining - head.length
          if (end > start) ranges.push({ start, end })
          start = end + head.length + length + 4
        } else cover.push(head)
        let crc = crc32(type)
        while (length) {
          const bytes = await next(length)
          length -= bytes.length
          crc = crc32(bytes, crc)
          if (binary) yield bytes
          else cover.push(Buffer.from(bytes))
        }
        const checksum = await header(4)
        if (checksum.readUInt32BE() !== crc) invalid('PNG 数据块校验失败。')
        if (!binary) cover.push(checksum)
        if (type.toString('latin1') === 'IEND' && remaining) invalid('PNG 结束标记后存在异常数据。')
      }
      if (size > start) ranges.push({ start, end: size })
      image(archive ? ranges : undefined)
    }
    if (available.length || !(await iterator.next()).done) invalid('角色卡文件超过声明大小。')
  }
  try {
    await pipeline(separate(), createWriteStream(path, { flags: 'wx' }), { signal })
    const sourceImage = cover.length ? Buffer.concat(cover) : undefined
    if (!archive) return decodeCharacterCard(sourceImage ?? await readFile(path, { signal }), source)
    if (sourceImage && readPngText(sourceImage).get('eleckoi-bundle') !== '1') invalid('PNG 资源包标记缺失或不受支持。')
    const packageData = await expand(path, root, signal)
    return { packageData, ...(sourceImage ? { sourceImage } : {}), complete: true, summary: 'ElecKoi 完整角色卡', regexRules: packageData.regexRules }
  } finally {
    await iterator.return?.()
    await unlink(path).catch(error => { if (error.code !== 'ENOENT') throw error })
  }
}
