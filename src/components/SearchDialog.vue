<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import type { Schema } from '../lib/schema'
import { searchSchema, type Hit } from '../lib/search'

const props = defineProps<{ schema: Schema }>()
const emit = defineEmits<{ go: [table: string]; close: [] }>()

const MAX_SHOWN = 100
const KIND = { table: 'table', column: 'column', value: 'enum value' }

const dialog = ref<HTMLDialogElement | null>(null)
const query = ref('')
const active = ref(0)
const hits = computed(() => searchSchema(props.schema, query.value))
const shown = computed(() => hits.value.slice(0, MAX_SHOWN))
watch(query, () => (active.value = 0))

onMounted(() => dialog.value?.showModal())

function move(step: number) {
  if (!shown.value.length) return
  active.value = (active.value + step + shown.value.length) % shown.value.length
  nextTick(() => dialog.value?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' }))
}
function choose(hit: Hit | undefined) {
  if (!hit) return
  emit('go', hit.table)
  dialog.value?.close()
}
</script>

<template>
  <!-- A click on the dialog element itself is a click on the backdrop: its content fills the box. -->
  <dialog ref="dialog" class="search-dialog" aria-label="Search the schema" @close="emit('close')" @click.self="dialog?.close()">
    <div class="box">
      <input
        v-model="query"
        class="query"
        autofocus
        role="combobox"
        aria-expanded="true"
        aria-controls="search-hits"
        :aria-activedescendant="shown.length ? `hit-${active}` : undefined"
        aria-label="Search tables, columns and enum values"
        placeholder="Search tables, columns and enum values"
        @keydown.down.prevent="move(1)"
        @keydown.up.prevent="move(-1)"
        @keydown.enter.prevent="choose(shown[active])"
      />
      <ul id="search-hits" class="hits" role="listbox" aria-label="Results">
        <li
          v-for="(h, i) in shown"
          :id="`hit-${i}`"
          :key="`${h.kind} ${h.detail} ${h.name}`"
          class="hit"
          role="option"
          :aria-selected="i === active"
          @mousemove="active = i"
          @click="choose(h)"
        >
          <span class="name">{{ h.name }}</span>
          <span class="detail">{{ h.detail }}</span>
          <span class="kind">{{ KIND[h.kind] }}</span>
        </li>
      </ul>
      <p class="foot" aria-live="polite">
        <template v-if="!query.trim()">Type a table, column or enum value. Enter opens the table.</template>
        <template v-else-if="!hits.length">Nothing matches "{{ query.trim() }}".</template>
        <template v-else-if="hits.length > MAX_SHOWN">First {{ MAX_SHOWN }} of {{ hits.length }}. Type more to narrow it.</template>
        <template v-else>{{ hits.length }} found. Enter opens the table.</template>
      </p>
    </div>
  </dialog>
</template>

<style scoped>
.search-dialog {
  width: min(640px, calc(100vw - 32px));
  margin: 12vh auto auto;
  padding: 0;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--card);
  color: var(--fg);
  box-shadow: var(--shadow);
}
.search-dialog::backdrop {
  background: rgb(0 0 0 / 0.35);
}
.query {
  width: 100%;
  padding: 13px 16px;
  border: 0;
  border-bottom: 1px solid var(--border);
  background: none;
  font-size: 15px;
  outline: none;
}
.query::placeholder {
  color: var(--muted);
}
.hits {
  max-height: 50vh;
  margin: 0;
  padding: 6px;
  overflow: auto;
  list-style: none;
}
.hit {
  display: flex;
  align-items: baseline;
  gap: 10px;
  padding: 6px 10px;
  border-radius: 6px;
  cursor: pointer;
}
.hit[aria-selected='true'] {
  background: var(--accent-soft);
}
.name {
  font: 600 13px/1.4 var(--mono);
  overflow-wrap: anywhere;
}
.detail {
  color: var(--muted);
  font: 12px/1.4 var(--mono);
  overflow-wrap: anywhere;
}
.kind {
  margin-left: auto;
  color: var(--muted);
  font-size: 12px;
  white-space: nowrap;
}
.foot {
  margin: 0;
  padding: 8px 16px;
  border-top: 1px solid var(--border);
  color: var(--muted);
  font-size: 12px;
}
</style>
