// Map date brush from Pixcall TimeTimeline. Keep the zoom window separate from the selected days.
import { photoDay, type GeoPhoto } from './logic.ts'

export type DateSpan = { start: string, end: string }
export type WindowDays = { min: number, max: number }
const ms = 86400000
export const dayNumber = (day: string) => Date.parse(day + 'T00:00:00Z') / ms
export const dateOf = (n: number) => new Date(n * ms).toISOString().slice(0, 10)
export const clamp = (n: number) => Math.max(0, Math.min(1, n))

export function timeIndex(photos: GeoPhoto[]) {
  const days: number[] = []
  let min = Infinity, max = -Infinity
  for (const photo of photos) {
    const day = photoDay(photo)
    if (!day) continue
    const n = dayNumber(day)
    if (!Number.isFinite(n)) continue
    days.push(n)
    min = Math.min(min, n)
    max = Math.max(max, n)
  }
  return days.length ? { min, max, days } : undefined
}

export function histogram(days: number[], view: WindowDays) {
  const bins = new Array<number>(72).fill(0)
  for (const day of days) {
    if (day < view.min || day > view.max) continue
    bins[Math.floor((day - view.min) / (view.max - view.min + 1) * bins.length)]++
  }
  return bins
}

export function zoomDays(full: WindowDays, view: WindowDays, ratio: number, factor: number) {
  const previous = view.max - view.min
  const span = Math.min(full.max - full.min, Math.max(1, Math.round(previous * factor)))
  const anchor = Math.round(view.min + (previous - span) * clamp(ratio))
  const min = Math.max(full.min, Math.min(full.max - span, anchor))
  return { min, max: min + span }
}
