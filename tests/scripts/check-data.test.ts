// Data-family checks and the staged family write (no network): check-data on a complete family, a
// missing chunk, a wrong-fingerprint chunk, malformed indexes, and the release policy; writeFamily's
// order (chunks, then the index), its lock, generation retention and pruning, and a failure before
// the index swap leaving the previous family intact; the seed snapshot.

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { POLITIES_FAMILY, checkDir, politiesIndexProblems, politiesReleaseProblems, politiesStructureProblems } from '../../scripts/check-data'
import { diskReader, fingerprintMismatch, fingerprintedName, lockFile, pendingFile, previousFile, stagedReader, writeFamily } from '../../scripts/data-family'
import { SEED_MARKER, removalRefusal, removeSnapshot, seedSnapshot } from '../../scripts/seed-snapshot'
import { POLITIES_RELEASE } from '../../scripts/sources/history/cliopatria'
import type { PolitiesRelease } from '../../scripts/sources/history/cliopatria'
import type { StagedFamily } from '../../scripts/data-family'
import { POLITIES_INDEX_FILE } from '../../src/app/polities-format'
import type { PolitiesIndex } from '../../src/app/polities-format'
import { FIXTURE_DIR, fixtureFamily } from './polities-fixture'

const fresh = (): string => mkdtempSync(join(tmpdir(), 'cartodex-family-'))

/** A copy of the committed fixture family (index + chunks, not the source rows) in a temp dir. */
function fixtureCopy(): { dir: string; index: PolitiesIndex } {
  const dir = fresh()
  for (const f of readdirSync(FIXTURE_DIR)) if (f.startsWith('polities-')) cpSync(join(FIXTURE_DIR, f), join(dir, f))
  return { dir, index: JSON.parse(readFileSync(join(dir, POLITIES_INDEX_FILE), 'utf8')) as PolitiesIndex }
}

