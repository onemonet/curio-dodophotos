<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue'
import { curio } from './curio.ts'
import Button from 'openvue/button'
import { PhotoMap, type Cluster } from './lib/map.ts'
import type { MapStyle, Settings } from './lib/settings.ts'
import { hasGps, photoDay, type GeoPhoto } from './lib/logic.ts'
import { gpsHint, type photoList } from './photos.ts'
import { vThumb } from './thumbnails.ts'
import PhotoCell from './PhotoCell.vue'
import Glyph from './Glyph.vue'
import PlaceSearch from './features/places/PlaceSearch.vue'
import Timeline from './Timeline.vue'
import PlaceName from './features/places/PlaceName.vue'
import DateRange from './features/map/DateRange.vue'
import type { DateSpan } from './lib/timeRange.ts'
import VectorMap from './features/map/VectorMap.vue'

const props = defineProps<{
  list: ReturnType<typeof photoList>, active: boolean, settings: Settings,
  location?: { lat: number, lon: number }
}>()
const emit = defineEmits<{ locate: [location: { lat: number, lon: number }] }>()
const pins = shallowRef<Cluster[]>([])
const yearSel = ref<string[]>([]), cameraSel = ref<string[]>([]), lensSel = ref<string[]>([])
const lensQuery = ref('')
const openChip = ref('')
const timeSignal = ref(0)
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
const selected = shallowRef<GeoPhoto>()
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
watch(() => [props.settings.mapSource, props.settings.mapStyle], () => {
  style.value = props.settings.mapSource === 'offline' ? 'offline' : props.settings.mapStyle
}, { immediate: true })
const canvas = ref<HTMLCanvasElement>()
const strip = shallowRef<GeoPhoto[]>([])
let map: PhotoMap | undefined
let timer: number | undefined
let lastLocation: typeof props.location

