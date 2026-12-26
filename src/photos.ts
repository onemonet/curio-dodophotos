import { shallowReactive } from 'vue'
import { curio, message, type Photo, type Query } from './curio.ts'
import type { TabName } from './lib/settings.ts'
import { hasGps } from './lib/logic.ts'

export function photoList() {
  return shallowReactive({
    photos: [] as Photo[], total: 0, offset: 0, loading: false, ready: false,
    fallback: false, error: '', warning: '', more: false,
  })
}

export const indexHint = '拍摄时间字段尚未索引，已按文件日期排序（设置 › 字段 中启用并扫描）'
export const gpsHint = '还没有带 GPS 坐标的照片。请在设置 › 字段中启用 gps_lat 索引并完成扫描。'
const cap = 5000

export async function loadPhotos(list: ReturnType<typeof photoList>, tab: TabName, search: string,
  pageSize: number, scope: string, stale: () => boolean) {
  if (list.loading) return
  list.loading = true
  list.error = ''
  const q = search.replace(/"/g, '')
  const query = [scope, tab === 'map' && 'gps_lat IS NOT EMPTY',
    q && `(name CONTAINS "${q}" OR camera CONTAINS "${q}")`].filter(Boolean).join(' AND ')
  const photos: Photo[] = []
  let offset = list.offset
  let fallback = list.fallback
  try {
    do {
      const params: Query = {
        query: fallback ? scope : query, sort: fallback ? 'modified' : 'field:taken_at',
        descending: true, offset, limit: tab === 'timeline' ? pageSize : tab === 'people' ? 500 : Math.min(1000, cap - offset),
      }
      let page
      try {
        page = await curio.item.query(params)
      } catch (error) {
        if (stale() || offset || tab === 'map') throw error
        fallback = true
        page = await curio.item.query({ ...params, query: scope, sort: 'modified' })
      }
      if (stale()) return
      list.total = page.total
      if (!page.items.length) break
      offset += page.items.length
      for (let i = 0; i < page.items.length; i += 250) {
        const chunk = page.items.slice(i, i + 250)
        try {
          photos.push(...await curio.item.getMany({ ids: chunk.map(it => it.id) }))
        } catch (e) {
          list.warning = '部分照片缺少字段，' + message(e, 'metadata.read')
          photos.push(...chunk.map(item => ({ ...item, fields: {} })))
        }
        if (stale()) return
      }
      if (tab !== 'timeline' && tab !== 'people') list.offset = offset
    } while (tab !== 'timeline' && tab !== 'people' && offset < Math.min(cap, list.total))

    list.fallback = fallback
    list.offset = offset
    list.more = (tab === 'timeline' || tab === 'people') && photos.length > 0 && offset < list.total
    list.photos = tab === 'map' ? photos.filter(hasGps) : list.photos.concat(photos)
    list.ready = true
  } catch (e) {
    if (tab !== 'timeline' && tab !== 'people') list.offset = 0
    list.error = message(e, 'metadata.read') +
      (tab === 'map' ? '。请在设置 › 字段中确认 gps_lat、taken_at 索引已启用并扫描。' : '')
  } finally {
    list.loading = false
  }
}
