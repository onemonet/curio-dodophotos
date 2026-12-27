import { t } from '../../lib/i18n.ts'
import { wgs84ToGcj02 } from '../../lib/gcj02.ts'

const SEARCH_URL = 'https://restapi.amap.com/v3/assistant/inputtips'
const REVERSE_URL = 'https://restapi.amap.com/v3/geocode/regeo'
const TIMEOUT_MS = 8_000
const CACHE_LIMIT = 200
const REQUEST_INTERVAL_MS = 120

type AmapTip = { id?: unknown; name?: unknown; district?: unknown; address?: unknown; location?: unknown }
type Fetcher = (input: URL, init?: RequestInit) => Promise<Response>
type RequestOptions = { fetcher?: Fetcher; signal?: AbortSignal }
export type PlaceSearchResult = { id: string; name: string; district: string; address: string; lat: number; lon: number }

function text(value: unknown, limit = 240): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value).trim().slice(0, limit) : ''
}

function validCoordinates(lat: number, lon: number): boolean {
  return Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180
}

function aborted(): DOMException {
  return new DOMException('The operation was aborted', 'AbortError')
}

function buildUrl(endpoint: string, params: Record<string, string>): URL {
  const url = new URL(endpoint)
  for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value)
  return url
}

async function fetchJson(url: URL, fetcher: Fetcher, signal?: AbortSignal): Promise<unknown> {
  const controller = new AbortController()
  const abort = () => controller.abort()
  signal?.addEventListener('abort', abort, { once: true })
  if (signal?.aborted) controller.abort()
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)
  try {
    const response = await fetcher(url, { signal: controller.signal })
    if (!response.ok) throw new Error()
    return await response.json()
  } catch {
    if (signal?.aborted) throw aborted()
    throw new Error('AMap request failed')
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', abort)
  }
}

function parseWgsLocation(value: unknown): { lat: number; lon: number } | null {
  const [gcjLon, gcjLat] = text(value, 80).split(',').map(Number)
  if (!validCoordinates(gcjLat, gcjLon)) return null

  // AMap tips are GCJ-02. Iteratively invert the existing WGS84 → GCJ-02 transform.
  let lat = gcjLat
  let lon = gcjLon
  for (let i = 0; i < 6; i++) {
    const [convertedLat, convertedLon] = wgs84ToGcj02(lat, lon)
    lat += gcjLat - convertedLat
    lon += gcjLon - convertedLon
  }
  return validCoordinates(lat, lon) ? { lat, lon } : null
}

function normalizeTips(value: unknown): PlaceSearchResult[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((raw, index) => {
    if (!raw || typeof raw !== 'object') return []
    const tip = raw as AmapTip
    const location = parseWgsLocation(tip.location)
    const name = text(tip.name)
    if (!location || !name) return []
    const id = text(tip.id, 120) || `${index}-${name}`
    return [{ id, name, district: text(tip.district), address: text(tip.address), ...location }]
  }).slice(0, 8)
}

export async function searchPlaces(keyword: string, apiKey: string, options: RequestOptions = {}): Promise<PlaceSearchResult[]> {
  const query = keyword.trim()
  const key = apiKey.trim()
  if (!query || !key) return []
  if (options.signal?.aborted) throw aborted()
  const url = buildUrl(SEARCH_URL, { key, keywords: query, datatype: 'all', output: 'json' })
  try {
    const data = await fetchJson(url, options.fetcher ?? fetch, options.signal) as { status?: unknown; tips?: unknown }
    if (options.signal?.aborted) throw aborted()
    if (String(data?.status) !== '1') throw new Error()
    return normalizeTips(data.tips)
  } catch {
    if (options.signal?.aborted) throw aborted()
    throw new Error(t('place.searchFailed'))
  }
}

type ReverseResponse = {
  status?: unknown
  regeocode?: {
    formatted_address?: unknown
    addressComponent?: {
      province?: unknown; city?: unknown; district?: unknown; township?: unknown
      streetNumber?: { street?: unknown; number?: unknown }
    }
  }
}

type PendingReverse = { controller: AbortController; promise: Promise<string>; consumers: Set<symbol> }
const reverseCache = new Map<string, string>()
const reversePending = new Map<string, PendingReverse>()
let nextRequestAt = 0
let requestQueue: Promise<void> = Promise.resolve()

function waitForRateSlot(signal: AbortSignal): Promise<void> {
  const slot = requestQueue.then(async () => {
    if (signal.aborted) throw aborted()
    const wait = Math.max(0, nextRequestAt - Date.now())
    if (wait) await new Promise<void>((resolve, reject) => {
      let settled = false
      const finish = (error?: DOMException) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        signal.removeEventListener('abort', onAbort)
        if (error) reject(error)
        else resolve()
      }
      const onAbort = () => finish(aborted())
      const timer = setTimeout(() => finish(), wait)
      signal.addEventListener('abort', onAbort, { once: true })
      if (signal.aborted) onAbort()
    })
    if (signal.aborted) throw aborted()
    nextRequestAt = Date.now() + REQUEST_INTERVAL_MS
  })
  requestQueue = slot.catch(() => undefined)
  return slot
}

