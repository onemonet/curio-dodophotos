<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue'
import { searchPlaces, type PlaceSearchResult } from './amap.ts'

const props = defineProps<{ apiKey: string }>()
const emit = defineEmits<{ locate: [location: { lat: number; lon: number }] }>()
const keyword = ref('')
const submitted = ref('')
const results = ref<PlaceSearchResult[]>([])
const loading = ref(false)
const failed = ref(false)
const hasSearched = ref(false)
const isChinese = typeof navigator === 'undefined' || navigator.language.toLowerCase().startsWith('zh')
const labels = computed(() => isChinese ? {
  input: '搜索地点', placeholder: '输入地点名称', submit: '搜索', searching: '正在搜索…',
  empty: '没有找到地点，请换个关键词试试。', failed: '地点搜索失败，请检查网络后重试。',
  noKey: '高德 Web 服务 Key 未配置。',
} : {
  input: 'Search places', placeholder: 'Enter a place name', submit: 'Search', searching: 'Searching…',
  empty: 'No places found. Try another search.', failed: 'Place search failed. Check your connection and try again.',
  noKey: 'AMap Web service key is not configured.',
})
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
  <section class="place-search" :aria-label="labels.input">
    <form class="place-search__form" role="search" @submit.prevent="submit">
      <label class="place-search__label" for="place-search-input">{{ labels.input }}</label>
      <input id="place-search-input" v-model="keyword" type="search" autocomplete="off" maxlength="120"
        :placeholder="labels.placeholder" :aria-label="labels.input" :disabled="!apiKey.trim()"
        @keydown.stop>
      <button class="place-search__submit" type="submit" :disabled="loading || !keyword.trim() || !apiKey.trim()">
        {{ loading ? labels.searching : labels.submit }}
      </button>
    </form>
    <p v-if="!apiKey.trim()" class="place-search__message" role="status">{{ labels.noKey }}</p>
    <div v-else-if="loading" class="place-search__message" role="status" aria-live="polite">{{ labels.searching }}</div>
    <p v-else-if="failed" class="place-search__message place-search__message--error" role="alert">{{ labels.failed }}</p>
    <p v-else-if="hasSearched && !results.length" class="place-search__message" role="status">{{ labels.empty }}</p>
    <ul v-else-if="results.length" class="place-search__results" :aria-label="isChinese ? `“${submitted}”的搜索结果` : `Results for “${submitted}”`">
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
.place-search input { flex: 1; min-width: 0; height: 34px; padding: 5px 9px; color: var(--text); background: var(--input);
  border: 1px solid var(--input-border); border-radius: var(--radius); font: inherit; }
.place-search input::placeholder { color: var(--text-muted); }
.place-search__submit { flex: none; min-height: 34px; padding: 5px 11px; color: var(--accent-text); background: var(--accent);
  border: 1px solid transparent; border-radius: var(--radius); font: inherit; }
.place-search__submit:hover:not(:disabled) { background: var(--accent-hover); }
.place-search__submit:disabled { opacity: .62; }
.place-search__message { margin: 7px 0 0; color: var(--text-muted); font-size: .92rem; }
.place-search__message--error { color: var(--danger); }
.place-search__results { display: grid; gap: 4px; max-height: min(40vh, 300px); overflow: auto; margin: 7px 0 0; padding: 0; list-style: none; }
.place-search__result { display: grid; width: 100%; gap: 1px; padding: 7px 9px; text-align: left; color: var(--text); background: var(--surface);
  border: 1px solid var(--border-subtle); border-radius: var(--radius); font: inherit; }
.place-search__result:hover { background: var(--accent-subtle); border-color: var(--accent-border); }
.place-search__name { font-weight: 550; overflow-wrap: anywhere; }
.place-search__detail { color: var(--text-muted); font-size: .9rem; overflow-wrap: anywhere; }
@media (max-width: 420px) {
  .place-search__form { gap: 5px; }
  .place-search__submit { padding-inline: 8px; }
}
</style>
