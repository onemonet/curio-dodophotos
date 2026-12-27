<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue'
import { curio } from './curio.ts'
import Button from 'openvue/button'
import { PhotoMap, type Cluster } from './lib/map.ts'
import type { MapStyle, Settings } from './lib/settings.ts'
import { hasGps, photoDay, type GeoPhoto } from './lib/logic.ts'
import { gpsHint, type photoList } from './photos.ts'
import { vThumb } from './thumbnails.ts'
import Glyph from './Glyph.vue'
import PlaceSearch from './features/places/PlaceSearch.vue'
import Timeline from './Timeline.vue'
import PlaceName from './features/places/PlaceName.vue'
import DateRange from './features/map/DateRange.vue'
import type { DateSpan } from './lib/timeRange.ts'
import VectorMap from './features/map/VectorMap.vue'
import { t } from './lib/useT.ts'
import FilterChip from './ui/FilterChip.vue'
import IconButton from './ui/IconButton.vue'

const props = defineProps<{
  list: ReturnType<typeof photoList>, active: boolean, settings: Settings,
  location?: { lat: number, lon: number, id?: string }, scopeLabel?: string
}>()
const emit = defineEmits<{
  locate: [location: { lat: number, lon: number }], refresh: [], openSettings: []
}>()
const pins = shallowRef<Cluster[]>([])
const yearSel = ref<string[]>([]), cameraSel = ref<string[]>([]), lensSel = ref<string[]>([])
const lensQuery = ref('')
const openChip = ref('')
const timeOpen = ref(false)
function toggle(kind: 'year' | 'camera' | 'lens', value: string) {
  const list = kind === 'year' ? yearSel : kind === 'camera' ? cameraSel : lensSel
  list.value = list.value.includes(value) ? list.value.filter(v => v !== value) : [...list.value, value]
}
const counted = (values: (string | undefined)[]) => {
  const counts = new Map<string, number>()
  for (const v of values) if (v) counts.set(v, (counts.get(v) ?? 0) + 1)
  return [...counts].sort((a, b) => b[1] - a[1]).map(([value, count]) => ({ value, count }))
}
const photos = props.list.photos.filter(hasGps)
const years = counted(photos.map(p => photoDay(p)?.slice(0, 4))).sort((a, b) => b.value.localeCompare(a.value))
const cameras = counted(photos.map(p => p.fields.camera))
const lenses = counted(photos.map(p => p.fields.lens))
const shownLenses = computed(() => {
  const q = lensQuery.value.trim().toLowerCase()
  return q ? lenses.filter(l => l.value.toLowerCase().includes(q)) : lenses
})
const focusPhotos = shallowRef<GeoPhoto[]>([])
const focusIds = computed(() => new Set(focusPhotos.value.map(p => p.id)))
const selected = shallowRef<GeoPhoto>()
// Pin shown in accent: selected group/photo, or the photo located from Explore.
const locatedId = ref<string | undefined>(props.location?.id) // MapPane may mount after locate
const highlightIds = computed(() => {
  const ids = new Set(focusIds.value)
  if (selected.value) ids.add(selected.value.id)
  if (locatedId.value) ids.add(locatedId.value)
  return ids
})
const range = ref<DateSpan>()
const dated = computed(() => photos.filter(p =>
  (!yearSel.value.length || yearSel.value.includes(photoDay(p)?.slice(0, 4) ?? '')) &&
  (!cameraSel.value.length || cameraSel.value.includes(p.fields.camera ?? '')) &&
  (!lensSel.value.length || lensSel.value.includes(p.fields.lens ?? ''))))
const filtered = computed(() => {
  const span = range.value
  if (!span) return dated.value
  return dated.value.filter(p => {
    const day = photoDay(p)
    return day && day >= span.start && day <= span.end
  })
})
const address = computed(() => {
  const items = selected.value ? [selected.value] : focusPhotos.value
  if (!items.length) return
  return {
    lat: items.reduce((sum,p) => sum + p.fields.gps_lat, 0) / items.length,
    lon: items.reduce((sum,p) => sum + p.fields.gps_lon, 0) / items.length,
  }
})
const style = ref<MapStyle | 'offline'>('road')
const vectorError = ref('')
const vector = computed(() => style.value !== 'offline' && !!props.settings.amapJsKey && !vectorError.value)
const vectorMap = ref<InstanceType<typeof VectorMap>>()
watch(() => [props.settings.amapJsKey, props.settings.amapSecurityCode], () => { vectorError.value = '' })
watch(() => props.settings.photoPins, () => update())
watch(() => [props.settings.mapSource, props.settings.mapStyle], () => {
  style.value = props.settings.mapSource === 'offline' ? 'offline' : props.settings.mapStyle
}, { immediate: true })
const canvas = ref<HTMLCanvasElement>()
let map: PhotoMap | undefined
let lastLocation: typeof props.location