describe('check-data', () => {
  it('passes the complete fixture family', () => {
    const { dir } = fixtureCopy()
    assert.deepEqual(checkDir(dir), { polities: [] })
    rmSync(dir, { recursive: true })
  })

  it('reports a missing index and a missing chunk', () => {
    assert.deepEqual(checkDir(fresh()).polities, [`${POLITIES_INDEX_FILE} is missing`])
    const { dir, index } = fixtureCopy()
    unlinkSync(join(dir, index.chunks[1]!.file))
    assert.deepEqual(checkDir(dir).polities, [`${index.chunks[1]!.file} is missing`])
    rmSync(dir, { recursive: true })
  })

  it('reports a chunk whose bytes do not match its fingerprint', () => {
    const { dir, index } = fixtureCopy()
    const file = join(dir, index.chunks[0]!.file)
    const bytes = readFileSync(file)
    bytes[bytes.length - 2] = bytes[bytes.length - 2] === 0x31 ? 0x32 : 0x31 // same length, different content
    writeFileSync(file, bytes)
    const problems = checkDir(dir).polities!
    assert.equal(problems.length, 1)
    assert.match(problems[0]!, /content SHA-256 [0-9a-f]+… does not match its name/)
    rmSync(dir, { recursive: true })
  })

  it('reports index structure that breaks the year -> chunk invariant', () => {
    const index = fixtureFamily().index
    assert.deepEqual(politiesIndexProblems(index), [])
    const gap = { ...index, chunks: index.chunks.map((c, i) => (i === 1 ? { ...c, from: c.from + 1 } : c)) }
    assert.ok(politiesIndexProblems(gap).some((p) => /not the year after/.test(p)))
    const short = { ...index, chunks: index.chunks.slice(0, -1) }
    assert.ok(politiesIndexProblems(short).some((p) => /last chunk ends/.test(p)))
    const colours = { ...index, units: index.units.map(([n]) => [n, index.palette] as const) }
    assert.ok(politiesIndexProblems(colours).some((p) => /colour < palette/.test(p)))
    const basis = { ...index, bases: ['occupied'] }
    assert.ok(politiesIndexProblems(basis).some((p) => /known basis/.test(p)))
    assert.ok(politiesIndexProblems({ ...index, bases: ['control', 'control'] }).some((p) => /without repeats/.test(p)))
  })

  it('is bounded by the file, not by the years written in it', () => {
    const index = fixtureFamily().index
    // 2^53 is an integer no `year + 1` can step past: a walk over the range would never end.
    const huge = { ...index, range: [index.range[0], 2 ** 53], chunks: index.chunks.map((c, i, all) => (i === all.length - 1 ? { ...c, to: 2 ** 53 } : c)) }
    const started = performance.now()
    const problems = politiesIndexProblems(huge)
    assert.ok(performance.now() - started < 1000, 'returned at once')
    assert.ok(problems.some((p) => /range must be two safe integers/.test(p)), problems.join('\n'))
    // A range that is valid but vast is checked by its chunks, not year by year.
    const wide = { ...index, range: [index.range[0], Number.MAX_SAFE_INTEGER], chunks: index.chunks.map((c, i, all) => (i === all.length - 1 ? { ...c, to: Number.MAX_SAFE_INTEGER } : c)) }
    const again = performance.now()
    assert.deepEqual(politiesIndexProblems(wide), [])
    assert.ok(performance.now() - again < 1000, 'returned at once')
  })

  it('recomputes the change years from the records in the chunks', () => {
    const { dir, index } = fixtureCopy()
    const write = (changes: readonly number[]): void => writeFileSync(join(dir, POLITIES_INDEX_FILE), JSON.stringify({ ...index, changes }))
    // Well-formed on its own (sorted, in range, starting at the range's start), but not the records' changes:
    write([index.range[0]])
    assert.deepEqual(politiesIndexProblems({ ...index, changes: [index.range[0]] }), [])
    const dropped = checkDir(dir).polities!
    assert.equal(dropped.length, 1)
    assert.match(dropped[0]!, new RegExp(`changes lists 1 years, the records in the chunks imply ${index.changes.length}; ${index.changes.length - 1} missing`))
    // A year at which no record starts or has just ended:
    const invented = index.changes.findIndex((y, i) => i > 0 && y - index.changes[i - 1]! > 1)
    assert.ok(invented > 0, 'the fixture has a span longer than a year')
    write([...index.changes.slice(0, invented), index.changes[invented]! - 1, ...index.changes.slice(invented)])
    assert.match(checkDir(dir).polities!.join(), /1 not a change in any record/)
    write(index.changes)
    assert.deepEqual(checkDir(dir).polities, [])
    rmSync(dir, { recursive: true })
  })

  it('names members by content fingerprint', () => {
    const bytes = new TextEncoder().encode('{"x":1}')
    const name = fingerprintedName('polities', bytes)
    assert.match(name, /^polities-[0-9a-f]{16}\.json$/)
    assert.equal(fingerprintMismatch('polities', name, bytes), undefined)
    assert.match(fingerprintMismatch('polities', name, new TextEncoder().encode('{"x":2}'))!, /does not match/)
  })
})

