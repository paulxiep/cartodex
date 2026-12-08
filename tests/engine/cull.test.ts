import assert from 'node:assert/strict'
import { it } from 'node:test'
import type { Feature, MultiLineString, MultiPolygon, Polygon } from 'geojson'
import { visibleLayer } from '../../src/engine/lib/cull'
import type { ResolvedLayer } from '../../src/engine/types'
import { equirectangular, orthographic } from '../../src/engine/views/projections'

function rectangle(w: number, e: number, s: number, n: number): Polygon['coordinates'] {
  return [[[w, s], [w, n], [e, n], [e, s], [w, s]]]
}

function country(id: string, ...parts: MultiPolygon['coordinates']): Feature<MultiPolygon> {
  return { type: 'Feature', id, properties: {}, geometry: { type: 'MultiPolygon', coordinates: parts } }
}

// Distinct islands with overlapping longitude ranges, including a part crossing the dateline.
// Computing one geoBounds for all three reports just the western fragment near -178 degrees.
const islands = country('islands', rectangle(30, 160, 0, 2), rectangle(160, -177, 4, 6), rectangle(-178, -174, 8, 10))
const distant = country('distant', rectangle(-95, -93, 0, 2), rectangle(-92, -90, 4, 6))
const layer: ResolvedLayer = {
  id: 'land', primitive: 'base', style: {}, features: { type: 'FeatureCollection', features: [islands, distant] },
}

for (const view of [equirectangular, orthographic]) {
  it(`keeps a visible part of a dateline-spanning country on ${view.id} and still culls distant islands`, () => {
    const width = 480, height = 240
    const projector = view.build(width, height)
    const projection = projector.projection!
    projection.scale(projection.scale() * 8)
    if (view.rotatable) projection.rotate([-50, -1])
    else projection.center([50, 1])

    const visible = visibleLayer(layer, { view, projector, width, height }, 0)
    assert.deepEqual(visible.features.features.map((f) => f.id), ['islands'])
  })
}

// The same collapse for a line network: a cable whose parts overlap in longitude, one crossing the
// dateline, must stay drawn when only its eastern-hemisphere part is in view.
function polyline(...parts: MultiLineString['coordinates']): Feature<MultiLineString> {
  return { type: 'Feature', id: 'cable', properties: {}, geometry: { type: 'MultiLineString', coordinates: parts } }
}
const cable = polyline([[30, 1], [160, 1]], [[160, 5], [-177, 5]], [[-178, 9], [-174, 9]])
const lines: ResolvedLayer = { id: 'cables', primitive: 'base', style: {}, features: { type: 'FeatureCollection', features: [cable] } }

for (const view of [equirectangular, orthographic]) {
  it(`keeps a visible part of a dateline-spanning line network on ${view.id}`, () => {
    const width = 480, height = 240
    const projector = view.build(width, height)
    const projection = projector.projection!
    projection.scale(projection.scale() * 8)
    if (view.rotatable) projection.rotate([-50, -1])
    else projection.center([50, 1])

    const visible = visibleLayer(lines, { view, projector, width, height }, 0)
    assert.deepEqual(visible.features.features.map((f) => f.id), ['cable'])
  })
}
