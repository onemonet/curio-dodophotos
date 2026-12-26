import { t } from '../../lib/i18n.ts'
import type { Photo } from '../../curio.ts'
import type { FaceModelId } from './modelAssets.ts'

export type Face = {
  cx: number, cy: number, width: number, height: number, vector: number[], person: string, name: string
}
export type Scan = {
  version: 1
  stamp: string
  faces: Face[]
  /** Per-model and per-detection-threshold results. `faces` remains the legacy SFace field. */
  modelScans?: Record<string, Face[]>
}
const MAX_SCAN_BYTES = 65536
const MAX_MODEL_SCANS = 32
const scanByteLength = (scan: Scan) => new TextEncoder().encode(JSON.stringify(scan)).length
export const stamp = (photo: Photo) => [photo.modified, photo.size, photo.width, photo.height].join('/')

export function normalizeFaceSettings(value: {
  faceMinDetection?: unknown, faceMaxDistance?: unknown, faceMinCount?: unknown,
}) {
  const number = (raw: unknown, fallback: number, min: number, max: number, integer = false) => {
    const parsed = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() ? Number(raw) : NaN
    if (!Number.isFinite(parsed)) return fallback
    const bounded = Math.max(min, Math.min(max, parsed))
    return integer ? Math.floor(bounded) : Math.round(bounded * 100) / 100
  }
  return {
    faceMinDetection: number(value.faceMinDetection, 0.7, 0, 1),
    faceMaxDistance: number(value.faceMaxDistance, 0.5, 0, 2),
    faceMinCount: typeof value.faceMinCount === 'number' && Number.isFinite(value.faceMinCount) && value.faceMinCount < 2
      ? 3 : number(value.faceMinCount, 3, 2, Number.MAX_SAFE_INTEGER, true),
  }
}

export function faceModelKey(model: FaceModelId, detectionThreshold: number) {
  const threshold = normalizeFaceSettings({ faceMinDetection: detectionThreshold }).faceMinDetection
  return `${model}_det_${threshold.toFixed(2)}`
}

function validFaces(value: unknown): value is Face[] {
  return Array.isArray(value) && value.length <= 24 && value.every(face =>
    face && typeof face.person === 'string' && face.person && typeof face.name === 'string' &&
    [face.cx, face.cy, face.width, face.height].every(n => Number.isFinite(n) && n >= 0 && n <= 1) &&
    Array.isArray(face.vector) && face.vector.length > 1 && face.vector.length <= 4096 && face.vector.every(Number.isFinite))
}

export function validScan(value: unknown): value is Scan {
  if (!value || typeof value !== 'object') return false
  const scan = value as Partial<Scan>
  if (scan.version !== 1 || typeof scan.stamp !== 'string' || !validFaces(scan.faces)) return false
  if (scan.modelScans !== undefined) {
    if (!scan.modelScans || typeof scan.modelScans !== 'object' || Array.isArray(scan.modelScans)) return false
    const entries = Object.entries(scan.modelScans)
    if (entries.length > MAX_MODEL_SCANS || !entries.every(([key, faces]) =>
      key.length > 0 && key.length <= 64 && validFaces(faces))) return false
  }
  try { return scanByteLength(scan as Scan) <= MAX_SCAN_BYTES } catch { return false }
}

/** Read an exact model+detector-threshold cache, with the v1 field as builtin fallback. */
export function scanForModel(value: Scan | undefined, model: FaceModelId, detectionThreshold: number, expectedStamp?: string) {
  if (!value || (expectedStamp !== undefined && value.stamp !== expectedStamp)) return undefined
  const key = faceModelKey(model, detectionThreshold)
  const exact = value.modelScans?.[key]
  if (exact) return exact
  if (model !== 'builtin') return undefined
  // Old indexes have only `faces`; preserve them as YuNet+SFace results until a
  // threshold-specific builtin scan is written. A changed threshold then rescans.
  const hasNewBuiltinScan = Object.keys(value.modelScans ?? {}).some(item => item.startsWith('builtin_det_'))
  if (hasNewBuiltinScan) return undefined
  if (Math.abs(normalizeFaceSettings({ faceMinDetection: detectionThreshold }).faceMinDetection - 0.8) > 0.001)
    return undefined
  return value.modelScans?.legacy ?? value.faces
}

