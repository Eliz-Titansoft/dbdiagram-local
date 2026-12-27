<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import ChangesPanel from './components/ChangesPanel.vue'
import GroupChips from './components/GroupChips.vue'
import SchemaCanvas from './components/SchemaCanvas.vue'
import SearchDialog from './components/SearchDialog.vue'
import SidePanel from './components/SidePanel.vue'
import { changeRows, changedPart, diffSchemas, mergeSchemas } from './lib/diff'
import { isAuditRef, matchesFilter, visibleGraph } from './lib/graph'
import { focusLayout } from './lib/focus'
import { columnRows, layoutGraph, type Layout } from './lib/layout'
import { parseDbml, type ParseError, type Ref, type Schema, type Table } from './lib/schema'

// Where the DBML came from, for the header: the dev server's file, a picked file, the
// published schema.dbml or the sample.
const sourceName = ref('')
const schema = ref<Schema | null>(null)
const errors = ref<ParseError[]>([])
const fileName = (path: string) => path.split(/[\\/]/).pop() ?? path

// View state, mirrored into the URL so a link reopens the same view.
const focus = ref<string | null>(null)
const hops = ref(1)
const hideAudit = ref(true)
type Detail = 'auto' | 'all' | 'keys' | 'names'
const DETAILS: Detail[] = ['auto', 'all', 'keys', 'names']
const detail = ref<Detail>('auto')
const query = ref('')
const highlightColumn = ref('')
const hiddenGroups = ref<Set<string>>(new Set())
const selected = ref<string | null>(null)

// The version to compare with: from git through the dev server's DBML_BASE, or a picked file.
const base = ref<{ schema: Schema; name: string } | null>(null)
const baseProblem = ref('')
const showChanges = ref(true)
const diff = computed(() => (schema.value && base.value ? diffSchemas(base.value.schema, schema.value) : null))
// With a base, the page works on the two files merged, so a removed table can be drawn too.
const merged = computed(() => (schema.value && base.value && diff.value ? mergeSchemas(base.value.schema, schema.value, diff.value) : null))
const view = computed(() => merged.value?.schema ?? schema.value)
const marks = computed(() => merged.value?.marks ?? null)
// While comparing: draw only what changed, or the whole schema with the changes marked.
const mode = ref<'changes' | 'all'>('changes')
const changesOnly = computed(() => marks.value !== null && mode.value === 'changes' && !focus.value)
const changeCount = computed(() => (diff.value ? diff.value.tables.length + diff.value.enums.length : 0))
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const verdict = computed(() => {
  if (!diff.value) return ''
  const parts = [diff.value.tables.length && count(diff.value.tables.length, 'table'), diff.value.enums.length && count(diff.value.enums.length, 'enum')].filter(Boolean)
  return parts.length ? `${parts.join(', ')} changed` : 'No changes'
})

const tableNamed = (name: string | null) => view.value?.tables.find((t) => t.name === name) ?? null

const MAX_FILE_BYTES = 20 * 1024 * 1024

function load(source: string, name: string) {
  const result = parseDbml(source)
  if ('errors' in result) {
    errors.value = result.errors
    return
  }
  errors.value = []
  schema.value = result.schema
  sourceName.value = name
  // A view from the URL may name tables or groups this file does not have.
  if (!tableNamed(focus.value)) {
    focus.value = null
    hops.value = 1
  }
  if (!tableNamed(selected.value)) selected.value = null
  hiddenGroups.value = new Set([...hiddenGroups.value].filter((g) => result.schema.groups.includes(g)))
}

function loadBase(source: string, name: string) {
  const result = parseDbml(source)
  if ('errors' in result) {
    const e = result.errors[0]
    baseProblem.value = `${name} did not load${e.line ? `, line ${e.line}` : ''}: ${e.message}`
    return
  }
  baseProblem.value = ''
  base.value = { schema: result.schema, name }
  // On a narrow screen the list covers the diagram, so it stays closed until asked for.
  showChanges.value = !isNarrow.value
  if (!tableNamed(focus.value)) moveTo(null)
  if (!tableNamed(selected.value)) selected.value = null
}
async function loadBaseFromDevServer() {
  const res = await fetch(`${root}__dbml-base`)
  // Only the dev server sets this header. A published page answers with its own 404.
  const from = res.headers.get('X-Dbml-Base')
  if (!from) return
  if (res.ok) loadBase(await res.text(), `${from} (${res.headers.get('X-Dbml-Base-Commit')})`)
  else baseProblem.value = await res.text()
}
async function openBase(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  if (file && file.size <= MAX_FILE_BYTES) loadBase(await file.text(), file.name)
  input.value = ''
}
function clearBase() {
  base.value = null
  baseProblem.value = ''
  // A removed table exists only while comparing.
  if (!tableNamed(focus.value)) moveTo(null)
  if (!tableNamed(selected.value)) selected.value = null
}
function setMode(next: 'changes' | 'all') {
  mode.value = next
  moveTo(null)
}

