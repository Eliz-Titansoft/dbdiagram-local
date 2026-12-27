<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { SIGN, WORD, type ChangeKind, type ItemChange, type Marks } from '../lib/diff'
import { groupColour, relationWords } from '../lib/graph'
import { HEADER_HEIGHT, ROW_HEIGHT, rowCentre, type CardRow, type Layout, type Placed } from '../lib/layout'
import type { Column, Ref, RefEnd, Table } from '../lib/schema'

const props = defineProps<{
  layout: Layout | null
  groups: string[]
  selected: string | null
  focusRoot: string | null
  highlightColumn: string
  // Changes when the set of shown tables, the focus or the hops change. The canvas refits only then, so a
  // toggle that redraws the same tables keeps the user's zoom and pan.
  fitKey: string
  // The changes to mark when two versions are compared.
  marks: Marks | null
  // Fades the tables and links that did not change.
  fade: boolean
  // The smallest zoom a fit may pick. Below it the text is too small to read, so the drawing
  // starts at this zoom and runs off the window.
  minFit: number
}>()
const emit = defineEmits<{ select: [table: string]; focus: [table: string] }>()

// Pan and zoom live in one transform on the drawing group. The wheel zooms about the
// pointer, a drag on empty canvas pans, two fingers pinch.
const scale = ref(1)
const tx = ref(40)
const ty = ref(40)
const svg = ref<SVGSVGElement | null>(null)
const transform = computed(() => `translate(${tx.value} ${ty.value}) scale(${scale.value})`)
// True after the user zooms or pans. A window resize then leaves the view alone.
let moved = false

function zoomAt(px: number, py: number, factor: number) {
  const next = Math.min(3, Math.max(0.1, scale.value * factor))
  tx.value = px - ((px - tx.value) * next) / scale.value
  ty.value = py - ((py - ty.value) * next) / scale.value
  scale.value = next
  moved = true
}
function zoomBy(factor: number) {
  if (!svg.value) return
  const rect = svg.value.getBoundingClientRect()
  zoomAt(rect.width / 2, rect.height / 2, factor)
}
function onWheel(e: WheelEvent) {
  e.preventDefault()
  const rect = svg.value!.getBoundingClientRect()
  zoomAt(e.clientX - rect.left, e.clientY - rect.top, Math.exp(-e.deltaY * 0.0015))
}

const pointers = new Map<number, { x: number; y: number }>()
let drag: { x: number; y: number; tx: number; ty: number } | null = null
let pinch: { distance: number; scale: number } | null = null
function onPointerDown(e: PointerEvent) {
  if ((e.target as Element).closest('[data-card]')) return
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
  ;(e.currentTarget as Element).setPointerCapture(e.pointerId)
  if (pointers.size === 1) drag = { x: e.clientX, y: e.clientY, tx: tx.value, ty: ty.value }
  if (pointers.size === 2) {
    const [a, b] = [...pointers.values()]
    pinch = { distance: Math.hypot(a.x - b.x, a.y - b.y), scale: scale.value }
    drag = null
  }
}
function onPointerMove(e: PointerEvent) {
  if (!pointers.has(e.pointerId)) return
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
  if (pinch && pointers.size === 2) {
    const [a, b] = [...pointers.values()]
    const rect = svg.value!.getBoundingClientRect()
    const mid = { x: (a.x + b.x) / 2 - rect.left, y: (a.y + b.y) / 2 - rect.top }
    const target = pinch.scale * (Math.hypot(a.x - b.x, a.y - b.y) / pinch.distance)
    zoomAt(mid.x, mid.y, target / scale.value)
    return
  }
  if (!drag) return
  tx.value = drag.tx + (e.clientX - drag.x)
  ty.value = drag.ty + (e.clientY - drag.y)
  moved = true
}
function onPointerUp(e: PointerEvent) {
  pointers.delete(e.pointerId)
  if (pointers.size < 2) pinch = null
  if (pointers.size === 0) drag = null
}

