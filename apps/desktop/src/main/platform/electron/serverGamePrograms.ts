import { spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join, win32 } from 'node:path'
import koffi from 'koffi'
import { ELECKOI_FAILURE_CODES } from '@shared/contracts/errors/codes'
import { DesktopError } from '@shared/foundation/DesktopError'

export function serverGameOrigin(address: string): string | undefined {
  const url = URL.parse(address)
  if (!url || url.username || url.password) return
  if (url.protocol === 'https:' || (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))) {
    return url.origin
  }
}

export function validGameExecutableName(name: unknown): name is string {
  return typeof name === 'string' && /^[^\\/:*?"<>|\u0000-\u001f]+\.exe$/iu.test(name) && name === name.trim()
}

function localExecutablePath(path: string): boolean {
  return /^[a-z]:[\\/]/i.test(path) && validGameExecutableName(win32.basename(path))
    && !path.slice(2).includes(':')
}

async function configuredExecutable(path: string): Promise<string> {
  if (localExecutablePath(path)) {
    try {
      const canonical = await realpath(path)
      if (localExecutablePath(canonical) && (await stat(canonical)).isFile()) return canonical
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT' && (error as NodeJS.ErrnoException).code !== 'ENOTDIR') throw error
    }
  }
  throw new DesktopError(ELECKOI_FAILURE_CODES.inputInvalid, '找不到本机游戏程序，请重新选择游戏的 .exe 文件。', { field: 'executable' })
}

export async function detectServerGame(origin: string): Promise<string | undefined> {
  if (serverGameOrigin(origin) !== origin) return
  const manifest = await fetch(new URL('/.well-known/dsh-multiplayer.json', origin), {
    cache: 'no-store', credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(5000)
  })
  if (!manifest.ok || !manifest.headers.get('content-type')?.includes('application/json')) {
    await manifest.body?.cancel()
    return
  }
  const data = await manifest.json()
  const executable = data?.version === 1 ? data.nativeGame?.executable : undefined
  if (!validGameExecutableName(executable)) return

  const read = koffi.load('advapi32.dll')
    .func('long __stdcall RegGetValueW(uintptr_t, str16, str16, uint32_t, void *, void *, _Inout_ uint32_t *)')
  const subkey = 'Software\\Microsoft\\Windows\\CurrentVersion\\App Paths\\' + executable
  const pointerSize = process.arch === 'ia32' ? 32 : 64
  for (const hive of [-2147483647n, -2147483646n]) { // HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE
    const key = BigInt.asUintN(pointerSize, hive)
    for (const view of pointerSize === 32 ? [0] : [0x10000, 0x20000]) {
      const flags = view | 0x6 // REG_SZ and expanded REG_EXPAND_SZ
      const length = [0]
      const status = read(key, subkey, null, flags, null, null, length)
      if (status === 2 || status === 3) continue
      if (status !== 0) throw registryFailure(status)
      const bytes = length[0]
      if (!bytes) continue
      const buffer = Buffer.alloc(bytes)
      const readStatus = read(key, subkey, null, flags, null, buffer, length)
      if (readStatus === 2 || readStatus === 3) continue
      if (readStatus !== 0) throw registryFailure(readStatus)
      const value = buffer.toString('utf16le', 0, length[0]).split('\0', 1)[0]?.trim().replace(/^"(.*)"$/, '$1')
      if (!value || !localExecutablePath(value) || win32.basename(value).toLowerCase() !== executable.toLowerCase()) continue
      try {
        const canonical = await configuredExecutable(value)
        if (win32.basename(canonical).toLowerCase() === executable.toLowerCase()) return canonical
      } catch (error) {
        if (!(error instanceof DesktopError) || error.code !== ELECKOI_FAILURE_CODES.inputInvalid) throw error
      }
    }
  }
}

function registryFailure(status: number): DesktopError {
  return new DesktopError(ELECKOI_FAILURE_CODES.ioFailed, `读取 Windows 游戏登记失败（${status}）。`, { operation: 'detect server game' })
}

/** Native launch settings belong to the desktop profile, keyed by the server's origin. */
export class ServerGamePrograms {
  private readonly running = new Set<string>()

  constructor(private readonly directory: string, private readonly reportError: (error: unknown) => void) {}

  private configPath(origin: string): string {
    return join(this.directory, 'server-game-programs', createHash('sha256').update(origin).digest('hex') + '.json')
  }

  async read(origin: string): Promise<string | undefined> {
    let raw: string
    try {
      raw = await readFile(this.configPath(origin), 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
      throw error
    }
    const config = JSON.parse(raw)
    if (config?.origin !== origin || typeof config.executable !== 'string' || !localExecutablePath(config.executable)) {
      throw new DesktopError(ELECKOI_FAILURE_CODES.ioFailed, '本机游戏配置无法读取，请重新选择游戏程序。', { operation: 'read server game' })
    }
    return config.executable
  }

  async save(origin: string, path: string): Promise<string> {
    const executable = await configuredExecutable(path)
    const destination = this.configPath(origin)
    await mkdir(win32.dirname(destination), { recursive: true })
    const temporary = destination + '.' + randomUUID() + '.tmp'
    try {
      await writeFile(temporary, JSON.stringify({ origin, executable }), { flag: 'wx', mode: 0o600 })
      await rename(temporary, destination)
    } finally {
      await rm(temporary, { force: true }).catch(this.reportError)
    }
    return executable
  }

  async launch(path: string): Promise<void> {
    const executable = await configuredExecutable(path)
    const key = executable.toLowerCase()
    if (this.running.has(key)) return
    this.running.add(key)
    try {
      await new Promise<void>((resolve, reject) => {
        const process = spawn(executable, [], { cwd: win32.dirname(executable), stdio: 'ignore' })
        process.once('error', reject)
        process.once('exit', () => this.running.delete(key))
        process.once('spawn', () => {
          process.removeListener('error', reject)
          process.on('error', this.reportError)
          process.unref()
          resolve()
        })
      })
    } catch (error) {
      this.running.delete(key)
      this.reportError(error)
      throw new DesktopError(ELECKOI_FAILURE_CODES.ioFailed, '无法启动本机游戏，请检查程序是否可以直接运行。', { operation: 'launch server game' })
    }
  }
}