describe('writeFamily', () => {
  const staged = (): StagedFamily => fixtureFamily().staged

  it('writes a valid family and checks clean', () => {
    const dir = fresh()
    const s = staged()
    const result = writeFamily(dir, s, POLITIES_FAMILY)
    assert.deepEqual(result.written.sort(), s.members.map((m) => m.file).sort())
    assert.deepEqual(checkDir(dir), { polities: [] })
    // a second write changes nothing
    assert.deepEqual(writeFamily(dir, s, POLITIES_FAMILY), { written: [], unchanged: s.members.map((m) => m.file), pruned: [] })
    rmSync(dir, { recursive: true })
  })

  it('refuses an invalid staged family before writing anything', () => {
    const dir = fresh()
    const s = staged()
    const broken: StagedFamily = { ...s, members: s.members.slice(1) }
    assert.throws(() => writeFamily(dir, broken, POLITIES_FAMILY), /staged family is invalid: .* is missing/)
    assert.deepEqual(readdirSync(dir), [])
    rmSync(dir, { recursive: true })
  })

  it('keeps the previous family when a rebuild fails before the index swap, and removes what it wrote', () => {
    const dir = fresh()
    // the previous generation: the same rows packed into one chunk
    const previous = fixtureFamily(undefined, 921_600).staged
    writeFamily(dir, previous, POLITIES_FAMILY)
    const before = readdirSync(dir).sort()
    assert.equal(before.length, 2)
    // the next generation (4 chunks) fails after its chunks are written and verified, before the swap
    const next = fixtureFamily().staged
    let staged = false
    assert.throws(
      () => writeFamily(dir, next, POLITIES_FAMILY, {
        beforeSwap: () => {
          staged = next.members.every((m) => existsSync(join(dir, m.file)))
          throw new Error('injected failure')
        },
      }),
      /injected failure/,
    )
    assert.ok(staged, 'the new chunks were on disk when the failure hit')
    assert.deepEqual(new Uint8Array(readFileSync(join(dir, POLITIES_INDEX_FILE))), previous.index.bytes, 'the index was not replaced')
    assert.deepEqual(checkDir(dir), { polities: [] }, 'the previous index and its chunk still verify')
    assert.deepEqual(readdirSync(dir).sort(), before, 'the new chunks were removed')
    rmSync(dir, { recursive: true })
  })

  it('removes chunks written by a failed run that the previous index does not name', () => {
    const dir = fresh()
    const s = staged()
    // the previous generation: only the first chunk exists, under an index that names just it
    const prevIndex = JSON.parse(new TextDecoder().decode(s.index.bytes)) as PolitiesIndex
    writeFileSync(join(dir, s.members[0]!.file), s.members[0]!.bytes)
    writeFileSync(join(dir, POLITIES_INDEX_FILE), JSON.stringify({ ...prevIndex, chunks: [prevIndex.chunks[0]] }))
    assert.throws(() => writeFamily(dir, s, POLITIES_FAMILY, { beforeSwap: () => { throw new Error('boom') } }), /boom/)
    assert.deepEqual(readdirSync(dir).sort(), [POLITIES_INDEX_FILE, s.members[0]!.file].sort())
    rmSync(dir, { recursive: true })
  })

  it('prunes members the new index does not name, after the swap', () => {
    const dir = fresh()
    const s = staged()
    const stale = new TextEncoder().encode('{"stale":true}')
    const staleName = fingerprintedName('polities', stale)
    writeFileSync(join(dir, staleName), stale)
    writeFileSync(join(dir, 'world-110m.json'), '{}') // not a member: never touched
    const result = writeFamily(dir, s, POLITIES_FAMILY)
    assert.deepEqual(result.pruned, [staleName])
    assert.ok(!existsSync(join(dir, staleName)))
    assert.ok(existsSync(join(dir, 'world-110m.json')))
    assert.deepEqual(stagedReader(s)(POLITIES_INDEX_FILE), new Uint8Array(readFileSync(join(dir, POLITIES_INDEX_FILE))))
    rmSync(dir, { recursive: true })
  })
})

