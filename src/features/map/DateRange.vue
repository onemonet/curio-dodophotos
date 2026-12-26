<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { GeoPhoto } from '../../lib/logic.ts'
import { clamp, dateOf, dayNumber, histogram, timeIndex, zoomDays, type DateSpan, type WindowDays } from '../../lib/timeRange.ts'
import Glyph from '../../Glyph.vue'

const props = defineProps<{photos: GeoPhoto[], count: number}>()
const range = defineModel<DateSpan>()
const full = computed(() => timeIndex(props.photos))
const zoom = ref<WindowDays>()
const view = computed(() => zoom.value ?? full.value)
const chart = computed(() => {
  if (!full.value || !view.value) return
  const {min, max} = view.value
  const bins = histogram(full.value.days, view.value)
  return {bins, peak: Math.max(1, ...bins), first: dateOf(min), last: dateOf(max), middle: dateOf(Math.round((min + max)/2))}
})
const draft = ref<DateSpan>()
const span = computed(() => draft.value ?? range.value)
const selection = computed(() => {
  if (!span.value || !view.value) return
  const {min, max} = view.value
  const start = dayNumber(span.value.start), end = dayNumber(span.value.end)
  if (start > max || end < min) return
  const width = Math.max(1, max - min)
  return {from: clamp((start-min)/width), to: clamp((end-min)/width)}
})
const pinned = ref(false), hover = ref(false)
const expanded = computed(() => pinned.value || hover.value || !!draft.value)
let gesture: {id: number, start: string} | undefined
function cancel() { gesture = undefined; draft.value = undefined }
watch(full, () => { zoom.value = undefined; cancel() })
function apply(a: string, b: string) {
  if (!full.value || !a || !b) return
  const [start,end] = [a,b].sort()
  const min = dateOf(full.value.min), max = dateOf(full.value.max)
  if (start < min || end > max) return
  range.value = start === min && end === max ? undefined : {start,end}
}
function ratio(e: PointerEvent | WheelEvent) {
  const rect = (e.currentTarget as Element).getBoundingClientRect()
  return clamp((e.clientX - rect.left) / rect.width)
}
function dayAt(e: PointerEvent) {
  const {min,max} = view.value!
  return dateOf(Math.round(min + (max-min)*ratio(e)))
}
function begin(e: PointerEvent) {
  if (gesture || e.button !== 0) return
  const start = dayAt(e)
  gesture = { id:e.pointerId, start }
  draft.value = {start, end:start}
  ;(e.currentTarget as SVGElement).setPointerCapture(e.pointerId)
}
function move(e: PointerEvent) {
  if (gesture?.id !== e.pointerId) return
  const [start,end] = [gesture.start,dayAt(e)].sort()
  draft.value = {start,end}
}
function end(e: PointerEvent) {
  if (gesture?.id !== e.pointerId) return
  apply(gesture.start,dayAt(e))
  cancel()
}
function wheel(e: WheelEvent) {
  if (!view.value || !full.value || gesture || !e.deltaY) return
  zoom.value = zoomDays(full.value, view.value, ratio(e), e.deltaY < 0 ? .8 : 1.25)
}
function close() { pinned.value = hover.value = false; cancel() }
</script>

<template>
  <div v-if="full && chart && (full.days.length > 1 || range)" class="date-zone"
    @mouseenter="hover = true" @mouseleave="hover = false" @keydown.esc.stop.prevent="close">
    <button class="date-handle" type="button" aria-label="地图时间线" :title="range ? '已按日期筛选' : '展开地图时间线'"
      :class="{filtered:range}" :aria-expanded="expanded" @click="pinned = !pinned" @focusin="hover = true">
      <span v-if="range">{{ range.start }} — {{ range.end }}</span>
    </button>
    <section v-show="expanded" class="date-pop" aria-label="拍摄日期范围" @focusin="pinned = true">
      <header>
        <Glyph name="calendar-event" /><strong>拍摄日期</strong><small>{{ count }} / {{ photos.length }} 张</small>
        <button type="button" @click="zoom = range = undefined">重置</button>
        <button type="button" aria-label="收起地图时间线" @click="close"><Glyph name="x" /></button>
      </header>
      <svg viewBox="0 0 720 64" preserveAspectRatio="none" role="img" aria-label="拖动选择日期，滚轮缩放时间线"
        @pointerdown.prevent="begin" @pointermove="move" @pointerup="end" @pointercancel="cancel"
        @lostpointercapture="cancel" @wheel.stop.prevent="wheel">
        <rect v-for="(n,i) in chart.bins" :key="i" :x="i*10+1" width="8" rx="1"
          :y="62-(n ? Math.max(2,n/chart.peak*58) : 0)" :height="n ? Math.max(2,n/chart.peak*58) : 0" />
        <rect v-if="selection" class="selection" :x="Math.min(718,selection.from*720)" y="1" height="62"
          :width="Math.max(2,(selection.to-selection.from)*720)" />
      </svg>
      <div class="axis"><small>{{ chart.first }}</small><small>{{ chart.middle }}</small><small>{{ chart.last }}</small></div>
      <div class="dates">
        <input type="date" aria-label="起始日期" :min="dateOf(full.min)" :max="dateOf(full.max)"
          :value="span?.start ?? dateOf(full.min)" @change="apply(($event.target as HTMLInputElement).value, span?.end ?? dateOf(full.max))">
        至
        <input type="date" aria-label="结束日期" :min="dateOf(full.min)" :max="dateOf(full.max)"
          :value="span?.end ?? dateOf(full.max)" @change="apply(span?.start ?? dateOf(full.min), ($event.target as HTMLInputElement).value)">
      </div>
    </section>
  </div>
</template>

<style scoped>
.date-zone { position: absolute; left: 50%; bottom: 0; transform: translateX(-50%); width: min(820px, 96%); height: 26px;
  z-index: 3; pointer-events: none; }
.date-zone button, .date-pop { pointer-events: auto; }
.date-zone button { display: flex; justify-content: center; align-items: center; border: 0; background: transparent; padding: 3px; }
.date-zone .date-handle { height: 26px; width: 144px; margin: 0 auto; border-radius: var(--radius); }
.date-handle:not(.filtered)::after { content: ''; width: 56px; height: 4px; border-radius: var(--round);
  background: color-mix(in srgb,var(--text-muted) 65%,transparent); }
.date-handle:hover::after { background: var(--accent); }
.date-handle.filtered { width: max-content; font-size: .85rem; background: var(--panel); color: var(--accent); }
.date-pop { position: absolute; left: 0; right: 0; bottom: 23px; background: var(--panel); color: var(--text);
  border: 1px solid var(--border); border-radius: var(--radius); padding: 8px 12px; }
.date-pop header, .axis, .dates { display: flex; align-items: center; gap: 6px; }
.date-pop header small { margin-right: auto; }
.date-pop header button { color: var(--accent); }
.date-pop svg[role=img] { display: block; width: 100%; height: 64px; cursor: crosshair; touch-action: none;
  fill: var(--accent); fill-opacity: .65; border-bottom: 1px solid var(--border); }
.selection { fill-opacity: .16; stroke: var(--accent); stroke-width: 1; }
.axis { justify-content: space-between; font-size: .9em; }
.dates { margin-top: 6px; justify-content: center; }
.dates input { width: 140px; min-width: 0; background: var(--input); border: 1px solid var(--input-border);
  border-radius: var(--radius); padding: 4px; color: var(--text); }
@container(max-width: 470px) { .axis small:nth-child(2) { display: none; } .date-pop { padding: 4px 6px; } }
</style>