function focusPhoto(photo: GeoPhoto) {
  selected.value = photo
  const { gps_lat, gps_lon } = photo.fields
  if (vector.value) vectorMap.value?.focus(gps_lat, gps_lon)
  else map?.focus(gps_lat, gps_lon)
}
function zoomGroup() {
  if (!address.value) return
  const {lat, lon} = address.value
  if (vector.value) vectorMap.value?.focus(lat, lon, true)
  else map?.focus(lat, lon, true)
}
function showPhotos(items: GeoPhoto[]) {
  locatedId.value = undefined
  focusPhotos.value = items
  selected.value = undefined
  if (items.length === 1) focusPhoto(items[0])
}
function closePreview() {
  focusPhotos.value = []
  selected.value = undefined
  locatedId.value = undefined
}
function resetFilters() {
  yearSel.value = cameraSel.value = lensSel.value = []
  lensQuery.value = ''
  range.value = undefined
  openChip.value = ''
  timeOpen.value = false
}
const filtering = computed(() => !!(yearSel.value.length || cameraSel.value.length || lensSel.value.length || range.value))
const filterCount = computed(() =>
  yearSel.value.length + cameraSel.value.length + lensSel.value.length + (range.value ? 1 : 0))
// Search + filters live in one floating card over the map (Pixcall style);
// collapsed it is just the search row, so the map keeps the full height.
const panelOpen = ref(false)
const floatRoot = ref<HTMLElement>()
function closePanel() {
  panelOpen.value = false
  openChip.value = ''
}
function onPanelPointerDown(e: PointerEvent) {
  if (floatRoot.value && !floatRoot.value.contains(e.target as Node)) closePanel()
}
function onPanelKeyDown(e: KeyboardEvent) {
  if (e.key === 'Escape') closePanel()
}
watch(panelOpen, open => {
  document.removeEventListener('pointerdown', onPanelPointerDown, true)
  document.removeEventListener('keydown', onPanelKeyDown, true)
  if (open) {
    document.addEventListener('pointerdown', onPanelPointerDown, true)
    document.addEventListener('keydown', onPanelKeyDown, true)
  }
})
function update() {
  if (!props.active) {
    if (map) map.paused = true
    return
  }
  if (vector.value || !canvas.value) return
  if (!map) {
    map = new PhotoMap(canvas.value!, style.value, showPhotos, () => {})
    map.onPins = markers => { pins.value = markers }
    map.setPoints(filtered.value)
  }
  map.paused = false
  map.photoPins = props.settings.photoPins
  map.setStyle(style.value)
  if (props.location && lastLocation !== props.location) {
    lastLocation = props.location
    map.centerOn(props.location.lat, props.location.lon, 13)
  }
  map.resize()
}
const resize = () => map?.resize()
const show = curio.on('plugin.show', resize)
const redraw = () => map?.draw()
const observer = new ResizeObserver(resize)
watch(canvas, element => {
  observer.disconnect()
  if (element) observer.observe(element)
}, { flush: 'post' })
watch(vector, async () => {
  map?.destroy()
  map = undefined
  pins.value = []
  lastLocation = undefined
  await nextTick()
  update()
}, { flush: 'post' })
function zoomBy(delta: number) {
  if (vector.value) vectorMap.value?.zoomBy(delta)
  else map?.zoomBy(delta)
}
function fitAll() {
  if (vector.value) vectorMap.value?.fitAll()
  else map?.fitAll()
}
onMounted(() => {
  update()
  if (canvas.value) observer.observe(canvas.value)
  window.addEventListener('resize', resize)
  window.addEventListener('curio-theme', redraw)
})
watch(() => props.location, () => { resetFilters(); closePreview(); locatedId.value = props.location?.id })
watch(filtered, points => {
  const allowed = new Set(points.map(p => p.id))
  if (focusPhotos.value.length) focusPhotos.value = focusPhotos.value.filter(p => allowed.has(p.id))
  if (selected.value && !allowed.has(selected.value.id)) selected.value = undefined
  map?.setPoints(points)
})
watch(() => [props.active, props.location, style.value], update, { flush: 'post' })
onUnmounted(() => {
  document.removeEventListener('pointerdown', onPanelPointerDown, true)
  document.removeEventListener('keydown', onPanelKeyDown, true)
  observer.disconnect()
  show.close()
  map?.destroy()
  window.removeEventListener('resize', resize)
  window.removeEventListener('curio-theme', redraw)
})
</script>

