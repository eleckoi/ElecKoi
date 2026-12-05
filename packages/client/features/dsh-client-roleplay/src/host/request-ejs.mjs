import { createHash } from 'node:crypto'
import { freezeMessage } from '@deepseek-ai/dsh-llm'
import { ELECKOI_FAILURE_CODES, productFailure } from '@eleckoi/dsh-product-api'
import { createSettingTemplateRenderer, READ_SETTING_FILES } from './setting-library-tools.mjs'
import { awaitTransform } from './ordered-transforms.mjs'
import { renderRequestEjs, requestEjsBlocks } from './regex-ejs.mjs'
import { recordRuntimePluginFailure } from './runtime-plugin-failure.mjs'

const retainedToolResults = new WeakMap()
const dispatchedSettingResults = new WeakMap()
const pendingTemplateIds = new WeakMap()

export function isDeferredSettingResult(message) { return Boolean(deferredTemplateIds(message)) }

export function rememberDispatchedSettingResults(session, nativeMessages, messages) {
  const deferred = settingToolResults(nativeMessages)
  if (!deferred.size) return
  let results = dispatchedSettingResults.get(session)
  if (!results) dispatchedSettingResults.set(session, results = new Map())
  for (const message of messages) {
    if (message.role === 'tool' && deferred.has(message.id)) results.set(message.id, message)
  }
}

export function dispatchedSettingResult(session, messageId) { return dispatchedSettingResults.get(session)?.get(messageId) }
export function forgetDispatchedSettingResult(session, messageId) { dispatchedSettingResults.get(session)?.delete(messageId) }

export async function renderModelRequestEjs(messages, nativeMessages, options) {
  const { conversationId, host, readVariables, readLibrary, readPreparedTemplates, history, settingMessages, session, signal, assembledMessages } = options
  const originalSettings = settingToolResults(nativeMessages)
  const settings = new Map()
  for (const message of messages) {
    const path = settingMessages.get(message.id)
    const original = originalSettings.get(message.id)
    if (path || original && original.message.toolCallId === message.toolCallId) {
      settings.set(message.id, { path, original })
    }
  }
  const regexBlocks = requestEjsBlocks(messages.filter(message => !settings.has(message.id)), nativeMessages, assembledMessages)
  if (!settings.size && !regexBlocks.size) return messages
  const hasSettingTemplates = [...settings.values()].some(setting => setting.path || setting.original?.templateIds.size)
  const variables = hasSettingTemplates || regexBlocks.size ? requestTemplateVariables(readVariables()) : null
  const projected = await renderRequestEjs(messages, { conversationId, variables, host }, signal, regexBlocks)
  if (!settings.size) return projected

  const [library, preparedTemplates] = hasSettingTemplates ? await Promise.all([readLibrary(), readPreparedTemplates()]) : []
  const renderTemplate = hasSettingTemplates ? createSettingTemplateRenderer(library, history, variables, preparedTemplates) : undefined
  const render = (id, path, text) => awaitTransform(renderTemplate(id, path, text), signal)
  return (await Promise.all(projected.map(async message => {
    const setting = settings.get(message.id)
    if (!setting) return message
    signal?.throwIfAborted()
    if (setting.original) return renderToolResult(message, setting.original, render, host, session, signal)
    const content = await Promise.all(message.content.map(async block => {
      if (block.type !== 'text') return block
      try {
        const output = await render(setting.path.id, setting.path.title, block.text)
        return output.content.trim() ? { ...block, text: output.content } : null
      } catch (error) {
        signal?.throwIfAborted()
        recordRuntimePluginFailure(host, 'eleckoi-request-ejs', 'render_placed_setting', error)
        return null
      }
    }))
    const blocks = content.filter(Boolean)
    if (!blocks.length) return null
    const source = message.source.sections?.length === 1
      ? { ...message.source, sections: [{ ...message.source.sections[0], text: blocks.filter(block => block.type === 'text').map(block => block.text).join('\n') }] }
      : message.source
    return freezeMessage({ ...message, content: blocks, source })
  }))).filter(Boolean)
}

