import { defineConfig } from 'vite'

// Cartodex ships four HTML entry points:
//   index.html     - the gallery / "codex" of preset (view x layers) combos
//   compose.html   - the composer (view picker + layer toggles), deep-linked via the URL hash
//   changelog.html - the changelog, rendered from CHANGELOG.md
//   sources.html   - the data-sources ledger, rendered from the registries (src/app/ledger.ts)
// Relative base ('./') keeps assets working at any host root (Cloudflare Pages custom domain).
//
// This config builds the self-contained app: `public/` (the local data snapshots) is copied into
// dist/, so the result runs from any static host or `vite preview`. The deployed artifact is the
// app-only build in vite.app.config.ts, which leaves the data out.
export default defineConfig({
  base: './',
  // host: true so the container's dev server is reachable from the host browser.
  server: {
    host: true,
    port: 5173,
    strictPort: true,
  },
  build: {
    target: 'es2022',
    rollupOptions: {
      input: {
        main: 'index.html',
        compose: 'compose.html',
        changelog: 'changelog.html',
        sources: 'sources.html',
      },
      output: {
        // Split the heavy, cacheable code the composer needs into vendor chunks so the gallery
        // (index.html) entry ships neither: `d3` (d3-* + topojson-client) and `engine` (src/engine/*).
        manualChunks(id: string) {
          const p = id.replace(/\\/g, '/')
          // views/meta.ts holds the pure view labels the gallery and composer import. No engine module
          // imports it, so leaving it unassigned folds it into the app chunks rather than `engine`.
          if (p.includes('/src/engine/views/meta')) return
          if (p.includes('/src/engine/')) return 'engine'
          if (/\/node_modules\/(d3-|topojson-client)/.test(p)) return 'd3'
        },
      },
    },
  },
})
