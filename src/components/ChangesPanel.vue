<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import TableChanges from './TableChanges.vue'
import { SIGN, WORD, enumUses, isEmpty, type ChangeKind, type SchemaDiff, type TableChange } from '../lib/diff'
import type { Schema } from '../lib/schema'

// `current` is the table selected in the diagram. The list scrolls to it and tints it, so
// the diagram and the list point at the same change.
const props = defineProps<{ diff: SchemaDiff; schema: Schema; base: string; current: string | null; drawer: boolean }>()
const emit = defineEmits<{ go: [table: string]; close: [] }>()
const list = ref<HTMLElement | null>(null)
watch(
  () => props.current,
  () => nextTick(() => list.value?.querySelector('.table.current')?.scrollIntoView({ block: 'nearest' })),
)

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : one.endsWith('x') ? 'es' : 's'}`
// A new or removed table starts closed: every part of it has the same mark.
const whole = (t: TableChange) =>
  [`${t.kind === 'added' ? 'new' : 'removed'} table`, count(t.columns.length, 'column'), t.indexes.length && count(t.indexes.length, 'index'), t.checks.length && count(t.checks.length, 'check'), t.links.length && count(t.links.length, 'link')]
    .filter(Boolean)
    .join(', ')
const renamed = (c: { kind: ChangeKind; maybeRenamed: string | null }) => (c.maybeRenamed ? `renamed ${c.kind === 'added' ? 'from' : 'to'} ${c.maybeRenamed}?` : '')
const summary = computed(() => [props.diff.tables.length && count(props.diff.tables.length, 'table'), props.diff.enums.length && count(props.diff.enums.length, 'enum')].filter(Boolean).join(', '))
</script>

<template>
  <aside ref="list" class="changes" :class="{ drawer }" aria-label="Changes">
    <header class="head">
      <h2 id="changes-title" tabindex="-1">Changes</h2>
      <button class="btn icon" aria-label="Close the list of changes" @click="emit('close')">×</button>
    </header>
    <p class="muted">{{ isEmpty(diff) ? 'None' : summary }} since <span class="mono">{{ base }}</span></p>
    <p v-if="isEmpty(diff)" class="none">The two files describe the same schema. If the database changed, write the schema file again.</p>
    <template v-else>
      <section v-for="t in diff.tables" :key="t.name" class="table" :class="[t.kind, { current: t.name === current }]" :aria-current="t.name === current || undefined">
        <h3>
          <span class="sign" :title="WORD[t.kind]" aria-hidden="true">{{ SIGN[t.kind] }}</span>
          <span class="sr-only">{{ WORD[t.kind] }}: </span>
          <button class="link mono" :class="{ gone: t.kind === 'removed' }" :title="`Focus on ${t.name}`" @click="emit('go', t.name)">{{ t.name }}</button>
          <span v-if="renamed(t)" class="hint">{{ renamed(t) }}</span>
        </h3>
        <component :is="t.kind === 'changed' ? 'div' : 'details'" class="body">
          <summary v-if="t.kind !== 'changed'" class="muted">{{ whole(t) }}</summary>
          <TableChanges :change="t" />
        </component>
      </section>
      <section v-if="diff.enums.length" class="table">
        <h3>Enums</h3>
        <ul class="items">
          <li v-for="e in diff.enums" :key="e.name" :class="e.kind">
            <span class="sign" :title="WORD[e.kind]" aria-hidden="true">{{ SIGN[e.kind] }}</span>
            <div>
            <span class="sr-only">{{ WORD[e.kind] }}: </span>
            <span class="mono name" :class="{ gone: e.kind === 'removed' }">{{ e.name }}</span>
            <ul class="facts values">
              <li v-for="v in e.added" :key="v" class="added"><span class="sign" aria-hidden="true">+</span><span class="sr-only">Added: </span><span class="mono">{{ v }}</span></li>
              <li v-for="v in e.removed" :key="v" class="removed"><span class="sign" aria-hidden="true">−</span><span class="sr-only">Removed: </span><span class="mono gone">{{ v }}</span></li>
            </ul>
            <p v-if="enumUses(schema, e.name).length" class="uses muted">
              used by
              <template v-for="(u, i) in enumUses(schema, e.name)" :key="u.table + u.column">
                <template v-if="i">, </template><button class="link mono plain" :title="`Focus on ${u.table}`" @click="emit('go', u.table)">{{ u.table }}.{{ u.column }}</button>
              </template>
            </p>
            </div>
          </li>
        </ul>
      </section>
    </template>
  </aside>
</template>

<style scoped>
.changes {
  overflow: auto;
  padding: 14px 16px 20px;
  border-right: 1px solid var(--border);
  background: var(--card);
  font-size: 13px;
}
/* Below the two-column breakpoint the list is a sheet over the canvas. */
.changes.drawer {
  position: absolute;
  inset: 0;
  z-index: 5;
  border-right: 0;
}
.head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
h2 {
  margin: 0;
  font: 600 15px/1.3 var(--sans);
  outline-offset: 4px;
}
h3 {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 0 6px;
  margin: 0 0 4px;
  font: 600 13px/1.4 var(--sans);
}
p {
  margin: 4px 0;
}
.uses {
  margin: 0 0 3px;
  font-size: 12px;
}
.link.plain {
  font-weight: 400;
}
.none {
  margin-top: 12px;
}
.table {
  margin: 0 -16px;
  padding: 10px 16px;
  border-top: 1px solid var(--border);
}
.muted + .table,
.none + .table {
  margin-top: 12px;
}
.table.current {
  background: var(--accent-soft);
}
ul {
  margin: 0;
  padding: 0;
  list-style: none;
}
.items > li {
  display: grid;
  grid-template-columns: 18px minmax(0, 1fr);
  padding: 2px 0;
  overflow-wrap: anywhere;
}
.sign {
  display: inline-block;
  width: 18px;
  font: 700 13px/1.5 var(--mono);
}
.added > .sign,
.added > h3 > .sign {
  color: var(--added);
}
.removed > .sign,
.removed > h3 > .sign {
  color: var(--removed);
}
.changed > .sign,
.changed > h3 > .sign {
  color: var(--changed);
}
.name {
  margin-right: 6px;
}
.gone {
  text-decoration: line-through;
}
.detail {
  display: block;
  font-size: 12px;
}
.hint {
  margin-left: 4px;
  padding: 0 6px;
  border-radius: 999px;
  background: var(--hit);
  font-size: 11.5px;
  white-space: nowrap;
}
.facts {
  margin: 1px 0 3px;
  color: var(--muted);
  font-size: 12px;
}
.facts .mono {
  color: var(--fg);
  white-space: pre-wrap;
}
.facts .old {
  color: var(--muted);
  text-decoration: line-through;
}
.body {
  margin-left: 18px;
}
summary {
  cursor: pointer;
}
.mono {
  font-family: var(--mono);
}
.muted {
  color: var(--muted);
}
.link {
  padding: 0;
  border: 0;
  background: none;
  color: var(--accent-fg);
  font-weight: 600;
  cursor: pointer;
}
.link:hover {
  text-decoration: underline;
}
.btn.icon {
  padding: 0 8px;
  border: 1px solid var(--input);
  border-radius: 6px;
  background: var(--card);
  color: var(--fg);
  font-size: 16px;
  line-height: 24px;
  cursor: pointer;
}
</style>
