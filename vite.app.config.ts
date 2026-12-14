import { mergeConfig } from 'vite'
import base from './vite.config'

// The app-only build: the artifact a static host (Cloudflare Pages) serves. It is the same app as
// vite.config.ts builds, without `public/`: that directory holds the local data snapshots
// (`public/data/`, with the producer's bookkeeping files beside them), and in production the data is
// not part of the app. It lives in its own store and is served at `/data/` by a separate reader, so
// an app deploy carries no data and a data refresh needs no app deploy.
//
//   pnpm build-app      typecheck, then this build -> dist/ (HTML, JS, CSS only)
//   pnpm build          the self-contained local build: data snapshots copied into dist/data/
export default mergeConfig(base, { build: { copyPublicDir: false } })
