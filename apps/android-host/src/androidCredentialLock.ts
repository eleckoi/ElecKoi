import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { lstatSync, unlinkSync } from 'node:fs'
import { createServer, type Server } from 'node:net'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'

// RETIRE WHEN: DSH can recover pre-existing empty .credentials.yaml.lock files
// after an interrupted exclusive create, while protecting concurrent writers.
// Remove this pre-plugin startup guard, its nodePluginHost call and the
// android-credential-lock tests and probe-host cold restart fixture together.
export async function claimAndroidHome(homeRoot: string): Promise<Server> {
  // A second Host must never inspect a lock while the first is writing its PID.
  // The kernel releases this name even on SIGKILL. No filesystem marker or TCP port.
  const id = createHash('sha256').update(homeRoot).digest('hex')
  const name = process.platform === 'win32'
    ? '\\\\.\\pipe\\eleckoi-android-' + id
    : '\0eleckoi-android-' + process.getuid!() + '-' + id
  const owner = createServer(socket => socket.destroy())
  owner.listen(name)
  await once(owner, 'listening')
  owner.unref()
  try {
    await recoverEmptyCredentialLock(homeRoot)
    return owner
  } catch (error) {
    owner.close()
    throw error
  }
}

async function recoverEmptyCredentialLock(homeRoot: string): Promise<void> {
  const path = join(homeRoot, '.credentials.yaml.lock')
  const inspect = () => lstatSync(path, { bigint: true, throwIfNoEntry: false })
  const before = inspect()
  // Only an empty, ordinary, unshared file needs a second look. Leave every
  // PID record (including dead holders) to DSH's own takeover protocol.
  if (!before?.isFile() || before.size !== 0n || before.nlink !== 1n) return
  await wait(200)
  const after = inspect()
  if (!after?.isFile() || after.size !== 0n || after.nlink !== 1n ||
    after.dev !== before.dev || after.ino !== before.ino || after.ctimeNs !== before.ctimeNs) return
  unlinkSync(path)
  console.warn('Recovered incomplete Android credential lock (empty file)')
}
