import { randomBytes } from 'node:crypto'
import { isIPv4, type Server, type Socket } from 'node:net'
import { ELECKOI_FAILURE_CODES, productFailure } from '@eleckoi/dsh-product-api'

// Both peers are Node. Only this PSK suite is allowed, with forward secrecy.
// The application login and device session remain entirely DSH-owned.
export const linkTls = {
  minVersion: 'TLSv1.2', maxVersion: 'TLSv1.2', ciphers: 'ECDHE-PSK-CHACHA20-POLY1305',
} as const

export function isLanAddress(ip: string): boolean {
  if (!isIPv4(ip)) return false
  const [a, b] = ip.split('.').map(Number)
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
}

export function linkError(reason: string) {
  return productFailure(ELECKOI_FAILURE_CODES.statePrecondition, reason, { what: '局域网连接' })
}

/** Session-only socket lifetime. Also dispose upgraded WebSockets and unfinished TLS handshakes. */
export class LinkLifetime {
  readonly key = randomBytes(32).toString('base64url')
  private server?: Server
  private readonly sockets = new Set<Socket>()
  private pending: Promise<unknown> = Promise.resolve()
  private disposed = false

  run<T>(operation: () => Promise<T>): Promise<T> {
    const next = this.pending.then(() => {
      if (this.disposed) throw linkError('Host stopped')
      return operation()
    })
    this.pending = next.then(() => undefined, () => undefined)
    return next
  }

  listen(server: Server, host: string): Promise<number> {
    this.server = server
    server.on('connection', socket => this.track(socket))
    return new Promise((resolve, reject) => {
      const failed = () => reject(linkError('Could not bind selected interface'))
      server.once('error', failed)
      server.listen(0, host, () => {
        server.off('error', failed)
        server.on('error', () => this.close())
        const address = server.address()
        if (!address || typeof address === 'string') return failed()
        resolve(address.port)
      })
    })
  }

  track(socket: Socket) {
    this.sockets.add(socket)
    socket.once('close', () => this.sockets.delete(socket))
    return socket
  }

  close() {
    this.server?.close()
    this.server = undefined
    for (const socket of this.sockets) socket.destroy()
    this.sockets.clear()
  }

  async dispose() {
    this.disposed = true
    await this.pending
    this.close()
  }
}
