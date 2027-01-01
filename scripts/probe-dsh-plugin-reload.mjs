import assert from 'node:assert/strict'
import fs from 'node:fs'
import { Agent, request } from 'node:http'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import { PluginPackages, resolvePluginResource } from '@deepseek-ai/dsh-app-boot'
import WebServer from '@deepseek-ai/dsh-host-webserver'

// Run in a dedicated Electron Node child. Neither the blocked loop nor the fs counter belongs in the UI.
async function checkQueuedRequest() {
  const ctx = new Context()
  const agent = new Agent({ keepAlive: true, maxSockets: 1 })
  const received = []
  try {
    ctx.on('webserver/request', (req, res) => {
      received.push([req.method, req.url])
      res.end('ok')
    })
    await ctx.plugin(WebServer, { host: '127.0.0.1', port: 0 })
    function send(path, method) {
      return new Promise((resolve, reject) => {
        const req = request(ctx.webServer.getOrigin() + path, { agent, method }, res => {
          res.on('error', reject)
          res.on('end', () => resolve({ reused: req.reusedSocket, status: res.statusCode }))
          res.resume()
        })
        req.on('error', reject)
        if (method === 'POST') req.once('finish', () => {
          // The request is on the wire when the Host starts its synchronous plugin scan.
          // Reproduce the observed 6.68s stall, past Node's default 5s idle + 1s buffer.
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 6700)
        })
        req.end()
      })
    }
    await send('/warm', 'GET')
    assert.deepEqual(await send('/queued', 'POST'), { reused: true, status: 200 })
    assert.deepEqual(received, [['GET', '/warm'], ['POST', '/queued']])
  } finally {
    agent.destroy()
    await ctx.fiber.dispose()
  }
}

async function checkBundlePaths() {
  const ctx = new Context()
  const root = fs.mkdtempSync(join(tmpdir(), 'ek-plugin-paths-'))
  const profileDir = join(root, 'profile')
  const base = pathToFileURL(profileDir + sep).href
  const original = fs.realpathSync
  const calls = []
  const resources = ['en.json', 'zh.json', 'icon.svg']
  function makeBundle(name) {
    const dir = join(root, name)
    const plugin = join(dir, 'node_modules', 'probe-plugin')
    fs.mkdirSync(plugin, { recursive: true })
    fs.writeFileSync(join(plugin, 'package.json'), '{"name":"probe-plugin"}')
    for (const file of resources) fs.writeFileSync(join(plugin, file), name)
    return dir
  }
  function table(bundleDir) {
    return { profilesDir: root, profileDir, localPackageNames: [], entries: [], linkedRoots: [],
      bundlePlugins: [{ name: 'probe-plugin', bundleDir }] }
  }
  function check(name) {
    for (const file of resources) {
      const resolved = resolvePluginResource('probe-plugin/' + file, base)
      assert.equal(fs.readFileSync(resolved, 'utf8'), name)
    }
  }
  try {
    fs.mkdirSync(profileDir)
    const a = makeBundle('a')
    const b = makeBundle('b')
    fs.realpathSync = new Proxy(original, {
      apply(fn, self, args) {
        if (args[0] === a || args[0] === b) calls.push(args[0])
        return Reflect.apply(fn, self, args)
      }
    })
    syncBuiltinESMExports()
    await ctx.plugin(PluginPackages, { resolution: table(a) })
    check('a')
    check('a')
    ctx.pluginPackages.replace(table(b))
    check('b')
    assert.deepEqual(calls, [a, b])
  } finally {
    fs.realpathSync = original
    syncBuiltinESMExports()
    await ctx.fiber.dispose()
    fs.rmSync(root, { recursive: true, force: true })
  }
}

await checkQueuedRequest()
await checkBundlePaths()
console.log('Plugin reload kept one queued POST and resolved the bundle importer once per generation.')