// Three places a schema can come from, tried in order: the dev server's DBML_FILE, a
// schema.dbml published next to the page, then a file the user opens or drops.
const root = import.meta.env.BASE_URL
async function loadFromDevServer(): Promise<boolean> {
  const res = await fetch(`${root}__dbml`)
  if (!res.ok) return false
  load(await res.text(), res.headers.get('X-Dbml-File') ?? 'DBML_FILE')
  return true
}
async function loadPublished(): Promise<boolean> {
  const res = await fetch(`${root}schema.dbml`, { cache: 'no-cache' })
  // A dev server answers a missing file with the app's index page, not a 404.
  if (!res.ok || res.headers.get('content-type')?.includes('text/html')) return false
  load(await res.text(), 'schema.dbml')
  return true
}
async function loadSample() {
  const res = await fetch(`${root}sample.dbml`)
  load(await res.text(), 'sample.dbml')
}
async function loadFile(file: File) {
  if (file.size > MAX_FILE_BYTES) {
    errors.value = [{ message: `${file.name} is ${(file.size / 1048576).toFixed(0)} MB. A DBML file is text and rarely over 1 MB. Pick the schema file, not an export.`, line: 0, column: 0 }]
    return
  }
  load(await file.text(), file.name)
}
async function openFile(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  if (file) await loadFile(file)
  input.value = ''
}
const dropping = ref(false)
async function onDrop(e: DragEvent) {
  dropping.value = false
  const file = e.dataTransfer?.files?.[0]
  if (file) await loadFile(file)
}

const isNarrow = ref(false)
const narrowQuery = window.matchMedia('(max-width: 899px)')
function onNarrow() {
  isNarrow.value = narrowQuery.matches
  // On a narrow screen the list covers the diagram, so it does not open by itself.
  if (isNarrow.value) showChanges.value = false
}

// One small panel under a header button is open at a time.
const open = ref<'view' | 'groups' | 'help' | null>(null)
const toggle = (panel: 'view' | 'groups' | 'help') => (open.value = open.value === panel ? null : panel)
function closeOnOutside(e: PointerEvent) {
  if (open.value && !(e.target as Element).closest('.pop-wrap')) open.value = null
}

onMounted(async () => {
  readUrl()
  onNarrow()
  narrowQuery.addEventListener('change', onNarrow)
  window.addEventListener('keydown', onKey)
  window.addEventListener('popstate', onHistory)
  window.addEventListener('pointerdown', closeOnOutside)
  // With no file from the dev server or beside the page, the empty state asks for one
  // rather than drawing a sample that could pass for real data.
  if (await loadFromDevServer()) await loadBaseFromDevServer()
  else await loadPublished()
  if (import.meta.hot)
    import.meta.hot.on('dbml:changed', async () => {
      await loadFromDevServer()
      // Without DBML_BASE this does nothing, so a base that was picked by hand stays.
      await loadBaseFromDevServer()
    })
})
onBeforeUnmount(() => {
  narrowQuery.removeEventListener('change', onNarrow)
  window.removeEventListener('keydown', onKey)
  window.removeEventListener('popstate', onHistory)
  window.removeEventListener('pointerdown', closeOnOutside)
})

const groups = computed(() => view.value?.groups ?? [])
// A row of chips holds about eight groups. More than that goes behind one button.
const manyGroups = computed(() => groups.value.length > 8)
const shownGroups = computed(() => (hiddenGroups.value.size ? new Set(groups.value.filter((g) => !hiddenGroups.value.has(g))) : null))
function toggleGroup(g: string) {
  const next = new Set(hiddenGroups.value)
  if (next.has(g)) next.delete(g)
  else next.add(g)
  hiddenGroups.value = next
}
function soloGroup(g: string) {
  const others = groups.value.filter((x) => x !== g)
  const alreadySolo = others.length === hiddenGroups.value.size && others.every((x) => hiddenGroups.value.has(x))
  hiddenGroups.value = alreadySolo ? new Set() : new Set(others)
}
function showAllGroups() {
  hiddenGroups.value = new Set()
}

// A link that changed is always drawn, also when it is an audit link.
const changedLink = (r: Ref) => marks.value?.links.has(r.id) ?? false
const drawn = computed(() => (view.value ? (changesOnly.value ? changedPart(view.value, marks.value!) : view.value) : null))
const viewOptions = computed(() => ({ focus: focus.value, hops: hops.value, hideAudit: hideAudit.value, groups: shownGroups.value, query: query.value, keepRefs: changedLink }))
const visible = computed(() => (drawn.value ? visibleGraph(drawn.value, viewOptions.value) : null))
const nothingShown = computed(() => visible.value !== null && visible.value.tables.length === 0)
const noTables = computed(() => schema.value !== null && view.value!.tables.length === 0)
// The audit links that the diagram leaves out, so the page can say that it did.
const hiddenAudit = computed(() => {
  if (!hideAudit.value || !drawn.value || !visible.value) return 0
  if (focus.value) return drawn.value.refs.filter((r) => isAuditRef(r) && !changedLink(r) && (r.from.table === focus.value || r.to.table === focus.value)).length
  return visibleGraph(drawn.value, { ...viewOptions.value, hideAudit: false }).refs.length - visible.value.refs.length
})
function clearNarrowing() {
  query.value = ''
  hiddenGroups.value = new Set()
  moveTo(null)
}

