import { basename } from 'node:path'
import { z } from 'zod'
import { productFailure, ELECKOI_FAILURE_CODES as codes } from '@eleckoi/dsh-product-api'
import { readSillyTavernCard } from '@eleckoi/dsh-product-data'

const sourceSchema = z.object({
  file_path: z.string().min(1).optional().describe('原始 PNG 或酒馆 JSON 的文件路径，沿会话文件服务解析。'),
  attachment_id: z.string().min(1).optional().describe('本会话用户消息中的准确附件编号。与 file_path 二选一；两者都省略时，使用本会话最新用户消息中唯一的附件。'),
}).strict()
const exportSchema = z.object({ format: z.enum(['png', 'zip']) }).strict()
const skill = 'eleckoi-convert-tavern-card'

export function withCardTransferGuide(toolset) {
  return {
    ...toolset,
    description: `${toolset.description} 可将用户发来的酒馆卡转换为 ElecKoi 角色卡，支持带内嵌数据的原始 PNG 和酒馆 JSON。`,
    guide: [...toolset.guide, `转换酒馆卡加载 skill ${skill}，先用 character.inspect_tavern_card 读取原卡，再按需导入新角色、适配玩法并导出 PNG 或 ZIP。`],
  }
}

export const cardTransferInstructions = `创作工作室可以把用户发来的酒馆角色卡转换为 ElecKoi 角色卡，支持内嵌卡片数据的原始 PNG 和酒馆 JSON。收到“你好”等简单问候或被问“能做什么”时，在简短能力介绍中明确列出这项转换能力及两种输入。实际转卡先加载 skill ${skill}，通过 character 能力组读取原卡、导入新角色和导出。`

function messageAttachments(message) {
  return message.content.filter(block => block.type === 'file' || block.type === 'image')
}

async function readCardSource(ctx, input, exec, signal) {
  const { agent } = exec
  if (input.file_path !== undefined) {
    if (input.attachment_id !== undefined) throw productFailure(codes.inputInvalid, '请只指定文件路径或附件编号之一。', { field: 'file_path' })
    const fs = ctx.get('fs', false), directories = ctx.get('workingDirectory', false)
    if (!fs || !directories) throw productFailure(codes.statePrecondition, '当前会话未启用文件读取。', { what: '会话文件读取' })
    const target = await fs.resolve(input.file_path, { cwd: await directories.ensure(agent, signal), signal })
    const info = await fs.stat(target, signal)
    if (info?.type !== 'file' || !Number.isSafeInteger(info.size) || info.size < 0) {
      throw productFailure(codes.inputInvalid, '请选择原始角色卡文件。', { field: 'file_path' })
    }
    const bytes = await fs.readBytes(target, signal, info.size)
    if ((await fs.stat(target, signal))?.version !== info.version) {
      throw productFailure(codes.conflictStaleRevision, '读取期间源卡文件发生变化。', { what: '源角色卡文件' })
    }
    ctx.emit('fs/observed', target, { kind: 'present', version: info.version }, exec)
    return { bytes, name: basename(target.displayPath.replaceAll('\\', '/')), source: { file_path: fs.processPath(target) } }
  }
  const store = ctx.get('attachments', false)
  if (!store) throw productFailure(codes.statePrecondition, '当前会话未启用附件读取。', { what: '会话附件读取' })
  const messages = agent.session.deriveMessages()
  const isUser = message => message.role === 'user' && message.source.kind === 'user'
  let block
  if (input.attachment_id === undefined) {
    const message = messages.findLast(isUser)
    const files = message ? messageAttachments(message) : []
    if (files.length > 1) {
      const candidates = files.map(({ attachment }) => ({ name: attachment.name, attachment_id: attachment.attachmentId }))
      throw productFailure(codes.inputInvalid, `请指定要转换的附件编号：${JSON.stringify(candidates)}`, { field: 'attachment_id' })
    }
    block = files[0]
  } else {
    for (const message of messages) {
      if (!isUser(message)) continue
      block = messageAttachments(message).find(item => item.attachment.attachmentId === input.attachment_id)
      if (block) break
    }
  }
  if (!block) throw productFailure(codes.lookupNotFound, '当前会话的用户消息中没有对应附件。请提供原始 PNG 或酒馆 JSON。', { what: '用户发来的角色卡附件' })
  const { attachment } = block
  const name = attachment.name ?? '酒馆角色卡'
  const source = { attachment_id: attachment.attachmentId }
  if (block.type === 'image') return { bytes: (await store.readImage(attachment, signal)).data, name, source }
  const chunks = []
  for await (const chunk of store.readFileStream(attachment, signal)) chunks.push(chunk)
  return { bytes: Buffer.concat(chunks), name, source }
}

/** Studio authoring operations over the existing character transfer and DSH file services. */
export function cardTransferCapabilities(ctx) {
  const operation = (name, title, effect, target, schema, execute) => ({
    id: `character.${name}`, toolsetId: 'character', title, effect, target, inputSchema: { ...z.toJSONSchema(schema) },
    execute: (characterId, raw, signal, exec) => execute(characterId, schema.parse(raw), signal, exec),
  })
  return [
    operation('inspect_tavern_card', '读取原始酒馆 PNG 的内嵌卡片数据或酒馆 JSON，包含正则和脚本原文', 'read', 'explicit-scope', sourceSchema,
      async (_characterId, input, signal, exec) => {
        const { bytes, name, source } = await readCardSource(ctx, input, exec, signal)
        const { raw, isImage } = readSillyTavernCard(bytes)
        return { name, source, format: isImage ? 'png' : 'json', card: raw }
      }),
    operation('import_tavern_card', '导入酒馆 PNG 或 JSON 为新角色，返回新角色编号和导入提示', 'write', 'new-character', sourceSchema,
      async (_characterId, input, signal, exec) => {
        const { bytes } = await readCardSource(ctx, input, exec, signal)
        signal.throwIfAborted()
        return ctx.eleckoiProductData.importCharacterCard(bytes, 'sillytavern')
      }),
    operation('export_card', '将已保存的角色卡导出为 ElecKoi PNG 或 ZIP 文件', 'read', 'selected-character', exportSchema,
      async (characterId, { format }, signal) => {
        const store = ctx.get('attachments', false), fs = ctx.get('fs', false)
        if (!store || !fs) throw productFailure(codes.statePrecondition, '当前会话未启用文件交付。', { what: '会话文件交付' })
        const { fileName, mimeType, base64 } = ctx.eleckoiProductData.exportCharacter(characterId, format)
        signal.throwIfAborted()
        const file = await store.saveFile({ name: fileName, data: Buffer.from(base64, 'base64') })
        const file_path = fs.processPathFromHostPath(store.fileHostPath(file))
        if (file_path === undefined) throw productFailure(codes.statePrecondition, '当前文件环境无法访问导出的角色卡。', { what: '导出角色卡文件' })
        return { fileName, mimeType, file_path }
      }),
  ]
}
