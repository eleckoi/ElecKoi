import { execFile } from 'node:child_process'
import { access, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { expect, it, vi } from 'vitest'
import { detectServerGame, ServerGamePrograms, serverGameOrigin, validGameExecutableName } from '../src/main/platform/electron/serverGamePrograms'

it('only accepts a filename as the site hint and scopes settings to an HTTP server origin', () => {
  expect(validGameExecutableName('游戏.exe')).toBe(true)
  for (const value of ['C:\\game.exe', '../game.exe', 'https://site/game.exe', 'game.exe --run', null]) {
    expect(validGameExecutableName(value)).toBe(false)
  }
  expect(serverGameOrigin('https://site.example/game')).toBe('https://site.example')
  expect(serverGameOrigin('http://127.0.0.1:8808/game')).toBe('http://127.0.0.1:8808')
  expect(serverGameOrigin('http://site.example/')).toBeUndefined()
  expect(serverGameOrigin('file:///C:/game/index.html')).toBeUndefined()
})

it('reads the matching server manifest without credentials and ignores any file path supplied by the site', async () => {
  const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
    Response.json({ version: 1, nativeGame: { executable: 'C:\\Windows\\notepad.exe' } }))
  try {
    await expect(detectServerGame('https://server.example')).resolves.toBeUndefined()
    expect(fetch).toHaveBeenCalledWith(new URL('https://server.example/.well-known/dsh-multiplayer.json'),
      expect.objectContaining({ credentials: 'omit', redirect: 'error' }))
  } finally {
    fetch.mockRestore()
  }
})

const compiler = join(process.env.SystemRoot ?? 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe')
const canCompile = process.platform === 'win32' && await access(compiler).then(() => true, () => false)

it.skipIf(!canCompile)('remembers a chosen EXE across launcher restarts and launches it in its own directory', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'eleckoi-game-'))
  const errors = vi.fn()
  const site = 'https://rp.example'
  const executable = join(directory, '游戏.exe')
  const source = join(directory, 'fixture.cs')
  try {
    await writeFile(source, 'class TestGame { static void Main(string[] args) { System.IO.File.WriteAllText("started.txt", args.Length.ToString()); } }')
    await promisify(execFile)(compiler, ['/nologo', '/target:winexe', '/out:' + executable, source], { windowsHide: true })
    const canonicalExecutable = await realpath(executable)
    await expect(new ServerGamePrograms(directory, errors).save(site, executable)).resolves.toBe(canonicalExecutable)
    const reopened = new ServerGamePrograms(directory, errors)
    await expect(reopened.read('https://other.example')).resolves.toBeUndefined()
    const selected = await reopened.read(site)
    expect(selected).toBe(canonicalExecutable)
    await reopened.launch(selected!)
    await vi.waitFor(async () => {
      expect(await readFile(join(directory, 'started.txt'), 'utf8')).toBe('0')
    }, { timeout: 3000 })
    expect(errors).not.toHaveBeenCalled()
  } finally {
    await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
})
