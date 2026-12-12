import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [react(), {
    name: 'powtracker-offline',
    apply: 'build',
    enforce: 'post',
    generateBundle(_, bundle) {
      // Include lazy chunks so opening the map tab offline cannot fail at import.
      const assets = Object.keys(bundle).filter(file => /^assets\/.*\.(js|css)$/.test(file)).sort()
      const html = bundle['index.html']
      if (!assets.length || html?.type !== 'asset') throw Error('Missing Powtracker app shell')
      const version = createHash('sha256').update(html.source).update(JSON.stringify(assets)).digest('hex').slice(0, 16)
      const worker = readFileSync(new URL('./scripts/offline-worker.js', import.meta.url), 'utf8')
      this.emitFile({
        type: 'asset', fileName: 'offline.js',
        source: `const version = '${version}', assets = ${JSON.stringify(assets)}\n${worker}`,
      })
    },
  }],
  // Relative asset paths, so the built site works from any sub-path (GitHub Pages, a preview URL).
  base: './',
  build: { target: 'es2022', chunkSizeWarningLimit: 1500 },
  test: { include: ['src/**/*.test.ts', 'scripts/**/*.test.ts'] },
})
