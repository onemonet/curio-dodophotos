import { t } from '../../lib/i18n.ts'
import {
  DEFAULT_FACE_MODEL,
  DEFAULT_FACE_MODEL_DOWNLOAD_SOURCE,
  FACE_MODEL_ASSETS as FACE_MODEL_DEFINITIONS,
  FACE_MODEL_DOWNLOAD_SOURCES,
  FACE_MODEL_DOWNLOAD_SOURCE_IDS,
  FACE_MODEL_IDS,
  type FaceModelDownloadSource,
  type FaceModelFile,
  type FaceModelId,
} from './modelCatalog.ts'

export { DEFAULT_FACE_MODEL, DEFAULT_FACE_MODEL_DOWNLOAD_SOURCE, FACE_MODEL_ASSETS, FACE_MODEL_DOWNLOAD_SOURCES,
  FACE_MODEL_DOWNLOAD_SOURCE_IDS, FACE_MODEL_IDS, type FaceModelDownloadSource, type FaceModelFile, type FaceModelId } from './modelCatalog.ts'

export type FaceModelDownloadProgress = {
  file: number
  files: number
  name: FaceModelFile
  loaded: number
  total: number
}

const DB_NAME = 'dodophotos-face-models-v1'
const STORE_NAME = 'onnx'
const dbPromises = new WeakMap<IDBFactory, Promise<IDBDatabase>>()
const activeDownloads = new Map<FaceModelId, { source: FaceModelDownloadSource, promise: Promise<void>, signal?: AbortSignal }>()

function definition(model: FaceModelId, part: FaceModelFile) {
  return FACE_MODEL_DEFINITIONS[model][part]
}

export function faceModelTotalSize(model: FaceModelId) {
  const assets = FACE_MODEL_DEFINITIONS[model]
  return assets.detection.size + assets.recognition.size
}

export function faceModelFileUrl(source: FaceModelDownloadSource, model: Exclude<FaceModelId, 'builtin'>, part: FaceModelFile) {
  return FACE_MODEL_DOWNLOAD_SOURCES[source] + FACE_MODEL_DEFINITIONS[model][part].path
}

function database(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') return Promise.reject(new Error(t('assets.noCache')))
  const factory = indexedDB
  const existing = dbPromises.get(factory)
  if (existing) return existing
  let pending!: Promise<IDBDatabase>
  pending = Promise.resolve().then(() => new Promise<IDBDatabase>((resolve, reject) => {
    const request = factory.open(DB_NAME, 1)
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE_NAME)) request.result.createObjectStore(STORE_NAME)
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error(t('assets.openFailed')))
    request.onblocked = () => reject(new Error(t('assets.cacheBusy')))
  })).catch(error => {
    if (dbPromises.get(factory) === pending) dbPromises.delete(factory)
    throw error
  })
  dbPromises.set(factory, pending)
  return pending
}

function assetKey(model: Exclude<FaceModelId, 'builtin'>, part: FaceModelFile) {
  return model + ':' + part
}

function cachedAsset(model: Exclude<FaceModelId, 'builtin'>, part: FaceModelFile, mode: IDBTransactionMode) {
  return database().then(db => new Promise<ArrayBuffer | null>((resolve, reject) => {
    const request = db.transaction(STORE_NAME, mode).objectStore(STORE_NAME).get(assetKey(model, part))
    request.onsuccess = () => resolve(request.result instanceof ArrayBuffer ? request.result : null)
    request.onerror = () => reject(request.error ?? new Error(t('assets.readFailed')))
  }))
}

async function removeCachedFaceModel(model: Exclude<FaceModelId, 'builtin'>, part: FaceModelFile) {
  const db = await database()
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite')
    tx.objectStore(STORE_NAME).delete(assetKey(model, part))
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error ?? new Error(t('assets.deleteFailed')))
    tx.onabort = () => reject(tx.error ?? new Error(t('assets.deleteFailed')))
  })
}

async function saveCachedFaceModel(model: Exclude<FaceModelId, 'builtin'>, part: FaceModelFile, bytes: ArrayBuffer) {
  const db = await database()
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite')
    tx.objectStore(STORE_NAME).put(bytes, assetKey(model, part))
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error ?? new Error(t('assets.saveFailed')))
    tx.onabort = () => reject(tx.error ?? new Error(t('assets.saveFailed')))
  })
}

async function sha256(bytes: ArrayBuffer | Uint8Array) {
  if (typeof crypto === 'undefined' || !crypto.subtle) throw new Error(t('assets.noCrypto'))
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  const copy = new Uint8Array(view.byteLength)
  copy.set(view)
  const digest = await crypto.subtle.digest('SHA-256', copy.buffer)
  return Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, '0')).join('')
}

function abort(signal: AbortSignal) {
  if (signal.aborted) throw signal.reason instanceof Error ? signal.reason : new DOMException(t('assets.cancelled'), 'AbortError')
}

