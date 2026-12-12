import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { interiorPoint, locateInterior, planarContains, spansAt } from '../../src/engine/lib/interior'
import type { Point2, Ring2 } from '../../src/engine/lib/interior'

const inside = (rings: Ring2[]) => (p: Point2) => planarContains(rings, p)

describe('interior point (planar)', () => {
  const U: Ring2[] = [[[0, 0], [0, 10], [2, 10], [2, 2], [8, 2], [8, 10], [10, 10], [10, 0], [0, 0]]]
  const frame: Ring2[] = [[[0, 0], [0, 10], [10, 10], [10, 0], [0, 0]], [[2, 2], [8, 2], [8, 8], [2, 8], [2, 2]]]

  it('keeps an inside centre, and scans when the centre is outside (a U, a frame with a hole)', () => {
    assert.deepEqual(locateInterior(U, { contains: inside(U), centre: [1, 5] }), { point: [1, 5], stage: 'centre' })
    const u = locateInterior(U, { contains: inside(U), centre: [5, 4.08] })!
    assert.equal(u.stage, 'scan')
    assert.ok(planarContains(U, u.point))
    const f = locateInterior(frame, { contains: inside(frame), centre: [5, 5] })!
    assert.ok(planarContains(frame, f.point))
    assert.ok(!(f.point[0] > 2 && f.point[0] < 8 && f.point[1] > 2 && f.point[1] < 8)) // not in the hole
  })

  it('spans pair even-odd across holes and come widest first', () => {
    assert.deepEqual(spansAt(frame, 5), [[0, 2], [8, 10]])
    assert.deepEqual(spansAt(U, 1), [[0, 10]])
  })

  it('steps in from the longest edge when every scan candidate is refused (edges drawn curved)', () => {
    // A bar whose long edges are drawn bowed 5 up in the middle, as a great circle bows: the straight
    // scan candidates all lie below the drawn bar.
    const bar: Ring2[] = [[[0, 0], [0, 1], [100, 1], [100, 0], [0, 0]]]
    const bump = (x: number) => 5 * Math.sin((Math.PI * x) / 100)
    const contains = ([x, y]: Point2) => x >= 0 && x <= 100 && y >= bump(x) && y <= bump(x) + 1
    const along = (a: Point2, b: Point2, t: number): Point2 => {
      const x = a[0] + (b[0] - a[0]) * t
      return [x, a[1] + (b[1] - a[1]) * t + (a[1] === b[1] ? bump(x) : 0)]
    }
    const r = locateInterior(bar, { contains, centre: [50, 0.5], along })!
    assert.equal(r.stage, 'edge')
    assert.ok(contains(r.point))
  })

  it('a degenerate ring has no interior: undefined, never a point outside', () => {
    const flat: Ring2[] = [[[0, 0], [1, 1], [2, 2], [0, 0]]]
    assert.equal(interiorPoint(flat, { contains: inside(flat), centre: [1, 1] }), undefined)
    assert.equal(interiorPoint([[]], { contains: () => true }), undefined)
  })

  it('is deterministic', () => {
    const a = interiorPoint(U, { contains: inside(U), centre: [5, 4.08] })
    assert.deepEqual(interiorPoint(U, { contains: inside(U), centre: [5, 4.08] }), a)
  })
})
