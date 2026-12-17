// Data-sources page: the ledger (ledger.ts) as HTML, the same model scripts/gen-docs.ts writes to
// docs/DATA_SOURCES.md. Every geography and dataset row carries its stable anchor, so an in-app
// credit can link straight to it (the polity credit's "modified" → #geo-polities). Notes with
// detail are native disclosures (open by tap or keyboard).

import { creditParts } from './credits'
import { ledger } from './ledger'
import type { LedgerDomain, LedgerGeography, LedgerNote } from './ledger'
import { noteHtml } from './notes'

const esc = (s: string): string =>
  s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

// A credit with its links (licence deeds, the source's DOI, this page's own anchors).
const creditHtml = (credit: string): string =>
  creditParts(credit)
    .map((p) => (typeof p === 'string' ? esc(p) : `<a href="${esc(p.href)}">${esc(p.label)}</a>`))
    .join('')

const noteCell = (note: LedgerNote | undefined): string => (note ? noteHtml(note.summary, note.detail, 'ledger-note') : '')

function geographies(rows: LedgerGeography[]): string {
  const body = rows
    .map(
      (g) => `
      <tr id="${g.anchor}">
        <th scope="row"><a href="#${g.anchor}">${esc(g.label)}</a></th>
        <td>${esc(g.provider)}</td>
        <td>${esc(g.license)}</td>
        <td>${creditHtml(g.credit)}</td>
        <td>${g.changes ? esc(g.changes) : '—'}</td>
      </tr>${g.note ? `<tr class="ledger-note-row"><td colspan="5">${noteCell(g.note)}</td></tr>` : ''}`,
    )
    .join('')
  return `
    <h2>Geographies</h2>
    <p>Land, borders and the units region datasets are drawn on.</p>
    <div class="ledger-scroll"><table class="ledger">
      <thead><tr><th>Geography</th><th>Provider</th><th>Licence</th><th>Credit</th><th>Changes shipped</th></tr></thead>
      <tbody>${body}</tbody>
    </table></div>`
}

function domain(d: LedgerDomain): string {
  const body = d.datasets
    .map(
      (ds) => `
      <tr id="${ds.anchor}">
        <th scope="row"><a href="#${ds.anchor}">${esc(ds.label)}</a>${noteCell(ds.note)}</th>
        <td><code>${ds.kind}</code></td>
        <td>${esc(ds.provider)}</td>
        <td>${esc(ds.license)}</td>
      </tr>`,
    )
    .join('')
  return `
    <h3>${esc(d.label)}</h3>
    <div class="ledger-scroll"><table class="ledger">
      <thead><tr><th>Dataset</th><th>Kind</th><th>Provider</th><th>Licence</th></tr></thead>
      <tbody>${body}</tbody>
    </table></div>`
}

export function mountSources(root: HTMLElement): void {
  const base = import.meta.env.BASE_URL
  const l = ledger()
  root.innerHTML = `
    <nav class="cl-nav">
      <a href="${base}">← Gallery</a>
      <a href="${base}compose.html">Composer →</a>
    </nav>
    <article class="changelog sources">
      <h1>Data sources</h1>
      <p>Every map layer is drawn from an open-licensed source, normalised and re-hosted. This ledger is generated from the same registries as the in-app credits.</p>
      ${geographies(l.geographies)}
      <h2>Datasets</h2>
      <p>${l.datasetCount} datasets across ${l.domains.length} domains.</p>
      ${l.domains.map(domain).join('')}
    </article>`
  // The page is rendered after load, so the browser's own jump to the hash's anchor missed it.
  if (location.hash) document.getElementById(decodeURIComponent(location.hash.slice(1)))?.scrollIntoView()
}
