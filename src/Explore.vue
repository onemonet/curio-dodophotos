<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { curio, message, type Photo } from './curio.ts'
import { cameraCounts, facetsToCounts, formatCoord, onThisDay, placeGroups } from './lib/logic.ts'
import { gpsHint } from './photos.ts'
import { vThumb } from './thumbnails.ts'
import PhotoCell from './PhotoCell.vue'
import Glyph from './Glyph.vue'
import { reversePlace, type PlaceInfo } from './features/places/amap.ts'
import { LIMITS } from './lib/config.ts'
import type { Settings } from './lib/settings.ts'
import { formatDate } from './lib/i18n.ts'
import { t } from './lib/useT.ts'
import EmptyState from './ui/EmptyState.vue'
import {
  faceModelKey, normalizeFaceSettings, remember, scanForModel, stamp, validScan,
  visiblePeople, type Person,
} from './features/faces/matching.ts'
import type { MessageKey } from './locales/zh-CN.ts'

const props = defineProps<{ photos: Photo[], fallback: boolean, scope: string, settings: Settings }>()
defineEmits<{
  locate: [place: { lat: number, lon: number, id?: string }]
  people: [personId?: string], places: []
}>()
const today = new Date()
const years = onThisDay(props.photos, today)
// Places grouped by city (Pixcall parity): 0.005° cells are reverse-geocoded
// once (persisted in plugin.state) and merged by city. Without lookup opt-in,
// fall back to coarse coordinate groups.
type PlaceGroup = { key: string, label: string, lat: number, lon: number, count: number, cover: Photo }
const cityPlaces = ref<PlaceGroup[]>([])
const coarsePlaces = computed<PlaceGroup[]>(() =>
  placeGroups(props.photos, 0.5).map(g => ({ ...g, label: formatCoord(g.lat, g.lon) })))
const places = computed(() => cityPlaces.value.length ? cityPlaces.value : coarsePlaces.value)
let placeRun = 0
async function resolveCities() {
  const run = ++placeRun
  cityPlaces.value = []
  if (!props.settings.placeNamesEnabled || !props.settings.amapWebServiceKey) return
  const cells = placeGroups(props.photos, LIMITS.placeCellStep)
  if (!cells.length) return
  let cache: Record<string, PlaceInfo> = {}
  try {
    const state = await curio.plugin.state.get({ key: 'placeCities.v1' })
    if (state.value && typeof state.value === 'object') cache = state.value as Record<string, PlaceInfo>
  } catch { /* cache is best-effort */ }
  const infos = new Map<string, PlaceInfo>()
  const missing = cells.filter(c => !cache[c.key])
  for (const c of cells) if (cache[c.key]) infos.set(c.key, cache[c.key])
  let dirty = false
  for (let i = 0; i < missing.length; i += 3) {
    if (run !== placeRun) return
    await Promise.all(missing.slice(i, i + 3).map(async c => {
      try {
        const info = await reversePlace(c.lat, c.lon, props.settings.amapWebServiceKey)
        if (info) { infos.set(c.key, info); cache[c.key] = info; dirty = true }
      } catch { /* unresolved cells stay out, like Pixcall */ }
    }))
    groupCities(cells, infos)
  }
  groupCities(cells, infos)
  if (dirty) {
    const entries = Object.entries(cache).slice(-1000)
    void curio.plugin.state.set({ key: 'placeCities.v1', value: Object.fromEntries(entries) }).catch(() => {})
  }
}
function groupCities(cells: ReturnType<typeof placeGroups>, infos: Map<string, PlaceInfo>) {
  const byCity = new Map<string, PlaceGroup & { latSum: number, lonSum: number }>()
  for (const c of cells) {
    const info = infos.get(c.key)
    if (!info) continue
    const key = [info.country, info.province, info.city || info.label].join('|')
    const g = byCity.get(key) ?? { key, label: info.label, lat: 0, lon: 0, count: 0, cover: c.cover, latSum: 0, lonSum: 0 }
    if (c.count > (byCity.get(key)?.count ?? 0) && g.count === 0) g.cover = c.cover
    g.latSum += c.lat * c.count; g.lonSum += c.lon * c.count; g.count += c.count
    byCity.set(key, g)
  }
  cityPlaces.value = [...byCity.values()]
    .map(g => ({ key: g.key, label: g.label, lat: g.latSum / g.count, lon: g.lonSum / g.count, count: g.count, cover: g.cover }))
    .sort((a, b) => b.count - a.count)
}
watch(() => [props.photos, props.settings.placeNamesEnabled, props.settings.amapWebServiceKey],
  () => { void resolveCities() }, { immediate: true })
// People row (Immich-style): read the existing face index for the explore
// sample, no scanning here. Clicking a person or 查看全部 jumps to People.
const people = ref<Person[]>([])
let peopleRun = 0
async function loadPeople() {
  const run = ++peopleRun
  people.value = []
  if (!props.settings.faceEnabled) return
  const norm = normalizeFaceSettings(props.settings)
  const model = props.settings.faceModel
  const index = new Map<string, Person>()
  try {
    for (let i = 0; i < props.photos.length; i += 100) {
      if (run !== peopleRun) return
      const ids = props.photos.slice(i, i + 100).map(p => p.id)
      const data = await curio.plugin.itemState.getMany({ ids })
      for (const photo of props.photos.slice(i, i + 100)) {
        const record = data[photo.id]
        if (record == null || !validScan(record)) continue
        const faces = scanForModel(record, model, norm.faceMinDetection, stamp(photo))
        if (faces) remember(index, photo, faces, faceModelKey(model, norm.faceMinDetection))
      }
    }
  } catch { /* people row is best-effort */ }
  if (run === peopleRun)
    people.value = visiblePeople(index, norm.faceMinCount).sort((a, b) => b.photos.length - a.photos.length)
}
watch(() => [props.photos, props.settings.faceEnabled, props.settings.faceModel],
  () => { void loadPeople() }, { immediate: true })
