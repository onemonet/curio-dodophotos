<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { wgs84ToGcj02 } from '../../lib/gcj02.ts'
import type { GeoPhoto } from '../../lib/logic.ts'
import type { MapStyle } from '../../lib/settings.ts'
import { observeThumb } from '../../thumbnails.ts'
import { loadAmap, type Amap, type MapInstance, type Marker, type Position } from './amapVector.ts'
import { t } from '../../lib/useT.ts'

const props = defineProps<{
  apiKey: string, security: string, points: GeoPhoto[], mapStyle: MapStyle, photoPins: boolean,
  active: boolean, selectedIds?: Set<string>, location?: { lat: number, lon: number }
}>()
const emit = defineEmits<{ fail: [reason: string], move: [points: GeoPhoto[]], pick: [points: GeoPhoto[]] }>()
const host = ref<HTMLElement>()
let api: Amap | undefined, map: MapInstance | undefined
let markers: Marker[] = [], observers: (() => void)[] = []
let disposed = false, started = false, ready = false, needsFit = true, frame = 0, timeout = 0
const points = computed(() => props.points.map(photo => {
  const [lat, lon] = wgs84ToGcj02(photo.fields.gps_lat, photo.fields.gps_lon)
  return { photo, position: [lon, lat] as Position }
}))

function clearMarkers() {
  if (map && markers.length) map.remove(markers)
  observers.forEach(stop => stop())
  markers = []
  observers = []
}
function fitAll() {
  if (!map || !api || !points.value.length) return
  const lons = points.value.map(p => p.position[0]), lats = points.value.map(p => p.position[1])
  const west = Math.min(...lons), east = Math.max(...lons), south = Math.min(...lats), north = Math.max(...lats)
  if (west === east && south === north) map.setZoomAndCenter(16, [west, south])
  else map.setBounds(new api.Bounds(new api.LngLat(west, south), new api.LngLat(east, north)), true, [55,55,55,55])
  schedule()
}
function zoomBy(delta: number) {
  if (map) map.setZoom(Math.max(3, Math.min(18, map.getZoom() + delta)))
}
function locate() {
  if (!map || !props.location) return
  const [lat, lon] = wgs84ToGcj02(props.location.lat, props.location.lon)
  map.setZoomAndCenter(13, [lon, lat])
  schedule()
}
function focus(lat: number, lon: number, group = false) {
  if (!map) return
  const [y,x] = wgs84ToGcj02(lat, lon)
  map.setZoomAndCenter(group ? Math.min(18, map.getZoom() + 2) : Math.max(15, map.getZoom()), [x,y])
  schedule()
}
defineExpose({ fitAll, zoomBy, focus })

