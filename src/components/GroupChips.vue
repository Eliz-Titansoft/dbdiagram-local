<script setup lang="ts">
// The chips work like a mixer's mute and solo: click hides or shows one group, double-click
// or Alt+click shows only that group, and All brings every group back. In solo, a plain
// click on another chip adds it to the shown set.
defineProps<{ groups: string[]; hidden: Set<string> }>()
const emit = defineEmits<{ toggle: [group: string]; solo: [group: string]; all: [] }>()

function onClick(e: MouseEvent, g: string) {
  if (e.altKey) emit('solo', g)
  else emit('toggle', g)
}
</script>

<template>
  <div class="chips" role="group" aria-label="Groups shown" title="Click a group to hide it. Double-click or Alt+click shows only that group.">
    <button class="group all" :class="{ on: hidden.size === 0 }" :aria-pressed="hidden.size === 0" title="Show every group" @click="emit('all')">All</button>
    <button v-for="g in groups" :key="g" class="group" :class="{ off: hidden.has(g) }" :aria-pressed="!hidden.has(g)" @click="onClick($event, g)" @dblclick.prevent="emit('solo', g)">
      {{ g }}
    </button>
  </div>
</template>

<style scoped>
.chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.group {
  padding: 2px 9px;
  border: 1px solid var(--input);
  border-radius: 999px;
  background: var(--card);
  font: 12px/1.5 var(--mono);
  cursor: pointer;
}
.group:hover {
  background: var(--bg);
}
.group.off {
  border-style: dashed;
  color: var(--muted);
  text-decoration: line-through;
}
/* Always in the row so the chips never shift. Pressed while every group shows, and an
   action the moment one is hidden. */
.group.all {
  margin-right: 4px;
  border-color: var(--accent);
  background: var(--card);
  color: var(--accent-fg);
  font-family: var(--sans);
  font-weight: 600;
}
.group.all.on {
  background: var(--accent);
  color: var(--on-accent);
  cursor: default;
}
</style>
