import { defineConfig } from 'tsdown'

export default defineConfig({
  entry: { handler: './src/handler.ts' },
  format: 'esm',
  platform: 'node',
  target: 'node22',
  dts: false,
  outDir: 'dist',
  clean: true,
  shims: true,
  deps: {
    alwaysBundle: [/^hono(-email)?(\/.*)?$/, /^@aws-sdk\//],
    neverBundle: [/^node:/],
    onlyBundle: false,
    onlyImport: [],
  },
})