const MARGIN = 40
// True when the last fit stopped at the smallest readable zoom and left part of the drawing
// outside the window.
let cut = false
// The Fit button: first to a readable size, then, pressed again, to the whole drawing.
function fitNext() {
  fit(cut && !moved)
}
function fit(everything = false) {
  if (!props.layout || !svg.value) return
  const rect = svg.value.getBoundingClientRect()
  const w = props.layout.width || 1
  const h = props.layout.height || 1
  const whole = Math.min(1, (rect.width - 2 * MARGIN) / w, (rect.height - 2 * MARGIN) / h)
  const s = everything ? whole : Math.max(whole, Math.min(1, props.minFit))
  cut = s > whole
  const root = props.layout.nodes.find((n) => n.table.name === props.focusRoot)
  scale.value = s
  // A side that fits is centred. A side that does not fit starts at the focused table, or at
  // the top left corner.
  if (w * s <= rect.width - 2 * MARGIN) tx.value = (rect.width - w * s) / 2
  else tx.value = root ? rect.width / 2 - (root.x + root.width / 2) * s : MARGIN
  if (h * s <= rect.height - 2 * MARGIN) ty.value = (rect.height - h * s) / 2
  else ty.value = MARGIN - (root?.y ?? 0) * s
  moved = false
}
let fittedFor = ''
// The card a key press moved to. Redrawing reorders the cards, which drops keyboard focus.
let keyedTo = ''
watch(
  () => props.layout,
  () => {
    if (keyedTo) {
      const name = keyedTo
      keyedTo = ''
      nextTick(() => svg.value?.querySelector<SVGGElement>(`[data-card="${CSS.escape(name)}"]`)?.focus())
    }
    if (props.fitKey === fittedFor) return
    fittedFor = props.fitKey
    requestAnimationFrame(() => fit())
  },
)
// A panel that opens or a window that changes size leaves the drawing off centre or cut.
const resized = new ResizeObserver(() => {
  if (!moved) fit()
})
onMounted(() => svg.value && resized.observe(svg.value))
onBeforeUnmount(() => resized.disconnect())
defineExpose({ fit: fitNext, zoomBy })

