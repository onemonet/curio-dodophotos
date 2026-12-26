import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  faceModelKey, match, normalizeFaceSettings, remember, scanForModel, setModelScan, validScan, visiblePeople,
} from '../src/features/faces/matching.ts'
import { decodeScrfd, suppressScrfd } from '../src/features/faces/scrfd.ts'

function face(person, vector, name = '') {
  return { cx: 0.5, cy: 0.5, width: 0.2, height: 0.2, vector, person, name }
}
function vector(size, first = 1, second = 0) {
  return [first, second, ...new Array(size - 2).fill(0)]
}
function detectorOutput(size = 32) {
  const counts = [8, 16, 32].map(stride => (size / stride) ** 2 * 2)
  return [
    ...counts.map(count => new Float32Array(count)),
    ...counts.map(count => new Float32Array(count * 4)),
    ...counts.map(count => new Float32Array(count * 10)),
  ]
}

test('face settings clamp invalid thresholds and round recognition count', () => {
  assert.deepEqual(normalizeFaceSettings({ faceMinDetection: -1, faceMaxDistance: 9, faceMinCount: 2.9 }), {
    faceMinDetection: 0, faceMaxDistance: 2, faceMinCount: 2,
  })
  assert.deepEqual(normalizeFaceSettings({ faceMinDetection: 'bad', faceMaxDistance: NaN, faceMinCount: 1 }), {
    faceMinDetection: 0.7, faceMaxDistance: 0.5, faceMinCount: 3,
  })
})

test('detection threshold is part of a model cache identity', () => {
  assert.equal(faceModelKey('buffalo_s', 0.7), 'buffalo_s_det_0.70')
  assert.notEqual(faceModelKey('buffalo_s', 0.7), faceModelKey('buffalo_s', 0.71))
  assert.notEqual(faceModelKey('buffalo_s', 0.7), faceModelKey('buffalo_m', 0.7))
})

test('legacy SFace indexes load as builtin and never as a downloaded model', () => {
  const legacyFace = face('old-person', vector(128), '已命名')
  const legacy = { version: 1, stamp: 'photo-v1', faces: [legacyFace] }
  assert.equal(validScan(legacy), true)
  assert.deepEqual(scanForModel(legacy, 'builtin', 0.8, 'photo-v1'), [legacyFace])
  assert.equal(scanForModel(legacy, 'buffalo_s', 0.7, 'photo-v1'), undefined)
  assert.equal(scanForModel(legacy, 'builtin', 0.8, 'photo-v2'), undefined)
})

test('model scan writes preserve builtin data and isolate embeddings and thresholds', () => {
  const builtin = face('builtin-person', vector(128))
  const legacy = { version: 1, stamp: 'photo-v1', faces: [builtin] }
  const buffalo = face('buffalo-person', vector(512, 0, 1))
  const stored = setModelScan(legacy, 'buffalo_s', 0.7, 'photo-v1', [buffalo])
  assert.equal(validScan(stored), true)
  assert.deepEqual(stored.faces, [builtin])
  assert.deepEqual(scanForModel(stored, 'builtin', 0.8, 'photo-v1'), [builtin])
  assert.deepEqual(scanForModel(stored, 'buffalo_s', 0.7, 'photo-v1'), [buffalo])
  assert.equal(scanForModel(stored, 'buffalo_s', 0.71, 'photo-v1'), undefined)
  assert.equal(scanForModel(stored, 'buffalo_m', 0.7, 'photo-v1'), undefined)
})

test('model scan cache stays within the byte and key limits across repeated scans', () => {
  const faceCount = 12
  const scansPerModel = 4
  const largeFaces = Array.from({ length: faceCount }, (_, index) => face(
    `person-${index}`, vector(512, 0, 1), '已命名人脸',
  ))
  const legacyFaces = [face('builtin-person', vector(128), '已有内置索引')]
  let stored = { version: 1, stamp: 'photo-v1', faces: legacyFaces }
  const models = ['buffalo_s', 'buffalo_m', 'buffalo_l', 'antelopev2']
  for (const model of models) for (let thresholdIndex = 0; thresholdIndex < scansPerModel; thresholdIndex++) {
    stored = setModelScan(stored, model, 0.7 + thresholdIndex * 0.01, 'photo-v1', largeFaces)
    assert.equal(validScan(stored), true)
    assert.ok(Object.keys(stored.modelScans).length <= 32)
    assert.ok(new TextEncoder().encode(JSON.stringify(stored)).length <= 65536)
  }
  assert.deepEqual(scanForModel(stored, 'antelopev2', 0.73, 'photo-v1'), largeFaces)
  assert.deepEqual(scanForModel(stored, 'builtin', 0.8, 'photo-v1'), legacyFaces)
  let manyKeys = { version: 1, stamp: 'photo-v1', faces: [] }
  for (let index = 0; index < 32; index++)
    manyKeys = setModelScan(manyKeys, 'buffalo_s', index / 100, 'photo-v1', [face(`key-${index}`, vector(128))])
  assert.equal(Object.keys(manyKeys.modelScans).length, 32)
  manyKeys = setModelScan(manyKeys, 'buffalo_m', 0.7, 'photo-v1', [face('new-key', vector(128))])
  assert.equal(validScan(manyKeys), true)
  assert.equal(Object.keys(manyKeys.modelScans).length, 32)
  assert.deepEqual(scanForModel(manyKeys, 'buffalo_m', 0.7, 'photo-v1'), [face('new-key', vector(128))])
  assert.throws(
    () => setModelScan(stored, 'buffalo_s', 0.8, 'photo-v1', Array.from({ length: 12 }, (_, index) =>
      face(`long-${index}`, vector(4096), '大型特征'))),
    /64 KiB/,
  )
  const oversizedFaces = Array.from({ length: 24 }, (_, index) =>
    face(`oversized-${index}`, vector(4096), '大型内置特征'))
  const oversizedLegacy = { version: 1, stamp: 'photo-v1', faces: oversizedFaces }
  assert.equal(validScan(oversizedLegacy), false)
  assert.throws(
    () => setModelScan(oversizedLegacy, 'builtin', 0.8, 'photo-v1', oversizedFaces),
    /64 KiB/,
  )
  assert.deepEqual(scanForModel(stored, 'antelopev2', 0.73, 'photo-v1'), largeFaces)
})

