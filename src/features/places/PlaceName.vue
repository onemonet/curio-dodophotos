<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue'
import { formatCoord } from '../../lib/logic.ts'
import { reverseGeocode } from './amap.ts'

const props = defineProps<{ apiKey: string; lat: number; lon: number }>()
const name = ref('')
const loading = ref(false)
const isChinese = typeof navigator === 'undefined' || navigator.language.toLowerCase().startsWith('zh')
const coordinate = computed(() => formatCoord(props.lat, props.lon))
const display = computed(() => name.value || coordinate.value)
let controller: AbortController | undefined
let requestId = 0

watch(() => [props.apiKey, props.lat, props.lon] as const, async ([apiKey, lat, lon]) => {
  controller?.abort()
  const current = new AbortController()
  controller = current
  const id = ++requestId
  name.value = ''
  if (!apiKey.trim() || !Number.isFinite(lat) || !Number.isFinite(lon)) {
    loading.value = false
    return
  }
  loading.value = true
  try {
    const result = await reverseGeocode(lat, lon, apiKey, { signal: current.signal })
    if (id === requestId && !current.signal.aborted) name.value = result
  } catch {
    // The original coordinate remains visible if a lookup fails or is cancelled.
  } finally {
    if (id === requestId) loading.value = false
  }
}, { immediate: true })

onUnmounted(() => {
  requestId++
  controller?.abort()
})
</script>

<template>
  <span class="place-name" :title="display" :aria-busy="loading" :aria-label="isChinese ? `地点：${display}` : `Place: ${display}`">
    {{ display }}
  </span>
</template>

<style scoped>
.place-name { min-width: 0; overflow-wrap: anywhere; }
</style>
