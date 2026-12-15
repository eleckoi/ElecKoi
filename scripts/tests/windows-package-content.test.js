import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { parse } from 'yaml'
import { inspectLinuxArchive, inspectWindowsArchive } from '../desktop-package-content.mjs'

const require = createRequire(import.meta.url)
const builderRequire = createRequire(require.resolve('electron-builder/package.json'))
const libRequire = createRequire(builderRequire.resolve('app-builder-lib/package.json'))
const asar = libRequire('@electron/asar')
const { archToNodeCpu, isPackageCompatible } = libRequire('./out/util/archCompatibility.js')
const { getNodeModuleFileMatcher } = libRequire('./out/fileMatcher.js')
const { Arch } = libRequire('builder-util')

it('uses the target architecture and npm positive/negative constraints', () => {
  expect(archToNodeCpu(Arch.x64)).toBe('x64')
  expect(archToNodeCpu(Arch.arm64)).toBe('arm64')
  expect(archToNodeCpu(Arch.armv7l)).toBe('arm')
  expect(isPackageCompatible({}, 'x64', 'win32')).toBe(true)
  expect(isPackageCompatible({ os: 'any', cpu: 'any' }, 'x64', 'win32')).toBe(true)
  expect(isPackageCompatible({ os: ['!linux'], cpu: ['!arm64'] }, 'x64', 'win32')).toBe(true)
  expect(isPackageCompatible({ os: ['win32', '!win32'] }, 'x64', 'win32')).toBe(false)
  expect(isPackageCompatible({ cpu: 'arm64' }, 'x64', 'win32')).toBe(false)
})

it.each(['win', 'linux'])('keeps runtime maps and omits compiled source maps from the %s dependency selection', async platform => {
  const config = parse(await readFile(new URL('../../apps/desktop/electron-builder.yml', import.meta.url), 'utf8'))
  const input = join(tmpdir(), 'eleckoi-file-selection')
  const matcher = getNodeModuleFileMatcher(input, join(tmpdir(), 'eleckoi-file-output'),
    value => value.replaceAll('${arch}', 'x64'), config[platform], { config, debugLogger: { isEnabled: false } })
  const includes = matcher.createFilter()
  const accepts = filename => includes(join(input, 'node_modules', 'one', 'node_modules', 'two', filename), { isDirectory: () => false })
  for (const name of ['index.js.map', 'lib/client.mjs.map', 'lib/backend.cjs.map', 'types/index.d.ts.map', 'style.css.map']) {
    expect(accepts(name), name).toBe(false)
  }
  for (const name of ['index.js', 'regions.map', 'engine.wasm', 'LICENSE', 'package.json']) {
    expect(accepts(name), name).toBe(true)
  }
})

it('inspects actual nested package declarations, foreign prebuilds and compiler residue in ASAR', async () => {
  const root = await mkdtemp(join(tmpdir(), 'eleckoi-windows-content-'))
  try {
    const input = join(root, 'input')
    const write = async (path, value) => {
      const parts = path.split('/')
      const filename = parts.pop()
      await mkdir(join(input, ...parts), { recursive: true })
      await writeFile(join(input, ...parts, filename), value)
    }
    const pe = Buffer.alloc(128)
    pe.write('MZ'); pe.writeUInt32LE(64, 60); pe.write('PE\0\0', 64); pe.writeUInt16LE(0x8664, 68)
    await write('node_modules/synthetic-native/package.json', JSON.stringify({ name: 'synthetic-native', cpu: ['x64'], os: ['win32'] }))
    await write('node_modules/synthetic-native/native.node', pe)
    await write('node_modules/synthetic-native/LICENSE', 'Synthetic license retained')
    await write('node_modules/synthetic-wasm/package.json', JSON.stringify({ name: 'synthetic-wasm' }))
    await write('node_modules/synthetic-wasm/runtime.wasm', Buffer.from([0, 97, 115, 109, 1, 0, 0, 0]))
    await write('node_modules/synthetic-wasm/regions.map', 'Synthetic runtime map')
    const good = join(root, 'good.asar')
    await asar.createPackage(input, good)
    const report = inspectWindowsArchive(good, 'x64')
    expect(report.errors).toEqual([])
    expect(report.nativeFiles).toBe(1)
    expect(report.packages).toHaveLength(2)
    await write('node_modules/synthetic-js/node_modules/synthetic-linux/package.json', JSON.stringify({ name: 'synthetic-linux', os: ['linux'] }))
    await write('node_modules/synthetic-native/prebuilds/linux-x64/native.node', Buffer.from([0x7f, 69, 76, 70, 0, 0, 0, 0]))
    await write('node_modules/better-sqlite3/build/Release/obj/compiler.iobj', 'Synthetic intermediate')
    await write('node_modules/synthetic-js/node_modules/synthetic-linux/index.mjs.map', '{}')
    pe.writeUInt16LE(0xaa64, 68)
    await write('node_modules/synthetic-native/prebuilds/win32-arm64/native.node', pe)
    const bad = join(root, 'bad.asar')
    await asar.createPackage(input, bad)
    const failures = inspectWindowsArchive(bad, 'x64').errors.join('\n')
    expect(failures).toContain('Wrong target cpu/os: node_modules/synthetic-js/node_modules/synthetic-linux/package.json')
    expect(failures).toContain('Non-Windows native binary:')
    expect(failures).toContain('Wrong native architecture 0xaa64:')
    expect(failures).toContain('Build-only file:')
    expect(failures).toContain('Build-only file: node_modules/synthetic-js/node_modules/synthetic-linux/index.mjs.map')

    const elf = Buffer.alloc(64)
    elf.writeUInt32BE(0x7f454c46)
    elf[4] = 2
    elf[5] = 1
    elf.writeUInt16LE(62, 18)
    await write('node_modules/synthetic-linux-x64/native.node', elf)
    elf.writeUInt16LE(183, 18)
    await write('node_modules/synthetic-linux-arm64/native.node', elf)
    const mixed = join(root, 'mixed.asar')
    await asar.createPackage(input, mixed)
    const linuxFailures = inspectLinuxArchive(mixed).errors
    expect(linuxFailures).toContain('Non-Linux native binary: node_modules/synthetic-native/native.node')
    expect(linuxFailures).toContain('Wrong Linux native architecture: node_modules/synthetic-linux-arm64/native.node')
    expect(linuxFailures.some(failure => failure.includes('synthetic-linux-x64'))).toBe(false)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
