<script setup lang="ts">
import Glyph from '../Glyph.vue'
defineProps<{ icon?: string }>()
</script>
<template>
  <div class="empty">
    <Glyph v-if="icon" :name="icon" />
    <slot />
  </div>
</template>
