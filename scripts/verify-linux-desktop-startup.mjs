import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const profile = await mkdtemp(join(tmpdir(), 'eleckoi-linux-install-'))
const child = spawn('/usr/bin/eleckoi', [
  `--user-data-dir=${profile}`,
  '--remote-debugging-port=0',
  '--remote-debugging-address=127.0.0.1'
], {
  env: { ...process.env, XDG_CONFIG_HOME: join(profile, 'config'), ELECTRON_RUN_AS_NODE: undefined },
  stdio: 'inherit'
})
let socket

try {
  await once(child, 'spawn')
  const deadline = Date.now() + 90_000
  const portFile = join(profile, 'DevToolsActivePort')
  let page
  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error(`Installed ElecKoi exited before opening (${child.exitCode ?? child.signalCode}).`)
    }
    try {
      const [port] = (await readFile(portFile, 'utf8')).split(/\r?\n/)
      const response = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(1_000) })
      const targets = await response.json()
      page = targets.find(target => target.type === 'page' && target.url === 'dsh-app://app/')
      if (page) break
    } catch {
      // Chromium may be starting its debugging server or writing the port file.
    }
    await delay(250)
  }
  if (!page) throw new Error('Installed ElecKoi did not open its main page.')

  const signal = AbortSignal.timeout(15_000)
  socket = new WebSocket(page.webSocketDebuggerUrl)
  await once(socket, 'open', { signal })
  const response = once(socket, 'message', { signal })
  socket.send(JSON.stringify({
    id: 1,
    method: 'Runtime.evaluate',
    params: {
      expression: `new Promise(resolve => {
        const check = setInterval(() => {
          if (document.querySelector('.qq-shell')) {
            clearInterval(check)
            resolve(window.dshDesktop.updates.status())
          }
        }, 100)
      })`,
      awaitPromise: true,
      returnByValue: true
    }
  }))
  const [event] = await response
  const status = JSON.parse(event.data).result?.result?.value
  if (!status?.currentVersion || status.message === '当前平台暂不支持自动更新。') {
    throw new Error('Installed ElecKoi did not mount its main client with Debian updates enabled.')
  }
  console.log('Installed ElecKoi started with Debian updates enabled.')
} finally {
  socket?.close()
  if (child.pid && child.exitCode === null && child.signalCode === null) {
    const exited = once(child, 'exit')
    child.kill()
    await Promise.race([exited, delay(5_000, undefined, { ref: false })])
    if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGKILL')
      await exited
    }
  }
  await rm(profile, { recursive: true, force: true })
}
