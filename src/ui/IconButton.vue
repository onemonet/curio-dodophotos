<script setup lang="ts">
import Glyph from '../Glyph.vue'
defineProps<{ icon: string, label: string, disabled?: boolean }>()
</script>
<template>
  <button type="button" class="ui-icon-button" :aria-label="label" :title="label" :disabled="disabled">
    <Glyph :name="icon" />
  </button>
</template>