/** Add a scan without discarding other model caches or the old builtin fields. */
export function setModelScan(
  previous: Scan | undefined, model: FaceModelId, detectionThreshold: number, expectedStamp: string, faces: Face[],
): Scan {
  const current = previous?.stamp === expectedStamp ? previous : undefined
  const modelScans: Record<string, Face[]> = { ...(current?.modelScans ?? {}) }
  const key = faceModelKey(model, detectionThreshold)
  const legacyFaces = model === 'builtin' && !Object.keys(modelScans).some(item => item.startsWith('builtin_det_'))
    ? current?.modelScans?.legacy ?? current?.faces ?? []
    : undefined
  if (legacyFaces?.length) modelScans.legacy = legacyFaces
  modelScans[key] = faces
  const scan: Scan = {
    version: 1, stamp: expectedStamp, faces: model === 'builtin' ? faces : current?.faces ?? [], modelScans,
  }
  const entries = Object.keys(modelScans)
  for (const staleKey of entries) {
    if (entries.length <= MAX_MODEL_SCANS && scanByteLength(scan) <= MAX_SCAN_BYTES) break
    if (staleKey === key || staleKey === 'legacy') continue
    delete modelScans[staleKey]
    entries.splice(entries.indexOf(staleKey), 1)
  }
  if (entries.length > MAX_MODEL_SCANS || scanByteLength(scan) > MAX_SCAN_BYTES)
    throw new Error(t('face.indexTooLarge'))
  return scan
}

export type Person = {
  id: string, name: string, photos: Photo[], cover: Face, sum: number[], norm: number, modelKey: string,
}
export function remember(people: Map<string, Person>, photo: Photo, faces: Face[], modelKey = 'builtin') {
  for (const face of faces) {
    let person = people.get(face.person)
    if (!person) {
      person = { id: face.person, name: face.name, photos: [], cover: face, sum: new Array(face.vector.length).fill(0), norm: 0, modelKey }
      people.set(face.person, person)
    }
    if (person.modelKey !== modelKey || person.sum.length !== face.vector.length) continue
    if (person.photos.at(-1)?.id === photo.id) continue
    person.photos.push(photo)
    if (face.name) person.name = face.name
    let square = 0
    for (let i = 0; i < face.vector.length; i++) {
      person.sum[i] += face.vector[i]
      square += person.sum[i] ** 2
    }
    person.norm = Math.sqrt(square)
  }
}

// Vectors from different model packs are never compared. Distance is 1 - cosine similarity.
export function match(people: Map<string, Person>, faces: Face[], maxDistance = 0.52, modelKey = 'builtin') {
  const limit = normalizeFaceSettings({ faceMaxDistance: maxDistance }).faceMaxDistance
  const used = new Set<string>()
  for (const face of faces) {
    let best: Person | undefined
    let score = -Infinity, next = -Infinity
    for (const person of people.values()) {
      if (person.modelKey !== modelKey || person.sum.length !== face.vector.length || used.has(person.id) || !person.norm) continue
      let dot = 0
      for (let i = 0; i < face.vector.length; i++) dot += face.vector[i] * person.sum[i]
      const cosine = dot / person.norm
      if (cosine > score) { next = score; score = cosine; best = person }
      else if (cosine > next) next = cosine
    }
    if (best && 1 - score <= limit && (next === -Infinity || score - next >= 0.04)) {
      face.person = best.id
      face.name = best.name
    }
    used.add(face.person)
  }
}

export function visiblePeople(people: Map<string, Person>, minCount: number) {
  const minimum = normalizeFaceSettings({ faceMinCount: minCount }).faceMinCount
  return [...people.values()].filter(person => !!person.name || person.photos.length >= minimum)
}
