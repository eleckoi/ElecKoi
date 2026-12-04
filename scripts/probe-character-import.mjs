import assert from 'node:assert/strict'
import { Context } from '@deepseek-ai/cordis'
import * as gateway from '@deepseek-ai/dsh-api-gateway/client'
import { installConnection } from '@deepseek-ai/dsh-client-connection/client'
import * as typert from '@deepseek-ai/dsh-typert-registry/client'
import productRemote from '@eleckoi/dsh-product-api/remote'
import WebSocket from 'ws'

/** Send a synthetic card through the same Typert stream used by the desktop Client. */
export async function prepareCharacterImport(ready, cookie, source, displayName, bytes) {
  const origin = new URL(ready.url).origin
  const ctx = new Context()
  const registry = ctx.plugin(typert)
  const connection = ctx.plugin(scope => installConnection(scope, {
    transport: {
      streamBaseUrl: ready.url,
      createWebSocket: url => new WebSocket(url, {
        origin,
        headers: { cookie, 'sec-fetch-site': 'same-origin' },
      }),
    },
  }))
  const remote = ctx.plugin(gateway)
  try {
    await remote
    const unmount = await ctx.remote.$mount(productRemote)
    try {
      const stream = ctx.remote.eleckoiCharacters.prepareImport(
        [{ displayName, size: bytes.length }], source, AbortSignal.timeout(15000))
      let offset = 0
      let ended = false
      let preview
      try {
        for await (const frame of stream) {
          if (frame.kind === 'read') {
            assert(!ended)
            assert.equal(frame.fileIndex, 0)
            assert.equal(frame.offset, offset)
            assert(frame.length > 0 && offset + frame.length <= bytes.length)
            stream.send(bytes.subarray(offset, offset + frame.length).toString('base64'))
            offset += frame.length
          } else if (frame.kind === 'end') {
            assert(!ended)
            assert.equal(offset, bytes.length)
            stream.end()
            ended = true
          } else {
            assert.equal(frame.kind, 'preview')
            assert(ended && !preview)
            preview = frame.preview
          }
        }
        assert(preview?.token, 'The card upload closed without returning a preview')
        return preview
      } finally {
        stream.dispose()
      }
    } finally {
      await unmount()
    }
  } finally {
    await remote.dispose()
    await connection.dispose()
    await registry.dispose()
  }
}