function draw() {
  frame = 0
  if (!map || !api || !host.value || !props.active) return
  try {
    const width = host.value.clientWidth, height = host.value.clientHeight
    if (!width || !height) return
    const cells = new Map<string, { x: number, y: number, lon: number, lat: number, photos: GeoPhoto[] }>()
    const visible: GeoPhoto[] = []
    for (const { photo, position } of points.value) {
      const pixel = map.lngLatToContainer(position)
      const x = pixel.getX(), y = pixel.getY()
      if (x < -40 || y < -40 || x > width + 40 || y > height + 40) continue
      if (x >= 0 && y >= 0 && x <= width && y <= height && visible.length < 60) visible.push(photo)
      // Grid anchored to world pixels (Mercator at current zoom), so
      // panning does not regroup markers or change counts.
      const scale = 256 * 2 ** map.getZoom()
      const sin = Math.sin(Math.max(-85.0511, Math.min(85.0511, position[1])) * Math.PI / 180)
      const wx = ((position[0] + 180) / 360) * scale
      const wy = (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * scale
      const key = Math.floor(wx / 48) + ',' + Math.floor(wy / 48)
      const cell = cells.get(key) ?? { x: 0, y: 0, lon: 0, lat: 0, photos: [] }
      cell.x += x; cell.y += y; cell.lon += position[0]; cell.lat += position[1]
      cell.photos.push(photo)
      cells.set(key, cell)
    }
    clearMarkers()
    for (const cell of cells.values()) {
      const count = cell.photos.length
      const position: Position = [cell.lon / count, cell.lat / count]
      const button = document.createElement('button')
      button.type = 'button'
      button.className = props.photoPins ? 'vector-pin' : 'vector-pin vector-pin-dot'
      button.classList.toggle('selected', cell.photos.some(p => props.selectedIds?.has(p.id)))
      button.title = count > 1 ? t('vector.pinTitle', { count }) : cell.photos[0].name
      button.setAttribute('aria-label', button.title)
      if (props.photoPins) {
        const img = document.createElement('img')
        img.alt = ''
        img.draggable = false
        img.dataset.id = cell.photos[0].id
        button.append(img)
        observers.push(observeThumb(img))
      }
      if (count > 1) {
        const badge = document.createElement('b')
        badge.textContent = String(count)
        button.append(badge)
      }
      button.addEventListener('pointerdown', event => event.stopPropagation())
      button.addEventListener('click', event => {
        event.stopPropagation()
        if (!map) return
        emit('pick', cell.photos)
      })
      markers.push(new api.Marker({
        position, content: button, anchor: 'top-left',
        offset: new api.Pixel(props.photoPins ? -23 : -8, props.photoPins ? -30 : -8),
      }))
    }
    if (markers.length) map.add(markers)
    emit('move', visible)
  } catch {
    emit('fail', t('vector.initFailed'))
  }
}
function schedule() {
  if (!frame && !disposed) frame = requestAnimationFrame(draw)
}
function applyStyle() {
  if (!map || !api) return
  map.setLayers([props.mapStyle === 'satellite' ? new api.TileLayer.Satellite() : new api.TileLayer()])
  map.setFeatures(props.mapStyle === 'road-labels-off' ? ['bg','road','building'] : ['bg','road','building','point'])
}
const events = ['moveend', 'zoomend', 'resize']
async function start() {
  if (started || disposed || !props.active) return
  started = true
  try {
    api = await loadAmap(props.apiKey, props.security)
    if (disposed || !host.value) return
    map = new api.Map(host.value, { zoom: 4, center: [105,35], viewMode: '2D', zooms: [3,18], resizeEnable: true })
    const complete = () => {
      if (ready || disposed) return
      ready = true
      clearTimeout(timeout)
      try {
        applyStyle()
        if (props.active) {
          fitAll()
          locate()
          needsFit = false
        }
        schedule()
      } catch {
        emit('fail', t('vector.initFailedKey'))
      }
    }
    const error = () => emit('fail', t('vector.authFailed'))
    map.on('complete', complete)
    map.on('error', error)
    events.forEach(event => map?.on(event, schedule))
    timeout = window.setTimeout(error, 12000)
  } catch (error) {
    if (!disposed) emit('fail', error instanceof Error ? error.message : t('vector.loadFailed'))
  }
}
onMounted(() => { void start() })
watch(() => props.points, () => {
  needsFit = true
  if (ready && props.active) { fitAll(); needsFit = false }
  schedule()
})
watch(() => [props.photoPins, props.selectedIds], schedule)
const observer = new ResizeObserver(() => { if (props.active && ready) { map?.resize?.(); schedule() } })
onMounted(() => { if (host.value) observer.observe(host.value) })
watch(() => props.mapStyle, () => { try { applyStyle() } catch { emit('fail', t('vector.styleFailed')) } })
watch(() => props.location, locate)
watch(() => props.active, active => {
  if (active) {
    void start()
    map?.resize?.()
    if (ready && needsFit) { fitAll(); locate(); needsFit = false }
    schedule()
  }
})
onUnmounted(() => {
  disposed = true
  observer.disconnect()
  clearTimeout(timeout)
  cancelAnimationFrame(frame)
  clearMarkers()
  map?.destroy()
  map = undefined
})
</script>

<template>
  <div ref="host" class="vector-map" role="region" :aria-label="t('vector.aria')"></div>
</template>