const colour = (t: Table) => groupColour(t.group, props.groups)
const matches = (label: string) => props.highlightColumn !== '' && label.toLowerCase().includes(props.highlightColumn.toLowerCase())
const edgePath = (points: { x: number; y: number }[]) => points.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x} ${p.y}`).join(' ')
// Every link in a one-hop focus touches the focused table, so selecting it picks none out.
const picked = computed(() => (props.selected === props.focusRoot ? null : props.selected))
const touchesPicked = (e: Layout['edges'][number]) => picked.value !== null && (e.ref.from.table === picked.value || e.ref.to.table === picked.value)
const hovered = ref<Ref | null>(null)
const onHoveredLink = (table: string, column: string) =>
  hovered.value !== null && [hovered.value.from, hovered.value.to].some((end) => end.table === table && end.columns.includes(column))
const selfRefAt = (table: string, column: string) => props.layout?.selfRefs.find((r) => r.to.table === table && r.to.columns[0] === column)
const tableKind = (t: Table) => props.marks?.tables.get(t.name)?.kind ?? null
const touched = (t: Table) => tableKind(t) !== null || (props.marks?.enumTables.has(t.name) ?? false)
const columnMark = (t: Table, r: CardRow) => (r.column ? (props.marks?.columns.get(`${t.name}.${r.column.name}`) ?? null) : null)
const linkKind = (r: Ref) => props.marks?.links.get(r.id)?.kind ?? null
const changeWords = (m: ItemChange) =>
  m.kind !== 'changed' ? WORD[m.kind] : `Changed: ${m.fields.length ? m.fields.map((f) => `${f.field} ${f.before || 'none'} → ${f.after || 'none'}`).join(', ') : m.detail}`
const nameX = computed(() => (props.marks ? 18 : 12))
const linkTitle = (r: Ref) =>
  `${linkKind(r) ? `${WORD[linkKind(r)!]}: ` : ''}${r.from.table}.${r.from.columns.join(', ')} to ${r.to.table}.${r.to.columns.join(', ')}: ${relationWords(r)}${r.onDelete ? `, on delete ${r.onDelete}` : ''}`
const marker = (end: RefEnd) => `url(#${end.many ? 'many' : 'one'}${end.optional ? '-optional' : ''})`
const flags = (c: Column) => [c.pk ? 'PK' : '', c.unique ? 'U' : '', c.notNull && !c.pk ? '!' : ''].filter(Boolean).join(' ')
// A row holds about 38 characters at 12px. The name keeps its room and the type gives way.
const ROW_CHARACTERS = 38
function typeText(r: CardRow, mark: ItemChange | null): string {
  if (!r.column) return ''
  const was = mark?.fields.find((f) => f.field === 'type')
  const text = [flags(r.column), was ? `${was.before} → ${was.after}` : r.column.type].filter(Boolean).join(' ')
  const room = ROW_CHARACTERS - (props.marks ? 1 : 0) - r.label.length - 2
  return text.length <= room ? text : `${text.slice(0, Math.max(0, room - 1))}…`
}
const cardLabel = (t: Table) => `${tableKind(t) ? `${WORD[tableKind(t)!]}: ` : ''}${t.name}, ${t.group} group, ${t.columns.length} columns. ${props.focusRoot ? 'Enter moves here.' : 'Enter selects, Shift+Enter focuses.'}`
const columnWords = (c: Column) => [`${c.name}: ${c.type}`, c.pk ? 'primary key' : '', c.unique ? 'unique' : '', c.notNull && !c.pk ? 'not null' : ''].filter(Boolean).join(', ')

// A card with no rows has room for one large line, so its name stays readable when the
// whole schema is on screen. The size falls for a long name so the name stays in the card.
const NAME_ONLY_MAX = 22
const TWO_LINE_MAX = 17
const nameOnly = (n: Placed) => n.rows.length === 0 && !tableKind(n.table)
// A long name breaks at the underscore nearest its middle.
function nameLines(name: string): string[] {
  if (name.length <= 20) return [name]
  const cuts = [...name.matchAll(/_/g)].map((m) => m.index + 1)
  if (!cuts.length) return [name]
  const cut = cuts.reduce((best, c) => (Math.abs(c - name.length / 2) < Math.abs(best - name.length / 2) ? c : best))
  return [name.slice(0, cut), name.slice(cut)]
}
function nameSize(n: Placed): number {
  const lines = nameLines(n.table.name)
  const room = n.width - (props.marks ? 40 : 24)
  const longest = Math.max(...lines.map((l) => l.length))
  return Math.max(11, Math.min(lines.length === 1 ? NAME_ONLY_MAX : TWO_LINE_MAX, room / (longest * 0.62)))
}
const nameY = (n: Placed, line: number) => {
  const lines = nameLines(n.table.name).length
  const size = nameSize(n)
  return HEADER_HEIGHT / 2 + size * 0.35 + (line - (lines - 1) / 2) * size * 1.1
}
// While two versions are compared, red and green mean removed and added. The group colour
// then moves from the whole header to a small square.
const PILL: Record<ChangeKind, { text: string; width: number }> = {
  added: { text: 'NEW', width: 40 },
  changed: { text: 'CHANGED', width: 68 },
  removed: { text: 'REMOVED', width: 70 },
}

// With a table in focus the first click already moves, and puts another card under the
// pointer. The second click of a double-click must not move again.
function onCardClick(e: MouseEvent, name: string) {
  if (e.detail < 2) emit('select', name)
}
function onCardDoubleClick(name: string) {
  if (!props.focusRoot) emit('focus', name)
}

function onCardKey(e: KeyboardEvent, name: string) {
  if (e.key !== 'Enter' && e.key !== ' ') return
  e.preventDefault()
  if (name !== props.focusRoot && (props.focusRoot || e.shiftKey)) keyedTo = name
  if (e.shiftKey) emit('focus', name)
  else emit('select', name)
}
</script>

<template>
  <svg
    ref="svg"
    class="canvas"
    :class="{ comparing: marks !== null }"
    role="group"
    aria-label="Schema diagram"
    @wheel="onWheel"
    @pointerdown="onPointerDown"
    @pointermove="onPointerMove"
    @pointerup="onPointerUp"
    @pointercancel="onPointerUp"
  >
    <!-- Crow's-foot ends: a fork on a many end, a bar on a one end, plus a circle where the end is
         optional. auto-start-reverse points the start marker back at its own table, so one
         definition serves both ends. -->
    <defs>
      <marker id="many" viewBox="0 0 14 14" refX="14" refY="7" markerWidth="12" markerHeight="12" orient="auto-start-reverse">
        <path d="M0 7 L14 1 M0 7 L14 7 M0 7 L14 13" fill="none" stroke="context-stroke" stroke-width="1.4" />
      </marker>
      <marker id="one" viewBox="0 0 14 14" refX="11" refY="7" markerWidth="12" markerHeight="12" orient="auto-start-reverse">
        <path d="M8 1 L8 13" fill="none" stroke="context-stroke" stroke-width="1.6" />
      </marker>
      <marker id="many-optional" viewBox="0 0 22 14" refX="22" refY="7" markerWidth="18.86" markerHeight="12" orient="auto-start-reverse">
        <path d="M8 7 L22 1 M8 7 L22 7 M8 7 L22 13" fill="none" stroke="context-stroke" stroke-width="1.4" />
        <circle cx="4.5" cy="7" r="3.5" class="optional" stroke="context-stroke" stroke-width="1.4" />
      </marker>
      <marker id="one-optional" viewBox="0 0 22 14" refX="19" refY="7" markerWidth="18.86" markerHeight="12" orient="auto-start-reverse">
        <path d="M16 1 L16 13" fill="none" stroke="context-stroke" stroke-width="1.6" />
        <circle cx="9" cy="7" r="3.5" class="optional" stroke="context-stroke" stroke-width="1.4" />
      </marker>
    </defs>
    <g :transform="transform">
      <template v-if="layout">
        <text v-for="l in layout.labels" :key="l.text" :x="l.x" :y="l.y" class="side-label">{{ l.text }}</text>
        <g v-for="e in layout.edges" :key="e.ref.id" @pointerenter="hovered = e.ref" @pointerleave="hovered = null">
          <path
            :d="edgePath(e.points)"
            class="edge"
            :class="[linkKind(e.ref), { hot: touchesPicked(e) || hovered === e.ref, dim: (picked !== null && !touchesPicked(e) && hovered !== e.ref) || (fade && !linkKind(e.ref) && hovered !== e.ref) }]"
            :marker-start="marker(e.ref.from)"
            :marker-end="marker(e.ref.to)"
          />
          <!-- A wide invisible stroke, so a thin link is easy to hover. -->
          <path :d="edgePath(e.points)" class="edge-hit">
            <title>{{ linkTitle(e.ref) }}</title>
          </path>
        </g>
        <g
          v-for="n in layout.nodes"
          :key="n.table.name"
          :transform="`translate(${n.x} ${n.y})`"
          class="card"
          :class="[tableKind(n.table), { selected: n.table.name === selected, root: n.table.name === focusRoot, faded: fade && !touched(n.table) }]"
          :data-card="n.table.name"
          tabindex="0"
          role="button"
          :aria-label="cardLabel(n.table)"
          :aria-pressed="n.table.name === selected"
          @click.stop="onCardClick($event, n.table.name)"
          @dblclick.stop="onCardDoubleClick(n.table.name)"
          @keydown="onCardKey($event, n.table.name)"
        >
          <rect :width="n.width" :height="n.height" rx="6" class="card-bg" />
          <rect :width="n.width" :height="HEADER_HEIGHT" rx="6" class="head" :fill="colour(n.table)" />
          <rect v-if="n.rows.length" :y="HEADER_HEIGHT - 6" :width="n.width" height="6" class="head" :fill="colour(n.table)" />
          <template v-if="nameOnly(n)">
            <title>{{ n.table.name }}, {{ n.table.group }} group</title>
            <rect v-if="marks" x="12" :y="HEADER_HEIGHT / 2 - 5" width="10" height="10" rx="2" :fill="colour(n.table)" />
            <text v-for="(line, i) in nameLines(n.table.name)" :key="i" :x="marks ? 28 : 12" :y="nameY(n, i)" class="card-title" :style="{ fontSize: `${nameSize(n)}px` }">{{ line }}</text>
          </template>
          <template v-else>
            <text :x="12" :y="21" class="card-title">{{ n.table.name }}</text>
            <rect v-if="marks" x="12" y="30" width="10" height="10" rx="2" :fill="colour(n.table)" />
            <text :x="marks ? 28 : 12" :y="39" class="card-group">{{ n.table.group }}</text>
            <g v-if="tableKind(n.table)" :transform="`translate(${n.width - PILL[tableKind(n.table)!].width - 10} 27)`">
              <rect :width="PILL[tableKind(n.table)!].width" height="16" rx="8" class="kind-bg" :class="tableKind(n.table)!" />
              <text :x="PILL[tableKind(n.table)!].width / 2" y="11.5" text-anchor="middle" class="kind">{{ PILL[tableKind(n.table)!].text }}</text>
            </g>
          </template>
          <g v-if="n.table.name === focusRoot" :transform="`translate(${n.width - 58} 6)`">
            <rect width="48" height="18" rx="9" class="badge-bg" />
            <text x="24" y="13" text-anchor="middle" class="badge">focus</text>
          </g>
          <g v-for="(r, i) in n.rows" :key="i">
            <title v-if="r.column">{{ columnWords(r.column) }}{{ columnMark(n.table, r) ? `. ${changeWords(columnMark(n.table, r)!)}` : '' }}</title>
            <rect v-if="matches(r.label)" :y="rowCentre(i) - ROW_HEIGHT / 2" :width="n.width" :height="ROW_HEIGHT" class="row-hit" />
            <rect v-else-if="r.column && onHoveredLink(n.table.name, r.column.name)" :y="rowCentre(i) - ROW_HEIGHT / 2" :width="n.width" :height="ROW_HEIGHT" class="row-link" />
            <rect v-else-if="columnMark(n.table, r)" :y="rowCentre(i) - ROW_HEIGHT / 2" :width="n.width" :height="ROW_HEIGHT" class="row-mark" :class="columnMark(n.table, r)!.kind" />
            <text v-if="columnMark(n.table, r)" x="6" :y="rowCentre(i) + 4" class="row-sign" :class="columnMark(n.table, r)!.kind">{{ SIGN[columnMark(n.table, r)!.kind] }}</text>
            <text :x="nameX" :y="rowCentre(i) + 4" class="col-name" :class="{ pk: r.column?.pk, aside: r.aside, gone: columnMark(n.table, r)?.kind === 'removed' }">
              {{ r.label }}<tspan v-if="r.column && selfRefAt(n.table.name, r.column.name)" class="self">&#160;↺<title>{{ linkTitle(selfRefAt(n.table.name, r.column.name)!) }}</title></tspan>
            </text>
            <text v-if="r.column" :x="n.width - 12" :y="rowCentre(i) + 4" class="col-type" text-anchor="end">{{ typeText(r, columnMark(n.table, r)) }}</text>
          </g>
        </g>
      </template>
    </g>
  </svg>
</template>

<style scoped>
.canvas {
  width: 100%;
  height: 100%;
  background: var(--bg);
  touch-action: none;
  cursor: grab;
}
.canvas:active {
  cursor: grabbing;
}
.edge {
  fill: none;
  stroke: var(--edge);
  stroke-width: 1.3;
}
.edge-hit {
  fill: none;
  stroke: transparent;
  stroke-width: 12;
}
.side-label {
  font: 600 12px/1 var(--sans);
  fill: var(--muted);
}
.optional {
  fill: var(--bg);
}
.edge.hot {
  stroke: var(--accent);
  stroke-width: 2.2;
}
.edge.added {
  stroke: var(--added);
  stroke-width: 2;
}
.edge.removed {
  stroke: var(--removed);
  stroke-width: 2;
  stroke-dasharray: 6 4;
}
.edge.changed {
  stroke: var(--changed);
  stroke-width: 2;
}
.edge.dim {
  opacity: 0.25;
}
.card.faded {
  opacity: 0.6;
}
.row-sign.added {
  fill: var(--added);
}
.row-sign.removed {
  fill: var(--removed);
}
.row-sign.changed {
  fill: var(--changed);
}
.row-mark.added {
  fill: var(--added-soft);
}
.row-mark.removed {
  fill: var(--removed-soft);
}
.row-mark.changed {
  fill: var(--changed-soft);
}
.row-sign {
  font: 700 12px/1 var(--mono);
}
.col-name.gone {
  text-decoration: line-through;
}
.col-name.aside {
  fill: var(--muted);
  font-style: italic;
}
.card {
  cursor: pointer;
  outline: none;
}
.card-bg {
  fill: var(--card);
  stroke: var(--border);
  stroke-width: 1;
}
.comparing .card.added .card-bg {
  stroke: var(--added);
  stroke-width: 2;
}
.comparing .card.removed .card-bg {
  stroke: var(--removed);
  stroke-width: 2;
  stroke-dasharray: 6 4;
}
.comparing .card.changed .card-bg {
  stroke: var(--changed);
  stroke-width: 2;
}
.card.selected .card-bg,
.card:focus-visible .card-bg {
  stroke: var(--accent);
  stroke-width: 2.5;
  stroke-dasharray: none;
}
.card.root .card-bg {
  stroke: var(--accent);
  stroke-width: 3.5;
  stroke-dasharray: none;
}
.card-title {
  font: 600 13px/1 var(--mono);
  fill: #fff;
}
.card-group {
  font: 500 12px/1 var(--sans);
  fill: #fff;
}
.comparing .head {
  fill: var(--head);
}
.comparing .card-title {
  fill: var(--fg);
}
.comparing .card-group {
  fill: var(--muted);
}
.kind-bg.added {
  fill: var(--added);
}
.kind-bg.removed {
  fill: var(--removed);
}
.kind-bg.changed {
  fill: var(--changed);
}
.kind {
  font: 700 10px/1 var(--sans);
  fill: var(--card);
  letter-spacing: 0.05em;
}
.badge-bg {
  fill: #fff;
}
.comparing .badge-bg {
  fill: var(--accent);
}
.badge {
  font: 600 11px/1 var(--sans);
  fill: var(--accent-fg);
  letter-spacing: 0.02em;
}
.comparing .badge {
  fill: var(--on-accent);
}
.col-name {
  font: 12px/1 var(--mono);
  fill: var(--fg);
}
.col-name.pk {
  font-weight: 700;
}
.col-type {
  font: 12px/1 var(--mono);
  fill: var(--muted);
}
.row-hit {
  fill: var(--hit);
}
.row-link {
  fill: var(--accent-soft);
}
.self {
  fill: var(--accent-fg);
}
</style>
