import { dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'

export const moduleSourceExtensions = ['.mjs', '.js', '.mts', '.ts', '.jsx', '.tsx', '.cjs', '.cts']
const sourceSubstitutions = {
  '.js': ['.ts', '.tsx', '.d.ts'],
  '.jsx': ['.tsx'],
  '.mjs': ['.mts', '.d.mts'],
  '.cjs': ['.cts', '.d.cts']
}

const publicRendererPackages = new Set([
  '@deepseek-ai/dsh-client-store',
  '@deepseek-ai/dsh-client-ui-primitives',
  '@deepseek-ai/dsh-api-workspace-controller/default-workspace',
])

/** Read module identities, including re-exports and literal runtime imports. */
export function moduleImports(content) {
  return [...new Set([...moduleReferences(content)].map(([, , specifier]) => specifier))]
}

function moduleReferences(content) {
  return content.matchAll(/(\bfrom\s+|\bimport\s*(?:\(\s*)?|\brequire\s*\(\s*)['"]([^'"]+)['"]/g)
}

function sourcePath(target, sources) {
  if (sources.has(target)) return target
  const extension = extname(target)
  if (extension) {
    const stem = target.slice(0, -extension.length)
    return sourceSubstitutions[extension]?.map(ext => stem + ext).find(file => sources.has(file))
  }
  return moduleSourceExtensions.map(ext => target + ext).find(file => sources.has(file))
    ?? moduleSourceExtensions.map(ext => join(target, 'index' + ext)).find(file => sources.has(file))
}

function localImportTargets(value) {
  if (typeof value === 'string') return value.startsWith('./') ? [value] : []
  return value && typeof value === 'object' ? Object.values(value).flatMap(localImportTargets) : []
}

/** Check source-module dependencies against the owning package's declared entry files. */
export function checkModuleBoundaries({ root, packageRoot, modulesRoot, sourceRoot, sourceAlias, imports, sources, label }) {
  const failures = []
  const dependencies = new Map()
  const declaredEntries = new Set()
  const targetsByAlias = new Map()
  const findModule = file => {
    const path = relative(modulesRoot, file)
    if (isAbsolute(path)) return undefined
    const [name] = path.split(sep)
    return name && name !== '..' ? name : undefined
  }

  for (const [name, target] of Object.entries(imports ?? {})) {
    for (const localTarget of localImportTargets(target)) {
      const path = resolve(packageRoot, localTarget)
      if (!findModule(path)) continue
      if (name.includes('*') || !sources.has(path)) {
        failures.push(`${relative(root, join(packageRoot, 'package.json'))} 的模块入口 ${name} 必须指向实际源码文件：${localTarget}`)
        continue
      }
      declaredEntries.add(path)
      const targets = targetsByAlias.get(name) ?? []
      targets.push(path)
      targetsByAlias.set(name, targets)
    }
  }

  for (const [file, content] of sources) {
    const ownModule = findModule(file)
    const edges = dependencies.get(ownModule) ?? new Set()
    if (ownModule) dependencies.set(ownModule, edges)
    for (const [, syntax, specifier] of moduleReferences(content)) {
      const path = specifier.split('?', 1)[0]
      const targets = path.startsWith('.') ? [resolve(dirname(file), path)]
        : path.startsWith(sourceAlias + '/') ? [resolve(sourceRoot, path.slice(sourceAlias.length + 1))]
          : targetsByAlias.get(path) ?? []
      for (const target of targets) {
        const resolved = sourcePath(target, sources)
        const module = findModule(resolved ?? target)
        if (!module || module === ownModule) continue
        const extension = extname(target)
        if (syntax.trim() === 'import' && !resolved && extension && !moduleSourceExtensions.includes(extension)) continue
        if (ownModule) edges.add(module)
        if (!declaredEntries.has(resolved)) {
          failures.push(`${relative(root, file)} 必须使用 ${module} 在所属包 imports 中声明的模块入口：${specifier}`)
        }
      }
    }
  }

  const visiting = new Set()
  const visited = new Set()
  function visit(moduleName, path = []) {
    if (visiting.has(moduleName)) {
      const start = path.indexOf(moduleName)
      failures.push(`${label} 出现循环依赖：${[...path.slice(start), moduleName].join(' -> ')}`)
      return
    }
    if (visited.has(moduleName)) return
    visiting.add(moduleName)
    for (const dependency of dependencies.get(moduleName) ?? []) visit(dependency, [...path, moduleName])
    visiting.delete(moduleName)
    visited.add(moduleName)
  }
  for (const moduleName of dependencies.keys()) visit(moduleName)
  return failures
}

export function isForbiddenRendererDshImport(specifier) {
  return specifier.startsWith('@deepseek-ai/') && !publicRendererPackages.has(specifier)
}

export function isDshRuntimeImport(specifier) {
  return /^@eleckoi\/(?:dsh-runtime|desktop-host)(?:\/|$)/.test(specifier)
    || specifier.startsWith('@deepseek-ai/dsh-') && !publicRendererPackages.has(specifier)
}
