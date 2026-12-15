import { resolve } from 'node:path'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'

const desktopRoot = import.meta.dirname
const workspaceRoot = resolve(desktopRoot, '../..')
const sharedRoot = resolve(workspaceRoot, 'packages/shared/src')

// The desktop Host serves the official DSH page. Its product client is built by build:dsh-renderer.
export default defineConfig({
  main: {
    build: { lib: { entry: resolve(desktopRoot, 'src/main/main.ts') } },
    resolve: { alias: { '@main': resolve(desktopRoot, 'src/main'), '@shared': sharedRoot } },
    plugins: [externalizeDepsPlugin({
      exclude: ['@eleckoi/author-sdk', '@eleckoi/compatibility-mvu', 'electron-updater']
    })]
  },
  preload: {
    build: {
      lib: { entry: { preload: resolve(desktopRoot, 'src/preload/preload.ts'), 'preload-update-dialog': resolve(desktopRoot, 'src/preload/updateDialog.ts') } },
      rollupOptions: { output: { format: 'cjs', entryFileNames: '[name].cjs' } }
    },
    resolve: { alias: { '@shared': sharedRoot } },
    plugins: [externalizeDepsPlugin()]
  }
})