// A schema with many tables starts with names only. Every column of every table would fit
// only at a zoom too small to read.
const MANY_TABLES = 20
const namesOnly = computed(() => detail.value === 'names' || (detail.value === 'auto' && !focus.value && (visible.value?.tables.length ?? 0) > MANY_TABLES))
const keysOnly = computed(() => detail.value === 'keys')
const canvasWrap = ref<HTMLElement | null>(null)
const aspect = () => (canvasWrap.value && canvasWrap.value.clientHeight ? canvasWrap.value.clientWidth / canvasWrap.value.clientHeight : 1.6)

// A focus with one hop has its own layout. With more hops the neighbours show only their
// names, and without a focus every table shows its columns.
function layoutOf({ tables, refs }: { tables: Table[]; refs: Ref[] }): Layout | Promise<Layout> {
  const m = marks.value
  if (m && changesOnly.value) return layoutGraph(tables, refs, (t) => changeRows(t, m), aspect())
  // Keys only never hides a column that changed.
  const keep = (t: Table) => (column: string) => m?.columns.has(`${t.name}.${column}`) ?? false
  const root = tables.find((t) => t.name === focus.value)
  if (root && hops.value === 1) return focusLayout(root, tables, refs, keysOnly.value, keep(root))
  // With names only, a table that changed still shows what changed in it.
  const rows = (t: Table) => (root && t !== root ? [] : namesOnly.value ? (m ? changeRows(t, m) : []) : columnRows(t, refs, keysOnly.value, keep(t)))
  return layoutGraph(tables, refs, rows, aspect())
}
// The smallest zoom a fit picks. Column text needs more zoom than the large names.
const minFit = computed(() => (focus.value && hops.value === 1 ? 0.8 : namesOnly.value && !changesOnly.value ? 0.45 : 0.6))

// Layout runs only when the shown graph changes; the canvas refits only when the table set,
// the focus or the hops change, so audit and keys-only toggles keep the zoom.
const layout = ref<Layout | null>(null)
const laying = ref(false)
let run = 0
watch(
  [visible, keysOnly, namesOnly],
  async ([v]) => {
    if (!v) return
    const id = ++run
    laying.value = true
    const next = await layoutOf(v)
    if (id === run) {
      layout.value = next
      laying.value = false
    }
  },
  { immediate: true },
)
const fitKey = computed(() => (visible.value ? [changesOnly.value, namesOnly.value, focus.value, hops.value, ...visible.value.tables.map((t) => t.name).sort()].join(',') : ''))

const selectedTable = computed(() => tableNamed(selected.value))
const canvas = ref<InstanceType<typeof SchemaCanvas> | null>(null)
const filterInput = ref<HTMLInputElement | null>(null)
const searching = ref(false)
// With a table in focus, picking another one moves there. In the whole schema it only
// opens the panel.
function pick(name: string) {
  if (focus.value) moveTo(name)
  else selected.value = name
}
// On a narrow screen the list covers the diagram, so it closes when a table is picked.
function goFromSheet(name: string) {
  showChanges.value = false
  moveTo(name)
}
// Moving to a table, or back out to the whole schema, adds a browser history entry.
let addEntry = false
function moveTo(name: string | null) {
  if (name !== focus.value) addEntry = true
  focus.value = name
  if (name) selected.value = name
  dropFilterThatHidesFocus()
}
function dropFilterThatHidesFocus() {
  const table = tableNamed(focus.value)
  if (table && !matchesFilter(table, query.value)) query.value = ''
}
// N and P walk the changed tables in the order of the list.
function stepChange(step: 1 | -1) {
  const names = diff.value?.tables.map((t) => t.name) ?? []
  if (!names.length) return
  const at = names.indexOf(focus.value ?? '')
  moveTo(names[at === -1 ? (step === 1 ? 0 : names.length - 1) : (at + step + names.length) % names.length])
}
// Back and Forward change the table only. Filters and toggles stay as they are now.
function onHistory() {
  const p = urlState()
  focus.value = tableNamed(p.get('focus'))?.name ?? null
  selected.value = tableNamed(p.get('sel'))?.name ?? focus.value
  dropFilterThatHidesFocus()
  writeUrl()
}
// The header sits before the canvas in the tab order. These jump past it.
function skipToDiagram() {
  const card = document.querySelector<SVGGElement>('[data-card].root') ?? document.querySelector<SVGGElement>('[data-card]')
  card?.focus()
}
async function skipToChanges() {
  showChanges.value = true
  await nextTick()
  document.getElementById('changes-title')?.focus()
}

