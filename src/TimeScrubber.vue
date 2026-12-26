<script setup lang="ts">
import { computed, ref } from 'vue'
import { rowAt, type Layout, type Mark } from './lib/photoTimeline.ts'

const props = defineProps<{ layout: Layout, top: number, height: number, max: number }>()
const emit = defineEmits<{ seek: [top: number] }>()
const hover = ref<{ month: string, top: number }>()
let gesture: { id: number, start: number, target?: number } | undefined
const clamp = (n: number) => Math.max(0, Math.min(1, n))
const pixel = (ratio: number) => 12 + clamp(ratio) * Math.max(0, props.height - 24)
const progress = computed(() => props.max ? clamp(props.top / props.max) : 0)
const current = computed(() => {
  const pos = progress.value === 1 ? props.layout.height : props.top + 4
  return props.layout.rows[rowAt(props.layout, pos)]?.month || ''
})
function label(month: string) {
  return /^\d{4}-\d{2}$/.test(month) ? month.slice(0,4) + '年' + Number(month.slice(5)) + '月' : '未知日期'
}
function spaced(marks: Mark[], spacing: number) {
  let last = -Infinity
  const span = props.max || props.layout.height || 1
  return marks.flatMap(mark => {
    const y = pixel(mark.top / span)
    if (y - last < spacing) return []
    last = y
    return [{ ...mark, y }]
  })
}
const years = computed(() => spaced(props.layout.years, 18))
const months = computed(() => spaced(props.layout.months, 8))
function scrub(e: PointerEvent, seek: boolean) {
  const rect = (e.currentTarget as HTMLElement).getBoundingClientRect()
  const ratio = clamp((e.clientY - rect.top - 12) / Math.max(1, rect.height - 24))
  const row = rowAt(props.layout, ratio * (props.max || props.layout.height))
  hover.value = { month: props.layout.rows[row]?.month || '', top: pixel(ratio) }
  if (seek) emit('seek', ratio * props.max)
}
function down(e: PointerEvent) {
  if (gesture || e.button !== 0) return
  const rail = e.currentTarget as HTMLElement
  const target = (e.target as Element).closest<HTMLElement>('[data-offset]')?.dataset.offset
  gesture = { id: e.pointerId, start: e.clientY, target: target == null ? undefined : Number(target) }
  rail.focus({ preventScroll: true })
  rail.setPointerCapture(e.pointerId)
  if (target == null) scrub(e, true)
}
function move(e: PointerEvent) {
  if (gesture) {
    if (gesture.id !== e.pointerId) return
    if (gesture.target != null && Math.abs(e.clientY - gesture.start) < 3) return
    gesture.target = undefined
  } else if ((e.target as Element).closest('[data-offset]')) return
  scrub(e, !!gesture)
}
function up(e: PointerEvent) {
  if (gesture?.id !== e.pointerId) return
  if (gesture.target != null && Math.abs(e.clientY - gesture.start) < 3) emit('seek', gesture.target)
  else scrub(e, true)
  cancel()
}
function cancel() { gesture = undefined; hover.value = undefined }
function keyboard(e: KeyboardEvent) {
  const marks = props.layout.months
  const index = marks.findIndex(m => m.key === current.value)
  const steps: Record<string, number> = { ArrowUp: -1, ArrowDown: 1, PageUp: -6, PageDown: 6 }
  let top: number
  if (e.key === 'Home') top = 0
  else if (e.key === 'End') top = props.max
  else if (e.key in steps) top = marks[Math.max(0, Math.min(marks.length - 1, index + steps[e.key]))].top
  else return
  e.preventDefault()
  emit('seek', top)
}
function wheel(e: WheelEvent) {
  if (e.ctrlKey) return
  e.preventDefault()
  emit('seek', props.top + e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? props.height : 1))
}
</script>

<template>
  <div class="map-timeline-track" role="slider" tabindex="0" aria-label="照片时间线"
    aria-orientation="vertical" aria-valuemin="0" aria-valuemax="100"
    :aria-valuenow="Math.round(progress * 100)" :aria-valuetext="label(current)"
    @wheel="wheel" @keydown="keyboard" @pointerdown.prevent="down" @pointermove="move" @pointerup="up"
    @pointercancel="cancel" @lostpointercapture="cancel" @pointerleave="!gesture && cancel()">
    <button v-for="m in months" :key="m.key" class="month-tick" type="button" tabindex="-1"
      :aria-label="label(m.key)" :data-offset="m.top" :style="{top:m.y+'px'}"
      @pointerenter="hover = {month:m.key, top:m.y}" @click="emit('seek', m.top)"><span /></button>
    <button v-for="y in years" :key="'y'+y.key" class="year-tick" type="button" tabindex="-1"
      :class="{active:current.startsWith(y.key)}" :data-offset="y.top" :style="{top:y.y+'px'}"
      @pointerenter="hover = {month:layout.rows[rowAt(layout,y.top)].month, top:y.y}"
      @click="emit('seek', y.top)">{{ y.key === '未知日期' ? '未知' : y.key }}</button>
    <span aria-hidden="true" class="time-progress" :style="{top:pixel(progress)+'px'}" />
    <span v-if="hover" class="time-tip" :style="{top:hover.top+'px'}">{{ label(hover.month) }}</span>
  </div>
</template>

<style scoped>
.map-timeline-track { position: relative; width: 60px; flex: none; border-left: 1px solid var(--border-subtle);
  background: var(--panel); touch-action: none; cursor: ns-resize; user-select: none; z-index: 1; }
.map-timeline-track:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
.map-timeline-track button { position: absolute; transform: translateY(-50%); padding: 0; border: 0;
  background: transparent; font-size: .94rem; line-height: 16px; color: var(--text-muted); }
.year-tick { right: 18px; }
.map-timeline-track .active, .map-timeline-track button:hover { color: var(--accent); }
.month-tick { display: grid; place-items: center; width: 14px; height: 9px; right: 0; }
.month-tick span { width: 6px; height: 6px; border-radius: 50%; background: var(--border-strong, var(--text-faint)); }
.month-tick:hover span, .time-progress { background: var(--accent); }
.time-progress, .time-tip { position: absolute; transform: translateY(-50%); pointer-events: none; }
.time-progress { right: 0; height: 3px; width: 40px; }
.time-tip { right: 54px; padding: 5px 10px; white-space: nowrap; background: var(--text); color: var(--panel);
  border-radius: var(--radius); font-size: .9rem; }
@container (max-width: 480px) {
  .map-timeline-track { width: 49px; }
  .map-timeline-track .year-tick { font-size: .82rem; right: 14px; }
}
</style>