<template>
  <div class="map-stage">
    <div class="map-canvas-pane">
      <div class="map-area">
        <VectorMap v-if="vector" ref="vectorMap"
          :key="settings.amapJsKey + '|' + settings.amapSecurityCode"
          :api-key="settings.amapJsKey" :security="settings.amapSecurityCode"
          :points="filtered" :map-style="style === 'offline' ? 'road' : style" :photo-pins="settings.photoPins"
          :active="active" :location="location" :selected-ids="highlightIds" @fail="vectorError = $event"
          @pick="showPhotos" />
        <canvas v-else ref="canvas" :aria-label="t('map.canvasAria')"></canvas>
        <div v-if="settings.photoPins && !vector" class="map-pins">
          <button v-for="pin in pins" :key="pin.points[0].id" type="button" class="map-pin"
            :class="{selected: pin.points.some(p => highlightIds.has(p.id)), multi: pin.points.length > 1}"
            :style="{ left: pin.x + 'px', top: pin.y + 'px' }"
            :title="pin.points.length > 1 ? t('map.pinTitle', { count: pin.points.length }) : pin.points[0].name"
            :aria-label="pin.points.length > 1 ? t('map.pinAria', { count: pin.points.length }) : pin.points[0].name"
            @click="map?.pick(pin)" @wheel.prevent="map?.zoomBy($event.deltaY < 0 ? 1 : -1, pin.x, pin.y)">
            <img v-thumb :data-id="pin.points[0].id" alt="" draggable="false" />
            <b v-if="pin.points.length > 1">{{ pin.points.length > 999 ? '999+' : pin.points.length }}</b>
          </button>
        </div>
        <div ref="floatRoot" class="map-float">
          <div class="map-float-row">
            <PlaceSearch class="map-search" :api-key="settings.amapWebServiceKey" @locate="emit('locate', $event)" />
            <button type="button" class="ui-icon-button map-filter-toggle" :class="{ active: filtering }"
              :aria-label="t('map.filters')" :title="t('map.filters')" :aria-expanded="panelOpen"
              @click="panelOpen = !panelOpen; if (!panelOpen) openChip = ''">
              <Glyph name="adjustments-horizontal" />
              <b v-if="filterCount" class="map-filter-badge">{{ filterCount }}</b>
            </button>
            <IconButton icon="refresh" :label="t('common.refresh')" @click="emit('refresh')" />
          </div>
          <section v-if="panelOpen" class="map-filter-panel" :aria-label="t('map.filters')">
            <h3>{{ t('map.filters') }}</h3>
            <div class="filter-chips">
              <FilterChip icon="calendar-event" :label="t('map.year')" :count="yearSel.length"
                :open="openChip === 'year'" :options="years" :selected="yearSel"
                :chip-label="t('map.filterYear')" :options-label="t('map.filterYear')"
                @toggle-open="openChip = openChip === 'year' ? '' : 'year'" @toggle="toggle('year', $event)" @close="openChip = ''" />
              <span class="chip active" :title="t('map.gpsTitle')"><Glyph name="map-pin" />GPS</span>
              <FilterChip icon="camera" :label="t('map.camera')" :count="cameraSel.length"
                :open="openChip === 'camera'" :options="cameras" :selected="cameraSel"
                :chip-label="t('map.filterCamera')" :options-label="t('map.filterCameraOptions')"
                @toggle-open="openChip = openChip === 'camera' ? '' : 'camera'" @toggle="toggle('camera', $event)" @close="openChip = ''" />
              <FilterChip v-model:query="lensQuery" icon="aperture" :label="t('map.lens')" :count="lensSel.length"
                :open="openChip === 'lens'" :options="shownLenses" :selected="lensSel" searchable
                :chip-label="t('map.filterLens')" :options-label="t('map.filterLensOptions')"
                :search-placeholder="t('map.searchOptions')" :search-label="t('map.searchLens')"
                :empty-text="t(lenses.length ? 'map.noLensMatch' : 'map.noLens')"
                @toggle-open="openChip = openChip === 'lens' ? '' : 'lens'" @toggle="toggle('lens', $event)" @close="openChip = ''" />
              <button type="button" class="chip" :class="{active: range}" :aria-expanded="timeOpen" @click="timeOpen = !timeOpen">
                <Glyph name="clock" />{{ t('map.time') }}<template v-if="range"> · {{ range.start }} — {{ range.end }}</template>
              </button>
            </div>
            <footer>
              <span class="map-note">
                <template v-if="filtering">{{ t('map.filtered', { count: filtered.length }) }}</template>
                <template v-else-if="list.photos.length">{{ t('map.status', { count: list.photos.length }) }}</template>
                <template v-else>{{ gpsHint() }}</template>
                <span v-if="list.total > list.offset">{{ t('map.truncated', { total: list.total, shown: list.offset }) }}</span>
                <button v-if="scopeLabel" type="button" class="map-scope" :title="t('app.albumScopeTitle', { label: scopeLabel })"
                  @click="emit('openSettings')"><Glyph name="folder" />{{ scopeLabel }}</button>
              </span>
              <select v-model="style" class="map-style" :aria-label="t('map.styleAria')" :title="t('map.styleTitle')">
                <option value="road">{{ t('map.styleRoad') }}</option><option value="satellite">{{ t('map.styleSatellite') }}</option>
                <option value="road-labels-off">{{ t('map.styleNoLabels') }}</option><option value="offline">{{ t('map.styleOffline') }}</option>
              </select>
              <Button :label="t('map.clearFilters')" variant="text" size="small" :disabled="!filtering" @click="resetFilters" />
            </footer>
          </section>
        </div>
        <div v-if="vectorError && style !== 'offline' && settings.amapJsKey" class="map-warning" role="status">
          {{ t('map.vectorFallback', { error: vectorError }) }}
          <button type="button" @click="vectorError = ''">{{ t('map.retryVector') }}</button>
        </div>
        <div v-else-if="!list.photos.length" class="map-note map-empty-note">{{ gpsHint() }}</div>
        <div class="map-zoom">
          <Button size="small" :aria-label="t('map.zoomIn')" @click="zoomBy(1)"><Glyph name="zoom-in" /></Button>
          <Button size="small" :aria-label="t('map.zoomOut')" @click="zoomBy(-1)"><Glyph name="zoom-out" /></Button>
        </div>
        <Button class="fit" size="small" @click="fitAll"><Glyph name="focus-2" />{{ t('map.fitAll') }}</Button>
        <DateRange v-model="range" v-model:open="timeOpen" :photos="dated" :count="filtered.length" />
      </div>
    </div>
    <aside v-if="focusPhotos.length" class="map-detail" :aria-label="t('map.previewAria')" @keydown.esc.stop.prevent="closePreview">
      <header>
        <Glyph name="photo" />
        <div>
          <strong>{{ t('map.items', { count: focusPhotos.length }) }}</strong>
          <small v-if="settings.placeNamesEnabled && settings.amapWebServiceKey && address">
            <PlaceName :api-key="settings.amapWebServiceKey" :lat="address.lat" :lon="address.lon" />
          </small>
          <small v-else-if="address">{{ address.lat.toFixed(5) }}, {{ address.lon.toFixed(5) }}</small>
        </div>
        <IconButton v-if="focusPhotos.length > 1" icon="focus-2" :label="t('map.zoomGroup')" @click="zoomGroup" />
        <IconButton icon="x" :label="t('map.closePreview')" @click="closePreview" />
      </header>
      <Timeline :group="focusPhotos" :active="active" :selected-id="selected?.id" @locate="focusPhoto" />
    </aside>
  </div>
</template>