function portrait(group: Person) {
  const { cx, cy, width, height } = group.cover
  const photo = group.photos[0]
  const aspect = (photo.width || 1) / (photo.height || 1)
  const size = Math.max(width * aspect, height, .01) * 1.55
  return { width: aspect * 100 / size + '%', height: 100 / size + '%', transform: `translate(${-cx * 100}%,${-cy * 100}%)` }
}
const counts = ref(cameraCounts(props.photos).slice(0, 12))
const scope = ref<MessageKey>('explore.sampleStats')
const scopeNote = ref('')
async function cameras() {
  try {
    const result = facetsToCounts(await curio.field.facets({ key: 'camera', query: props.scope }))
    if (result?.length) {
      counts.value = result.slice(0, 12)
      scope.value = props.scope === 'kind = image' ? 'explore.allStats' : 'explore.albumStats'
    }
  } catch (e) {
    const reason = message(e, 'metadata.read')
    if (reason.includes('metadata.read')) scopeNote.value = ' · ' + reason
  }
}
if (props.photos.length) void cameras()
</script>

<template>
  <EmptyState v-if="!photos.length" icon="photo-off">{{ t('explore.empty') }}</EmptyState>
  <div v-else class="scroller explore">
    <section v-if="settings.faceEnabled">
      <h2><Glyph name="users" />{{ t('tab.people') }}<small v-if="people.length">{{ t('explore.peopleMeta', { count: people.length }) }}</small>
        <button v-if="people.length" type="button" class="view-all" @click="$emit('people')">{{ t('explore.viewAll') }}</button></h2>
      <p v-if="!people.length">{{ t('explore.peopleEmpty') }}</p>
      <div v-else class="row-scroll">
        <button v-for="group in people.slice(0, 30)" :key="group.id" type="button" class="person-chip"
          @click="$emit('people', group.id)">
          <span class="portrait"><img v-thumb :data-id="group.photos[0].id" :style="portrait(group)" alt="" loading="lazy" draggable="false"></span>
          <strong>{{ group.name || t('people.unnamed') }}</strong><small>{{ t('people.photoCount', { count: group.photos.length }) }}</small>
        </button>
      </div>
    </section>
    <section>
      <h2><Glyph name="map-pin" />{{ t('explore.places') }}<small v-if="places.length">{{ t('explore.placesMeta', { count: places.length }) }}</small>
        <button v-if="places.length" type="button" class="view-all" @click="$emit('places')">{{ t('explore.viewAll') }}</button></h2>
      <p v-if="!places.length">{{ gpsHint() }}</p>
      <div v-else class="row-scroll">
        <button v-for="place in places.slice(0, 30)" :key="place.key" type="button" class="place-chip"
          :title="t('explore.viewOnMap')" @click="$emit('locate', { lat: place.lat, lon: place.lon, id: place.cover.id })">
          <img v-thumb :data-id="place.cover.id" alt="" loading="lazy" draggable="false">
          <span>{{ place.label }}<small>{{ t('common.photos', { count: place.count }) }}</small></span>
        </button>
      </div>
    </section>
    <section>
      <h2><Glyph name="history" />{{ t('explore.onThisDay') }}<small>{{ formatDate(today, { month: 'long', day: 'numeric' }) }}</small></h2>
      <p v-if="!years.length">{{ t('explore.onThisDayEmpty') }}</p>
      <div v-for="g in years" :key="g.year">
        <h3>{{ t('explore.yearPhotos', { year: g.year, count: g.items.length }) }}</h3>
        <div class="grid mini">
          <PhotoCell v-for="p in g.items.slice(0, 12)" :key="p.id" :photo="p" />
        </div>
      </div>
    </section>
    <section>
      <h2><Glyph name="photo" />{{ t('explore.recent') }}<small>{{ t(fallback ? 'explore.byFileDate' : 'explore.byTakenAt') }}</small></h2>
      <div class="grid mini">
        <PhotoCell v-for="p in photos.slice(0, 18)" :key="p.id" :photo="p" />
      </div>
    </section>
    <section>
      <h2><Glyph name="camera" />{{ t('explore.cameras') }}<small>{{ t(scope) }}{{ scopeNote }}</small></h2>
      <p v-if="!counts.length">{{ t('explore.camerasEmpty') }}</p>
      <div v-for="c in counts" :key="c.camera" class="camera">
        <span :title="c.camera">{{ c.camera }}</span>
        <span class="track"><i :style="{ width: Math.max(2, c.count * 100 / (counts[0].count || 1)) + '%' }"></i></span>
        <small>{{ t('common.photos', { count: c.count }) }}</small>
      </div>
    </section>
  </div>
</template>
