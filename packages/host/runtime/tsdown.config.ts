import { defineConfig } from 'tsdown'

export default defineConfig({
  entry: {
    index: 'src/index.ts',
    'host-diagnostics': 'src/hostDiagnostics.ts',
    'profile-recovery': 'src/profileRecovery.ts',
    'session-edit-plugin': 'src/sessionEditPlugin.ts',
    'host-log-plugin': 'src/hostLogPlugin.ts'
  },
  outDir: 'dist',
  format: ['esm', 'cjs'],
  clean: true,
  dts: true,
  tsconfig: 'tsconfig.json'
})