// Keyboard: Ctrl+K searches, Escape backs out one step, slash jumps to the filter, F or
// Ctrl+0 fits, plus and minus zoom. Typing in a field is left alone.
function onKey(e: KeyboardEvent) {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && schema.value) {
    e.preventDefault()
    searching.value = true
    return
  }
  if (searching.value) return
  const target = e.target as HTMLElement | null
  const typing = target?.matches('input:not([type=checkbox]), select, textarea')
  if (e.key === 'Escape') {
    if (open.value) open.value = null
    // The first Escape in the filter empties it. The second leaves the field.
    else if (target === filterInput.value && query.value) query.value = ''
    else if (typing) target!.blur()
    else if (selected.value) selected.value = null
    else if (focus.value) moveTo(null)
    return
  }
  if (typing || e.ctrlKey || e.metaKey || e.altKey) {
    if (!typing && e.ctrlKey && e.key === '0') {
      e.preventDefault()
      canvas.value?.fit()
    }
    return
  }
  if (e.key === '/') {
    e.preventDefault()
    filterInput.value?.focus()
  } else if (e.key === '?') {
    toggle('help')
  } else if (e.key === 'f' || e.key === 'F') {
    e.preventDefault()
    canvas.value?.fit()
  } else if (e.key === '+' || e.key === '=') {
    canvas.value?.zoomBy(1.25)
  } else if (e.key === '-') {
    canvas.value?.zoomBy(0.8)
  } else if (e.key === 'n' || e.key === 'N') {
    stepChange(1)
  } else if (e.key === 'p' || e.key === 'P') {
    stepChange(-1)
  }
}

// The view state sits after the # because a browser does not send that part to the server.
// A link made before this rule has the state after the ? and still opens.
function urlState() {
  return new URLSearchParams(location.hash.length > 1 ? location.hash.slice(1) : location.search)
}
function readUrl() {
  const p = urlState()
  focus.value = p.get('focus')
  hops.value = Number(p.get('hops') ?? 1) || 1
  hideAudit.value = p.get('audit') !== '1'
  // compact=1 is the name this setting had when it was a check box.
  const cols = p.get('cols') ?? (p.get('compact') === '1' ? 'keys' : 'auto')
  detail.value = DETAILS.includes(cols as Detail) ? (cols as Detail) : 'auto'
  mode.value = p.get('view') === 'all' ? 'all' : 'changes'
  hiddenGroups.value = new Set((p.get('hide') ?? '').split(',').filter(Boolean))
  query.value = p.get('q') ?? ''
  highlightColumn.value = p.get('mark') ?? ''
  selected.value = p.get('sel') ?? p.get('focus')
}
watch([focus, hops, hideAudit, detail, hiddenGroups, query, highlightColumn, selected, mode], writeUrl)
function writeUrl() {
  const p = new URLSearchParams()
  if (focus.value) p.set('focus', focus.value)
  if (hops.value !== 1) p.set('hops', String(hops.value))
  if (!hideAudit.value) p.set('audit', '1')
  if (detail.value !== 'auto') p.set('cols', detail.value)
  if (mode.value === 'all') p.set('view', 'all')
  if (hiddenGroups.value.size) p.set('hide', [...hiddenGroups.value].join(','))
  if (query.value.trim()) p.set('q', query.value.trim())
  if (highlightColumn.value.trim()) p.set('mark', highlightColumn.value.trim())
  if (selected.value && selected.value !== focus.value) p.set('sel', selected.value)
  const qs = p.toString()
  const url = qs ? `${location.pathname}#${qs}` : location.pathname
  if (addEntry) history.pushState(null, '', url)
  else history.replaceState(null, '', url)
  addEntry = false
}

// One line that says what is on screen, read aloud by screen readers as it changes.
const status = computed(() => {
  if (!view.value || !visible.value) return ''
  const parts: string[] = []
  parts.push(focus.value ? `${focus.value} + ${count(hops.value, 'hop')}` : changesOnly.value ? 'Changes only' : 'Whole schema')
  if (hiddenGroups.value.size) parts.push(`${groups.value.length - hiddenGroups.value.size} of ${groups.value.length} groups`)
  parts.push(`${visible.value.tables.length} of ${count(view.value.tables.length, 'table')}`, count(visible.value.refs.length, 'link'))
  if (selected.value && selected.value !== focus.value) parts.push(`${selected.value} selected`)
  if (laying.value) parts.push('laying out…')
  return parts.join(' · ')
})
const highlightCount = computed(() => {
  const q = highlightColumn.value.trim().toLowerCase()
  if (!q || !visible.value) return null
  return visible.value.tables.reduce((n, t) => n + t.columns.filter((c) => c.name.toLowerCase().includes(q)).length, 0)
})
const viewChanged = computed(() => !hideAudit.value || detail.value !== 'auto' || highlightColumn.value.trim() !== '')
</script>

