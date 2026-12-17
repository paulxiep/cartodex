// Credit text as display parts. Each licence a credit names becomes a link to its deed, and each
// phrase its registry row declares in `creditLinks` becomes that link ("Cliopatria v0.2.2" → the
// DOI, "modified" → the row's entry on the sources page). Links apply per exact credit: one
// credit's "modified" never links another's. Credits stay plain strings everywhere else (tasks,
// dedup, the ledger); only the composer renders parts. Pure.

import { DATASET_LIST } from './catalog'
import { GEOGRAPHY_LIST, LEDGER_ENTRY } from './geographies'
import type { CreditLinks } from './geographies'
import { SOURCES_PAGE, datasetAnchor, geographyAnchor } from './ledger'

/** Licence names as credits spell them, and the deed each links to. */
export const LICENSE_LINKS: Readonly<Record<string, string>> = {
  'CC BY 4.0': 'https://creativecommons.org/licenses/by/4.0/',
  'CC-BY 4.0': 'https://creativecommons.org/licenses/by/4.0/',
  'CC BY-SA 4.0': 'https://creativecommons.org/licenses/by-sa/4.0/',
}

export type CreditPart = string | { label: string; href: string }

/** A registered row's credit and the links it declares, with LEDGER_ENTRY resolved to its anchor. */
interface CreditRow {
  credit: string
  links: Readonly<Record<string, string>>
}

const resolve = (links: CreditLinks | undefined, anchor: string): Record<string, string> =>
  Object.fromEntries(Object.entries(links ?? {}).map(([phrase, href]) => [phrase, href === LEDGER_ENTRY ? `${SOURCES_PAGE}#${anchor}` : href]))

/** Every registered credit with its row's links: geographies first, then datasets. */
export const CREDIT_ROWS: readonly CreditRow[] = [
  ...GEOGRAPHY_LIST.map((g) => ({ credit: g.attribution, links: resolve(g.creditLinks, geographyAnchor(g.id)) })),
  ...DATASET_LIST.map((d) => ({ credit: d.attribution, links: resolve(d.creditLinks, datasetAnchor(d.id)) })),
]

// One lookup from credit text to its links. Rows sharing a credit (the polity dataset shares its
// geography's) share one entry: the first row that declares links supplies them.
const LINKS_BY_CREDIT = new Map<string, Readonly<Record<string, string>>>()
for (const row of CREDIT_ROWS) {
  if (!LINKS_BY_CREDIT.has(row.credit) || Object.keys(LINKS_BY_CREDIT.get(row.credit)!).length === 0) LINKS_BY_CREDIT.set(row.credit, row.links)
}

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// The phrase pattern per credit, built once: longest phrases first, so a phrase that contains
// another is matched whole.
const patterns = new Map<string, { re: RegExp; href: Readonly<Record<string, string>> }>()
function patternFor(credit: string): { re: RegExp; href: Readonly<Record<string, string>> } {
  let p = patterns.get(credit)
  if (!p) {
    const href = { ...LICENSE_LINKS, ...(LINKS_BY_CREDIT.get(credit) ?? {}) }
    const re = new RegExp(
      Object.keys(href)
        .sort((a, b) => b.length - a.length)
        .map(escapeRe)
        .join('|'),
      'g',
    )
    p = { re, href }
    patterns.set(credit, p)
  }
  return p
}

/** Split a credit into plain text and links, in order. Text with no linked phrase is one part. */
export function creditParts(text: string): CreditPart[] {
  const { re, href } = patternFor(text)
  const parts: CreditPart[] = []
  let at = 0
  for (const m of text.matchAll(re)) {
    if (m.index > at) parts.push(text.slice(at, m.index))
    parts.push({ label: m[0], href: href[m[0]]! })
    at = m.index + m[0].length
  }
  if (at < text.length) parts.push(text.slice(at))
  return parts
}
