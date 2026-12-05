import { ELECKOI_FAILURE_CODES, productFailure } from '@eleckoi/dsh-product-api'
import { awaitTransform, OrderedTransforms } from './ordered-transforms.mjs'

export class SettingSelectionTransforms extends OrderedTransforms {
  #turnLibraries = new WeakMap()

  constructor(ctx) { super(ctx, 'select_context_settings') }

  async select(runtime, library, signal) {
    if (!library?.entries?.length) return library
    let libraries = this.#turnLibraries.get(runtime)
    if (!libraries) this.#turnLibraries.set(runtime, libraries = new WeakMap())
    while (true) {
      signal?.throwIfAborted()
      let selection = libraries.get(library)
      if (!selection) {
        const result = this.active ? this.#resolve(runtime, library, signal).catch(error => {
          libraries.delete(library)
          throw error
        }) : library
        selection = { result, signal }
        libraries.set(library, selection)
      }
      try {
        return await awaitTransform(selection.result, signal)
      } catch (error) {
        signal?.throwIfAborted()
        if (!selection.signal?.aborted) throw error
        // A different Agent may cancel while this one is awaiting the same library.
      }
    }
  }

  async #resolve(runtime, library, signal) {
    const candidates = library.entries.filter(isCandidate)
    if (!candidates.length) return library
    const entries = Object.freeze(candidates.map(({ id, title, content, triggerMode, agentReadStrategy, agentSelectionHint }) =>
      Object.freeze({ id, title, content, triggerMode, agentReadStrategy, agentSelectionHint })))
    const selection = await this.run(entries, {
      conversationId: runtime.conversationId, sessionId: runtime.rootSessionId,
      input: runtime.conversationContext.currentUserInput ?? '', signal
    }, acceptIds)
    if (selection === entries) return library
    const kept = new Set(selection.map(entry => entry.id))
    const candidateIds = new Set(entries.map(entry => entry.id))
    return { ...library, entries: library.entries.filter(entry => !candidateIds.has(entry.id) || kept.has(entry.id)) }
  }
}

function isCandidate(entry) {
  return entry.enabled && entry.kind === 'normal' &&
    (entry.triggerMode === 'agent_tool' || entry.triggerMode === 'always' && !!entry.position)
}

function acceptIds(before, output) {
  const available = new Set(before.map(entry => entry.id))
  if (!Array.isArray(output) || !Array.from(output).every(id => available.delete(id))) {
    throw productFailure(ELECKOI_FAILURE_CODES.inputInvalid, '设定筛选只能返回当前候选中的唯一条目 ID。', { field: 'settingIds' })
  }
  return Object.freeze(before.filter(entry => !available.has(entry.id)))
}

export function selectContextSettings(ctx, runtime, library, signal) {
  return ctx.get?.('eleckoiSettingSelectionTransforms')?.select(runtime, library, signal) ?? library
}