describe('release policy', () => {
  const fixtureRead = () => diskReader(FIXTURE_DIR)

  it('accepts the fixture as a well-formed family but not as the release', () => {
    assert.deepEqual(politiesStructureProblems(fixtureRead()), [])
    const problems = politiesReleaseProblems(fixtureRead())
    assert.ok(problems.some((p) => /source name is .*test subset.*the release pins/.test(p)), problems.join('\n'))
    assert.ok(problems.some((p) => /source sha256/.test(p)))
    assert.ok(problems.some((p) => /6 units, below the floor of 1500/.test(p)))
    assert.ok(problems.some((p) => /14 records in the chunks, below the floor of 11000/.test(p)))
  })

  it('passes a family that meets the policy, and enforces the ceiling', () => {
    const fam = fixtureFamily()
    const index = fam.index
    const policy: PolitiesRelease = { source: index.source, floors: { units: 6, records: 14 }, ceiling: 921_600, palette: index.palette, range: index.range, basis: 'control' }
    assert.deepEqual(politiesReleaseProblems(stagedReader(fam.staged), policy), [])
    assert.deepEqual(politiesReleaseProblems(stagedReader(fam.staged), { ...policy, floors: { units: 6, records: 15 } }), [
      'polities-index.json: 14 records in the chunks, below the floor of 15',
    ])
    const tight = politiesReleaseProblems(stagedReader(fam.staged), { ...policy, ceiling: 2000 })
    assert.equal(tight.filter((p) => /over the 2000-byte ceiling/.test(p)).length, 3)
    assert.match(politiesReleaseProblems(stagedReader(fam.staged), { ...policy, palette: 10 }).join(), /palette of 12, the release uses 10/)
    assert.match(politiesReleaseProblems(stagedReader(fam.staged), { ...policy, range: [index.range[0], index.range[1] + 1] }).join(), /range is .*the release serves/)
    assert.deepEqual(POLITIES_RELEASE.floors, { units: 1500, records: 11000 })
    assert.deepEqual(POLITIES_RELEASE.range, [-3400, 2024])
    assert.equal(POLITIES_RELEASE.basis, 'control')
  })

  it('refuses an index that serves another border basis than the release', () => {
    // Structurally fine, and every fingerprinted chunk untouched; but the app asks for its
    // geography's basis, so this index would draw a map with no polities on it.
    const fam = fixtureFamily()
    const policy: PolitiesRelease = { source: fam.index.source, floors: { units: 6, records: 14 }, ceiling: 921_600, palette: fam.index.palette, range: fam.index.range, basis: 'control' }
    const index = { ...fam.index, bases: ['sovereign'] }
    const staged = { ...fam.staged, index: { ...fam.staged.index, bytes: new TextEncoder().encode(JSON.stringify(index)) } }
    assert.deepEqual(politiesStructureProblems(stagedReader(staged)), [])
    assert.deepEqual(politiesReleaseProblems(stagedReader(staged), policy), [
      'polities-index.json: bases is ["sovereign"], the release serves exactly ["control"]',
    ])
    assert.match(politiesReleaseProblems(stagedReader(fam.staged), { ...policy, basis: 'claim' }).join(), /the release serves exactly \["claim"\]/)
  })

  it('fails an index without a source at both levels', () => {
    const fam = fixtureFamily()
    const { source: _, ...rest } = fam.index
    void _
    const bytes = new TextEncoder().encode(JSON.stringify(rest))
    const read = (f: string) => (f === POLITIES_INDEX_FILE ? bytes : stagedReader(fam.staged)(f))
    assert.match(politiesStructureProblems(read).join('\n'), /source must name/)
    assert.match(politiesReleaseProblems(read).join('\n'), /source must name/)
  })

  it('reports malformed index shapes as problems instead of throwing', () => {
    const index = fixtureFamily().index as unknown as Record<string, unknown>
    const shapes: unknown[] = [
      null,
      [],
      'index',
      42,
      { ...index, chunks: { 0: index['chunks'] } },
      { ...index, chunks: [null, 1] },
      { ...index, chunks: [{ from: 'a', to: 2, file: 3, bytes: -1 }] },
      { ...index, units: 'x' },
      { ...index, units: [null, ['a'], ['b', 1.5]] },
      { ...index, changes: {} },
      { ...index, range: 'all' },
      { ...index, source: null },
    ]
    for (const shape of shapes) {
      const bytes = new TextEncoder().encode(JSON.stringify(shape))
      const read = (f: string) => (f === POLITIES_INDEX_FILE ? bytes : undefined)
      let problems: string[] = []
      assert.doesNotThrow(() => {
        problems = POLITIES_FAMILY.release(read)
      }, JSON.stringify(shape))
      assert.ok(problems.length > 0, `problems for ${JSON.stringify(shape).slice(0, 60)}`)
      assert.doesNotThrow(() => politiesIndexProblems(shape))
    }
    // a malformed chunk body is a problem too
    const fam = fixtureFamily()
    const junk = new TextEncoder().encode('{"type":"Topology","objects":{"polities":{"type":"GeometryCollection","geometries":{}}}}')
    const read = (f: string) => (f === fam.index.chunks[0]!.file ? junk : stagedReader(fam.staged)(f))
    assert.ok(POLITIES_FAMILY.check(read).length > 0)
  })

  it('lets writeFamily replace a family whose index is malformed', () => {
    const dir = fresh()
    writeFileSync(join(dir, POLITIES_INDEX_FILE), JSON.stringify({ chunks: { a: 1 } }))
    writeFamily(dir, fixtureFamily().staged, POLITIES_FAMILY)
    assert.deepEqual(checkDir(dir), { polities: [] })
    rmSync(dir, { recursive: true })
  })
})

