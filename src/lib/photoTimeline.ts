// MoPhotos adapts photoTimeline and justifiedRows from the Pixcall version (MIT).
import type { Photo } from '../curio.ts'
import { groupByDay } from './logic.ts'
import { UNKNOWN_DAY } from './config.ts'
import { formatDate, t } from './i18n.ts'

export const HEADER = 34
export type Mark = { key: string, top: number, count: number }
type Tile = { photo: Photo, left: number, width: number, heading: string, headingWidth: number }
export type Row = { top: number, height: number, header: number, month: string, tiles: Tile[] }
export type Layout = { rows: Row[], months: Mark[], years: Mark[], height: number }

export function dayLabel(day: string) {
  const date = new Date(day + 'T12:00:00')
  return Number.isFinite(date.getTime()) ? formatDate(date, { year: 'numeric', month: 'long', day: 'numeric', weekday: 'short' }) : t('common.unknownDate')
}

export function datedPhotos(photos: Photo[]) {
  const days = groupByDay([...new Map(photos.map(p => [p.id, p])).values()])
  days.sort((a, b) => a.day === UNKNOWN_DAY ? 1 : b.day === UNKNOWN_DAY ? -1 : b.day.localeCompare(a.day))
  for (const { items } of days) {
    items.sort((a,b) => (b.fields.taken_at || '').localeCompare(a.fields.taken_at || ''))
  }
  return days
}

export const MIN_GALLERY_WIDTH = 240
export function buildPhotoTimeline(days: ReturnType<typeof datedPhotos>, availableWidth: number, mapRows = false): Layout {
  const layout: Layout = { rows: [], months: [], years: [], height: 0 }
  if (availableWidth <= 0) return layout
  const width = Math.max(MIN_GALLERY_WIDTH, availableWidth)
  const gap = mapRows ? 6 : 4
  let tiles: Tile[] = []
  let sum = 0, month = ''
  function finish(full: boolean) {
    if (!tiles.length) return
    const fitted = (width - (tiles.length - 1) * gap) / sum
    const size = full ? fitted : Math.min(mapRows ? width * .52 : 190, fitted)
    const header = tiles.some(t => t.heading) ? HEADER : 0
    let left = 0
    tiles.forEach((tile, i) => {
      tile.width = full && i === tiles.length - 1 ? Math.max(1, width - left) : tile.width * size
      tile.left = left
      left += tile.width + gap
    })
    let end = width
    for (let i = tiles.length - 1; i >= 0; i--) {
      const tile = tiles[i]
      if (!tile.heading) continue
      tile.headingWidth = end - tile.left
      end = tile.left - gap
    }
    const height = header + size + 6
    layout.rows.push({ top: layout.height, month, height, header, tiles })
    layout.height += height
    tiles = []
    sum = 0
  }
  function note(marks: Mark[], key: string, count: number) {
    const last = marks.at(-1)
    if (last?.key === key) last.count += count
    else marks.push({ key, top: layout.height, count })
  }
  for (const { day, items } of days) {
    const ym = day.slice(0, 7)
    if (ym !== month || !mapRows) finish(false)
    month = ym
    note(layout.months, ym, items.length)
    note(layout.years, ym.slice(0, 4), items.length)
    const label = dayLabel(day) + (mapRows ? '' : '  ·  ' + t('common.photos', { count: items.length }))
    items.forEach((photo, i) => {
      const { width: w, height: h } = photo
      const ratio = w && h && w > 0 && h > 0 ? w / h : 1
      const aspect = mapRows ? ratio : Math.max(.4, Math.min(4, ratio))
      // A wide shot starts a new line. Three portraits can share one line across days.
      if (mapRows && sum + ratio > 3.5 && (sum >= 1.8 || ratio >= 2.5)) finish(false)
      tiles.push({ photo, width: aspect, left: 0, heading: i ? '' : label, headingWidth: 0 })
      sum += aspect
      if (mapRows ? tiles.length === 3 : (sum >= width / 190 || tiles.length === 8)) finish(true)
    })
  }
  finish(false)
  return layout
}

export function rowAt(layout: Layout, offset: number) {
  const rows = layout.rows
  let lo = 0, hi = rows.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (rows[mid].top + rows[mid].height <= offset) lo = mid + 1
    else hi = mid
  }
  return Math.min(lo, rows.length - 1)
}

export function visibleRows(layout: Layout, top: number, height: number) {
  if (!layout.rows.length) return []
  return layout.rows.slice(rowAt(layout, top - 1000), rowAt(layout, top + height + 1000) + 1)
}
