import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const assetHelper = fileURLToPath(new URL('./clientModuleRequire.js', import.meta.url))
export const clientLibraries = new Set(['@deepseek-ai/dsh-client-ui-primitives', '@deepseek-ai/dsh-client-ui-slots'])

export function dshTestClientSource(name, { node = false } = {}) {
  const entry = require.resolve(`${name}/client`)
  const bundle = readFileSync(entry, 'utf8')
  // A pending user HTML card renders its fenced source through the official
  // Markdown component. Include its lazy grammar and both nested dependencies.
  const htmlGrammar = name.endsWith('primitives') ? ['css', 'javascript', 'html']
    .map(language => readFileSync(join(dirname(entry), `client.${language}.js`), 'utf8')).join('\n') : ''
  const names = new Set([...bundle.matchAll(/\bexports\.([A-Za-z_$][\w$]*)\s*=/g)].map(match => match[1]))
  return [
    `import * as react from 'react';`,
    `import * as jsx from 'react/jsx-runtime';`,
    `import * as dom from 'react-dom';`,
    `import * as store from '@deepseek-ai/dsh-client-store';`,
    ...(node && name.endsWith('primitives') ? [
      `import { JSDOM } from 'jsdom';`,
      `const document = globalThis.document ?? new JSDOM().window.document;`
    ] : []),
    `import { withDshAssets } from ${JSON.stringify(assetHelper)};`,
    `const loaded = new Map(), factories = new Map();`,
    `const modules = { react, 'react/jsx-runtime': jsx, 'react-dom': dom, '@deepseek-ai/dsh-client-store': store };`,
    `const register = ({ chunk, factory }) => factories.set(chunk ? './' + chunk : ${JSON.stringify(name)}, factory);`,
    `const load = withDshAssets(key => {
      if (Object.hasOwn(modules, key)) return modules[key];
      if (!loaded.has(key)) {
        const factory = factories.get(key);
        if (!factory) throw new Error('Unknown DSH test module: ' + key);
        loaded.set(key, factory(load));
      }
      return loaded.get(key);
    });`,
    `load.async = async key => load(key);`,
    [bundle, htmlGrammar].join('\n').replaceAll('window.__ModuleLoader__.load(', 'register(').replace(/^\/\/# sourceMappingURL=.*$/gm, ''),
    `const api = load(${JSON.stringify(name)});`,
    ...[...names].filter(key => key !== 'default').map(key => `export const ${key} = api.${key};`)
  ].join('\n')
}

/** Isolated browser fixtures have no production ModuleLoader until their test code mounts. */
export const dshBrowserClientModules = {
  name: 'dsh-browser-client-modules',
  setup(build) {
    build.onResolve({ filter: /^@deepseek-ai\/dsh-client-ui-(primitives|slots)(\/client)?$/ }, ({ path }) => ({
      path: path.replace(/\/client$/, ''), namespace: 'dsh-browser-client'
    }))
    build.onLoad({ filter: /.*/, namespace: 'dsh-browser-client' }, ({ path }) => ({
      contents: dshTestClientSource(path), resolveDir: fileURLToPath(new URL('../..', import.meta.url))
    }))
  }
}