function formatReverseResult(data: ReverseResponse): string {
  const regeo = data?.regeocode
  const formatted = text(regeo?.formatted_address)
  if (formatted) return formatted
  const component = regeo?.addressComponent
  if (!component) return ''
  const city = Array.isArray(component.city) ? component.city.map(value => text(value)).join('') : text(component.city)
  const parts = [component.province, city, component.district, component.township,
    component.streetNumber?.street, component.streetNumber?.number].map(value => text(value)).filter(Boolean)
  const unique: string[] = []
  for (const part of parts) if (!unique.join('').includes(part)) unique.push(part)
  return unique.join('')
}

function evictCacheIfNeeded(): void {
  while (reverseCache.size >= CACHE_LIMIT) reverseCache.delete(reverseCache.keys().next().value!)
}

function requestReverse(lat: number, lon: number, key: string, options: RequestOptions): Promise<string> {
  const cacheKey = `${lat.toFixed(5)},${lon.toFixed(5)}`
  const cached = reverseCache.get(cacheKey)
  if (cached) return Promise.resolve(cached)
  let pending = reversePending.get(cacheKey)
  if (!pending || pending.controller.signal.aborted) {
    const controller = new AbortController()
    const url = buildUrl(REVERSE_URL, {
      key, location: (() => { const [gcjLat, gcjLon] = wgs84ToGcj02(lat, lon); return `${gcjLon},${gcjLat}` })(),
      extensions: 'all', radius: '1000', output: 'json',
    })
    const entry: PendingReverse = { controller, consumers: new Set(), promise: Promise.resolve('') }
    entry.promise = (async () => {
      await waitForRateSlot(controller.signal)
      const data = await fetchJson(url, options.fetcher ?? fetch, controller.signal) as ReverseResponse
      if (controller.signal.aborted) throw aborted()
      if (String(data?.status) !== '1') throw new Error()
      const name = formatReverseResult(data)
      if (name) {
        evictCacheIfNeeded()
        reverseCache.set(cacheKey, name)
      }
      return name
    })().catch(error => {
      if (controller.signal.aborted) throw aborted()
      throw new Error(t('place.geocodeFailed'))
    }).finally(() => {
      if (reversePending.get(cacheKey) === entry) reversePending.delete(cacheKey)
    })
    pending = entry
    reversePending.set(cacheKey, entry)
  }

  const entry = pending
  const consumer = Symbol('reverse-geocode-consumer')
  entry.consumers.add(consumer)
  return new Promise((resolve, reject) => {
    let settled = false
    const release = () => {
      if (settled) return
      settled = true
      options.signal?.removeEventListener('abort', onAbort)
      entry.consumers.delete(consumer)
      if (!entry.consumers.size && reversePending.get(cacheKey) === entry) {
        reversePending.delete(cacheKey)
        entry.controller.abort()
      }
    }
    const onAbort = () => { release(); reject(aborted()) }
    options.signal?.addEventListener('abort', onAbort, { once: true })
    if (options.signal?.aborted) { onAbort(); return }
    entry.promise.then(value => {
      if (settled) return
      release()
      resolve(value)
    }, error => {
      if (settled) return
      release()
      reject(error)
    })
  })
}

export function reverseGeocode(lat: number, lon: number, apiKey: string, options: RequestOptions = {}): Promise<string> {
  const key = apiKey.trim()
  if (!validCoordinates(lat, lon) || !key) return Promise.resolve('')
  if (options.signal?.aborted) return Promise.reject(aborted())
  return requestReverse(lat, lon, key, options)
}

export type PlaceInfo = { label: string, city: string, province: string, country: string }
const placeCache = new Map<string, PlaceInfo>()

// City-level reverse geocode for Explore place grouping (Pixcall parity):
// label = city, falling back to district -> province -> country. Municipalities
// return an empty city, so province stands in.
export async function reversePlace(lat: number, lon: number, apiKey: string,
  options: RequestOptions = {}): Promise<PlaceInfo | null> {
  const key = apiKey.trim()
  if (!validCoordinates(lat, lon) || !key) return null
  const cacheKey = `${lat.toFixed(3)},${lon.toFixed(3)}`
  const cached = placeCache.get(cacheKey)
  if (cached) return cached
  const [gcjLat, gcjLon] = wgs84ToGcj02(lat, lon)
  const url = buildUrl(REVERSE_URL, {
    key, location: `${gcjLon},${gcjLat}`, extensions: 'all', radius: '1000', output: 'json',
  })
  const data = await fetchJson(url, options.fetcher ?? fetch, options.signal) as ReverseResponse & {
    regeocode?: { addressComponent?: { country?: unknown } }
  }
  if (String((data as { status?: unknown })?.status) !== '1') return null
  const c = data?.regeocode?.addressComponent
  if (!c) return null
  const cityRaw = Array.isArray(c.city) ? c.city.map(v => text(v)).join('') : text(c.city)
  const province = text(c.province), district = text(c.district), country = text(c.country)
  const city = cityRaw || province
  const label = city || district || province || country
  if (!label) return null
  const info = { label, city, province, country }
  if (placeCache.size >= CACHE_LIMIT) placeCache.delete(placeCache.keys().next().value!)
  placeCache.set(cacheKey, info)
  return info
}
