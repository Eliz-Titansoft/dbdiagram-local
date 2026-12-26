<script setup lang="ts">
import { computed } from 'vue'
import { isEmpty, type ChangeKind, type ItemChange, type SchemaDiff, type TableChange } from '../lib/diff'

const props = defineProps<{ diff: SchemaDiff; base: string; drawer: boolean }>()
const emit = defineEmits<{ go: [table: string]; close: [] }>()

const SIGN: Record<ChangeKind, string> = { added: '+', removed: '−', changed: '~' }
const WORD: Record<ChangeKind, string> = { added: 'Added', removed: 'Removed', changed: 'Changed' }
const sections = (t: TableChange): [string, ItemChange[]][] =>
  ([['Columns', t.columns], ['Indexes', t.indexes], ['Checks', t.checks], ['Links', t.links]] as [string, ItemChange[]][]).filter(([, items]) => items.length)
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
  <aside class="changes" :class="{ drawer }" aria-label="Changes">
    <header class="head">
      <h2>Changes</h2>
      <button class="btn icon" aria-label="Close the list of changes" @click="emit('close')">×</button>
    </header>
    <p class="muted">Compared with <span class="mono">{{ base }}</span></p>
    <p v-if="isEmpty(diff)" class="none"><strong>No changes.</strong> The two files describe the same schema. If the database changed, write the schema file again.</p>
    <template v-else>
      <p class="summary">{{ summary }} changed</p>
      <section v-for="t in diff.tables" :key="t.name" class="table" :class="t.kind">
        <h3>
          <span class="sign" :title="WORD[t.kind]" aria-hidden="true">{{ SIGN[t.kind] }}</span>
          <span class="sr-only">{{ WORD[t.kind] }}: </span>
          <button v-if="t.kind !== 'removed'" class="link mono" :title="`Focus on ${t.name}`" @click="emit('go', t.name)">{{ t.name }}</button>
          <span v-else class="mono gone">{{ t.name }}</span>
          <span v-if="renamed(t)" class="hint">{{ renamed(t) }}</span>
        </h3>
        <ul v-if="t.fields.length" class="facts top">
          <li v-for="f in t.fields" :key="f.field">
            {{ f.field }}: <span class="mono old">{{ f.before || 'none' }}</span> → <span class="mono">{{ f.after || 'none' }}</span>
          </li>
        </ul>
        <component :is="t.kind === 'changed' ? 'div' : 'details'">
          <summary v-if="t.kind !== 'changed'" class="muted">{{ whole(t) }}</summary>
          <template v-for="[title, items] in sections(t)" :key="title">
            <h4>{{ title }}</h4>
            <ul class="items">
              <li v-for="i in items" :key="i.kind + i.name" :class="i.kind">
                <span class="sign" :title="WORD[i.kind]" aria-hidden="true">{{ SIGN[i.kind] }}</span>
                <div>
                <span class="sr-only">{{ WORD[i.kind] }}: </span>
                <span class="mono name" :class="{ gone: i.kind === 'removed' }">{{ i.name }}</span>
                <span v-if="i.kind !== 'changed'" class="mono muted detail">{{ i.detail }}</span>
                <span v-if="renamed(i)" class="hint">{{ renamed(i) }}</span>
                <ul v-if="i.fields.length" class="facts">
                  <li v-for="f in i.fields" :key="f.field">
                    {{ f.field }}: <span class="mono old">{{ f.before || 'none' }}</span> → <span class="mono">{{ f.after || 'none' }}</span>
                  </li>
                </ul>
                </div>
              </li>
            </ul>
          </template>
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
}
h3 {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 0 6px;
  margin: 0 0 4px;
  font: 600 13px/1.4 var(--sans);
}
h4 {
  margin: 8px 0 2px 18px;
  color: var(--muted);
  font: 600 11.5px/1.4 var(--sans);
  letter-spacing: 0.03em;
  text-transform: uppercase;
}
p {
  margin: 4px 0;
}
.summary {
  font-weight: 600;
}
.none {
  margin-top: 12px;
}
.table {
  margin-top: 12px;
  padding-top: 10px;
  border-top: 1px solid var(--border);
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
.facts.top {
  margin-left: 18px;
}
.facts .mono {
  color: var(--fg);
  white-space: pre-wrap;
}
.facts .old {
  color: var(--muted);
  text-decoration: line-through;
}
details {
  margin-left: 18px;
}
details h4,
details .items {
  margin-left: 0;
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
