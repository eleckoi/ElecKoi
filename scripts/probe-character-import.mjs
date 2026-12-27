import assert from 'node:assert/strict'
import productRemote from '@eleckoi/dsh-product-api/remote'
import { withProbeRemote } from './probe-remote-client.mjs'

/** Send a synthetic card through the same Typert stream used by the desktop Client. */
export async function prepareCharacterImport(ready, cookie, source, displayName, bytes) {
  return withProbeRemote(ready, cookie, productRemote, async (remote, origin) => {
    const signal = AbortSignal.timeout(15000)
    const stream = remote.eleckoiCharacters.prepareImport(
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
  })
}
