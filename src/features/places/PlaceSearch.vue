<script setup lang="ts">
import { onUnmounted, ref, watch } from 'vue'
import { t } from '../../lib/useT.ts'
import Button from 'openvue/button'
import { searchPlaces, type PlaceSearchResult } from './amap.ts'

const props = defineProps<{ apiKey: string }>()
const emit = defineEmits<{ locate: [location: { lat: number; lon: number }] }>()
const keyword = ref('')
const submitted = ref('')
const results = ref<PlaceSearchResult[]>([])
const loading = ref(false)
const failed = ref(false)
const hasSearched = ref(false)
let controller: AbortController | undefined
let requestId = 0

watch(() => props.apiKey, () => {
  controller?.abort()
  controller = undefined
  requestId++
  loading.value = false
  failed.value = false
  hasSearched.value = false
  submitted.value = ''
  results.value = []
}, { flush: 'sync' })

async function submit() {
  const query = keyword.value.trim()
  if (!query || loading.value || !props.apiKey.trim()) return
  controller?.abort()
  const current = new AbortController()
  controller = current
  const id = ++requestId
  loading.value = true
  failed.value = false
  hasSearched.value = false
  submitted.value = query
  results.value = []
  try {
    const places = await searchPlaces(query, props.apiKey, { signal: current.signal })
    if (id !== requestId || current.signal.aborted) return
    results.value = places
    hasSearched.value = true
  } catch {
    if (id !== requestId || current.signal.aborted) return
    failed.value = true
    hasSearched.value = true
  } finally {
    if (id === requestId) loading.value = false
  }
}

function locate(place: PlaceSearchResult) {
  emit('locate', { lat: place.lat, lon: place.lon })
}

onUnmounted(() => {
  requestId++
  controller?.abort()
})
</script>

<template>
  <section class="place-search" :aria-label="t('place.search')">
    <form class="place-search__form" role="search" @submit.prevent="submit">
      <label class="place-search__label" for="place-search-input">{{ t('place.search') }}</label>
      <input id="place-search-input" class="ui-input" v-model="keyword" type="search" autocomplete="off" maxlength="120"
        :placeholder="t('place.placeholder')" :aria-label="t('place.search')" :disabled="!apiKey.trim()"
        @keydown.stop>
      <Button type="submit" size="small" :label="t(loading ? 'place.searching' : 'place.submit')" :disabled="loading || !keyword.trim() || !apiKey.trim()" />
    </form>
    <p v-if="!apiKey.trim()" class="place-search__message ui-note" role="status">{{ t('place.noKey') }}</p>
    <div v-else-if="loading" class="place-search__message ui-note" role="status" aria-live="polite">{{ t('place.searching') }}</div>
    <p v-else-if="failed" class="place-search__message ui-error" role="alert">{{ t('place.failed') }}</p>
    <p v-else-if="hasSearched && !results.length" class="place-search__message ui-note" role="status">{{ t('place.empty') }}</p>
    <ul v-else-if="results.length" class="place-search__results" :aria-label="t('place.results', { query: submitted })">
      <li v-for="place in results" :key="place.id">
        <button class="place-search__result" type="button" @click="locate(place)">
          <span class="place-search__name">{{ place.name }}</span>
          <span v-if="place.district || place.address" class="place-search__detail">
            {{ [place.district, place.address].filter(Boolean).join(' · ') }}
          </span>
        </button>
      </li>
    </ul>
  </section>
</template>

<style scoped>
.place-search { min-width: 0; color: var(--text); }
.place-search__form { display: flex; align-items: center; gap: 7px; min-width: 0; }
.place-search__label { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
.place-search__message { margin: 7px 0 0; }
.place-search__results { display: grid; gap: 4px; max-height: min(40vh, 300px); overflow: auto; margin: 7px 0 0; padding: 0; list-style: none; }
.place-search__result { display: grid; width: 100%; gap: 1px; padding: 7px 9px; text-align: left; color: var(--text); background: var(--surface);
  border: 1px solid var(--border-subtle); border-radius: var(--radius); font: inherit; }
.place-search__result:hover { background: var(--accent-subtle); border-color: var(--accent-border); }
.place-search__name { font-weight: 550; overflow-wrap: anywhere; }
.place-search__detail { color: var(--text-muted); font-size: .9rem; overflow-wrap: anywhere; }
@media (max-width: 420px) {
  .place-search__form { gap: 5px; }
  }
</style>
