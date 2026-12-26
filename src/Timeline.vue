<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import Button from 'openvue/button'
import { hasGps, type GeoPhoto } from './lib/logic.ts'
import { buildPhotoTimeline, datedPhotos, rowAt, visibleRows, type Row } from './lib/photoTimeline.ts'
import type { photoList } from './photos.ts'
import PhotoCell from './PhotoCell.vue'
import TimeScrubber from './TimeScrubber.vue'
import Glyph from './Glyph.vue'
import { localeVersion, t } from './lib/useT.ts'
import EmptyState from './ui/EmptyState.vue'

const props = defineProps<{
  list?: ReturnType<typeof photoList>, search?: string, active: boolean,
  group?: GeoPhoto[], selectedId?: string
}>()
const emit = defineEmits<{ more: [], locate: [photo: GeoPhoto] }>()
const scroller = ref<HTMLElement>(), content = ref<HTMLElement>(), sentinel = ref<HTMLElement>()
const width = ref(0), height = ref(0), top = ref(0), max = ref(0)
const days = computed(() => datedPhotos(props.group ?? props.list?.photos ?? []))
const layout = computed(() => { void localeVersion.value; return buildPhotoTimeline(days.value, width.value, !!props.group) })
const rows = computed(() => visibleRows(layout.value, top.value, height.value))

let pendingBottom = false
async function seek(value: number) {
  const el = scroller.value
  if (!el) return
  const limit = Math.max(0, el.scrollHeight - el.clientHeight)
  max.value = limit
  const position = Math.max(0, Math.min(limit, value))
  // Mount the destination rows before exposing that part of the scroll surface.
  top.value = position
  await nextTick()
  if (scroller.value === el) el.scrollTop = position
  if (props.list?.more && !props.list.loading && position >= limit - 2) {
    pendingBottom = true
    emit('more')
  }
}
let scrollFrame = 0
function onScroll() {
  if (scrollFrame) return
  scrollFrame = requestAnimationFrame(() => {
    scrollFrame = 0
    const el = scroller.value
    if (!el) return
    top.value = el.scrollTop
    max.value = Math.max(0, el.scrollHeight - el.clientHeight)
  })
}

function measure() {
  const el = scroller.value, body = content.value
  if (!el?.clientHeight || !body?.clientWidth) return // hidden tab keeps its layout
  height.value = el.clientHeight
  width.value = body.clientWidth
  max.value = Math.max(0, el.scrollHeight - el.clientHeight)
  top.value = el.scrollTop
}
const observer = new ResizeObserver(measure)
onMounted(() => {
  observer.observe(scroller.value!)
  observer.observe(content.value!)
  measure()
})
let layoutWidth = 0
watch(layout, (next, prev) => {
  const el = scroller.value
  if (!el?.clientHeight) return
  const widthChanged = layoutWidth !== width.value
  layoutWidth = width.value
  measure()
  if (pendingBottom && !props.list?.loading && !props.list?.error) {
    pendingBottom = false
    seek(max.value)
    return
  }
  if (!widthChanged) return // appending a page must not yank the scroll position
  const old = prev.rows[rowAt(prev, top.value)]
  if (!old) return
  const id = old.tiles[0].photo.id
  const anchor = next.rows.find(r => r.tiles.some(t => t.photo.id === id))
  if (anchor) seek(anchor.top + Math.max(0, (top.value - old.top) / old.height) * anchor.height)
}, { flush: 'post' })
watch(() => props.group, () => seek(0), { flush: 'post' })
watch(() => props.active, active => { if (active) measure() }, { flush: 'post' })

let more: IntersectionObserver | undefined
watch([sentinel, () => props.active, () => props.list?.loading], () => {
  more?.disconnect()
  if (!sentinel.value || !props.active || props.list?.loading) return
  more ??= new IntersectionObserver(entries => {
    if (props.active && props.list?.more && !props.list.loading && !props.list.error &&
      entries.some(e => e.isIntersecting)) emit('more')
  }, { root: scroller.value, rootMargin: '800px' })
  more.observe(sentinel.value)
}, { flush: 'post' })
onUnmounted(() => { observer.disconnect(); more?.disconnect(); cancelAnimationFrame(scrollFrame) })