function moved(points: GeoPhoto[]) {
  clearTimeout(timer)
  timer = window.setTimeout(() => { strip.value = points.slice(0, 60) }, 150)
}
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
  focusPhotos.value = items
  selected.value = undefined
  if (items.length === 1) focusPhoto(items[0])
}
function closePreview() {
  focusPhotos.value = []
  selected.value = undefined
}
function resetFilters() {
  yearSel.value = cameraSel.value = lensSel.value = []
  lensQuery.value = ''
  range.value = undefined
  openChip.value = ''
}
const filtering = computed(() => !!(yearSel.value.length || cameraSel.value.length || lensSel.value.length || range.value))
function update() {
  if (!props.active) {
    if (map) map.paused = true
    clearTimeout(timer)
    return
  }
  if (vector.value || !canvas.value) return
  if (!map) {
    map = new PhotoMap(canvas.value!, style.value, showPhotos, moved)
    map.onPins = markers => { pins.value = markers }
    map.setPoints(filtered.value)
  }
  map.paused = false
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
watch(() => props.location, () => { resetFilters(); closePreview() })
watch(filtered, points => {
  const allowed = new Set(points.map(p => p.id))
  if (focusPhotos.value.length) focusPhotos.value = focusPhotos.value.filter(p => allowed.has(p.id))
  if (selected.value && !allowed.has(selected.value.id)) selected.value = undefined
  map?.setPoints(points)
})
watch(() => [props.active, props.location, style.value], update, { flush: 'post' })
onUnmounted(() => {
  clearTimeout(timer)
  observer.disconnect()
  show.close()
  map?.destroy()
  window.removeEventListener('resize', resize)
  window.removeEventListener('curio-theme', redraw)
})
</script>

<template>
  <div class="map-tools">
    <PlaceSearch class="map-search" :api-key="settings.amapWebServiceKey" @locate="emit('locate', $event)" />
    <select v-model="style" class="map-style" aria-label="当前底图" title="当前底图（默认在设置中选择）">
      <option value="road">高德 · 道路</option><option value="satellite">高德 · 卫星</option>
      <option value="road-labels-off">高德 · 无标注</option><option value="offline">离线 · 无底图</option>
    </select>
    <div class="filter-chips" @keydown.esc="openChip = ''">
      <span class="chip-wrap">
        <button type="button" class="chip" :class="{active: yearSel.length}" aria-haspopup="true"
          :aria-expanded="openChip === 'year'" @click="openChip = openChip === 'year' ? '' : 'year'">
          <Glyph name="calendar-event" />年份<template v-if="yearSel.length"> · {{ yearSel.length }}</template>
        </button>
        <span v-if="openChip === 'year'" class="chip-pop" role="group" aria-label="筛选年份">
          <label v-for="y in years" :key="y.value">
            <input type="checkbox" :checked="yearSel.includes(y.value)" @change="toggle('year', y.value)">
            {{ y.value }}<small>{{ y.count }}</small>
          </label>
        </span>
      </span>
      <span class="chip active" title="地图只显示带 GPS 坐标的照片"><Glyph name="map-pin" />GPS</span>
      <span class="chip-wrap">
        <button type="button" class="chip" :class="{active: cameraSel.length}" aria-haspopup="true"
          :aria-expanded="openChip === 'camera'" aria-label="筛选相机"
          @click="openChip = openChip === 'camera' ? '' : 'camera'">
          <Glyph name="camera" />相机<template v-if="cameraSel.length"> · {{ cameraSel.length }}</template>
        </button>
        <span v-if="openChip === 'camera'" class="chip-pop" role="group" aria-label="筛选相机选项">
          <label v-for="c in cameras" :key="c.value">
            <input type="checkbox" :checked="cameraSel.includes(c.value)" @change="toggle('camera', c.value)">
            {{ c.value }}<small>{{ c.count }}</small>
          </label>
        </span>
      </span>
      <span class="chip-wrap">
        <button type="button" class="chip" :class="{active: lensSel.length}" aria-haspopup="true"
          :aria-expanded="openChip === 'lens'" aria-label="筛选镜头"
          @click="openChip = openChip === 'lens' ? '' : 'lens'">
          <Glyph name="aperture" />镜头<template v-if="lensSel.length"> · {{ lensSel.length }}</template>
        </button>
        <span v-if="openChip === 'lens'" class="chip-pop" role="group" aria-label="筛选镜头选项">
          <input v-model="lensQuery" class="chip-search" type="search" placeholder="搜索选项" aria-label="搜索镜头">
          <label v-for="l in shownLenses" :key="l.value">
            <input type="checkbox" :checked="lensSel.includes(l.value)" @change="toggle('lens', l.value)">
            {{ l.value }}<small>{{ l.count }}</small>
          </label>
          <span v-if="!shownLenses.length" class="chip-empty">{{ lenses.length ? '没有匹配的镜头' : '暂无镜头信息，请在设置 › 字段启用 lens 索引并重扫' }}</span>
        </span>
      </span>
      <button type="button" class="chip" :class="{active: range}" @click="timeSignal++">
        <Glyph name="clock" />时间<template v-if="range"> · {{ range.start }} — {{ range.end }}</template>
      </button>
      <Button v-if="filtering" label="清除筛选" variant="text" size="small" @click="resetFilters" />
    </div>
  </div>
  <div v-if="vectorError && style !== 'offline' && settings.amapJsKey" class="map-warning" role="status">
    {{ vectorError }} 已回退到栅格地图。
    <button type="button" @click="vectorError = ''">重试矢量图</button>
  </div>
  <div class="map-stage">
    <div class="map-canvas-pane">
      <div class="map-area">
        <VectorMap v-if="vector" ref="vectorMap"
          :key="settings.amapJsKey + '|' + settings.amapSecurityCode"
          :api-key="settings.amapJsKey" :security="settings.amapSecurityCode"
          :points="filtered" :map-style="style === 'offline' ? 'road' : style" :photo-pins="settings.photoPins"
          :active="active" :location="location" :selected-id="selected?.id" @fail="vectorError = $event"
          @move="moved" @pick="showPhotos" />
        <canvas v-else ref="canvas" aria-label="照片地图，可拖动平移、滚轮缩放"></canvas>
        <div v-if="settings.photoPins && !vector" class="map-pins">
          <button v-for="pin in pins" :key="pin.points[0].id" type="button" class="map-pin"
            :class="{selected: selected && pin.points.some(p => p.id === selected?.id)}"
            :style="{ left: pin.x + 'px', top: pin.y + 'px' }"
            :title="pin.points.length > 1 ? pin.points.length + ' 张 · 查看照片' : pin.points[0].name"
            :aria-label="pin.points.length > 1 ? '查看地点的 ' + pin.points.length + ' 张照片' : pin.points[0].name"
            @click="map?.pick(pin)" @wheel.prevent="map?.zoomBy($event.deltaY < 0 ? 1 : -1, pin.x, pin.y)">
            <img v-thumb :data-id="pin.points[0].id" alt="" />
            <b v-if="pin.points.length > 1">{{ pin.points.length }}</b>
          </button>
        </div>
        <div class="map-note">
          <template v-if="filtering">筛选后 {{ filtered.length }} 张</template>
          <template v-else-if="list.photos.length">{{ list.photos.length }} 张带坐标的照片 · 点击标记查看照片</template>
          <template v-else>{{ gpsHint }}</template>
          <span v-if="list.total > list.offset">（共 {{ list.total }} 张，仅显示前 {{ list.offset }} 张）</span>
        </div>
        <div class="map-zoom">
          <Button size="small" aria-label="放大地图" @click="zoomBy(1)"><Glyph name="zoom-in" /></Button>
          <Button size="small" aria-label="缩小地图" @click="zoomBy(-1)"><Glyph name="zoom-out" /></Button>
        </div>
        <Button class="fit" size="small" @click="fitAll"><Glyph name="focus-2" />显示全部</Button>
        <DateRange v-model="range" :photos="dated" :count="filtered.length" :open-signal="timeSignal" />
      </div>
      <div v-show="active && strip.length && !focusPhotos.length" class="filmstrip" aria-label="当前视野内的照片">
        <PhotoCell v-for="p in strip.slice(0, 40)" :key="p.id" :photo="p" />
      </div>
    </div>
    <aside v-if="focusPhotos.length" class="map-detail" aria-label="地图照片预览" @keydown.esc.stop.prevent="closePreview">
      <header>
        <Glyph name="photo" />
        <div>
          <strong>{{ focusPhotos.length }} 个项目</strong>
          <small v-if="settings.placeNamesEnabled && settings.amapWebServiceKey && address">
            <PlaceName :api-key="settings.amapWebServiceKey" :lat="address.lat" :lon="address.lon" />
          </small>
          <small v-else-if="address">{{ address.lat.toFixed(5) }}, {{ address.lon.toFixed(5) }}</small>
        </div>
        <button v-if="focusPhotos.length > 1" type="button" aria-label="放大此组" title="放大此组" @click="zoomGroup"><Glyph name="focus-2" /></button>
        <button type="button" aria-label="关闭预览" title="关闭预览" @click="closePreview"><Glyph name="x" /></button>
      </header>
      <Timeline :group="focusPhotos" :active="active" :selected-id="selected?.id" @locate="focusPhoto" />
    </aside>
  </div>
</template>