function requestTemplateVariables(snapshot) {
  const variables = snapshot.enabled ? snapshot.state : null
  if (variables !== null && (!variables || typeof variables !== 'object' || Array.isArray(variables))) {
    throw productFailure(ELECKOI_FAILURE_CODES.dataShapeInvalid, '实际模型请求变量快照无效。', { what: '实际模型请求的变量快照' })
  }
  return variables
}

function settingToolResults(messages) {
  const calls = new Set()
  const results = new Map()
  for (const message of messages) {
    if (message.role === 'assistant') {
      for (const block of message.content) {
        if (block.type === 'tool-call' && block.name === READ_SETTING_FILES) calls.add(block.id)
      }
    } else if (message.role === 'tool' && calls.delete(message.toolCallId)) {
      const templateIds = deferredTemplateIds(message)
      if (templateIds) results.set(message.id, { message, templateIds })
    }
  }
  return results
}

function deferredTemplateIds(message) {
  const block = message.content[0]
  if (block?.type !== 'text' || !block.text.includes('"setting_template_id"')) return undefined
  if (pendingTemplateIds.has(message)) return pendingTemplateIds.get(message)
  const files = settingFiles(block)?.files.filter(file => file && Object.hasOwn(file, 'setting_template_id')) ?? []
  // Null identifies a prepared body that still needs model-facing result retention after scripts.
  const result = files.length ? new Map(files.filter(file => typeof file.setting_template_id === 'string')
    .map(file => [file.path, file.setting_template_id])) : undefined
  pendingTemplateIds.set(message, result)
  return result
}

async function renderToolResult(message, original, render, host, session, signal) {
  const blocks = await Promise.all(message.content.map(async block => {
    const value = settingFiles(block)
    if (!value) return block
    const files = await Promise.all(value.files.map(async file => {
      if (!file || typeof file !== 'object') return file
      const { setting_template_id, ...publicFile } = file
      const id = original.templateIds.get(file.path)
      if (!id || typeof file.content !== 'string') return publicFile
      try {
        const result = await render(id, file.path, file.content)
        return { ...publicFile, content: result.content,
          resolved_references: result.references.map(reference => ({ title: reference.title })) }
      } catch (error) {
        signal?.throwIfAborted()
        recordRuntimePluginFailure(host, 'eleckoi-request-ejs', 'render_setting_tool_result', error)
        const { content: _content, ...entry } = publicFile
        return { ...entry, content_delivery: 'error', error: { code: 'ejs_render_failed', message: error?.message ?? String(error) } }
      }
    }))
    const errors = files.filter(file => file?.content_delivery === 'error')
    const { errors: _errors, ...result } = value
    return { ...block, text: JSON.stringify({ ...result, status: errors.length ? 'partial' : value.status, files,
      ...(errors.length ? { errors } : {}) }, null, 2) }
  }))
  signal?.throwIfAborted()
  const policy = host.get?.('spillPolicy')
  if (!policy) return freezeMessage({ ...message, content: blocks })
  const key = createHash('sha256').update(JSON.stringify(blocks)).digest('hex')
  let retained = retainedToolResults.get(original.message)
  if (retained?.session !== session || retained.key !== key) {
    const content = policy.project({ session }, blocks, READ_SETTING_FILES, message.toolCallId)
    retained = { session, key, content }
    retainedToolResults.set(original.message, retained)
  }
  const content = await retained.content
  signal?.throwIfAborted()
  return freezeMessage({ ...message, content: content ?? blocks })
}

function settingFiles(block) {
  if (block?.type !== 'text') return undefined
  let value
  try { value = JSON.parse(block.text) } catch { return undefined }
  return Array.isArray(value?.files) ? value : undefined
}
