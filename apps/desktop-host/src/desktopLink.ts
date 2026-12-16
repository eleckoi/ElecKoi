import { networkInterfaces } from 'node:os'
import { randomBytes, constants } from 'node:crypto'
import { createServer } from 'node:https'
import { request, type IncomingMessage, type ServerResponse } from 'node:http'
import type { Duplex } from 'node:stream'
import { isLanAddress, linkError, LinkLifetime, linkTls } from '@eleckoi/dsh-runtime'

export function lanAddresses() {
  return Object.entries(networkInterfaces()).flatMap(([name, items]) =>
    (items ?? []).filter(item => !item.internal && isLanAddress(item.address))
      .map(({ address }) => ({ name, address })))
}

export class DesktopLink extends LinkLifetime {
  url?: string
  private secret?: Buffer
  constructor(private readonly port: number, private readonly trusted: string[]) { super() }

  override close() {
    this.url = undefined
    this.secret = undefined
    super.close()
  }

  // Keep the DSH one-time ticket intact. The second fragment field authenticates
  // the encrypted transport only. Neither credential belongs in an HTTP URL/log.
  decorate(url: string) {
    if (!this.secret || !this.url || new URL(url).origin !== this.url) throw linkError('Sharing is off')
    return url.replace(/^https:/, 'eleckoi:') + '.' + this.secret.toString('base64url')
  }

  configure(address?: string) {
    return this.run(async () => {
      const addresses = lanAddresses().filter(item => this.trusted.includes(item.address))
      if (address === '') this.close()
      else if (address !== undefined && address !== this.url) {
        if (this.url || !addresses.some(item => item.address === address)) throw linkError('Choose a current private network address')
        const secret = randomBytes(32)
        const server = createServer({
          ...linkTls, secureOptions: constants.SSL_OP_NO_TICKET,
          pskCallback: (_socket, identity) => identity === 'eleckoi' ? secret : null,
        }, (req, res) => this.forward(req, res))
        server.on('upgrade', (req, socket, head) => this.forward(req, undefined, socket, head))
        try {
          const port = await this.listen(server, address)
          this.url = 'https://' + address + ':' + port
          this.secret = secret
        } catch (error) { this.close(); throw error }
      }
      return { addresses, active: this.url ?? '' }
    })
  }

  // Preserve DSH admission, cookies, SSE and upgrades. Only translate the
  // Android private browser's exact origin after checking Host and Origin.
  private forward(req: IncomingMessage, res?: ServerResponse, socket?: Duplex, head?: Buffer) {
    const host = req.headers.host
    const path = req.url ?? '/'
    if (!this.url || !host || !/^localhost:[1-9]\d{0,4}$/.test(host)
      || (req.headers.origin !== undefined && req.headers.origin !== 'http://' + host)
      || req.headers['sec-fetch-site'] === 'cross-site' || !/^\/(?![\/\\])/.test(path)
      || new URL(path, this.url).searchParams.has('token')) {
      if (res) res.writeHead(403).end()
      else socket?.destroy()
      return
    }
    const root = new URL(this.url)
    const headers = { ...req.headers, host: root.host }
    if (headers.origin) headers.origin = root.origin
    delete headers.authorization
    delete headers.forwarded
    for (const key of Object.keys(headers)) if (key.startsWith('x-forwarded-')) delete headers[key]
    const remote = headers.cookie?.split(';').map(value => value.trim()).filter(value => value.startsWith('dsh-remote-'))
    if (remote?.length) headers.cookie = remote.join('; ')
    else delete headers.cookie
    const upstream = request({ host: '127.0.0.1', port: this.port, method: req.method, path, headers, agent: false })
    upstream.on('socket', peer => this.track(peer))
    upstream.on('error', () => {
      if (res && !res.headersSent) res.writeHead(502).end()
      else res?.destroy()
      socket?.destroy()
    })
    if (res) {
      res.once('close', () => upstream.destroy())
      upstream.on('response', response => {
        const outgoing = response.headers
        // The browser is isolated on localhost. Do not retain a credential
        // after the app closes or allow the loopback launch cookie through.
        if (outgoing['set-cookie']) outgoing['set-cookie'] = outgoing['set-cookie']
          .filter(cookie => cookie.startsWith('dsh-remote-'))
          .map(cookie => cookie.replace(/;\s*(Expires|Max-Age)=[^;]*/gi, ''))
        res.writeHead(response.statusCode ?? 502, outgoing)
        response.on('error', () => res.destroy()).pipe(res)
      })
    } else if (socket) {
      socket.once('close', () => upstream.destroy())
      socket.on('error', () => socket.destroy())
      upstream.on('response', response => { response.resume(); socket.destroy() })
      upstream.on('upgrade', (response, peer, rest) => {
        const lines = ['HTTP/1.1 101 Switching Protocols']
        for (let index = 0; index < response.rawHeaders.length; index += 2)
          lines.push(response.rawHeaders[index] + ': ' + response.rawHeaders[index + 1])
        socket.write(lines.join('\r\n') + '\r\n\r\n')
        if (rest.length) socket.write(rest)
        if (head?.length) peer.write(head)
        peer.on('error', () => socket.destroy()).once('close', () => socket.destroy())
        socket.once('close', () => peer.destroy())
        peer.pipe(socket).pipe(peer)
      })
    }
    req.pipe(upstream)
  }
}
