// The year axis of a temporal geography: which year a map shows, how it reads, and how the year
// control steps. Pure (no DOM), so the composer's control, the state contract and the Node tests use
// one rule. The calendar is the polities contract's (polities-format.ts): signed years, negative for
// BCE, year 0 skipped (it reads as 1 BCE). The axis is read from the geography's manifest.

import { canonicalYear, spanAt } from './polities-format'

/** What the year control needs from a temporal geography's manifest. */
export interface YearAxis {
  /** first and last year served, inclusive */
  range: readonly [first: number, last: number]
  /** sorted years at which the drawn state changes; the first is `range[0]` */
  changes: readonly number[]
}

const SIGNED_INTEGER = /^-?\d+$/

/**
 * A strictly written signed integer (`-44`, `1305`; no `+`, decimals, exponents or spaces), as
 * written: 0 stays 0 (callers decide what it means). A well-formed integer too large to represent
 * exactly is kept as the largest safe integer of its sign, so an axis clamps it to that end.
 */
export function parseSignedYear(raw: string): number | undefined {
  if (!SIGNED_INTEGER.test(raw)) return undefined
  return Math.max(-Number.MAX_SAFE_INTEGER, Math.min(Number.MAX_SAFE_INTEGER, Number(raw)))
}

/**
 * The year the year box commits for what it holds, or undefined when it holds no well-formed year.
 * A 0 means the user crossed the gap between 1 BCE and 1 CE (the spinner or an arrow key stepping
 * from either side lands on 0, which the calendar skips): from 1 BCE it goes on to 1 CE, otherwise
 * to 1 BCE. Anything else resolves on the axis (clamped to its range).
 */
export function yearFromInput(raw: string, current: number | undefined, axis: YearAxis): number | undefined {
  const typed = parseSignedYear(raw.trim())
  if (typed === undefined) return undefined
  return resolveYear(axis, typed === 0 ? (current === -1 ? 1 : -1) : typed)
}

/**
 * The year a map shows for a requested one: absent (or not a number) → the axis's last year;
 * out of range → clamped to it; 0 → 1 BCE. Once an axis is known the state always holds this
 * value, so the hash pins the year actually shown.
 */
export function resolveYear(axis: YearAxis, requested: number | undefined): number {
  const [first, last] = axis.range
  if (requested === undefined || Number.isNaN(requested)) return last
  return canonicalYear(Math.min(last, Math.max(first, Math.trunc(requested))))
}

/** A year as read: `44 BCE`, `1 CE`; 0 reads as `1 BCE`. */
export function formatYear(year: number): string {
  const y = canonicalYear(year)
  return y < 0 ? `${-y} BCE` : `${y} CE`
}

/** The span of years the displayed state covers (from `spanAt`), as read: `1305 CE – 1313 CE`, or one
 *  year alone. Empty outside the axis. */
export function spanLabel(axis: YearAxis, year: number): string {
  const span = spanAt(axis, year)
  if (!span) return ''
  const [from, to] = span
  return from === to ? formatYear(from) : `${formatYear(from)} – ${formatYear(to)}`
}

/** What the year control shows for a drawn year. `inputValue` is undefined while the box has focus:
 *  a render landing mid-typing must not overwrite what the user is typing. */
export interface YearControlView {
  sliderMax: string
  sliderValue: string
  inputMin: string
  inputMax: string
  inputValue: string | undefined
  span: string
  spanTitle: string
  prevDisabled: boolean
  nextDisabled: boolean
}

export function yearControlView(axis: YearAxis, year: number, inputFocused: boolean): YearControlView {
  return {
    sliderMax: String(axis.changes.length - 1),
    sliderValue: String(changeIndex(axis, year)),
    inputMin: String(axis.range[0]),
    inputMax: String(axis.range[1]),
    inputValue: inputFocused ? undefined : String(year),
    span: spanLabel(axis, year),
    spanTitle: `Showing ${formatYear(year)}: the borders drawn hold unchanged over this span of the source`,
    prevDisabled: stepChange(axis, year, -1) === undefined,
    nextDisabled: stepChange(axis, year, 1) === undefined,
  }
}

/** Index of the change point that starts the state containing `year` (0 before the first). The
 *  slider's position. */
export function changeIndex(axis: YearAxis, year: number): number {
  const y = canonicalYear(year)
  let i = 0
  // Binary search for the last change <= y.
  let lo = 0
  let hi = axis.changes.length - 1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (axis.changes[mid]! <= y) {
      i = mid
      lo = mid + 1
    } else hi = mid - 1
  }
  return i
}

/** The nearest change point strictly before (`-1`) or after (`1`) `year`, or undefined at the end of
 *  the axis. From inside a state, "previous" returns to the state's own start. */
export function stepChange(axis: YearAxis, year: number, dir: -1 | 1): number | undefined {
  const y = canonicalYear(year)
  if (dir === 1) return axis.changes.find((c) => c > y)
  let before: number | undefined
  for (const c of axis.changes) {
    if (c >= y) break
    before = c
  }
  return before
}
