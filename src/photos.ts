import { shallowReactive } from 'vue'
import { curio, message, type Photo, type Query } from './curio.ts'
import type { TabName } from './lib/settings.ts'
import { hasGps } from './lib/logic.ts'
import { LIMITS } from './lib/config.ts'
import { t } from './lib/i18n.ts'

export function photoList() {
  return shallowReactive({
    photos: [] as Photo[], total: 0, offset: 0, loading: false, ready: false,
    fallback: false, error: '', warning: '', more: false,
  })
}

export const indexHint = () => t('photos.indexHint')
export const gpsHint = () => t('photos.gpsHint')
const cap = LIMITS.sampleCap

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
        descending: true, offset, limit: tab === 'timeline' ? pageSize : tab === 'people' ? LIMITS.peoplePage : Math.min(LIMITS.queryPage, cap - offset),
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
      for (let i = 0; i < page.items.length; i += LIMITS.getManyChunk) {
        const chunk = page.items.slice(i, i + LIMITS.getManyChunk)
        try {
          photos.push(...await curio.item.getMany({ ids: chunk.map(it => it.id) }))
        } catch (e) {
          list.warning = t('photos.partialFields', { error: message(e, 'metadata.read') })
          photos.push(...chunk.map(item => ({ ...item, fields: {} })))
        }
        if (stale()) return
      }
      list.offset = offset
      if (tab === 'people') {
        // Append each batch and yield so scanning/UI stay responsive.
        list.photos = list.photos.concat(photos.splice(0))
        list.more = offset < list.total
        await new Promise(resolve => setTimeout(resolve, 0))
        if (stale()) return
      }
    } while (tab !== 'timeline' && offset < (tab === 'people' ? list.total : Math.min(cap, list.total)))

    list.fallback = fallback
    list.offset = offset
    list.more = tab === 'timeline' && photos.length > 0 && offset < list.total
    if (tab !== 'people') list.photos = tab === 'map' ? photos.filter(hasGps) : list.photos.concat(photos)
    list.ready = true
  } catch (e) {
    if (tab !== 'timeline' && tab !== 'people') list.offset = 0
    list.error = message(e, 'metadata.read') +
      (tab === 'map' ? t('photos.mapIndexHint') : '')
  } finally {
    list.loading = false
  }
}
