// The polities fixture (tests/fixtures/polities/): 30 verbatim rows of Cliopatria v0.2.2
// (CC BY 4.0, Seshat Global History Databank, doi:10.5281/zenodo.24518977) in `source.geojson`, and
// the family the producer builds from them: `polities-index.json` plus its chunks. The step 4
// resolver tests reuse the built family. The rows were chosen for the cases the contract names:
//   - Bohemia 1305..1313: Kingdom of Bohemia (outermost group (Holy Roman Empire), listed second),
//     Kingdom of Poland and the duchies of Głogów, Jawor and Legnica in (Kingdom of Poland), the
//     composites themselves, and the RELATION row for the personal union (never drawn);
//   - units changing parent: the three duchies move from (Duchies of Poland) (1279..1304) to
//     (Kingdom of Poland) (1305..1313);
//   - Kingdom of the Franks 462..509, whose MemberOf lists the inner group first;
//   - a real gap: no record between 510 and 1278;
//   - with the small packing target below, 4 chunks, and the duchies' 1279..1304 records cross the
//     boundary between the first two.
// Selection: every row of those names meeting 1294..1325 (Bohemia set) or 462..509 (Franks set).
// Regenerate the built family after an intended producer change with UPDATE_FIXTURES=1 pnpm test.

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import { politiesFamily } from '../../scripts/sources/history/adapters/family'
import type { PolitiesFamily } from '../../scripts/sources/history/adapters/family'
import type { CliopatriaFeature } from '../../scripts/sources/history/adapters/records'
import { POLITY_PALETTE_SIZE } from '../../src/app/polities-format'

export const FIXTURE_DIR = fileURLToPath(new URL('../fixtures/polities/', import.meta.url))
const SOURCE_FILE = `${FIXTURE_DIR}source.geojson`

/** The packing target that splits the fixture into 4 chunks with a continuing record. */
export const FIXTURE_TARGET = 3000

export function fixtureFeatures(): CliopatriaFeature[] {
  return (JSON.parse(readFileSync(SOURCE_FILE, 'utf8')) as { features: CliopatriaFeature[] }).features
}

export function fixtureFamily(features: readonly CliopatriaFeature[] = fixtureFeatures(), target = FIXTURE_TARGET): PolitiesFamily {
  return politiesFamily(features, {
    source: {
      name: 'Seshat Global History Databank: Cliopatria (test subset)',
      version: 'v0.2.2',
      doi: '10.5281/zenodo.24518977',
      license: 'CC BY 4.0',
      sha256: createHash('sha256').update(readFileSync(SOURCE_FILE)).digest('hex'),
    },
    basis: 'control',
    palette: POLITY_PALETTE_SIZE,
    target,
    ceiling: 921_600,
    floors: { units: 1, records: 1 },
  })
}
