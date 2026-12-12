import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DATASET_LIST } from '../../src/app/catalog'
import { GEOGRAPHIES } from '../../src/app/geographies'
import { ledger, noteText } from '../../src/app/ledger'
import { noteHtml } from '../../src/app/notes'

test('the ledger lists every geography and dataset once, each with a unique stable anchor', () => {
  const l = ledger()
  const anchors = [...l.geographies.map((g) => g.anchor), ...l.domains.flatMap((d) => d.datasets.map((x) => x.anchor))]
  assert.equal(new Set(anchors).size, anchors.length)
  assert.equal(l.domains.reduce((n, d) => n + d.datasets.length, 0), DATASET_LIST.length)
  assert.equal(l.datasetCount, DATASET_LIST.length)
  assert.ok(anchors.includes('geo-modern') && anchors.includes('geo-polities') && anchors.includes('ds-polity'))
  for (const a of anchors) assert.match(a, /^(geo|ds)-[a-z0-9-]+$/)
})

test('the border reading note belongs to the polities geography; the dataset keeps its own one sentence', () => {
  const g = ledger().geographies.find((x) => x.anchor === 'geo-polities')!
  assert.equal(g.note?.summary, GEOGRAPHIES.polities.note)
  assert.ok(g.note?.summary.includes('control'))
  assert.ok(g.note?.detail?.includes('not clipped'))
  assert.ok(noteText(g.note!).startsWith(g.note!.summary))
  const polity = ledger().domains.flatMap((d) => d.datasets).find((d) => d.anchor === 'ds-polity')!
  assert.deepEqual(polity.note, { summary: 'Polities that coexist and share a border get different colours.' })
})

test('a note with detail is a native disclosure; without, a paragraph; text is escaped', () => {
  assert.equal(noteHtml('Short.', undefined, 'note'), '<p class="note">Short.</p>')
  assert.equal(
    noteHtml('A <b> & "c"', 'More.', 'note'),
    '<details class="note"><summary>A &lt;b&gt; &amp; &quot;c&quot;</summary><p>More.</p></details>',
  )
})
