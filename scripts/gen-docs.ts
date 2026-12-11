// Generate docs/DATA_SOURCES.md from the geography registry and the dataset catalog: they are the
// single source of truth for what data ships and under what licence, so the ledger never drifts
// from the registries. Run: `pnpm gen-docs` (also run in CI/pre-release to keep the doc fresh).

import { writeFileSync, mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { ledger, noteText } from '../src/app/ledger'
import type { LedgerDomain, LedgerGeography } from '../src/app/ledger'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const OUT = resolve(ROOT, 'docs', 'DATA_SOURCES.md')

function esc(s: string): string {
  return s.replace(/\|/g, '\\|')
}

// Reading notes (how a row is drawn and what it does not claim), the same text the composer shows.
function notes(rows: ReadonlyArray<{ label: string; note?: Parameters<typeof noteText>[0] }>): string {
  const list = rows.flatMap((r) => (r.note ? [`- **${r.label}.** ${noteText(r.note)}`] : [])).join('\n')
  return list ? `\n${list}\n` : ''
}

function table(domain: LedgerDomain): string {
  const head = '| Dataset | Kind | Provider | Licence |\n|---|---|---|---|'
  const body = domain.datasets.map((d) => `| ${esc(d.label)} | \`${d.kind}\` | ${esc(d.provider)} | ${esc(d.license)} |`).join('\n')
  return `### ${domain.label}\n\n${head}\n${body}\n${notes(domain.datasets)}`
}

// Base geometry: each geography's land and units (borders, and the shapes region datasets fill), with
// the in-app credit, the changes shipped, and how to read the units.
function geographies(rows: LedgerGeography[]): string {
  const head = '| Geography | Provider | Licence | Credit | Changes shipped |\n|---|---|---|---|---|'
  const body = rows
    .map((g) => `| ${esc(g.label)} | ${esc(g.provider)} | ${esc(g.license)} | ${esc(g.credit)} | ${g.changes ? esc(g.changes) : '—'} |`)
    .join('\n')
  return `## Geographies\n\nLand, borders and the units region datasets are drawn on.\n\n${head}\n${body}\n${notes(rows)}`
}

const l = ledger()
const sections = l.domains.map(table).join('\n')

const md = `# Cartodex — Data Sources

> Generated from the geography registry (\`src/app/geographies.ts\`) and the dataset catalog
> (\`src/app/catalog.ts\`) by \`pnpm gen-docs\`. Do not edit by hand; edit the registries and
> regenerate. Every baked snapshot is an open-licensed source, normalised and re-hosted; the
> in-app attribution string carries the same credit. The app serves the same ledger as
> \`sources.html\`.

${geographies(l.geographies)}
## Datasets

${l.datasetCount} datasets across ${l.domains.length} domains.

${sections}
`

mkdirSync(dirname(OUT), { recursive: true })
writeFileSync(OUT, md)
console.log(`wrote ${OUT} (${l.datasetCount} datasets)`)