test('recognition uses cosine distance and does not cross embedding dimensions', () => {
  const groups = new Map()
  remember(groups, { id: 'seed' }, [face('known', vector(128), 'A')])
  const exactBoundary = [face('boundary', vector(128, 0.6, 0.8))]
  match(groups, exactBoundary, 0.4)
  assert.equal(exactBoundary[0].person, 'known')
  const tooFar = [face('far', vector(128, 0.59, Math.sqrt(1 - 0.59 ** 2)))]
  match(groups, tooFar, 0.4)
  assert.equal(tooFar[0].person, 'far')
  const otherModel = [face('other-model', vector(512))]
  match(groups, otherModel, 1)
  assert.equal(otherModel[0].person, 'other-model')
})

test('minimum recognition count hides only undersized unnamed groups', () => {
  const people = new Map()
  for (const [id, name, count] of [['small', '', 2], ['ready', '', 3], ['named', 'Known', 1]]) {
    const person = { id, name, photos: new Array(count).fill({}), cover: face(id, vector(128)), sum: vector(128), norm: 1 }
    people.set(id, person)
  }
  assert.deepEqual(visiblePeople(people, 3).map(person => person.id), ['ready', 'named'])
})

test('SCRFD decoder applies score threshold and maps stride boxes and landmarks', () => {
  const outputs = detectorOutput()
  const scores8 = outputs[0]
  const boxes8 = outputs[3]
  const landmarks8 = outputs[6]
  const candidate = 2 // stride-8 anchor at (8, 0)
  scores8[candidate] = 0.69
  boxes8.set([1, 2, 2, 3], candidate * 4)
  scores8[candidate + 1] = 0.75
  boxes8.set([1, 2, 2, 3], (candidate + 1) * 4)
  for (let point = 0; point < 5; point++) {
    landmarks8[(candidate + 1) * 10 + point * 2] = point
    landmarks8[(candidate + 1) * 10 + point * 2 + 1] = point + 1
  }
  const boxes = decodeScrfd(outputs, 32, 32, 32, 1, 0.7)
  assert.equal(boxes.length, 1)
  assert.deepEqual(
    { x: boxes[0].x, y: boxes[0].y, width: boxes[0].width, height: boxes[0].height, confidence: boxes[0].confidence },
    { x: 0, y: 0, width: 24, height: 24, confidence: 0.75 },
  )
  assert.deepEqual(boxes[0].landmarks[0], { x: 8, y: 8 })
})

test('SCRFD keeps the highest confidence detections within the safe limit', () => {
  const boxes = Array.from({ length: 24 }, (_, index) => ({
    x: index * 30, y: 0, width: 20, height: 20, confidence: index / 24,
    landmarks: Array.from({ length: 5 }, () => ({ x: index * 30 + 5, y: 5 })),
  }))
  const kept = suppressScrfd(boxes)
  assert.equal(kept.length, 12)
  assert.equal(kept[0].confidence, 23 / 24)
  assert.equal(kept.at(-1).confidence, 12 / 24)
})

test('SCRFD decoder rejects incomplete output tensors and suppresses duplicate boxes', () => {
  assert.throws(() => decodeScrfd([], 32, 32, 32, 1), /SCRFD/)
  const outputs = detectorOutput()
  const scores8 = outputs[0], boxes8 = outputs[3]
  for (const index of [2, 3]) {
    scores8[index] = 0.9 - (index - 2) * 0.1
    boxes8.set([3, 3, 3, 3], index * 4)
  }
  assert.equal(decodeScrfd(outputs, 32, 32, 32, 1, 0.65).length, 1)
})
