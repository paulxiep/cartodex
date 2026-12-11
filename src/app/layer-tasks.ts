// Layer tasks: the unit of work buildLayers settles. A task loads and shapes the layers for one or
// more bindings and declares the credits it earns when it draws. Settling runs every task
// independently, so one unreachable source costs only its own layers and credits. Pure (types from
// the engine's type module, no loaders, no import.meta), so the Node tests drive it with stub loaders.

import type { FeatureCollection } from 'geojson'
import type { ResolvedLayer } from '../engine/types'

export interface Task {
  /** binding keys this task covers (all flagged if it fails). */
  keys: string[]
  /** attribution strings credited when the task draws. */
  credits: string[]
  /** index of the task's first binding in the build's input; orders credits only. */
  order: number
  /** the task's layers in draw order; empty = nothing to draw. */
  run: () => Promise<ResolvedLayer[]>
}

export interface Settled {
  /** layers of the tasks that drew, in task (draw) order. */
  layers: ResolvedLayer[]
  /** keys of the tasks that failed. */
  failed: Set<string>
  /** credits of the tasks that drew, by `order` then task order, deduplicated. */
  credits: string[]
}

/** Run every task independently and collect what drew. */
export async function settleTasks(tasks: Task[]): Promise<Settled> {
  const settled = await Promise.allSettled(tasks.map((t) => t.run()))
  const layers: ResolvedLayer[] = []
  const failed = new Set<string>()
  const drew: Task[] = []
  settled.forEach((r, i) => {
    const task = tasks[i]!
    if (r.status === 'fulfilled') {
      layers.push(...r.value)
      if (r.value.length) drew.push(task)
    } else {
      for (const k of task.keys) failed.add(k)
      const reason = r.reason instanceof Error ? r.reason.message : String(r.reason)
      console.warn(`binding ${task.keys.join(',')} unavailable: ${reason}`)
    }
  })
  // Array.prototype.sort is stable, so equal orders keep task order.
  const credits = [...new Set(drew.sort((a, b) => a.order - b.order).flatMap((t) => t.credits))]
  return { layers, failed, credits }
}

/** A geometry the base draws, with the credit it earns. */
export interface GeometrySource {
  credit: string
  load: () => Promise<FeatureCollection>
}

/**
 * The base as two independent tasks on the base primitive, both keyed `base`: the land fill, then
 * the active borders (the units stroked, unfilled). Land clearly lighter than water (sphere
 * #0d1826), borders a bright hairline. `bordersOnly` (a land-covering surface such as relief or
 * Köppen is bound) omits the land so the surface shows through, and darkens the borders to read
 * over bright surface colour. Either task can fail without taking the other with it.
 */
export function baseTasks(o: { bordersOnly: boolean; order: number; land: GeometrySource; units: GeometrySource }): Task[] {
  const borders: Task = {
    keys: ['base'],
    credits: [o.units.credit],
    order: o.order,
    run: async () => [
      {
        id: 'base-borders',
        primitive: 'base',
        features: await o.units.load(),
        style: o.bordersOnly
          ? { fill: 'none', stroke: 'rgba(15,22,32,0.6)', strokeWidth: 0.5 }
          : { fill: 'none', stroke: 'rgba(165,185,210,0.5)', strokeWidth: 0.5 },
      },
    ],
  }
  if (o.bordersOnly) return [borders]
  const land: Task = {
    keys: ['base'],
    credits: [o.land.credit],
    order: o.order,
    // One dissolved path: neighbouring land shapes leave no seam. `stroke: 'none'` is explicit: the
    // base primitive strokes by default.
    run: async () => [
      { id: 'base-land', primitive: 'base', features: await o.land.load(), style: { fill: '#2b3644', stroke: 'none', dissolve: true } },
    ],
  }
  return [land, borders]
}
