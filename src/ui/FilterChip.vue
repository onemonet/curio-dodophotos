<script setup lang="ts">
import Glyph from '../Glyph.vue'
// One filter chip + popover for every map facet (year/camera/lens).
defineProps<{
  icon: string, label: string, count: number, open: boolean,
  options: { value: string, count: number }[], selected: string[],
  chipLabel: string, optionsLabel: string, emptyText?: string, searchable?: boolean,
  searchPlaceholder?: string, searchLabel?: string,
}>()
const query = defineModel<string>('query', { default: '' })
const emit = defineEmits<{ toggleOpen: [], toggle: [value: string] }>()
</script>
<template>
  <span class="chip-wrap">
    <button type="button" class="chip" :class="{ active: count }" aria-haspopup="true"
      :aria-expanded="open" :aria-label="chipLabel" @click="emit('toggleOpen')">
      <Glyph :name="icon" />{{ label }}<template v-if="count"> · {{ count }}</template>
    </button>
    <span v-if="open" class="chip-pop ui-popover" role="group" :aria-label="optionsLabel">
      <input v-if="searchable" v-model="query" class="chip-search ui-input" type="search"
        :placeholder="searchPlaceholder" :aria-label="searchLabel">
      <label v-for="o in options" :key="o.value">
        <input type="checkbox" :checked="selected.includes(o.value)" @change="emit('toggle', o.value)">
        {{ o.value }}<small>{{ o.count }}</small>
      </label>
      <span v-if="!options.length && emptyText" class="chip-empty">{{ emptyText }}</span>
    </span>
  </span>
</template>
