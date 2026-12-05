import ToolResultPruner from '@deepseek-ai/dsh-compaction-tool-result-pruner'
import { resolveImageAttachmentAccess } from '@deepseek-ai/dsh-llm'
import { ELECKOI_FAILURE_CODES, productFailure } from '@eleckoi/dsh-product-api'
import { RESULT_READERS, resultDomain } from './tool-result-access.mjs'
import { READ_SETTING_FILES } from './setting-library-tools.mjs'
import { dispatchedSettingResult, forgetDispatchedSettingResult, isDeferredSettingResult } from './request-ejs.mjs'

const label = 'Previous tool result'
const parallelWrites = 8

/** Select previous roleplay rounds, using DSH's durable result replacement and pricing. */
export default class RoleplayToolResultPruner extends ToolResultPruner {
  static inject = [...ToolResultPruner.inject, 'spillStore']

  constructor(ctx, config) {
    super(ctx, config)
    const states = new WeakMap()
    ctx.on('agent/pre-step', async ({ agent, turn, step, signal }, next) => {
      if (step === 1 && agent.session.header.origin !== 'subagent') {
        let state = states.get(agent.session)
        if (!state) states.set(agent.session, state = { offset: 0, names: new Map(), pending: new Map() })
        await this.foldPreviousResults(agent, turn, signal, state)
      }
      return next()
    }, { prepend: true })
  }

  // Summary compaction's pressure hook must leave the live turn's results intact.
  pruneSession(session, replacements) {
    return replacements?.size ? super.pruneSession(session, replacements) : { pruned: [], charsRemoved: 0 }
  }

  async foldPreviousResults(agent, turn, signal, state) {
    const { session } = agent
    const trail = session.snapshotEvents(state.offset)
    state.offset += trail.length
    for (const event of trail) {
      if (event.type === 'tool/call') state.names.set(callKey(event.data, event.data.callId), event.data.name)
      if (event.type !== 'tool/result') continue
      const { message } = event.data
      const folded = typeof event.surfaceOp === 'object' && session.eventAt(event.seq - 1)?.type === 'compaction/prune'
        && message.content.length === 1 && message.content[0].type === 'text' && message.content[0].text.startsWith(label)
      if (folded) continue
      const key = callKey(event.data, message.source.callId)
      state.pending.set(event.seq, { event, toolName: state.names.get(key) })
      state.names.delete(key)
    }
    if (!state.pending.size) return

    const surface = new Set(session.surface.nodes)
    const candidates = []
    for (const [seq, candidate] of state.pending) {
      if (!surface.has(seq)) {
        forgetDispatchedSettingResult(session, candidate.event.data.message.id)
        state.pending.delete(seq)
      }
      else if (candidate.event.data.turn < turn) candidates.push(candidate)
    }
    if (!candidates.length) return

    const availableTools = new Set(agent.ctx.tools.schemas(agent).map(tool => tool.name))
    const replacements = new Map()
    for (let start = 0; start < candidates.length; start += parallelWrites) {
      signal.throwIfAborted()
      await Promise.all(candidates.slice(start, start + parallelWrites).map(async ({ event, toolName }) => {
        const { message } = event.data
        const callId = message.source.callId
        const reader = RESULT_READERS[resultDomain(toolName)]
        try {
          const original = session.deriveEventMessage(event)
          const result = toolName === READ_SETTING_FILES && isDeferredSettingResult(original)
            ? dispatchedSettingResult(session, message.id) : original
          // A restored Session can still hold a template that has not been projected by this Host.
          if (!result) return
          const text = result.content.map(block => this.readableBlock(block)).join('')
          const file = await this.ctx.spillStore.saveRetainedText({ owner: { sessionId: session.id },
            source: { kind: 'tool', toolName, callId, label: 'result' }, suggestedName: 'result.txt', content: text })
          const path = { file_path: file.locator }
          const location = availableTools.has(reader) ? `${reader} ${JSON.stringify({ result: path })}` : `read ${JSON.stringify(path)}`
          replacements.set(event.seq, [{ type: 'text', text: `${label} (${message.isError ? 'error' : 'ok'}). ${location}` }])
        } catch (error) {
          if (signal.aborted) return
          this.ctx.logger.warn(`Could not archive roleplay tool result ${event.seq}: ${error?.message ?? String(error)}. Keeping the result in context.`)
        }
      }))
    }
    signal.throwIfAborted()
    for (const { originalSeq } of this.pruneSession(session, replacements).pruned) {
      forgetDispatchedSettingResult(session, state.pending.get(originalSeq).event.data.message.id)
      state.pending.delete(originalSeq)
    }
  }

  readableBlock(block) {
    if (block.type === 'text') return block.text
    if (block.type !== 'image') return `\n${JSON.stringify(block)}\n`
    const attachments = this.ctx.get('attachments'), fs = this.ctx.get('fs')
    const access = attachments && fs && resolveImageAttachmentAccess(attachments, path => fs.processPathFromHostPath(path), block.attachment)
    if (!access) throw productFailure(ELECKOI_FAILURE_CODES.lifecycleNotReady, '工具结果图片没有可读取的附件路径。', { what: '工具结果图片附件' })
    return `\n[Image: read_image ${JSON.stringify({ file_path: access.readonlyPath })}]\n`
  }
}

function callKey({ turn, step }, id) { return JSON.stringify([turn, step, id]) }