async function readResponse(response: Response, expectedSize: number, signal: AbortSignal, onBytes?: (loaded: number) => void) {
  const contentLength = Number(response.headers.get('content-length'))
  if (Number.isFinite(contentLength) && contentLength > 0 && contentLength !== expectedSize)
    throw new Error(t('assets.sizeDeclared', { actual: contentLength, expected: expectedSize }))

  if (!response.body) {
    const bytes = new Uint8Array(await response.arrayBuffer())
    abort(signal)
    if (bytes.byteLength !== expectedSize)
      throw new Error(t('assets.sizeReceived', { actual: bytes.byteLength, expected: expectedSize }))
    onBytes?.(bytes.byteLength)
    return bytes
  }

  const bytes = new Uint8Array(expectedSize)
  const reader = response.body.getReader()
  let loaded = 0
  try {
    while (true) {
      abort(signal)
      const { done, value } = await reader.read()
      if (done) break
      if (loaded + value.byteLength > expectedSize)
        throw new Error(t('assets.sizeTooLarge', { expected: expectedSize }))
      bytes.set(value, loaded)
      loaded += value.byteLength
      onBytes?.(loaded)
    }
  } catch (error) {
    await reader.cancel(error).catch(() => {})
    throw error
  } finally {
    reader.releaseLock()
  }
  abort(signal)
  if (loaded !== expectedSize)
    throw new Error(t('assets.sizeReceived', { actual: loaded, expected: expectedSize }))
  return bytes
}

async function fetchVerified(url: string, part: FaceModelFile, model: FaceModelId, signal: AbortSignal, onProgress?: (loaded: number) => void) {
  abort(signal)
  const asset = definition(model, part)
  const response = await fetch(url, { signal, cache: 'force-cache', credentials: 'omit' })
  if (!response.ok) throw new Error(t('assets.downloadHttp', { status: response.status }))
  const bytes = await readResponse(response, asset.size, signal, onProgress)
  if (await sha256(bytes) !== asset.sha256)
    throw new Error(t('assets.hashFailed', { model, part }))
  abort(signal)
  return bytes
}

export async function isFaceModelDownloaded(model: FaceModelId): Promise<boolean> {
  if (model === 'builtin') return true
  try {
    for (const part of ['detection', 'recognition'] as const) {
      const cached = await cachedAsset(model, part, 'readonly')
      if (!cached) return false
      const asset = definition(model, part)
      if (cached.byteLength !== asset.size || await sha256(cached) !== asset.sha256) {
        await removeCachedFaceModel(model, part)
        return false
      }
    }
    return true
  } catch {
    return false
  }
}

export async function listDownloadedFaceModels(): Promise<FaceModelId[]> {
  const installed: FaceModelId[] = ['builtin']
  for (const model of FACE_MODEL_IDS) {
    if (model !== 'builtin' && await isFaceModelDownloaded(model)) installed.push(model)
  }
  return installed
}

export async function loadFaceModel(model: FaceModelId, part: FaceModelFile, signal: AbortSignal): Promise<Uint8Array> {
  abort(signal)
  if (model === 'builtin') {
    const asset = definition(model, part)
    const url = typeof document === 'undefined'
      ? new URL('../../../' + asset.path, import.meta.url)
      : new URL('./' + asset.path, document.baseURI)
    return fetchVerified(url.href, part, model, signal)
  }

  const cached = await cachedAsset(model, part, 'readonly')
  abort(signal)
  if (!cached) throw new Error(t('assets.notDownloaded', { model }))
  const asset = definition(model, part)
  if (cached.byteLength !== asset.size || await sha256(cached) !== asset.sha256) {
    await removeCachedFaceModel(model, part)
    throw new Error(t('assets.corrupt', { model, part }))
  }
  abort(signal)
  return new Uint8Array(cached)
}

async function download(model: Exclude<FaceModelId, 'builtin'>, source: FaceModelDownloadSource, onProgress: (progress: FaceModelDownloadProgress) => void, signal: AbortSignal) {
  const parts: FaceModelFile[] = ['detection', 'recognition']
  for (let index = 0; index < parts.length; index++) {
    abort(signal)
    const part = parts[index]
    const asset = definition(model, part)
    const existing = await cachedAsset(model, part, 'readonly')
    abort(signal)
    if (existing) {
      if (existing.byteLength === asset.size && await sha256(existing) === asset.sha256) {
        onProgress({ file: index + 1, files: parts.length, name: part, loaded: asset.size, total: asset.size })
        continue
      }
      await removeCachedFaceModel(model, part)
      abort(signal)
    }

    const bytes = await fetchVerified(
      faceModelFileUrl(source, model, part),
      part,
      model,
      signal,
      loaded => onProgress({ file: index + 1, files: parts.length, name: part, loaded, total: asset.size }),
    )
    abort(signal)
    await saveCachedFaceModel(model, part, bytes.buffer as ArrayBuffer)
    onProgress({ file: index + 1, files: parts.length, name: part, loaded: asset.size, total: asset.size })
  }
}

export function downloadFaceModel(model: FaceModelId, source: FaceModelDownloadSource, onProgress: (progress: FaceModelDownloadProgress) => void, signal = new AbortController().signal): Promise<void> {
  if (model === 'builtin') return Promise.reject(new Error(t('assets.builtinNoDownload')))
  const existing = activeDownloads.get(model)
  if (existing && !existing.signal?.aborted) {
    if (existing.source !== source) return Promise.reject(new Error(t('assets.otherSource')))
    return existing.promise
  }
  if (existing) activeDownloads.delete(model)
  let promise: Promise<void>
  promise = download(model, source, onProgress, signal).finally(() => {
    if (activeDownloads.get(model)?.promise === promise) activeDownloads.delete(model)
  })
  activeDownloads.set(model, { source, promise, signal })
  return promise
}
