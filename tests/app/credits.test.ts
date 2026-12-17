import { test } from 'node:test'
import assert from 'node:assert/strict'
import { CREDIT_ROWS, LICENSE_LINKS, creditParts } from '../../src/app/credits'
import { GEOGRAPHIES, GEOGRAPHY_LIST } from '../../src/app/geographies'
import { DATASET_LIST } from '../../src/app/catalog'
import { ledger } from '../../src/app/ledger'

const text = (parts: ReturnType<typeof creditParts>): string => parts.map((p) => (typeof p === 'string' ? p : p.label)).join('')

test('a credit without a licence name is one plain part', () => {
  assert.deepEqual(creditParts('Basemap: Natural Earth (public domain)'), ['Basemap: Natural Earth (public domain)'])
  assert.deepEqual(creditParts(''), [])
})

test('licence names become links in place, and the text reads the same', () => {
  const credit = 'Lanes (CC BY-SA 4.0); density (CC BY 4.0), modified'
  const parts = creditParts(credit)
  assert.deepEqual(parts, [
    'Lanes (',
    { label: 'CC BY-SA 4.0', href: LICENSE_LINKS['CC BY-SA 4.0'] },
    '); density (',
    { label: 'CC BY 4.0', href: LICENSE_LINKS['CC BY 4.0'] },
    '), modified',
  ])
  assert.equal(text(parts), credit)
})

test('a credit that ends with a licence name ends with its link', () => {
  assert.deepEqual(creditParts('X, CC-BY 4.0'), ['X, ', { label: 'CC-BY 4.0', href: LICENSE_LINKS['CC-BY 4.0'] }])
})

test('every registered credit round-trips to its own text', () => {
  for (const credit of [...GEOGRAPHY_LIST.map((g) => g.attribution), ...DATASET_LIST.map((d) => d.attribution)]) {
    assert.equal(text(creditParts(credit)), credit)
  }
})

test('the historical polity credit is short and links its licence', () => {
  const credit = GEOGRAPHY_LIST.find((g) => g.id === 'polities')!.attribution
  assert.ok(credit.length <= 100, `credit is ${credit.length} chars`)
  assert.ok(creditParts(credit).some((p) => typeof p !== 'string' && p.label === 'CC BY 4.0'))
})

test('every declared credit link names a phrase in its own row\'s credit', () => {
  for (const row of [...GEOGRAPHY_LIST, ...DATASET_LIST]) {
    for (const phrase of Object.keys(row.creditLinks ?? {})) assert.ok(row.attribution.includes(phrase), `${row.id}: "${phrase}"`)
  }
})

test('rows sharing a credit do not declare different links for it', () => {
  const byCredit = new Map<string, string>()
  for (const row of CREDIT_ROWS) {
    if (!Object.keys(row.links).length) continue
    const links = JSON.stringify(row.links)
    assert.equal(byCredit.get(row.credit) ?? links, links, row.credit)
    byCredit.set(row.credit, links)
  }
})

test('the polity credit links its source, its licence and its changes', () => {
  const links = creditParts(GEOGRAPHIES.polities.attribution).filter((p) => typeof p !== 'string')
  assert.deepEqual(links, [
    { label: 'Cliopatria v0.2.2', href: 'https://doi.org/10.5281/zenodo.24518977' },
    { label: 'CC BY 4.0', href: LICENSE_LINKS['CC BY 4.0'] },
    { label: 'modified', href: 'sources.html#geo-polities' },
  ])
  // the ledger has that anchor
  assert.ok(ledger().geographies.some((g) => g.anchor === 'geo-polities' && g.changes))
})

test('a phrase links only in the credit that declares it', () => {
  assert.deepEqual(creditParts('Something else, CC BY 4.0, modified'), [
    'Something else, ',
    { label: 'CC BY 4.0', href: LICENSE_LINKS['CC BY 4.0'] },
    ', modified',
  ])
  assert.deepEqual(creditParts('Cliopatria v0.2.2 elsewhere'), ['Cliopatria v0.2.2 elsewhere'])
})
