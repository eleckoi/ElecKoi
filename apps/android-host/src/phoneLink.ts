import { createServer } from 'node:net'
import { connect } from 'node:tls'
import { isLanAddress, linkError, LinkLifetime, linkTls } from '@eleckoi/dsh-runtime'

/** Only the Android browser opens this loopback tunnel. DSH's login page
 * redeems the fragment itself and owns the session cookie and WebSocket. */
export class PhoneLink extends LinkLifetime {
  private active = ''

  override close() {
    this.active = ''
    super.close()
  }

  configure(address?: string) {
    return this.run(async () => {
      if (address === '') this.close()
      else if (address !== undefined) {
        const match = /^eleckoi:\/\/([\d.]+):([1-9]\d{0,4})\/\?login=qr#([\w-]{43})\.([\w-]{43})$/.exec(address)
        if (!match || !isLanAddress(match[1]) || Number(match[2]) > 65535)
          throw linkError('Expected an ElecKoi LAN invitation')
        this.close()
        const [, host, port, ticket, key] = match
        const psk = Buffer.from(key, 'base64url')
        const server = createServer(socket => {
          // No X.509 is involved in PSK-only TLS. Authentication fails at the
          // handshake when the scanned key is wrong. Never fall back to plaintext.
          const remote = this.track(connect({
            ...linkTls, host, port: Number(port), rejectUnauthorized: false,
            pskCallback: () => ({ identity: 'eleckoi', psk }),
          }))
          remote.setTimeout(12000, () => remote.destroy())
          remote.once('secureConnect', () => {
            remote.setTimeout(0)
            remote.pipe(socket).pipe(remote)
          })
          remote.on('error', () => socket.destroy()).once('close', () => socket.destroy())
          socket.on('error', () => remote.destroy()).once('close', () => remote.destroy())
        })
        try {
          const local = await this.listen(server, '127.0.0.1')
          this.active = 'http://localhost:' + local + '/'
          return { addresses: [], active: this.active + '?login=qr#' + ticket }
        } catch (error) { this.close(); throw error }
      }
      return { addresses: [], active: this.active }
    })
  }
}