describe('writeFamily lock and generations', () => {
  const gen = (target: number) => fixtureFamily(undefined, target).staged
  const members = (s: StagedFamily) => s.members.map((m) => m.file)

  it('fails a second, overlapping writer on the lock and keeps the first writer\'s family whole', () => {
    const dir = fresh()
    const a = gen(3000)
    const b = gen(921_600)
    let bError = ''
    writeFamily(dir, a, POLITIES_FAMILY, {
      beforeSwap: () => {
        try {
          writeFamily(dir, b, POLITIES_FAMILY)
        } catch (e) {
          bError = (e as Error).message
        }
      },
    })
    assert.match(bError, /another write holds .*\.polities-index\.json\.lock \(pid \d+ on .* since .*\)\. If no build is running, the lock is stale: delete that file/)
    assert.deepEqual(new Uint8Array(readFileSync(join(dir, POLITIES_INDEX_FILE))), a.index.bytes)
    assert.deepEqual(checkDir(dir), { polities: [] })
    for (const f of members(a)) assert.ok(existsSync(join(dir, f)), f)
    assert.ok(!existsSync(join(dir, lockFile(POLITIES_FAMILY))), 'the lock is released')
    // after the first writer, the second can run
    writeFamily(dir, b, POLITIES_FAMILY)
    assert.deepEqual(checkDir(dir), { polities: [] })
    rmSync(dir, { recursive: true })
  })

  it('refuses to write while a (stale) lock exists, and runs once it is removed', () => {
    const dir = fresh()
    writeFileSync(join(dir, lockFile(POLITIES_FAMILY)), 'pid 1 on crashed-host since 2026-01-01T00:00:00Z\n')
    assert.throws(() => writeFamily(dir, gen(3000), POLITIES_FAMILY), /pid 1 on crashed-host/)
    assert.equal(readdirSync(dir).length, 1, 'nothing written')
    unlinkSync(join(dir, lockFile(POLITIES_FAMILY)))
    writeFamily(dir, gen(3000), POLITIES_FAMILY)
    assert.deepEqual(checkDir(dir), { polities: [] })
    rmSync(dir, { recursive: true })
  })

  it('keeps the replaced generation until the one after, then prunes it', () => {
    const dir = fresh()
    const g1 = gen(3000) // 4 chunks
    const g2 = gen(921_600) // 1 chunk
    const g3 = gen(5000) // 2 chunks
    for (const [x, y] of [[g1, g2], [g2, g3], [g1, g3]] as const) assert.equal(members(x).filter((f) => members(y).includes(f)).length, 0)
    writeFamily(dir, g1, POLITIES_FAMILY)
    assert.ok(!existsSync(join(dir, previousFile(POLITIES_FAMILY))))
    const r2 = writeFamily(dir, g2, POLITIES_FAMILY)
    assert.deepEqual(r2.pruned, [])
    for (const f of members(g1)) assert.ok(existsSync(join(dir, f)), `${f} kept for readers of the replaced index`)
    assert.deepEqual(new Uint8Array(readFileSync(join(dir, previousFile(POLITIES_FAMILY)))), g1.index.bytes)
    const r3 = writeFamily(dir, g3, POLITIES_FAMILY)
    assert.deepEqual(r3.pruned, [...members(g1)].sort())
    for (const f of [...members(g2), ...members(g3)]) assert.ok(existsSync(join(dir, f)), f)
    // rewriting the same generation keeps the older previous generation on record
    assert.deepEqual(writeFamily(dir, g3, POLITIES_FAMILY).pruned, [])
    for (const f of members(g2)) assert.ok(existsSync(join(dir, f)), f)
    // no dotfile is a .json file, so none is served, uploaded or snapshotted
    assert.ok(readdirSync(dir).filter((f) => f.startsWith('.')).every((f) => !f.endsWith('.json')))
    rmSync(dir, { recursive: true })
  })

  it('leaves the previous index resolvable after a failure before the swap', () => {
    const dir = fresh()
    writeFamily(dir, gen(921_600), POLITIES_FAMILY)
    assert.throws(() => writeFamily(dir, gen(3000), POLITIES_FAMILY, { beforeSwap: () => { throw new Error('x') } }), /x/)
    assert.deepEqual(checkDir(dir), { polities: [] })
    assert.ok(!existsSync(join(dir, lockFile(POLITIES_FAMILY))))
    rmSync(dir, { recursive: true })
  })
})

