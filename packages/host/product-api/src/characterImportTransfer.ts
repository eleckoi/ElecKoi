import type { RemoteUplinkWindow } from '@deepseek-ai/dsh-typert-protocol'
import { ELECKOI_FAILURE_CODES as codes } from './errorCodes.generated.js'
import { productFailure } from './productFailure.js'
import type { CharacterImportFile, CharacterImportFrame, CharacterImportSelection } from './types.js'

const transferChunkBytes = 2 * 1024 * 1024

export async function* receiveCharacterImport(
  files: CharacterImportSelection[],
  input: AsyncIterable<string>,
  signal: AbortSignal,
  window?: RemoteUplinkWindow,
): AsyncGenerator<Exclude<CharacterImportFrame, { kind: 'preview' }>, CharacterImportFile[]> {
  if (!files.length) throw productFailure(codes.statePrecondition, '请至少选择一张角色卡。', { what: '选择至少一张角色卡' })
  for (const file of files) {
    if (!file.displayName || !Number.isSafeInteger(file.size) || file.size < 0) {
      throw productFailure(codes.inputInvalid, '角色卡文件名或字节数无效。', { field: '角色卡文件' })
    }
  }

  // Base64 uses four characters per three bytes, plus two JSON string quotes.
  const chunkBytes = window
    ? Math.min(transferChunkBytes, 3 * Math.floor((window.maxBytes - window.frameOverheadBytes - 2) / 4))
    : transferChunkBytes
  if (chunkBytes < 1 && files.some(file => file.size > 0)) {
    throw productFailure(codes.lifecycleNotReady, '角色卡导入连接无法容纳文件片段。', { what: '角色卡导入连接' })
  }

  const iterator = input[Symbol.asyncIterator]()
  const received: CharacterImportFile[] = []
  try {
    for (const [fileIndex, file] of files.entries()) {
      const chunks: Buffer[] = []
      for (let offset = 0; offset < file.size;) {
        signal.throwIfAborted()
        const length = Math.min(chunkBytes, file.size - offset)
        yield { kind: 'read', fileIndex, offset, length }
        const item = await iterator.next()
        signal.throwIfAborted()
        if (item.done || item.value.length !== 4 * Math.ceil(length / 3)) {
          throw productFailure(codes.inputInvalid, '角色卡片段长度与请求不符。', { field: '角色卡文件内容' })
        }
        const bytes = Buffer.from(item.value, 'base64')
        if (bytes.length !== length || bytes.toString('base64') !== item.value) {
          throw productFailure(codes.inputInvalid, '角色卡片段编码无效。', { field: '角色卡文件内容' })
        }
        chunks.push(bytes)
        offset += bytes.length
      }
      received.push({ displayName: file.displayName, bytes: Buffer.concat(chunks, file.size) })
    }
    yield { kind: 'end' }
    const terminal = await iterator.next()
    signal.throwIfAborted()
    if (!terminal.done) throw productFailure(codes.inputInvalid, '角色卡传输结束后收到额外数据。', { field: '角色卡文件内容' })
    return received
  } finally { await iterator.return?.() }
}
