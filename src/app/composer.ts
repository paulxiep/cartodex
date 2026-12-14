// The composer: pick a View, then bind datasets into display Channels, and the engine
// recomposes. Each channel is a slot: single-occupancy channels (choropleth, area, bubble)
// are a dropdown (one dataset or none — a second choice replaces the first); multi-occupancy
// channels (markers, arcs) are a checklist; base is a structural on/off. Channels the active
// view cannot render (e.g. area off an equal-area base) are disabled via compatible(). State
// lives in the URL hash so any combination is shareable/deep-linkable.
//
// Every state change requests an apply. A request invalidates any apply in flight at once (it can
// no longer touch the map, hash, controls, credits or error flags), and requests made while one is
// in flight coalesce into a single follow-up of the latest state, so a rapid scrub renders the year
// the user stopped on rather than every year passed.
//
// Two kinds of control state. The inputs (geography, view, channel selections and which options are
// selectable, the month) follow the REQUESTED state at once, and every edit goes through the pure
// state edits (state-edits.ts), which refuse a binding the requested geography cannot bind. What
// describes the drawn map (the year control's axis and span, credits, the geography's reading note,
// error flags, the legend) follows the LANDED render only.

import { createMap, getView, compatible, VIEW_LIST, CHANNEL_LIST } from '../engine'
import { VIEW_META } from '../engine/views/meta'
import type { Channel, MapHandle, ViewId } from '../engine'
import { acceptsBinding, usableFirst } from './binding-policy'
import { LICENSE_LINKS, creditParts } from './credits'
import { GEOGRAPHIES, GEOGRAPHY_LIST, isGeographyId } from './geographies'
import type { GeographyId } from './geographies'
import { yearAxisOf } from './geography-providers'
import { parseHash, normalizeState, taxonomyFor } from './hash'
import { buildLayers, bindingKey, tierChangeAffects } from './layers'
import { DEFAULT_TIER, tierFor } from './tiers'
import type { Tier } from './tiers'
import { renderLegend } from './legend'
import { DATASETS, datasetsOfKind, DOMAIN_ORDER, DOMAIN_LABELS } from './catalog'
import type { Dataset } from './catalog'
import { SOURCES_PAGE } from './ledger'
import { noteHtml } from './notes'
import { PRESETS, presetState } from './presets'
import { landedState, withBase, withGeography, withLabels, withMulti, withOutline, withSingle } from './state-edits'
import { toHash, yearGeography } from './state'
import type { Binding, State } from './state'
import { VERSION } from './version'
import { stepChange, yearControlView, yearFromInput } from './year-axis'
import type { YearAxis } from './year-axis'

const DEFAULT: State = presetState(PRESETS[0]!)

// How long requests made during an apply wait for it before the latest state starts anyway: they
// coalesce into one follow-up, and a stalled fetch delays the next render by at most this.
const COALESCE_MS = 200

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

// Group a channel's candidate datasets by domain, in taxonomy order, for <optgroup>s.
function byDomain(datasets: Dataset[]): Array<{ label: string; datasets: Dataset[] }> {
  return DOMAIN_ORDER.map((d) => ({
    label: DOMAIN_LABELS[d],
    datasets: datasets.filter((ds) => ds.domain === d),
  })).filter((g) => g.datasets.length > 0)
}

function esc(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
}

const LICENSE_HREFS = new Set(Object.values(LICENSE_LINKS))

// Show a reading note in `host` (hidden when there is none). Re-rendered only when the note itself
// changes, so a disclosure the reader opened stays open across renders.
function renderNote(host: HTMLElement, summary: string | undefined, detail: string | undefined): void {
  const html = summary ? noteHtml(summary, detail, 'note') : ''
  if (host.dataset['note'] !== html) {
    host.innerHTML = html
    host.dataset['note'] = html
  }
  host.hidden = !summary
}