describe('retention across interrupted swaps', () => {
  const gen = (target: number) => fixtureFamily(undefined, target).staged
  const members = (st: StagedFamily) => st.members.map((m) => m.file)
  const all = (dir: string, files: string[]) => files.every((f) => existsSync(join(dir, f)))
  const g0 = gen(921_600) // 1 chunk
  const g1 = gen(3000) // 4 chunks
  const g2 = gen(5000) // 2 chunks

  it('a failure at the index write, then an unchanged retry, keeps the previous generation', () => {
    const dir = fresh()
    writeFamily(dir, g0, POLITIES_FAMILY)
    writeFamily(dir, g1, POLITIES_FAMILY) // previous = g0
    assert.throws(() => writeFamily(dir, g2, POLITIES_FAMILY, { beforeIndexWrite: () => { throw new Error('index write failed') } }), /index write failed/)
    assert.deepEqual(new Uint8Array(readFileSync(join(dir, POLITIES_INDEX_FILE))), g1.index.bytes)
    assert.deepEqual(new Uint8Array(readFileSync(join(dir, previousFile(POLITIES_FAMILY)))), g0.index.bytes, 'previous not overwritten before a swap')
    assert.ok(!members(g2).some((f) => existsSync(join(dir, f))), 'the failed generation was rolled back')
    const retry = writeFamily(dir, g1, POLITIES_FAMILY)
    assert.deepEqual(retry.pruned, [])
    assert.ok(all(dir, members(g0)) && all(dir, members(g1)))
    rmSync(dir, { recursive: true })
  })

  it('a crash after the swap but before the promote is finished by the next write', () => {
    const dir = fresh()
    writeFamily(dir, g0, POLITIES_FAMILY)
    writeFamily(dir, g1, POLITIES_FAMILY)
    assert.throws(() => writeFamily(dir, g2, POLITIES_FAMILY, { beforePromote: () => { throw new Error('crash') } }), /crash/)
    // swapped: g2 live, g1 pending, g0 still recorded; nothing pruned, nothing rolled back
    assert.deepEqual(new Uint8Array(readFileSync(join(dir, POLITIES_INDEX_FILE))), g2.index.bytes)
    assert.ok(all(dir, [...members(g0), ...members(g1), ...members(g2)]))
    assert.deepEqual(checkDir(dir), { polities: [] })
    // the next write (unchanged) promotes pending: g1 becomes previous, g0 goes
    const next = writeFamily(dir, g2, POLITIES_FAMILY)
    assert.deepEqual(new Uint8Array(readFileSync(join(dir, previousFile(POLITIES_FAMILY)))), g1.index.bytes)
    assert.ok(!existsSync(join(dir, pendingFile(POLITIES_FAMILY))))
    assert.deepEqual(next.pruned, [...members(g0)].sort())
    assert.ok(all(dir, [...members(g1), ...members(g2)]))
    rmSync(dir, { recursive: true })
  })

  it('a pending record equal to the live index is dropped, keeping the recorded previous', () => {
    const dir = fresh()
    writeFamily(dir, g0, POLITIES_FAMILY)
    writeFamily(dir, g1, POLITIES_FAMILY) // previous = g0
    writeFileSync(join(dir, pendingFile(POLITIES_FAMILY)), g1.index.bytes) // as if the swap to some g2 never happened
    writeFileSync(join(dir, `.${members(g1)[0]}.tmp-999`), 'partial') // a crashed member write
    const r = writeFamily(dir, g1, POLITIES_FAMILY)
    assert.deepEqual(r.pruned, [])
    assert.deepEqual(new Uint8Array(readFileSync(join(dir, previousFile(POLITIES_FAMILY)))), g0.index.bytes)
    assert.ok(!existsSync(join(dir, pendingFile(POLITIES_FAMILY))))
    assert.ok(!existsSync(join(dir, `.${members(g1)[0]}.tmp-999`)), 'leftover temp removed under the lock')
    assert.ok(all(dir, [...members(g0), ...members(g1)]))
    rmSync(dir, { recursive: true })
  })
})

