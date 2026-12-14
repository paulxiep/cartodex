// The gallery / "codex": a grid of preset (view × layers) cards, each deep-linking
// into the composer. Adding a showcase is a new entry in presets.ts; the card's tags are data
// (presetTags), so this module only renders.

import { PRESETS, presetHash, presetTags } from './presets'
import type { Preset } from './presets'
import { VERSION } from './version'

function cell(p: Preset): string {
  const href = `${import.meta.env.BASE_URL}compose.html${presetHash(p)}`
  const tags = presetTags(p)
    .map((t) => `<span class="tag ${t.kind}">${t.text}</span>`)
    .join('\n        ')
  return `
    <a class="card" href="${href}">
      <div class="card-body">
        <h3>${p.label}</h3>
        <p>${p.description}</p>
      </div>
      <div class="card-meta">
        ${tags}
      </div>
    </a>`
}

export function mountGallery(root: HTMLElement): void {
  root.innerHTML = `
    <header class="hero">
      <h1>Cartodex <a class="version" href="${import.meta.env.BASE_URL}changelog.html" title="Changelog">v${VERSION}</a></h1>
      <p>A composable codex of maps - pick a <strong>view</strong>, toggle <strong>layers</strong>, and they combine.</p>
      <a class="cta" href="${import.meta.env.BASE_URL}compose.html">Open the composer →</a>
    </header>
    <section class="grid">
      ${PRESETS.map(cell).join('')}
    </section>`
}
