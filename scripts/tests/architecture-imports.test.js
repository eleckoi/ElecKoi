import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { checkModuleBoundaries, moduleImports, isDshRuntimeImport, isForbiddenRendererDshImport } from '../architecture-imports.mjs'

function checkModules(files, imports = {}) {
  const root = resolve('workspace-fixture')
  const packageRoot = join(root, 'packages', 'product')
  const sourceRoot = join(packageRoot, 'src')
  return checkModuleBoundaries({
    root, packageRoot, sourceRoot, modulesRoot: join(sourceRoot, 'modules'),
    sourceAlias: '@source', imports, label: '模块',
    sources: new Map(Object.entries(files).map(([file, content]) => [resolve(sourceRoot, file), content]))
  })
}

describe('Declared source module entries', () => {
  it('allows private source folders without an index and accepts named entry files', () => {
    expect(checkModules({
      'modules/cards/transfer.ts': `
        import { decode } from './decode.js'
        import { schema } from '#modules/storage'
        import type { Storage } from '@source/modules/storage/recordContract.js'
        import '../storage/theme.css'
      `,
      'modules/cards/decode.ts': '',
      'modules/storage/recordContract.ts': '',
      'app/start.ts': "import { schema } from '../modules/storage/recordContract'"
    }, { '#modules/storage': './src/modules/storage/recordContract.ts' })).toEqual([])
  })

  it('keeps a used index and its directory import when the file is explicitly declared', () => {
    expect(checkModules({
      'modules/cards/transfer.ts': "import { schema } from '../storage'",
      'modules/storage/index.ts': ''
    }, { '#modules/storage': './src/modules/storage/index.ts' })).toEqual([])
  })

  it('rejects an undeclared index, private implementation, and named data imports across modules', () => {
    const failures = checkModules({
      'modules/cards/transfer.ts': `
        import { schema } from '../storage/index.js'
        import { save } from '#modules/storage'
        const privateState = import('../storage/privateState.js')
        import data from '../storage/privateData.json'
      `,
      'modules/storage/index.ts': '',
      'modules/storage/recordContract.ts': '',
      'modules/storage/privateState.ts': ''
    }, { '#modules/storage': './src/modules/storage/recordContract.ts' })
    expect(failures).toHaveLength(3)
    expect(failures).toEqual([
      expect.stringContaining('../storage/index.js'),
      expect.stringContaining('../storage/privateState.js'),
      expect.stringContaining('../storage/privateData.json')
    ])
  })

  it('reports a declaration whose source file was removed', () => {
    expect(checkModules({}, {
      '#modules/storage': './src/modules/storage/recordContract.ts'
    })).toEqual([expect.stringContaining('#modules/storage 必须指向实际源码文件')])
  })

  it('rejects a cycle between valid named entries, including runtime imports', () => {
    expect(checkModules({
      'modules/cards/transfer.ts': "const storage = import('#modules/storage')",
      'modules/storage/recordContract.ts': "const cards = require('../cards/transfer.js')"
    }, {
      '#modules/cards': './src/modules/cards/transfer.ts',
      '#modules/storage': './src/modules/storage/recordContract.ts'
    })).toEqual(['模块 出现循环依赖：cards -> storage -> cards'])
  })
})

describe('Official Renderer package boundary', () => {
  it('admits public Client UI and snapshot utilities while retaining Host and SDK restrictions', () => {
    const imports = moduleImports(`
      import { IconSendOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives';
      export { IconCheckOutlineRegular } from "@deepseek-ai/dsh-client-ui-primitives";
      import { createSnapshotStore, shallowEqual } from '@deepseek-ai/dsh-client-store';
      const documentation = "@deepseek-ai/dsh-sdk";
    `)
    expect(imports).toEqual(['@deepseek-ai/dsh-client-ui-primitives', '@deepseek-ai/dsh-client-store'])
    expect(imports.some(isForbiddenRendererDshImport)).toBe(false)
    expect(imports.some(isDshRuntimeImport)).toBe(false)
    for (const specifier of ['@deepseek-ai/dsh-sdk', '@deepseek-ai/dsh-sdk-client',
      '@deepseek-ai/dsh-host-webserver', '@deepseek-ai/dsh-client-connection',
      '@deepseek-ai/dsh-client-store/src/index', '@deepseek-ai/dsh-client-store-other',
      '@deepseek-ai/dsh-client-ui-primitives/src/icons', '@deepseek-ai/dsh-client-ui-primitives-other']) {
      expect(isForbiddenRendererDshImport(specifier), specifier).toBe(true)
      expect(isDshRuntimeImport(specifier), specifier).toBe(true)
    }
    expect(isForbiddenRendererDshImport('@deepseek-ai/cordis')).toBe(true)
    expect(isDshRuntimeImport('@eleckoi/dsh-runtime/session')).toBe(true)
    expect(isDshRuntimeImport('@eleckoi/desktop-host')).toBe(true)
  })
  it('admits only the public dependency-free workspace naming fold, keeping its Host package blocked', async () => {
    const specifier = '@deepseek-ai/dsh-api-workspace-controller/default-workspace'
    const require = createRequire(import.meta.url)
    const source = readFileSync(require.resolve(specifier), 'utf8')
    expect(moduleImports(source)).toEqual([])
    const { workspaceDisplayTitle, DEFAULT_WORKSPACE_DIRECTORY } = await import(specifier)
    expect(workspaceDisplayTitle(DEFAULT_WORKSPACE_DIRECTORY, '默认工作区')).toBe('默认工作区')
    expect(workspaceDisplayTitle('合成工作区', '默认工作区')).toBe('合成工作区')
    expect(isForbiddenRendererDshImport(specifier)).toBe(false)
    expect(isDshRuntimeImport(specifier)).toBe(false)
    for (const blocked of ['@deepseek-ai/dsh-api-workspace-controller', '@deepseek-ai/dsh-api-workspace-controller/client',
      '@deepseek-ai/dsh-api-workspace-controller/src/default-workspace', '@deepseek-ai/dsh-api-workspace-controller/default-workspace-other']) {
      expect(isForbiddenRendererDshImport(blocked)).toBe(true)
      expect(isDshRuntimeImport(blocked)).toBe(true)
    }
  })
  it('also detects side-effect imports, type imports, re-exports and literal dynamic loading', () => {
    expect(moduleImports(`
      import '@deepseek-ai/dsh-agent';
      import type { Context } from '@deepseek-ai/cordis';
      export * from '@deepseek-ai/dsh-host-webserver';
      const sdk = import('@deepseek-ai/dsh-sdk');
      const runtime = require('@eleckoi/dsh-runtime');
    `)).toEqual(['@deepseek-ai/dsh-agent', '@deepseek-ai/cordis', '@deepseek-ai/dsh-host-webserver',
      '@deepseek-ai/dsh-sdk', '@eleckoi/dsh-runtime'])
  })
})
