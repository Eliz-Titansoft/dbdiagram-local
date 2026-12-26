<script setup lang="ts">
import { SIGN, WORD, type ChangeKind, type ItemChange, type TableChange } from '../lib/diff'

defineProps<{ change: TableChange }>()

const sections = (t: TableChange): [string, ItemChange[]][] =>
  ([['Columns', t.columns], ['Indexes', t.indexes], ['Checks', t.checks], ['Links', t.links]] as [string, ItemChange[]][]).filter(([, items]) => items.length)
const renamed = (c: { kind: ChangeKind; maybeRenamed: string | null }) => (c.maybeRenamed ? `renamed ${c.kind === 'added' ? 'from' : 'to'} ${c.maybeRenamed}?` : '')
</script>

<template>
  <ul v-if="change.fields.length" class="facts">
    <li v-for="f in change.fields" :key="f.field">
      {{ f.field }}: <span class="mono old">{{ f.before || 'none' }}</span> → <span class="mono">{{ f.after || 'none' }}</span>
    </li>
  </ul>
  <template v-for="[title, items] in sections(change)" :key="title">
    <h4>{{ title }}</h4>
    <ul class="items">
      <li v-for="i in items" :key="i.kind + i.key" :class="i.kind">
        <span class="sign" :title="WORD[i.kind]" aria-hidden="true">{{ SIGN[i.kind] }}</span>
        <div>
          <span class="sr-only">{{ WORD[i.kind] }}: </span>
          <span class="mono name" :class="{ gone: i.kind === 'removed' }">{{ i.name }}</span>
          <span v-if="renamed(i)" class="hint">{{ renamed(i) }}</span>
          <span v-if="i.kind !== 'changed'" class="mono muted detail">{{ i.detail }}</span>
          <ul v-if="i.fields.length" class="facts">
            <li v-for="f in i.fields" :key="f.field">
              {{ f.field }}: <span class="mono old">{{ f.before || 'none' }}</span> → <span class="mono">{{ f.after || 'none' }}</span>
            </li>
          </ul>
        </div>
      </li>
    </ul>
  </template>
</template>

<style scoped>
h4 {
  margin: 8px 0 2px;
  color: var(--muted);
  font: 600 11.5px/1.4 var(--sans);
  letter-spacing: 0.03em;
  text-transform: uppercase;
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
  font: 700 13px/1.5 var(--mono);
}
.added > .sign {
  color: var(--added);
}
.removed > .sign {
  color: var(--removed);
}
.changed > .sign {
  color: var(--changed);
}
.gone {
  text-decoration: line-through;
}
.detail {
  display: block;
  font-size: 12px;
}
.hint {
  margin-left: 6px;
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
.mono {
  font-family: var(--mono);
}
.muted {
  color: var(--muted);
}
</style>
