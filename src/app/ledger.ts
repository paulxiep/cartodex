// The data-sources ledger as one model, read from the geography registry and the dataset catalog.
// Two renderers share it: scripts/gen-docs.ts writes docs/DATA_SOURCES.md, and the app's
// sources.html page renders it as HTML, so the two never drift. Each row has a stable anchor, which
// in-app credits link to ("modified" → the changes shipped). Pure (no DOM, no import.meta), so the
// Node generator and tests import it.

import { DATASET_LIST, DOMAIN_LABELS, DOMAIN_ORDER } from './catalog'
import type { Dataset, DomainId } from './catalog'
import type { DatasetKind } from '../engine/model'
import { GEOGRAPHY_LIST } from './geographies'
import type { GeographyId } from './geographies'

/** The page the ledger is served as, relative to the app's pages (works at any host root). */
export const SOURCES_PAGE = 'sources.html'

export const geographyAnchor = (id: GeographyId): string => `geo-${id}`
export const datasetAnchor = (id: string): string => `ds-${id}`

/** A reading note: one sentence, and an optional rest disclosed on demand. */
export interface LedgerNote {
  summary: string
  detail?: string
}

export interface LedgerGeography {
  anchor: string
  label: string
  provider: string
  license: string
  credit: string
  changes?: string
  note?: LedgerNote
}

export interface LedgerDataset {
  anchor: string
  label: string
  kind: DatasetKind
  provider: string
  license: string
  note?: LedgerNote
}

export interface LedgerDomain {
  id: DomainId
  label: string
  datasets: LedgerDataset[]
}

export interface Ledger {
  geographies: LedgerGeography[]
  domains: LedgerDomain[]
  datasetCount: number
}

const noteOf = (summary: string | undefined, detail: string | undefined): LedgerNote | undefined =>
  summary ? { summary, ...(detail ? { detail } : {}) } : undefined

const datasetRow = (d: Dataset): LedgerDataset => {
  const note = noteOf(d.note, d.noteDetail)
  return { anchor: datasetAnchor(d.id), label: d.label, kind: d.kind, provider: d.provider, license: d.license, ...(note ? { note } : {}) }
}

/** The ledger, in registry and domain order (empty domains omitted). */
export function ledger(): Ledger {
  const geographies = GEOGRAPHY_LIST.map((g): LedgerGeography => {
    const note = noteOf(g.note, g.noteDetail)
    return {
      anchor: geographyAnchor(g.id),
      label: g.label,
      provider: g.provider,
      license: g.license,
      credit: g.attribution,
      ...(g.changes ? { changes: g.changes } : {}),
      ...(note ? { note } : {}),
    }
  })
  const domains = DOMAIN_ORDER.map((id) => ({ id, label: DOMAIN_LABELS[id], datasets: DATASET_LIST.filter((d) => d.domain === id).map(datasetRow) })).filter(
    (d) => d.datasets.length > 0,
  )
  return { geographies, domains, datasetCount: DATASET_LIST.length }
}

/** A note as one paragraph of text (the Markdown ledger has no disclosure). */
export const noteText = (n: LedgerNote): string => (n.detail ? `${n.summary} ${n.detail}` : n.summary)
