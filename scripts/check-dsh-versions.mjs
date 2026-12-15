import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { resolve } from 'node:path'
import { parse as parseYaml } from 'yaml'

const root = resolve(import.meta.dirname, '..')
const manifests = [
  ['workspace', readManifest('package.json')],
  ['desktop', readManifest('apps/desktop/package.json')],
  ['desktop-host', readManifest('apps/desktop-host/package.json')],
  ['android-host', readManifest('apps/android-host/package.json')],
  ['@eleckoi/dsh-runtime', readManifest('packages/host/runtime/package.json')]
]
const packages = new Map()

for (const [owner, manifest] of manifests) {
  for (const section of ['dependencies', 'devDependencies']) {
    for (const [name, version] of Object.entries(manifest[section] ?? {})) {
      if (!name.startsWith('@deepseek-ai/')) continue
      if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) {
        throw new Error(`${owner} 的 ${name} 必须使用精确版本，当前为 ${version}。`)
      }
      const occurrences = packages.get(name) ?? []
      occurrences.push({ owner, version })
      packages.set(name, occurrences)
    }
  }
}

const dshPackages = [...packages.entries()].filter(([name]) => name.startsWith('@deepseek-ai/dsh-'))
const batchVersions = new Set(dshPackages.flatMap(([, values]) => values.map((item) => item.version)))
if (batchVersions.size !== 1) {
  const matrix = dshPackages
    .flatMap(([name, values]) => values.map(({ owner, version }) => `${owner}: ${name}@${version}`))
    .join('\n')
  throw new Error(`DSH 包版本没有形成单一兼容批次：\n${matrix}`)
}

for (const [name, bridgeEntries] of packages) {
  const declaredVersions = new Set(bridgeEntries.map((entry) => entry.version))
  if (declaredVersions.size > 1) {
    throw new Error(`${name} 被多个 workspace package 声明时必须锁定相同版本。`)
  }
}

const [batchVersion] = batchVersions
checkPatchInventory(batchVersion)
console.log(`DSH compatibility batch is pinned and aligned: ${dshPackages.length} DSH packages @ ${batchVersion}; ${packages.size} DeepSeek packages checked.`)

function readManifest(path) {
  return JSON.parse(readFileSync(resolve(root, path), 'utf8'))
}

function checkPatchInventory(batchVersion) {
  const { upstream } = readManifest('apps/desktop/resources/dsh/runtime-manifest.json')
  const inventory = readManifest('scripts/dsh-upstream-patches.json')
  const workspace = parseYaml(readFileSync(resolve(root, 'pnpm-workspace.yaml'), 'utf8'))
  const lock = parseYaml(readFileSync(resolve(root, 'pnpm-lock.yaml'), 'utf8'))
  const patches = workspace.patchedDependencies ?? {}
  const lockPatches = lock.patchedDependencies ?? {}
  if (inventory.commit !== upstream.commit || upstream.version !== batchVersion) {
    throw new Error('DSH 官方补丁清单必须来自当前锁定提交。')
  }
  for (const [name, path] of Object.entries(patches)) {
    if (name.startsWith('@deepseek-ai/dsh-') && !name.endsWith(`@${batchVersion}`)) {
      throw new Error(`DSH 产品补丁仍登记在旧版本：${name}。`)
    }
    const patch = readFileSync(resolve(root, path))
    const hash = digest(patch)
    if (lockPatches[name]?.path !== path || lockPatches[name]?.hash !== hash) {
      throw new Error(`补丁文件与 pnpm 锁文件不一致：${name}。`)
    }
    const snapshots = Object.keys(lock.snapshots ?? {}).filter(key => key === name || key.startsWith(`${name}(`))
    if ((name.startsWith('@deepseek-ai/dsh-') && snapshots.length === 0)
      || snapshots.some(key => !key.includes(`(patch_hash=${hash})`))) {
      throw new Error(`pnpm 依赖图没有使用登记的补丁：${name}。`)
    }
  }
  for (const name of Object.keys(lockPatches)) {
    if (!Object.hasOwn(patches, name)) throw new Error(`pnpm 锁文件仍含有未登记的补丁：${name}。`)
  }
  for (const [name, expected] of Object.entries(inventory.patches)) {
    const path = patches[name]
    if (!path) throw new Error(`锁定 DSH 的官方补丁未登记：${name}。`)
    const official = readFileSync(resolve(root, expected.original ?? path))
    if (digest(official) !== expected.sha256) throw new Error(`DSH 官方补丁原文与锁定提交不一致：${name}。`)
    if (expected.original) {
      const local = readFileSync(resolve(root, path), 'utf8')
      const byPath = new Map(splitPatch(local).map(section => [section.path, section.lines]))
      for (const { path: changedPath, lines } of splitPatch(official.toString('utf8'))) {
        const merged = byPath.get(changedPath) ?? []
        let cursor = 0
        for (const line of lines) {
          const match = merged.indexOf(line, cursor)
          if (match < 0) throw new Error(`合并后的 ${name} 缺少官方变更：${changedPath}。`)
          cursor = match + 1
        }
      }
    }
  }
}

function digest(buffer) {
  // pnpm hashes patch text with LF on every platform.
  return createHash('sha256').update(buffer.toString('utf8').replaceAll('\r\n', '\n')).digest('hex')
}

function splitPatch(text) {
  return text.replaceAll('\r\n', '\n').split(/^diff --git /m).slice(1).map(section => {
    const [header, , ...body] = section.split('\n')
    return {
      path: header.split(' b/').at(-1),
      lines: body.filter(line => /^[+-]/.test(line) && !/^(\+\+\+|---) /.test(line)),
    }
  })
}