// The credit line: credits joined by a separator, each licence name a link to its deed. Built from
// DOM nodes (credit text is never parsed as HTML).
function renderCredits(el: HTMLElement, credits: readonly string[]): void {
  const nodes: Node[] = []
  credits.forEach((credit, i) => {
    if (i > 0) nodes.push(document.createTextNode('  ·  '))
    for (const part of creditParts(credit)) {
      if (typeof part === 'string') nodes.push(document.createTextNode(part))
      else {
        const a = document.createElement('a')
        a.href = part.href
        a.textContent = part.label
        a.target = '_blank'
        a.rel = LICENSE_HREFS.has(part.href) ? 'license noopener' : 'noopener'
        nodes.push(a)
      }
    }
  })
  el.replaceChildren(...nodes)
}

// Static markup for one channel slot. The options never change; refreshInputs sets their value,
// enabled and checked state, and lists a select's groups with the usable ones first (data-order
// keeps each group's catalog position).
function channelSlotHtml(ch: Channel): string {
  if (ch.capacity === 'structural') {
    return `
      <div class="channel-slot" data-channel="${ch.id}">
        <label class="channel-row"><input type="checkbox" data-role="base" /> <span>${esc(ch.label)}</span></label>
      </div>`
  }
  const datasets = ch.datasetKind ? datasetsOfKind(ch.datasetKind) : []
  if (ch.capacity === 'single') {
    const groups = byDomain(datasets)
      .map(
        (g, i) =>
          `<optgroup label="${esc(g.label)}" data-order="${i}">${g.datasets
            .map((d) => `<option value="${d.id}">${esc(d.label)}</option>`)
            .join('')}</optgroup>`,
      )
      .join('')
    return `
      <div class="channel-slot" data-channel="${ch.id}">
        <label class="channel-head">${esc(ch.label)}</label>
        <select data-role="single">
          <option value="">— none —</option>
          ${groups}
        </select>
        <div data-role="note" hidden></div>
      </div>`
  }
  // multi: render the channel's taxonomy as an indented tree - parents (Seaports, Cargo,
  // Non-cargo) with their children one level deeper; datasets outside the taxonomy are flat roots.
  // Selecting a node cascades through the taxonomy (wired in toggleMulti).
  const row = (d: Dataset, depth: number): string =>
    `<label class="channel-row" style="padding-left:${depth * 16}px"><input type="checkbox" data-role="multi" value="${d.id}" /> <span>${esc(d.label)}</span></label>`
  const tax = taxonomyFor(ch.id)
  const childIds = new Set(Object.values(tax).flat())
  const byId = new Map(datasets.map((d) => [d.id, d]))
  const done = new Set<string>()
  const parts: string[] = []
  const emit = (d: Dataset, depth: number): void => {
    if (done.has(d.id)) return
    done.add(d.id)
    parts.push(row(d, depth))
    for (const cid of tax[d.id] ?? []) {
      const c = byId.get(cid)
      if (c) emit(c, depth + 1)
    }
  }
  for (const d of datasets) if (!childIds.has(d.id)) emit(d, 0)
  for (const d of datasets) emit(d, 0) // any strays (shouldn't happen)
  return `
    <div class="channel-slot" data-channel="${ch.id}">
      <label class="channel-head">${esc(ch.label)}</label>
      <div class="channel-multi">${parts.join('')}</div>
    </div>`
}

