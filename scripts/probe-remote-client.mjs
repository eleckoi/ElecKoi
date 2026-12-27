import { Context } from '@deepseek-ai/cordis'
import * as gateway from '@deepseek-ai/dsh-api-gateway/client'
import { installConnection } from '@deepseek-ai/dsh-client-connection/client'
import * as typert from '@deepseek-ai/dsh-typert-registry/client'
import WebSocket from 'ws'

export async function withProbeRemote(ready, cookie, contract, run) {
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
    const unmount = await ctx.remote.$mount(contract)
    try {
      return await run(ctx.remote, origin)
    } finally {
      await unmount()
    }
  } finally {
    await remote.dispose()
    await connection.dispose()
    await registry.dispose()
  }
}