describe('seed snapshot', () => {
  // seedSnapshot's root (the repository in production) is a temp dir here.
  const setup = () => {
    const root = fresh()
    const data = join(root, 'data')
    cpSync(fixtureCopy().dir, data, { recursive: true })
    return { root, data, parent: join(root, 'seed.local') }
  }

  it('refuses invalid input without touching the parent: no child, existing files untouched', () => {
    const { root, data, parent } = setup()
    mkdirSync(parent)
    writeFileSync(join(parent, 'unrelated.json'), 'keep me')
    const r = seedSnapshot(data, parent, [], root) // the fixture is not the release
    assert.equal(r.child, undefined)
    assert.ok(r.problems.some((p) => /source name/.test(p)))
    assert.deepEqual(readdirSync(parent), ['unrelated.json'])
    assert.equal(readFileSync(join(parent, 'unrelated.json'), 'utf8'), 'keep me')
    rmSync(root, { recursive: true })
  })

  it('fails on a required file missing from the input, before creating anything', () => {
    const { root, data, parent } = setup()
    const policyFree = seedSnapshot(data, parent, ['sst-12.json'], root)
    assert.ok(policyFree.problems.some((p) => /required snapshot sst-12\.json is not in/.test(p)))
    assert.ok(!existsSync(parent))
    rmSync(root, { recursive: true })
  })

  it('refuses a seed directory that overlaps the data or lies outside the repository', () => {
    const { root, data } = setup()
    assert.match(seedSnapshot(data, join(data, 'seed'), [], root).problems[0]!, /overlap/)
    assert.match(seedSnapshot(data, root, [], root).problems[0]!, /inside/)
    assert.match(seedSnapshot(data, join(tmpdir(), 'elsewhere'), [], root).problems[0]!, /inside/)
    rmSync(root, { recursive: true })
  })

  it('removes only its own marked run- children', () => {
    const { root, parent } = setup()
    mkdirSync(join(parent, 'run-abcdef'), { recursive: true })
    writeFileSync(join(parent, 'run-abcdef', 'x.json'), '{}')
    assert.match(removalRefusal(parent, join(parent, 'run-abcdef'))!, /no seed-snapshot marker/)
    assert.match(removalRefusal(parent, parent)!, /not a direct child/)
    assert.match(removalRefusal(parent, join(root, 'data'))!, /not a direct child/)
    mkdirSync(join(parent, 'other'))
    writeFileSync(join(parent, 'other', SEED_MARKER), 'cartodex seed-snapshot run\n')
    assert.match(removalRefusal(parent, join(parent, 'other'))!, /not a run-XXXXXX/)
    assert.throws(() => removeSnapshot(parent, join(parent, 'run-abcdef')), /refusing/)
    assert.ok(existsSync(join(parent, 'run-abcdef', 'x.json')))
    rmSync(root, { recursive: true })
  })

  it('creates a private, verified, marked child per run, under the lock, and removes it on request', () => {
    const { root, data, parent } = setup()
    // the fixture is a well-formed family but not the release: check the mechanics at structure level
    const families = { polities: { ...POLITIES_FAMILY, release: POLITIES_FAMILY.check } }
    writeFileSync(join(data, 'koppen.json'), '{}')
    writeFileSync(join(data, 'polities-0000000000000000.json'), '{}') // unreferenced: left out
    const a = seedSnapshot(data, parent, ['koppen.json'], root, families)
    const b = seedSnapshot(data, parent, ['koppen.json'], root, families)
    assert.deepEqual([a.problems, b.problems], [[], []])
    assert.notEqual(a.child, b.child)
    for (const child of [a.child!, b.child!]) {
      assert.match(child, /run-[A-Za-z0-9]{6}$/)
      assert.deepEqual(checkDir(child), { polities: [] })
      assert.ok(existsSync(join(child, SEED_MARKER)) && existsSync(join(child, 'koppen.json')))
      assert.ok(!existsSync(join(child, 'polities-0000000000000000.json')))
    }
    // a truncated non-family snapshot is refused, nothing created
    writeFileSync(join(data, 'sst-01.json'), '{"type":"FeatureColl')
    assert.match(seedSnapshot(data, parent, [], root, families).problems.join(), /sst-01\.json is not valid JSON/)
    assert.equal(readdirSync(parent).length, 2)
    unlinkSync(join(data, 'sst-01.json'))
    // a family whose lock is held (a build mid-swap) is refused, nothing created
    writeFileSync(join(data, lockFile(POLITIES_FAMILY)), 'pid 7 on builder\n')
    const locked = seedSnapshot(data, parent, [], root, families)
    assert.match(locked.problems.join(), /another write holds/)
    assert.equal(readdirSync(parent).length, 2)
    removeSnapshot(parent, a.child!)
    assert.deepEqual(readdirSync(parent), [basename(b.child!)])
    rmSync(root, { recursive: true })
  })
})
