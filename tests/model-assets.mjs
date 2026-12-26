import { test, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import {
  DEFAULT_FACE_MODEL_DOWNLOAD_SOURCE,
  FACE_MODEL_ASSETS,
  FACE_MODEL_DOWNLOAD_SOURCE_IDS,
  FACE_MODEL_IDS,
  FACE_MODEL_DOWNLOAD_SOURCES,
  downloadFaceModel,
  faceModelFileUrl,
  isFaceModelDownloaded,
  listDownloadedFaceModels,
  loadFaceModel,
} from '../src/features/faces/modelAssets.ts'

const originalFetch = globalThis.fetch
const originalIndexedDB = globalThis.indexedDB
const originalCrypto = globalThis.crypto

afterEach(() => {
  globalThis.fetch = originalFetch
  if (originalIndexedDB === undefined) delete globalThis.indexedDB
  else globalThis.indexedDB = originalIndexedDB
  Object.defineProperty(globalThis, 'crypto', { configurable: true, value: originalCrypto })
})

test('publishes the built-in default, all reference models and selectable sources', () => {
  assert.deepEqual(FACE_MODEL_IDS, ['builtin', 'antelopev2', 'buffalo_l', 'buffalo_m', 'buffalo_s'])
  assert.deepEqual(FACE_MODEL_DOWNLOAD_SOURCE_IDS, ['huggingface', 'hfMirror'])
  assert.equal(DEFAULT_FACE_MODEL_DOWNLOAD_SOURCE, 'huggingface')
  assert.deepEqual(FACE_MODEL_DOWNLOAD_SOURCES, { huggingface: 'https://huggingface.co', hfMirror: 'https://hf-mirror.com' })
  assert.equal(FACE_MODEL_ASSETS.buffalo_s.detection.size, 2_524_817)
  assert.equal(FACE_MODEL_ASSETS.buffalo_s.recognition.size, 13_616_099)
  assert.equal(FACE_MODEL_ASSETS.buffalo_m.recognition.size, 174_383_860)
  assert.equal(FACE_MODEL_ASSETS.buffalo_l.recognition.size, 174_383_860)
  assert.equal(FACE_MODEL_ASSETS.antelopev2.recognition.size, 260_665_334)
  assert.equal(new URL(faceModelFileUrl('huggingface', 'buffalo_s', 'detection')).hostname, 'huggingface.co')
  assert.equal(new URL(faceModelFileUrl('hfMirror', 'buffalo_s', 'detection')).hostname, 'hf-mirror.com')
})

test('imports without browser globals and reads the verified bundled YuNet and SFace bytes', async () => {
  const expected = [
    ['detection', 'face-runtime/yunet.onnx', '8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4'],
    ['recognition', 'face-runtime/sface.onnx', '2b0e941e6f16cc048c20aee0c8e31f569118f65d702914540f7bfdc14048d78a'],
  ]
  const local = new Map(await Promise.all(expected.map(async ([part, path, hash]) => [
    part, { bytes: await readFile(fileURLToPath(new URL('../' + path, import.meta.url))), hash },
  ])))
  const requested = []
  globalThis.fetch = async url => {
    requested.push(String(url))
    const part = String(url).endsWith('/yunet.onnx') ? 'detection' : 'recognition'
    return new Response(local.get(part).bytes)
  }

  for (const [part, , hash] of expected) {
    const bytes = await loadFaceModel('builtin', part, new AbortController().signal)
    assert(bytes instanceof Uint8Array)
    assert.equal(bytes.byteLength, local.get(part).bytes.byteLength)
    assert.equal(await globalThis.crypto.subtle.digest('SHA-256', bytes).then(value => Buffer.from(value).toString('hex')), hash)
  }
  assert.equal(requested.length, 2)
  assert(requested.every(url => url.includes('/face-runtime/')))
  assert.equal(requested.some(url => url.startsWith('https://')), false)
})

test('keeps downloads explicit and reports an uncached model without contacting a source', async () => {
  delete globalThis.indexedDB
  let requests = 0
  globalThis.fetch = async () => { requests++; throw Error('unexpected network request') }
  await assert.rejects(loadFaceModel('buffalo_s', 'detection', new AbortController().signal), /cache|缓存|download|下载/i)
  assert.equal(requests, 0)
  assert.equal(await isFaceModelDownloaded('builtin'), true)
  assert.equal(await isFaceModelDownloaded('buffalo_s'), false)
})

function memoryIndexedDB() {
  const data = new Map()
  const database = {
    transaction() {
      const tx = { oncomplete: null, onerror: null, onabort: null }
      tx.objectStore = () => ({
        get(key) {
          const request = { result: undefined, onsuccess: null, onerror: null }
          queueMicrotask(() => { request.result = data.get(key); request.onsuccess?.() })
          return request
        },
        getAllKeys() {
          const request = { result: undefined, onsuccess: null, onerror: null }
          queueMicrotask(() => { request.result = [...data.keys()]; request.onsuccess?.() })
          return request
        },
        put(value, key) { data.set(key, value); queueMicrotask(() => tx.oncomplete?.()) },
        delete(key) { data.delete(key); queueMicrotask(() => tx.oncomplete?.()) },
      })
      return tx
    },
  }
  return { data, indexedDB: { open() {
    const request = { result: database, onsuccess: null, onerror: null, onblocked: null, onupgradeneeded: null }
    queueMicrotask(() => request.onsuccess?.())
    return request
  } } }
}

test('downloads only on request, verifies both file sizes before caching, and reports byte progress', async () => {
  const memory = memoryIndexedDB()
  globalThis.indexedDB = memory.indexedDB
  assert.equal(await isFaceModelDownloaded('buffalo_s'), false)
  const model = FACE_MODEL_ASSETS.buffalo_s
  const detection = new Uint8Array(model.detection.size)
  const recognition = new Uint8Array(model.recognition.size)
  const payloads = new Map([['detection', detection], ['recognition', recognition]])
  const hashes = new Map([['detection', model.detection.sha256], ['recognition', model.recognition.sha256]])
  Object.defineProperty(globalThis, 'crypto', { configurable: true, value: {
    ...originalCrypto,
    subtle: { digest: async (_algorithm, bytes) => {
      const part = bytes.byteLength === detection.byteLength ? 'detection' : 'recognition'
      return Uint8Array.from(hashes.get(part).match(/../g), byte => Number.parseInt(byte, 16)).buffer
    } },
  } })
  const requests = []
  globalThis.fetch = async (url, { signal }) => {
    assert.equal(signal.aborted, false)
    const part = String(url).includes('/detection/') ? 'detection' : 'recognition'
    requests.push(String(url))
    return new Response(payloads.get(part), { headers: { 'content-length': String(payloads.get(part).byteLength) } })
  }
  const progress = []
  assert.deepEqual(await listDownloadedFaceModels(), ['builtin'])
  await downloadFaceModel('buffalo_s', 'huggingface', value => progress.push(value), new AbortController().signal)
  assert.equal(requests.length, 2)
  assert(requests.every(url => url.startsWith('https://huggingface.co/')))
  assert.equal(progress.at(-1).loaded, model.recognition.size)
  assert.equal(progress.at(-1).total, model.recognition.size)
  assert.deepEqual(await listDownloadedFaceModels(), ['builtin', 'buffalo_s'])
  assert.deepEqual(await loadFaceModel('buffalo_s', 'detection', new AbortController().signal), detection)
  assert.deepEqual(await loadFaceModel('buffalo_s', 'recognition', new AbortController().signal), recognition)
  assert.equal(requests.length, 2)
})

test('rejects an incorrect model size and leaves it out of the cache', async () => {
  const memory = memoryIndexedDB()
  memory.data.clear()
  globalThis.indexedDB = memory.indexedDB
  globalThis.fetch = async () => new Response(new Uint8Array([1, 2, 3]))
  await assert.rejects(downloadFaceModel('buffalo_s', 'huggingface', () => {}, new AbortController().signal), /size|length|大小|长度|校验/i)
  assert.deepEqual(await listDownloadedFaceModels(), ['builtin'])
})

test('aborts a requested download and permits a later retry', async () => {
  globalThis.indexedDB = memoryIndexedDB().indexedDB
  const controller = new AbortController()
  globalThis.fetch = async (_url, { signal }) => new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true })
  })
  const pending = downloadFaceModel('buffalo_s', 'huggingface', () => {}, controller.signal)
  controller.abort()
  await assert.rejects(pending, /abort|cancel|取消/i)
  globalThis.fetch = async () => new Response(new Uint8Array([1, 2, 3]))
  await assert.rejects(downloadFaceModel('buffalo_s', 'huggingface', () => {}, new AbortController().signal), /size|length|大小|长度|校验/i)
})