export async function mountComposer(root: HTMLElement): Promise<void> {
  // Panel order follows what depends on what. View comes first: the projection is independent of
  // everything below it. Geography sits directly above the channels, because it decides which region
  // datasets they can bind (and its outline and reading note belong with it).
  root.innerHTML = `
    <aside class="panel">
      <a class="back" href="${import.meta.env.BASE_URL}">← gallery</a>
      <h1>Cartodex <a class="version" href="${import.meta.env.BASE_URL}changelog.html" title="Changelog">v${VERSION}</a><a class="sources-link" href="${import.meta.env.BASE_URL}${SOURCES_PAGE}" title="Data sources and licences">sources</a></h1>
      <section><h2>View</h2><div class="views" id="views"></div></section>
      <section><h2>Geography</h2>
        <select id="geo" class="geo-select" aria-label="Geography">
          ${GEOGRAPHY_LIST.map((g) => `<option value="${g.id}">${esc(g.label)}</option>`).join('')}
        </select>
        <div id="geo-note" hidden></div>
        <div class="channel-slot outline-slot" id="outline-slot">
          <label class="channel-head" for="outline">Outline</label>
          <select id="outline" class="geo-select">
            <option value="">— none —</option>
            ${GEOGRAPHY_LIST.map((g) => `<option value="${g.id}">${esc(g.label)}</option>`).join('')}
          </select>
          <div id="outline-note" hidden></div>
        </div>
      </section>
      <section><h2>Channels</h2><div class="channels" id="channels">
        ${CHANNEL_LIST.map(channelSlotHtml).join('')}
        <div class="channel-slot labels-slot">
          <label class="channel-row"><input type="checkbox" id="labels" /> <span>Labels</span></label>
          <p id="labels-note" class="note" hidden>Labels name the units of the choropleth or the cartogram; choose one to see them.</p>
        </div>
      </div></section>
    </aside>
    <main class="stage">
      <div id="map" class="map"></div>
      <div id="loading" class="loading" hidden>Loading…</div>
      <div id="legend" class="legend" hidden></div>
      <div class="stage-foot">
        <div class="stage-controls">
          <div id="year-control" class="year-control" hidden>
            <button type="button" data-role="year-prev" aria-label="Previous change">◄</button>
            <input type="range" data-role="year-slider" min="0" max="0" step="1" value="0" aria-label="Border changes" />
            <button type="button" data-role="year-next" aria-label="Next change">►</button>
            <input type="number" data-role="year" step="1" inputmode="numeric" aria-label="Year (negative for BCE)" title="Year (negative for BCE)" />
            <span class="year-span" data-role="year-span" aria-live="polite"></span>
          </div>
          <div id="month-control" class="month-control" hidden>
            <button type="button" data-role="month-prev" aria-label="Previous month">◄</button>
            <select data-role="month" aria-label="Month">
              ${MONTH_NAMES.map((n, i) => `<option value="${i + 1}">${n}</option>`).join('')}
            </select>
            <button type="button" data-role="month-next" aria-label="Next month">►</button>
          </div>
        </div>
        <footer id="attribution" class="attribution"></footer>
      </div>
    </main>`

  const mapEl = root.querySelector<HTMLDivElement>('#map')!
  const viewsEl = root.querySelector<HTMLDivElement>('#views')!
  const channelsEl = root.querySelector<HTMLDivElement>('#channels')!
  const loadingEl = root.querySelector<HTMLDivElement>('#loading')!
  const legendEl = root.querySelector<HTMLDivElement>('#legend')!
  const attrEl = root.querySelector<HTMLElement>('#attribution')!
  const monthEl = root.querySelector<HTMLDivElement>('#month-control')!
  const monthSel = monthEl.querySelector<HTMLSelectElement>('select[data-role="month"]')!
  const geoSel = root.querySelector<HTMLSelectElement>('#geo')!
  const labelsInput = root.querySelector<HTMLInputElement>('#labels')!
  const labelsNote = root.querySelector<HTMLParagraphElement>('#labels-note')!
  const geoNoteEl = root.querySelector<HTMLDivElement>('#geo-note')!
  const outlineSlot = root.querySelector<HTMLDivElement>('#outline-slot')!
  const outlineSel = root.querySelector<HTMLSelectElement>('#outline')!
  const outlineNoteEl = root.querySelector<HTMLDivElement>('#outline-note')!
  const yearEl = root.querySelector<HTMLDivElement>('#year-control')!
  const yearSlider = yearEl.querySelector<HTMLInputElement>('input[data-role="year-slider"]')!
  const yearInput = yearEl.querySelector<HTMLInputElement>('input[data-role="year"]')!
  const yearSpan = yearEl.querySelector<HTMLSpanElement>('[data-role="year-span"]')!
  const yearPrev = yearEl.querySelector<HTMLButtonElement>('button[data-role="year-prev"]')!
  const yearNext = yearEl.querySelector<HTMLButtonElement>('button[data-role="year-next"]')!

  let state = normalizeState(parseHash(location.hash, DEFAULT))
  let handle: MapHandle | null = null
  let applyToken = 0
  // Current base-geometry tier, driven by zoom via the engine's onZoom hook (see below). A view
  // switch resets zoom to world-fit, so requestApply(true) resets this to the coarse default.
  let baseTier: Tier = DEFAULT_TIER
  // A view switch (or deep link) waiting for its apply to land. It survives a superseded apply, so
  // whichever apply lands next still switches the view.
  let pendingView = false
  // Bindings whose dataset failed to load this render (snapshot missing / source down). The
  // selection stays so it recovers on retry, but the slot is flagged.
  const unavailable = new Set<string>()
  // Attributions of the sources the last render drew (from the build, so a failed source is not
  // credited and a half-drawn base credits only the half that drew).
  let credits: string[] = []
  // The geographies whose units the last render drew (the active one's borders or unit channels, the
  // outline): each one's reading note shows only then, so it never describes units not on the map.
  let drawn: ReadonlySet<GeographyId> = new Set()
  // The year axis the last render resolved its year on (undefined: no temporal geography, or its
  // manifest failed). The year control reads only this, so it always matches the drawn map.
  let axis: YearAxis | undefined
  // The apply in flight, and whether a follow-up is already waiting for it.
  let inflight: Promise<void> | null = null
  let queued = false

  // View picker
  for (const v of VIEW_LIST) {
    const btn = document.createElement('button')
    btn.className = 'view-btn'
    btn.dataset['view'] = v.id
    btn.textContent = VIEW_META[v.id]
    btn.addEventListener('click', () => void setView(v.id))
    viewsEl.appendChild(btn)
  }

  // Wire channel-slot inputs to state mutations.
  for (const ch of CHANNEL_LIST) {
    const slot = channelsEl.querySelector<HTMLDivElement>(`.channel-slot[data-channel="${ch.id}"]`)!
    if (ch.capacity === 'structural') {
      slot.querySelector<HTMLInputElement>('input[data-role="base"]')!
        .addEventListener('change', (e) => setBase((e.target as HTMLInputElement).checked))
    } else if (ch.capacity === 'single') {
      slot.querySelector<HTMLSelectElement>('select[data-role="single"]')!
        .addEventListener('change', (e) => setSingle(ch.id, (e.target as HTMLSelectElement).value || null))
    } else {
      slot.querySelectorAll<HTMLInputElement>('input[data-role="multi"]').forEach((input) =>
        input.addEventListener('change', () => toggleMulti(ch.id, input.value, input.checked)),
      )
    }
  }

  // Geography: switching keeps the base toggle and every binding the new geography can bind.
  geoSel.addEventListener('change', () => {
    if (isGeographyId(geoSel.value)) setGeography(geoSel.value)
  })
  // Unit labels: one toggle for either geography; they draw on the region layer.
  labelsInput.addEventListener('change', () => edit(withLabels(state, labelsInput.checked)))
  // Reference outline: another geography's units, stroke-only over the map ('' is none).
  outlineSel.addEventListener('change', () => {
    setOutline(isGeographyId(outlineSel.value) ? outlineSel.value : undefined)
  })

  // Year control (temporal geography): the slider walks the manifest's change points, the buttons
  // step to the previous/next change, the input takes any year (clamped to the axis on apply). All
  // read the axis of the last landed render.
  yearSlider.addEventListener('input', () => {
    const y = axis?.changes[Number(yearSlider.value)]
    if (y !== undefined) setYear(y)
  })
  // The box commits on change (Enter, blur, a spinner step). It shows what it committed at once, and
  // a landing render never overwrites it while it has focus, so typing is not clobbered.
  yearInput.addEventListener('change', () => {
    const y = axis ? yearFromInput(yearInput.value, state.year, axis) : undefined
    if (y === undefined) {
      yearInput.value = state.year === undefined ? '' : String(state.year) // malformed: show the current year again
      return
    }
    yearInput.value = String(y)
    setYear(y)
  })
  yearInput.addEventListener('blur', () => {
    if (state.year !== undefined) yearInput.value = String(state.year)
  })
  yearPrev.addEventListener('click', () => stepYear(-1))
  yearNext.addEventListener('click', () => stepYear(1))

  // Global month control (temporal axis): winds/currents/SST are baked per month, and this picks
  // which loads. Only the shown month is fetched, so switching months lazy-loads one snapshot.
  monthSel.addEventListener('change', (e) => setMonth(Number((e.target as HTMLSelectElement).value)))
  monthEl.querySelector<HTMLButtonElement>('button[data-role="month-prev"]')!
    .addEventListener('click', () => setMonth(state.month - 1))
  monthEl.querySelector<HTMLButtonElement>('button[data-role="month-next"]')!
    .addEventListener('click', () => setMonth(state.month + 1))

  function setMonth(month: number): void {
    state = { ...state, month: ((month - 1 + 12) % 12) + 1 } // wrap Dec↔Jan
    requestApply(false)
  }

  function setYear(year: number): void {
    state = { ...state, year }
    requestApply(false)
  }

  function stepYear(dir: -1 | 1): void {
    const from = state.year
    const to = axis && from !== undefined ? stepChange(axis, from, dir) : undefined
    if (to !== undefined) setYear(to)
  }

  // Apply an edit of the requested state. An edit the policy refused returns the state unchanged:
  // nothing is requested, and the inputs are reset to what is requested (undoing the click).
  function edit(next: State): void {
    if (next === state) {
      refreshInputs()
      return
    }
    state = next
    requestApply(false)
  }

  const setGeography = (geo: GeographyId): void => edit(withGeography(state, geo))
  const setOutline = (outline: GeographyId | undefined): void => edit(withOutline(state, outline))
  const setBase = (on: boolean): void => edit(withBase(state, on))
  const setSingle = (channel: Channel['id'], dataset: string | null): void => edit(withSingle(state, channel, dataset))
  // Multi-select with taxonomy consistency: for a channel with a hierarchy (lanes), toggling a
  // node cascades to its subtree/ancestors via the taxonomy processor; other channels have an
  // empty taxonomy and toggle flat.
  const toggleMulti = (channel: Channel['id'], dataset: string, on: boolean): void => edit(withMulti(state, channel, dataset, on))

  // Bindings renderable under a state's view (drops e.g. area on a non-equal-area view).
  function renderable(s: State = state): Binding[] {
    const view = getView(s.view)
    return s.bindings.filter((b) => compatible(view, b.channel))
  }

  // Lazy geometry: the engine reports the zoom ratio on each zoom step; map it to a base tier (with
  // hysteresis) and rebuild through requestApply() only when a bound layer depends on the tier. The engine
  // swaps layers in place, so a rebuild landing mid-gesture doesn't interrupt it. Zoom reports from a
  // view that is being switched away are ignored: the switch resets zoom and the tier.
  function onZoom(z: { k: number; view: ViewId }): void {
    if (pendingView) return
    const next = tierFor(z.k, baseTier, !!getView(z.view).rotatable)
    if (next === baseTier) return
    const affected = tierChangeAffects(renderable(), baseTier, next, state)
    baseTier = next
    if (affected) requestApply(false)
  }

  // Ask for the current state to be drawn. The apply in flight (if any) is invalidated at once; if
  // one is in flight, the latest state starts when it settles or COALESCE_MS later, whichever is
  // first, and further requests meanwhile join that one follow-up.
  function requestApply(rebuildView: boolean): Promise<void> {
    if (rebuildView) {
      pendingView = true
      baseTier = DEFAULT_TIER // a view switch / deep-link resets zoom to world-fit
    }
    applyToken++
    refreshInputs() // the inputs follow the request at once
    if (!inflight) return start()
    if (!queued) {
      queued = true
      const settled = inflight.catch(() => {})
      void Promise.race([settled, new Promise((r) => setTimeout(r, COALESCE_MS))]).then(() => {
        queued = false
        void start()
      })
    }
    return inflight
  }

  function start(): Promise<void> {
    const run = apply().finally(() => {
      if (inflight === run) inflight = null
    })
    inflight = run
    return run
  }

  // Render the current state. Everything visible (map, hash, year axis and controls, credits, error
  // flags) is written only after the last await and only if no request came in meanwhile.
  async function apply(): Promise<void> {
    const token = ++applyToken
    const target = state
    loadingEl.hidden = false
    // A temporal geography resolves its year on its manifest first: absent or invalid → the last
    // year, out of range → clamped, so the hash then pins the year actually drawn. A manifest that
    // fails leaves the year as requested, and the active geography's units are then not requested
    // at all this apply (one manifest request per apply; the map never draws units the year control
    // cannot show): its borders and unit channels fail and are flagged, land and other layers still
    // draw, and the next apply retries.
    const axisGeo = yearGeography(target)
    let nextAxis: YearAxis | undefined
    let axisError: Error | undefined
    if (axisGeo) {
      nextAxis = await yearAxisOf(axisGeo).catch((e: unknown) => {
        axisError = new Error(`year axis of ${axisGeo} unavailable: ${e instanceof Error ? e.message : String(e)}`)
        console.warn(axisError.message)
        return undefined
      })
      if (token !== applyToken) return
    }
    const resolved = landedState(target, nextAxis)
    const built = await buildLayers(renderable(resolved), {
      tier: baseTier,
      geo: resolved.geo,
      month: resolved.month,
      year: resolved.year,
      ...(resolved.outline !== undefined ? { outline: resolved.outline } : {}),
      ...(resolved.labels ? { labels: true } : {}),
      ...(axisError && axisGeo ? { axisFailure: { geo: axisGeo, error: axisError } } : {}),
    })
    if (token !== applyToken) return // a newer request superseded this one
    const { layers, failed, legends, credits: drew } = built
    state = resolved
    axis = nextAxis
    drawn = built.drawn
    loadingEl.hidden = true
    unavailable.clear()
    for (const k of failed) unavailable.add(k)
    credits = drew
    if (!handle) handle = createMap(mapEl, { view: state.view, layers, onZoom })
    else {
      if (pendingView) handle.setView(state.view)
      handle.setLayers(layers)
    }
    pendingView = false
    renderLegend(legendEl, legends)
    history.replaceState(null, '', toHash(state))
    refreshInputs()
    refreshLanded()
  }

  async function setView(view: ViewId): Promise<void> {
    state = { ...state, view }
    await requestApply(true)
  }

  // Whether `datasetId` may be selected in `ch` on the REQUESTED geography ('' is the "none" option):
  // the same rule the state edits enforce.
  const selectable = (ch: Channel, datasetId: string): boolean => !datasetId || acceptsBinding(ch.id, datasetId, state.geo)

  // The inputs, from the requested state.
  function refreshInputs(): void {
    const view = getView(state.view)
    geoSel.value = state.geo
    // The outline offers every geography but the requested one.
    outlineSel.querySelectorAll<HTMLOptionElement>('option').forEach((opt) => {
      const own = opt.value === state.geo
      opt.disabled = own
      opt.hidden = own
    })
    outlineSel.value = state.outline ?? ''
    labelsInput.checked = state.labels === true
    // On, but nothing for them to name: say what they need (the toggle is kept, as in the hash).
    labelsNote.hidden = !(state.labels && !renderable().some((b) => b.channel === 'choropleth' || b.channel === 'area'))
    outlineSlot.classList.toggle('unavailable', state.outline !== undefined && unavailable.has('outline'))
    viewsEl.querySelectorAll<HTMLButtonElement>('.view-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset['view'] === state.view)
    })
    for (const ch of CHANNEL_LIST) {
      const slot = channelsEl.querySelector<HTMLDivElement>(`.channel-slot[data-channel="${ch.id}"]`)!
      const ok = compatible(view, ch.id)
      slot.classList.toggle('disabled', !ok)
      const mine = state.bindings.filter((b) => b.channel === ch.id)
      const failedHere = mine.some((b) => unavailable.has(bindingKey(b)))
      slot.classList.toggle('unavailable', failedHere)
      if (ch.capacity === 'structural') {
        const input = slot.querySelector<HTMLInputElement>('input[data-role="base"]')!
        input.disabled = !ok
        input.checked = mine.length > 0
      } else if (ch.capacity === 'single') {
        const sel = slot.querySelector<HTMLSelectElement>('select[data-role="single"]')!
        sel.disabled = !ok
        // A dataset the active geography cannot bind (another geography's units, a nominal dataset on
        // a size channel) is listed but not selectable; the empty "none" option always is.
        sel.querySelectorAll<HTMLOptionElement>('option').forEach((opt) => {
          opt.disabled = !selectable(ch, opt.value)
        })
        // Groups with a selectable dataset first, in catalog order; the rest below. Moved only when
        // the order changes (a geography switch), after the "none" option.
        const groups = [...sel.querySelectorAll<HTMLOptGroupElement>('optgroup')].sort((a, b) => Number(a.dataset['order']) - Number(b.dataset['order']))
        const ordered = usableFirst(groups, (g) => [...g.querySelectorAll<HTMLOptionElement>('option')].some((opt) => !opt.disabled))
        if (ordered.some((g, i) => sel.children[i + 1] !== g)) sel.append(...ordered)
        sel.value = mine[0]?.dataset ?? ''
        const ds = mine[0] ? DATASETS[mine[0].dataset] : undefined
        renderNote(slot.querySelector<HTMLElement>('[data-role="note"]')!, ds?.note, ds?.noteDetail)
      } else {
        const chosen = new Set(mine.map((b) => b.dataset))
        slot.querySelectorAll<HTMLInputElement>('input[data-role="multi"]').forEach((input) => {
          input.disabled = !ok || !selectable(ch, input.value)
          input.checked = chosen.has(input.value)
        })
      }
    }
    // Month control appears only when a temporal layer (winds/currents/SST) is bound and renderable.
    const temporalActive = renderable().some((b) => DATASETS[b.dataset]?.temporal)
    monthEl.hidden = !temporalActive
    monthSel.value = String(state.month)
    // A request for a map with no year axis hides the year control at once.
    if (yearGeography(state) === undefined) yearEl.hidden = true
  }

  // What describes the drawn map, from the landed render.
  function refreshLanded(): void {
    // Year control: shown once a temporal geography's axis has resolved for the drawn map.
    const year = state.year
    const showYear = axis !== undefined && year !== undefined && yearGeography(state) !== undefined
    yearEl.hidden = !showYear
    if (axis && showYear) {
      const v = yearControlView(axis, year, document.activeElement === yearInput)
      yearSlider.max = v.sliderMax
      yearSlider.value = v.sliderValue
      yearInput.min = v.inputMin
      yearInput.max = v.inputMax
      if (v.inputValue !== undefined) yearInput.value = v.inputValue
      yearSpan.textContent = v.span
      yearSpan.title = v.spanTitle
      yearPrev.disabled = v.prevDisabled
      yearNext.disabled = v.nextDisabled
    }

    renderCredits(attrEl, credits)
    // How to read the drawn units: each geography's note, while its units are on the map.
    const geo = GEOGRAPHIES[state.geo]
    renderNote(geoNoteEl, drawn.has(state.geo) ? geo.note : undefined, geo.noteDetail)
    const outline = state.outline !== undefined ? GEOGRAPHIES[state.outline] : undefined
    renderNote(outlineNoteEl, outline && drawn.has(outline.id) ? outline.note : undefined, outline?.noteDetail)
  }

  window.addEventListener('hashchange', () => {
    state = normalizeState(parseHash(location.hash, DEFAULT))
    void requestApply(true)
  })

  refreshInputs()
  await requestApply(true)
}
