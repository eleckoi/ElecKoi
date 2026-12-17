import { existsSync, linkSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { claimAndroidHome } from '../src/androidCredentialLock'

let home: string
let lock: string
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'eleckoi-android-home-'))
  lock = join(home, '.credentials.yaml.lock')
})
afterEach(() => {
  vi.restoreAllMocks()
  rmSync(home, { recursive: true, force: true })
})

it('recovers only the empty credential lock and leaves credentials and other locks intact', async () => {
  const credentials = join(home, '.credentials.yaml')
  const other = join(home, 'other.lock')
  writeFileSync(credentials, 'synthetic')
  writeFileSync(other, '')
  writeFileSync(lock, '')
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const owner = await claimAndroidHome(home)
  try {
    expect(existsSync(lock)).toBe(false)
    expect(readFileSync(credentials, 'utf8')).toBe('synthetic')
    expect(existsSync(other)).toBe(true)
    expect(warning).toHaveBeenCalledTimes(1)
  } finally { owner.close() }
})

it('blocks a concurrent Host even while the first is still writing its PID', async () => {
  const owner = await claimAndroidHome(home)
  try {
    writeFileSync(lock, '')
    await expect(claimAndroidHome(home)).rejects.toMatchObject({ code: 'EADDRINUSE' })
    expect(existsSync(lock)).toBe(true)
  } finally { owner.close() }
})

it.each([process.pid + '\n', '123', 'unknown'])('leaves nonempty records to DSH (%j)', async record => {
  writeFileSync(lock, record)
  const owner = await claimAndroidHome(home)
  try { expect(readFileSync(lock, 'utf8')).toBe(record) }
  finally { owner.close() }
})

it('never unlinks a hard link to another file', async () => {
  const file = join(home, 'empty')
  writeFileSync(file, '')
  linkSync(file, lock)
  const owner = await claimAndroidHome(home)
  try { expect(existsSync(lock)).toBe(true) }
  finally { owner.close() }
})