<template>
  <div class="app" :class="{ dropping }" @dragover.prevent="dropping = true" @dragleave.self="dropping = false" @drop.prevent="onDrop">
    <header class="bar">
      <button v-if="schema" class="skip" @click="skipToDiagram">Skip to diagram</button>
      <button v-if="diff" class="skip second" @click="skipToChanges">Skip to changes</button>
      <div class="row">
        <h1 class="title">DBML viewer</h1>
        <template v-if="schema">
          <span class="cluster">
            <span v-if="sourceName" class="source" :title="sourceName">{{ fileName(sourceName) }}</span>
            <label class="btn file">
              Open file
              <input class="sr-only" type="file" accept=".dbml,.txt" @change="openFile" />
            </label>
          </span>
          <span class="cluster">
            <button class="btn" title="Search tables, columns and enum values (Ctrl+K)" @click="searching = true">Search <kbd>Ctrl K</kbd></button>
            <label class="field">
              <span class="sr-only">Filter tables by name or column</span>
              <input ref="filterInput" v-model="query" class="search" placeholder="Filter tables" />
              <kbd v-if="!query" class="field-key" aria-hidden="true">/</kbd>
            </label>
          </span>
          <span class="cluster">
            <span class="pop-wrap">
              <button class="btn" :class="{ set: viewChanged }" :aria-expanded="open === 'view'" aria-controls="view-panel" @click="toggle('view')">View</button>
              <div v-if="open === 'view'" id="view-panel" class="pop">
                <label class="opt"><input v-model="hideAudit" type="checkbox" /> Hide audit links</label>
                <p class="hint">Links from columns such as <code>created_by</code> to the users table. A link that changed is always drawn.</p>
                <label class="opt stack">
                  Columns on each table
                  <select v-model="detail" :disabled="changesOnly">
                    <option value="auto">Auto</option>
                    <option value="all">All columns</option>
                    <option value="keys">Keys only</option>
                    <option value="names">Table names only</option>
                  </select>
                </label>
                <p class="hint">
                  <template v-if="changesOnly">Changes only always shows the changed columns.</template>
                  <template v-else>Auto shows names only above {{ MANY_TABLES }} tables. A table in focus always shows its columns.</template>
                </p>
                <label class="opt stack">
                  Highlight a column
                  <span class="field">
                    <input v-model="highlightColumn" class="search" placeholder="Part of a column name" />
                    <span v-if="highlightCount !== null" class="field-count">{{ highlightCount }}</span>
                  </span>
                </label>
              </div>
            </span>
            <span v-if="manyGroups" class="pop-wrap">
              <button class="btn" :class="{ set: hiddenGroups.size > 0 }" :aria-expanded="open === 'groups'" aria-controls="groups-panel" @click="toggle('groups')">
                Groups ({{ hiddenGroups.size ? `${groups.length - hiddenGroups.size} of ${groups.length}` : groups.length }})
              </button>
              <div v-if="open === 'groups'" id="groups-panel" class="pop wide">
                <GroupChips :groups="groups" :hidden="hiddenGroups" @toggle="toggleGroup" @solo="soloGroup" @all="showAllGroups" />
                <p class="hint">Click a group to hide it. Double-click or Alt+click shows only that group.</p>
              </div>
            </span>
            <button class="btn" title="Fit to a readable size. Press again to fit the whole drawing (F)" @click="canvas?.fit()">Fit</button>
          </span>
          <span v-if="focus" class="cluster">
            <label class="opt">
              Hops
              <select v-model.number="hops" aria-label="Hops from the focus table" title="How many links away from the focused table to show">
                <option :value="1">1</option>
                <option :value="2">2</option>
                <option :value="3">3</option>
              </select>
            </label>
            <span class="chip">
              <span class="chip-text" :title="focus">Focus: {{ focus }}</span>
              <button class="chip-x" :aria-label="`Clear focus on ${focus}`" title="Clear the focus (Esc)" @click="moveTo(null)">×</button>
            </span>
          </span>
          <span class="cluster end">
            <label v-if="!base" class="btn file" title="Pick an older version of the schema file to see what changed">
              Compare with…
              <input class="sr-only" type="file" accept=".dbml,.txt" @change="openBase" />
            </label>
            <span class="pop-wrap">
              <button class="btn icon" :aria-expanded="open === 'help'" aria-controls="help-panel" aria-label="Keys and marks" title="Keys and marks (?)" @click="toggle('help')">?</button>
              <div v-if="open === 'help'" id="help-panel" class="pop wide right help">
                <h2>Mouse</h2>
                <dl>
                  <dt>Click a table</dt>
                  <dd>Read it in the side panel</dd>
                  <dt>Double-click</dt>
                  <dd>Focus on it and its neighbours</dd>
                  <dt>Click, with a focus</dt>
                  <dd>Move the focus there</dd>
                  <dt>Drag, wheel</dt>
                  <dd>Pan, zoom</dd>
                </dl>
                <h2>Keys</h2>
                <dl>
                  <dt><kbd>Ctrl K</kbd></dt>
                  <dd>Search tables, columns, enum values</dd>
                  <dt><kbd>/</kbd></dt>
                  <dd>Filter tables</dd>
                  <dt><kbd>Enter</kbd> <kbd>Shift Enter</kbd></dt>
                  <dd>Select the table, focus on it</dd>
                  <dt><kbd>N</kbd> <kbd>P</kbd></dt>
                  <dd>Next, previous changed table</dd>
                  <dt><kbd>F</kbd> <kbd>+</kbd> <kbd>−</kbd></dt>
                  <dd>Fit, zoom in, zoom out</dd>
                  <dt><kbd>Esc</kbd></dt>
                  <dd>Back one step</dd>
                </dl>
                <h2>Marks</h2>
                <dl>
                  <dt><code>PK</code> <code>U</code> <code>!</code></dt>
                  <dd>Primary key, unique, not null</dd>
                  <dt><code>↺</code></dt>
                  <dd>A link from the table to itself</dd>
                  <dt>Link ends</dt>
                  <dd>Fork: many. Bar: one. Circle: optional</dd>
                  <dt><code class="added">+</code> <code class="removed">−</code> <code class="changed">~</code></dt>
                  <dd>Added, removed, changed</dd>
                </dl>
              </div>
            </span>
          </span>
        </template>
      </div>
    </header>

    <div v-if="base && diff" class="compare">
      <p class="verdict">
        <strong>{{ verdict }}</strong>
        <span class="since">since <span class="mono" :title="base.name">{{ base.name }}</span></span>
      </p>
      <span class="modes" role="group" aria-label="What the diagram shows">
        <button class="btn" :aria-pressed="mode === 'changes'" title="Draw only the tables and links that changed" @click="setMode('changes')">Changes only</button>
        <button class="btn" :aria-pressed="mode === 'all'" title="Draw every table, with the changes marked" @click="setMode('all')">Whole schema</button>
      </span>
      <button class="btn" :aria-pressed="showChanges" title="Show or hide the list of changes" @click="showChanges = !showChanges">Changes ({{ changeCount }})</button>
      <span class="cluster end">
        <label class="btn file" title="Pick another older version to compare with">
          Change…
          <input class="sr-only" type="file" accept=".dbml,.txt" @change="openBase" />
        </label>
        <button class="btn" @click="clearBase">Stop comparing</button>
      </span>
    </div>

    <div v-if="groups.length > 1 && !manyGroups" class="groups">
      <GroupChips :groups="groups" :hidden="hiddenGroups" @toggle="toggleGroup" @solo="soloGroup" @all="showAllGroups" />
    </div>

    <div v-if="errors.length" class="errors" role="alert">
      <div>
        <p><strong>The DBML did not load.</strong><template v-if="schema"> The previous schema stays on screen.</template></p>
        <ul>
          <li v-for="(e, i) in errors" :key="i"><template v-if="e.line">line {{ e.line }}, column {{ e.column }}: </template>{{ e.message }}</li>
        </ul>
      </div>
      <button class="btn icon" aria-label="Hide this message" @click="errors = []">×</button>
    </div>

    <div v-if="baseProblem" class="errors" role="alert">
      <p><strong>Nothing to compare with.</strong> {{ baseProblem.replace(/\.$/, '') }}. Use <strong>Compare with…</strong> to pick a file.</p>
      <button class="btn icon" aria-label="Hide this message" @click="baseProblem = ''">×</button>
    </div>

    <main v-if="schema" class="main" :class="{ narrow: isNarrow, sheet: isNarrow && selectedTable, comparing: diff && showChanges && !isNarrow }">
      <ChangesPanel v-if="diff && showChanges && !isNarrow" :diff="diff" :schema="view!" :base="base!.name" :current="selected" :drawer="false" @go="moveTo" @close="showChanges = false" />
      <div ref="canvasWrap" class="canvas-wrap">
        <ChangesPanel v-if="diff && showChanges && isNarrow && !selectedTable" :diff="diff" :schema="view!" :base="base!.name" :current="selected" drawer @go="goFromSheet" @close="showChanges = false" />
        <SchemaCanvas
          ref="canvas"
          :layout="layout"
          :groups="groups"
          :selected="selected"
          :focus-root="focus"
          :highlight-column="highlightColumn"
          :fit-key="fitKey"
          :marks="marks"
          :fade="marks !== null && mode === 'all' && !focus"
          :min-fit="minFit"
          @select="pick"
          @focus="moveTo"
        />
        <p class="foot">
          <span aria-live="polite">{{ status }}</span>
          <template v-if="hiddenAudit">
            · {{ count(hiddenAudit, 'audit link') }} hidden
            <button class="link" @click="hideAudit = false">Show</button>
          </template>
        </p>
        <div v-if="noTables" class="nothing">
          <p><strong>This file has no tables.</strong> It loaded without an error, but it does not define a table.</p>
          <label class="btn primary file">
            Open another file
            <input class="sr-only" type="file" accept=".dbml,.txt" @change="openFile" />
          </label>
        </div>
        <div v-else-if="nothingShown && changesOnly && changeCount === 0" class="nothing">
          <p><strong>No changes to draw.</strong> The two files describe the same schema.</p>
          <button class="btn primary" @click="setMode('all')">Show the whole schema</button>
        </div>
        <div v-else-if="nothingShown" class="nothing">
          <p>
            <strong>No table matches.</strong>
            <template v-if="query.trim()"> Nothing is named or has a column like "{{ query.trim() }}"{{ hiddenGroups.size ? ' within the groups shown' : '' }}.</template>
            <template v-else-if="hiddenGroups.size"> Every group that has a table to show is hidden.</template>
          </p>
          <button class="btn primary" @click="clearNarrowing">Clear the filter and show every group</button>
        </div>
      </div>
      <!-- The key makes the panel new for each table, so it starts at the top again. -->
      <SidePanel
        v-if="!isNarrow || selectedTable"
        :key="selected ?? ''"
        :schema="view!"
        :table="selectedTable"
        :change="marks?.tables.get(selected ?? '') ?? null"
        :listed="showChanges && !isNarrow"
        :focused="focus"
        :drawer="isNarrow"
        @go="pick"
        @focus="moveTo"
        @close="selected = null"
      />
    </main>
    <main v-else class="main empty">
      <div class="empty-card">
        <h2>Open a DBML file</h2>
        <p>Read a database schema as a diagram. Search it, focus on one table and its neighbours, and compare two versions of the file to see what changed.</p>
        <label class="btn primary file">
          Open file
          <input class="sr-only" type="file" accept=".dbml,.txt" @change="openFile" />
        </label>
        <p class="muted">You can also drop a file anywhere on this page. The file stays in your browser.</p>
        <p class="muted">
          Running locally? Start the dev server with <code>DBML_FILE=path/to/schema.dbml npm run dev</code> and the file loads by itself, and reloads when you save it.
        </p>
        <p class="muted">
          Just looking? <button class="link" @click="loadSample">Try the sample schema</button>
        </p>
      </div>
    </main>
    <SearchDialog v-if="view && searching" :schema="view" @go="moveTo" @close="searching = false" />
  </div>
