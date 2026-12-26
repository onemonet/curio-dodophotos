import { test } from 'node:test'
import assert from 'node:assert/strict'
import { reverseGeocode, searchPlaces } from '../src/features/places/amap.ts'

const json = value => ({ ok: true, json: async () => value })

test('searchPlaces submits trimmed text and returns only valid WGS84 tips', async () => {
  let requestedUrl
  const results = await searchPlaces(' 上海外滩 ', 'test-key', {
    fetcher: async url => { requestedUrl = String(url); return json({
      status: '1',
      tips: [
        { id: 12, name: '外滩', district: '黄浦区', address: '中山东一路', location: '121.478223,31.228458', extra: 'ignored' },
        { name: '无坐标地点', location: '' },
      ],
    }) },
  })

  const url = new URL(requestedUrl)
  assert.equal(url.origin + url.pathname, 'https://restapi.amap.com/v3/assistant/inputtips')
  assert.equal(url.searchParams.get('keywords'), '上海外滩')
  assert.equal(url.searchParams.get('key'), 'test-key')
  assert.deepEqual(results.map(({ id, name, district, address }) => ({ id, name, district, address })), [{
    id: '12', name: '外滩', district: '黄浦区', address: '中山东一路',
  }])
  assert.equal(results.length, 1)
  assert(Math.abs(results[0].lat - 31.2304) < 0.00002)
  assert(Math.abs(results[0].lon - 121.4737) < 0.00002)
})

test('searchPlaces skips invalid submissions and reports a successful empty result', async () => {
  let requests = 0
  const fetcher = async () => { requests++; return json({ status: '1', tips: [] }) }
  assert.deepEqual(await searchPlaces(' ', 'test-key', { fetcher }), [])
  assert.deepEqual(await searchPlaces('上海', ' ', { fetcher }), [])
  assert.equal(requests, 0)
  assert.deepEqual(await searchPlaces('火星街道', 'test-key', { fetcher }), [])
  assert.equal(requests, 1)
})

test('searchPlaces reports safe errors for AMap failures', async () => {
  const secret = 'private-search-key'
  await assert.rejects(
    searchPlaces('上海', secret, { fetcher: async () => json({ status: '0', info: secret }) }),
    error => !error.message.includes(secret) && error.message.includes('地点搜索失败'),
  )
})

test('reverseGeocode sends GCJ-02 and returns the formatted place name', async () => {
  let requestedUrl
  const name = await reverseGeocode(31.2304, 121.4737, 'reverse-key', {
    fetcher: async url => { requestedUrl = String(url); return json({
      status: '1', regeocode: { formatted_address: '上海市黄浦区中山东一路' },
    }) },
  })

  const url = new URL(requestedUrl)
  assert.equal(url.origin + url.pathname, 'https://restapi.amap.com/v3/geocode/regeo')
  assert.equal(url.searchParams.get('key'), 'reverse-key')
  const [lon, lat] = url.searchParams.get('location').split(',').map(Number)
  assert(Math.abs(lat - 31.228458) < 0.00001)
  assert(Math.abs(lon - 121.478223) < 0.00001)
  assert.equal(name, '上海市黄浦区中山东一路')
})

test('reverseGeocode deduplicates concurrent requests and caches successful names', async () => {
  let requests = 0
  let release
  const fetcher = async () => {
    requests++
    await new Promise(resolve => { release = resolve })
    return json({ status: '1', regeocode: { formatted_address: '测试地点' } })
  }
  const first = reverseGeocode(48.12345, 2.12345, 'cache-key', { fetcher })
  const second = reverseGeocode(48.12345, 2.12345, 'cache-key', { fetcher })
  await new Promise(resolve => setTimeout(resolve, 180))
  assert.equal(requests, 1)
  release()
  assert.deepEqual(await Promise.all([first, second]), ['测试地点', '测试地点'])
  assert.equal(await reverseGeocode(48.12345, 2.12345, 'cache-key', { fetcher }), '测试地点')
  assert.equal(requests, 1)
})

test('reverseGeocode cancels an abandoned lookup and allows a fresh retry', async () => {
  let requests = 0
  const fetcher = async (_url, { signal }) => {
    requests++
    if (requests > 1) return json({ status: '1', regeocode: { formatted_address: '重新查询成功' } })
    return new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), { once: true })
    })
  }
  const controller = new AbortController()
  const stale = reverseGeocode(49.12345, 3.12345, 'cancel-key', { fetcher, signal: controller.signal })
  await new Promise(resolve => setTimeout(resolve, 180))
  assert.equal(requests, 1)
  controller.abort()
  await assert.rejects(stale, { name: 'AbortError' })
  assert.equal(await reverseGeocode(49.12345, 3.12345, 'cancel-key', { fetcher }), '重新查询成功')
  assert.equal(requests, 2)
})

test('reverseGeocode hides transport details that may contain the API key', async () => {
  const secret = 'private-amap-key'
  await assert.rejects(
    reverseGeocode(50.12345, 4.12345, secret, { fetcher: async () => { throw new Error(secret) } }),
    error => !error.message.includes(secret),
  )
})