async function navigate(e: KeyboardEvent, row: Row, col: number) {
  if (!e.key.startsWith('Arrow') || !(e.target instanceof HTMLElement) || !e.target.matches('.photo')) return
  e.preventDefault()
  const { rows } = layout.value
  const current = rowAt(layout.value, row.top)
  const vertical = e.key === 'ArrowUp' || e.key === 'ArrowDown'
  const step = e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? -1 : 1
  let target = row
  if (vertical || !row.tiles[col + step]) {
    target = rows[current + step]
    if (!target) return
    if (vertical) {
      const center = row.tiles[col].left + row.tiles[col].width / 2
      col = target.tiles.findIndex(t => t.left + t.width >= center)
      if (col < 0) col = target.tiles.length - 1
    } else col = step === 1 ? 0 : target.tiles.length - 1
  } else col += step
  if (target.top < top.value) seek(target.top)
  else if (target.top + target.height > top.value + height.value) seek(target.top + target.height - height.value)
  await nextTick()
  const id = CSS.escape(target.tiles[col].photo.id)
  scroller.value?.querySelector<HTMLButtonElement>('[data-timeline-photo="' + id + '"] .photo')?.focus({ preventScroll: true })
}
</script>

<template>
  <div class="photo-timeline">
    <div ref="scroller" :class="group ? 'map-detail-scroll' : 'timeline'" class="gallery-scroll"
      tabindex="0" :aria-label="t(group ? 'timeline.placePhotos' : 'timeline.photos')" :data-count="group?.length ?? list?.photos.length"
      @scroll="onScroll">
      <div ref="content">
        <EmptyState v-if="!days.length" icon="photo-off">
          {{ search && !list?.fallback ? t('timeline.noMatch', { search }) : t('timeline.empty') }}
        </EmptyState>
        <div class="gallery-rows" :style="{height:layout.height+'px'}">
          <section v-for="row in rows" :key="row.tiles[0].photo.id" class="gallery-row"
            :style="{top:row.top+'px',height:row.height-6+'px'}" :data-month="row.month">
            <div v-for="(tile, i) in row.tiles" :key="tile.photo.id" class="gallery-tile"
              :class="{selected:tile.photo.id === selectedId}" :data-timeline-photo="tile.photo.id"
              :style="{left:tile.left+'px',width:tile.width+'px',top:row.header+'px'}"
              @keydown="navigate($event, row, i)">
              <h3 v-if="tile.heading" :title="tile.heading"
                :style="{top:-row.header+'px',height:row.header+'px',width:tile.headingWidth+'px'}">{{ tile.heading }}</h3>
              <PhotoCell :photo="tile.photo" :badge="!group" />
              <button v-if="group && hasGps(tile.photo)" type="button" class="locate-photo"
                :aria-label="t('timeline.locateNamed', { name: tile.photo.name })" :title="t('timeline.locate')"
                @click="emit('locate', tile.photo)"><Glyph name="map-pin" /></button>
            </div>
          </section>
        </div>
        <div v-if="list?.more" ref="sentinel" class="more">
          <Button :label="t(list.loading ? 'common.loading' : 'common.loadMore')" variant="outlined" :disabled="list.loading" @click="emit('more')" />
        </div>
      </div>
    </div>
    <TimeScrubber v-if="layout.rows.length" :layout="layout" :height="height" :top="top" :max="max" @seek="seek" />
  </div>
</template>

<style scoped>
.photo-timeline { display: flex; flex: 1; min-height: 0; min-width: 0; }
.gallery-scroll { flex: 1; min-width: 0; overflow-y: auto; overflow-x: hidden; overflow-anchor: none;
  overscroll-behavior: contain; scrollbar-width: none; }
.gallery-scroll::-webkit-scrollbar { display: none; }
.timeline { padding: 12px var(--pad) 20px; }
.map-detail-scroll { padding: 8px 0 16px 10px; }
.gallery-rows { position: relative; }
.gallery-row, .gallery-tile, .gallery-tile h3 { position: absolute; inset: 0 0 auto; }
.gallery-tile { bottom: 0; right: auto; }
.album .gallery-tile h3 { font-size: .82rem; font-weight: 550; margin: 0; white-space: nowrap; overflow: hidden;
  text-overflow: ellipsis; line-height: 34px; color: var(--text); }
.map-detail-scroll .gallery-tile h3 { font-size: .88rem; }
.gallery-tile .photo { display: block; height: 100%; aspect-ratio: auto; border-radius: 0; cursor: zoom-in; }
.gallery-tile :deep(.photo:hover img) { transform: none; filter: brightness(.94); }
.gallery-tile.selected .photo, .gallery-tile .photo:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
.gallery-tile .locate-photo { display: grid; place-items: center; position: absolute; left: 6px; top: 6px;
  width: 28px; height: 28px; padding: 0; border: 0; border-radius: calc(6px * var(--r,1));
  background: color-mix(in srgb, var(--text) 76%, transparent); color: var(--panel); opacity: 0; pointer-events: none; }
.gallery-tile:is(:hover,:focus-within,.selected) .locate-photo { opacity: 1; pointer-events: auto; }
@media (hover: none) { .gallery-tile .locate-photo { opacity: 1; pointer-events: auto; } }
</style>