</template>

<style scoped>
.app {
  display: grid;
  grid-template-rows: auto auto auto auto auto 1fr;
  height: 100vh;
}
.app.dropping {
  outline: 3px dashed var(--accent);
  outline-offset: -6px;
}
.bar {
  position: relative;
  z-index: 20;
  padding: 8px 14px;
  border-bottom: 1px solid var(--border);
  background: var(--card);
  font-size: 13px;
}
.row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 0;
}
/* Controls that belong together sit close. A rule and more room part the clusters. */
.cluster {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 8px;
  margin-left: 12px;
  padding-left: 12px;
  border-left: 1px solid var(--border);
}
.cluster.end {
  margin-left: auto;
  border-left: 0;
}
/* Visible only while focused, so keyboard users get it and nobody else sees it. */
.skip {
  position: absolute;
  left: 14px;
  top: 8px;
  padding: 4px 10px;
  border: 1px solid var(--accent);
  border-radius: 6px;
  background: var(--card);
  color: var(--accent-fg);
  opacity: 0;
  pointer-events: none;
  z-index: 30;
}
.skip:focus-visible {
  opacity: 1;
  pointer-events: auto;
}
.title {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
}
.source {
  max-width: min(260px, 30vw);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--muted);
  font-family: var(--mono);
  font-size: 12px;
}
.field {
  position: relative;
  display: inline-flex;
  align-items: center;
}
.search {
  width: 190px;
  max-width: 100%;
  padding: 5px 9px;
  border: 1px solid var(--input);
  border-radius: 6px;
  background: var(--card);
}
.search::placeholder {
  color: var(--muted);
}
.field-key {
  position: absolute;
  right: 8px;
  pointer-events: none;
}
.field-count {
  position: absolute;
  right: 8px;
  padding: 0 6px;
  border-radius: 999px;
  background: var(--accent-soft);
  color: var(--accent-fg);
  font-size: 11.5px;
  font-weight: 600;
  line-height: 18px;
}
.opt {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.opt.stack {
  display: grid;
  gap: 4px;
  margin-top: 12px;
  font-weight: 600;
}
.opt.stack select,
.opt.stack .search {
  width: 100%;
  font-weight: 400;
}
.opt select {
  padding: 3px 4px;
  border: 1px solid var(--input);
  border-radius: 4px;
  background: var(--card);
}
.chip {
  display: inline-flex;
  align-items: center;
  max-width: min(300px, 60vw);
  border: 1px solid var(--accent);
  border-radius: 999px;
  background: var(--accent-soft);
  color: var(--accent-fg);
}
.chip-text {
  overflow: hidden;
  padding: 2px 4px 2px 10px;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: var(--mono);
}
.chip-x {
  padding: 0 9px 1px 5px;
  border: 0;
  border-radius: 0 999px 999px 0;
  background: none;
  color: inherit;
  font-size: 15px;
  line-height: 22px;
  cursor: pointer;
}
.chip-x:hover {
  background: var(--card);
}
.btn {
  display: inline-block;
  padding: 4px 11px;
  border: 1px solid var(--input);
  border-radius: 6px;
  background: var(--card);
  color: var(--fg);
  cursor: pointer;
}
.btn.icon {
  min-width: 28px;
  padding: 4px 0;
  text-align: center;
  font-weight: 600;
}
/* A setting behind this button differs from its default. */
.btn.set::after {
  content: '';
  display: inline-block;
  width: 6px;
  height: 6px;
  margin-left: 6px;
  border-radius: 50%;
  background: var(--accent);
  vertical-align: middle;
}
kbd {
  margin-left: 4px;
  color: var(--muted);
  font: 11.5px/1 var(--mono);
}
.btn:hover {
  background: var(--bg);
}
.modes {
  display: inline-flex;
}
.modes .btn:first-child {
  border-radius: 6px 0 0 6px;
}
.modes .btn:last-child {
  margin-left: -1px;
  border-radius: 0 6px 6px 0;
}
.btn[aria-pressed='true'],
.btn[aria-expanded='true'] {
  border-color: var(--accent);
  background: var(--accent-soft);
  color: var(--accent-fg);
}
.modes .btn[aria-pressed='true'] {
  position: relative;
}
.btn.primary {
  background: var(--accent);
  border-color: var(--accent);
  color: var(--on-accent);
}
.btn.primary:hover {
  filter: brightness(1.08);
}
.file:focus-within {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
.pop-wrap {
  position: relative;
  display: inline-flex;
}
.pop {
  position: absolute;
  top: calc(100% + 6px);
  left: 0;
  z-index: 25;
  width: 280px;
  max-width: calc(100vw - 28px);
  padding: 12px 14px 14px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--card);
  box-shadow: var(--shadow);
}
.pop.wide {
  width: 440px;
}
.pop.right {
  right: 0;
  left: auto;
}
.hint {
  margin: 4px 0 0;
  color: var(--muted);
  font-size: 12px;
}
.pop code,
.help code {
  font-family: var(--mono);
  font-size: 12px;
}
.help h2 {
  margin: 12px 0 4px;
  font: 600 13px/1.3 var(--sans);
}
.help h2:first-child {
  margin-top: 0;
}
.help dl {
  display: grid;
  grid-template-columns: 150px 1fr;
  gap: 3px 14px;
  margin: 0;
}
.help dt kbd {
  margin: 0 4px 0 0;
  padding: 1px 5px;
  border: 1px solid var(--input);
  border-radius: 4px;
  color: var(--fg);
}
.help dd {
  margin: 0;
  color: var(--muted);
}
.help .added {
  color: var(--added);
}
.help .removed {
  color: var(--removed);
}
.help .changed {
  color: var(--changed);
}
.compare {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 12px;
  padding: 7px 14px;
  border-bottom: 1px solid var(--border);
  background: var(--card);
  font-size: 13px;
}
.verdict {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 0 8px;
  min-width: 0;
  margin: 0 8px 0 0;
}
.verdict strong {
  font-size: 15px;
  font-weight: 600;
}
.since {
  max-width: min(360px, 60vw);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--muted);
}
.mono {
  font-family: var(--mono);
  font-size: 12px;
}
.groups {
  padding: 6px 14px 8px;
  border-bottom: 1px solid var(--border);
  background: var(--card);
}
.errors {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding: 8px 14px;
  background: var(--danger-bg);
  color: var(--danger);
  font-size: 13px;
}
.errors p {
  margin: 0;
}
.errors ul {
  margin: 4px 0 0;
}
.errors .btn {
  flex: none;
}
.main {
  /* Pinned to the 1fr row: the rows above are conditional, so without this the canvas
     would slide up into an auto row and take only its content's height. */
  grid-row: 6;
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(320px, 30%);
  min-height: 0;
}
.main.comparing {
  grid-template-columns: minmax(260px, 22%) minmax(0, 1fr) minmax(300px, 26%);
}
.main.narrow {
  grid-template-columns: minmax(0, 1fr);
}
.canvas-wrap {
  position: relative;
  min-width: 0;
  min-height: 0;
}
/* The table sheet covers the lower half of a narrow screen. The diagram keeps the part
   above it, so the focused table is not drawn under the sheet. */
