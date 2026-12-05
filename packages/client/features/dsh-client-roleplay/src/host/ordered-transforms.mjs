import { addAbortListener } from 'node:events'
import { ELECKOI_FAILURE_CODES, productFailure } from '@eleckoi/dsh-product-api'
import { recordRuntimePluginFailure } from './runtime-plugin-failure.mjs'

/** Run independent Host contributions while keeping the last accepted value. */
export class OrderedTransforms {
  #entries = new Map()

  constructor(ctx, operation) {
    this.ctx = ctx
    this.operation = operation
  }

  get active() { return this.#entries.size > 0 }

  register({ id, order = 0, transform }) {
    if (typeof id !== 'string' || !id.trim() || !Number.isFinite(order) || typeof transform !== 'function') {
      throw productFailure(ELECKOI_FAILURE_CODES.inputInvalid, '处理器需要 ID、有效顺序和处理函数。', { field: 'transform' })
    }
    if (this.#entries.has(id)) {
      throw productFailure(ELECKOI_FAILURE_CODES.lookupDuplicate, '处理器 ID 已存在。', { what: id })
    }
    const entry = { id, order, transform }
    this.#entries.set(id, entry)
    return () => {
      if (this.#entries.get(id) === entry) this.#entries.delete(id)
    }
  }

  async run(input, context, accept) {
    Object.freeze(context)
    const { signal } = context
    let current = input
    const entries = [...this.#entries.values()].sort((a, b) => a.order - b.order || (a.id < b.id ? -1 : 1))
    for (const entry of entries) {
      signal?.throwIfAborted()
      if (this.#entries.get(entry.id) !== entry) continue
      try {
        const output = await awaitTransform(entry.transform(current, context), signal)
        signal?.throwIfAborted()
        if (output !== undefined && output !== current && this.#entries.get(entry.id) === entry) {
          current = accept(current, output)
        }
      } catch (error) {
        signal?.throwIfAborted()
        recordRuntimePluginFailure(this.ctx, entry.id, this.operation, error)
      }
    }
    return current
  }
}

export async function awaitTransform(result, signal) {
  if (!signal) return result
  let listener
  try {
    const aborted = new Promise((_, reject) => {
      listener = addAbortListener(signal, () => reject(signal.reason))
    })
    return await Promise.race([result, aborted])
  } finally {
    listener?.[Symbol.dispose]()
  }
}
