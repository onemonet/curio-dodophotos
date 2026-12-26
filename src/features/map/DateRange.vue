<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { GeoPhoto } from '../../lib/logic.ts'
import { clamp, dateOf, dayNumber, histogram, timeIndex, zoomDays, type DateSpan, type WindowDays } from '../../lib/timeRange.ts'
import Glyph from '../../Glyph.vue'
import { t } from '../../lib/useT.ts'

const props = defineProps<{photos: GeoPhoto[], count: number, openSignal?: number}>()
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
let hideTimer: number | undefined
function show() { clearTimeout(hideTimer); hover.value = true }
function hide() { hideTimer = window.setTimeout(() => { hover.value = false }, 140) }
watch(() => props.openSignal, signal => { if (signal) pinned.value = true })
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
  return dateOf(Math.round(min + (max-min)*clamp((ratio(e)*720-14)/692)))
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
  zoom.value = zoomDays(full.value, view.value, clamp((ratio(e) * 720 - 14) / 692), e.deltaY < 0 ? .8 : 1.25)
}
function close() { pinned.value = hover.value = false; cancel() }
</script>

<template>
  <div v-if="full && chart && (full.days.length > 1 || range)" class="date-zone"
    @mouseenter="show" @mouseleave="hide" @keydown.esc.stop.prevent="close">
    <button class="date-handle" type="button" :aria-label="t('dateRange.aria')" :title="t(range ? 'dateRange.filtered' : 'dateRange.expand')"
      :class="{filtered:range}" :aria-expanded="expanded" @click="pinned = !pinned" @focusin="hover = true">
      <span v-if="range">{{ range.start }} — {{ range.end }}</span>
    </button>
    <section v-show="expanded" class="date-pop ui-popover" :aria-label="t('dateRange.rangeAria')" @focusin="pinned = true">
      <header>
        <span class="date-title"><Glyph name="clock" />{{ t('dateRange.title') }}</span>
        <small>{{ t('dateRange.meta', { count, total: photos.length }) }}</small>
        <button type="button" :aria-label="t('dateRange.clear')" :title="t('dateRange.clear')" :disabled="!range"
          @click="zoom = range = undefined"><Glyph name="x" /></button>
      </header>
      <svg class="date-chart" viewBox="0 0 720 92" preserveAspectRatio="none" role="img" :aria-label="t('dateRange.chartAria')"
        @pointerdown.prevent="begin" @pointermove="move" @pointerup="end" @pointercancel="cancel"
        @lostpointercapture="cancel" @wheel.stop.prevent="wheel">
        <rect v-for="(n,i) in chart.bins" :key="i" :x="14+i*(692/72)+.5" :width="692/72-1.6" rx="1"
          :y="67-(n ? Math.max(2,n/chart.peak*55) : 0)" :height="n ? Math.max(2,n/chart.peak*55) : 0" />
        <rect v-if="selection" class="selection" :x="14+selection.from*692" y="10" height="59"
          :width="Math.max(2,(selection.to-selection.from)*692)" />
        <line x1="14" x2="706" y1="68" y2="68" class="axis-line" />
        <text x="14" y="89">{{ chart.first }}</text>
        <text x="360" y="89" text-anchor="middle">{{ chart.middle }}</text>
        <text x="706" y="89" text-anchor="end">{{ chart.last }}</text>
      </svg>
      <div class="dates">
        <label class="date-box">
          <input type="date" :aria-label="t('dateRange.start')" :min="dateOf(full.min)" :max="dateOf(full.max)"
            :value="span?.start ?? dateOf(full.min)" @change="apply(($event.target as HTMLInputElement).value, span?.end ?? dateOf(full.max))">
          <span aria-hidden="true">-</span>
          <input type="date" :aria-label="t('dateRange.end')" :min="dateOf(full.min)" :max="dateOf(full.max)"
            :value="span?.end ?? dateOf(full.max)" @change="apply(span?.start ?? dateOf(full.min), ($event.target as HTMLInputElement).value)">
          <Glyph name="calendar" />
        </label>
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
.date-pop { position: absolute; left: 0; right: 0; bottom: 23px; background: color-mix(in srgb, var(--panel) 95%, transparent);
  color: var(--text); padding: 8px 12px; backdrop-filter: blur(8px); }
.date-pop header, .dates { display: flex; align-items: center; gap: 6px; }
.date-title { display: flex; align-items: center; gap: 6px; font-weight: 550; font-size: .86rem; }
.date-pop header { font-size: .82rem; color: var(--text-muted); }
.date-pop header button:disabled { opacity: .35; }
.date-pop header small { margin-right: auto; }
.date-pop header button { color: var(--accent); }
.date-pop .date-chart { display: block; width: 100%; height: 92px; cursor: crosshair; touch-action: none;
  fill: var(--accent); fill-opacity: .6; }
.date-pop .date-chart text { fill: var(--text-muted); font-size: 11px; }
.axis-line { stroke: var(--border-strong, var(--border)); }
.selection { fill-opacity: .15; stroke: var(--accent); stroke-width: 1; }
.dates { padding-top: 4px; justify-content: center; }
.date-box { display: flex; align-items: center; gap: 4px; width: min(100%, 310px);
  background: var(--input); border: 1px solid var(--input-border); border-radius: var(--radius);
  padding: 3px 8px; color: var(--text-muted); }
.date-box input { flex: 1; min-width: 0; background: transparent; border: 0; padding: 2px 0; color: var(--text); font: inherit; }
@container(max-width: 470px) { .date-pop { padding: 4px 6px; } .date-pop header small { display: none; } }
</style>