.main.narrow.sheet .canvas-wrap {
  height: calc(100% - 50vh);
  min-height: 120px;
}
.foot {
  position: absolute;
  left: 10px;
  bottom: 10px;
  max-width: calc(100% - 20px);
  margin: 0;
  padding: 3px 10px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--card);
  color: var(--muted);
  font-size: 12px;
}
.nothing {
  position: absolute;
  inset: 0;
  display: grid;
  place-content: center;
  justify-items: center;
  gap: 10px;
  text-align: center;
  padding: 24px;
}
.nothing p {
  max-width: 56ch;
  margin: 0;
}
.main.empty {
  display: grid;
  grid-template-columns: 1fr;
  place-items: center;
  background: var(--bg);
}
.empty-card {
  max-width: 540px;
  margin: 16px;
  padding: 28px 32px;
  border: 1px dashed var(--input);
  border-radius: 10px;
  background: var(--card);
  text-align: center;
}
.empty-card h2 {
  margin: 0 0 8px;
  font: 600 18px/1.3 var(--sans);
}
.empty-card p {
  margin: 8px 0;
}
.empty-card code {
  font-family: var(--mono);
  font-size: 12px;
}
.empty-card .btn.primary {
  margin: 10px 0;
  padding: 7px 16px;
}
.muted {
  color: var(--muted);
  font-size: 13px;
}
.link {
  padding: 0;
  border: 0;
  background: none;
  color: var(--accent-fg);
  cursor: pointer;
}
.link:hover {
  text-decoration: underline;
}
@media (max-width: 899px) {
  .row {
    gap: 8px;
  }
  .cluster {
    margin-left: 0;
    padding-left: 0;
    border-left: 0;
  }
  .source {
    display: none;
  }
  .search {
    width: 140px;
  }
  .pop,
  .pop.wide {
    position: fixed;
    top: auto;
    right: 14px;
    left: 14px;
    width: auto;
    margin-top: 6px;
  }
}
</style>
