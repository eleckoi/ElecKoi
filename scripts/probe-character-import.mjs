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
      const signal = AbortSignal.timeout(15000)
      const stream = ctx.remote.eleckoiCharacters.prepareImport(
        [{ displayName, size: bytes.length }], source, signal)
      let uploaded = false
      let ended = false
      let preview
      try {
        for await (const frame of stream) {
          if (frame.kind === 'upload') {
            assert(!uploaded && !ended && frame.ticket)
            assert.equal(frame.fileIndex, 0)
            assert.equal(frame.url, '/api/eleckoi/character-import')
            const result = await fetch(new URL(frame.url, origin), {
              method: 'POST', redirect: 'error', body: bytes, signal,
              headers: { cookie, origin, 'sec-fetch-site': 'same-origin',
                'content-type': 'application/octet-stream', 'X-ElecKoi-Upload': frame.ticket },
            })
            assert.equal(result.status, 204)
            uploaded = true
            stream.send(frame.ticket)
          } else if (frame.kind === 'end') {
            assert(uploaded && !ended)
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
