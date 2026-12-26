import { t } from '../../lib/i18n.ts'
import type { InferenceSession, Tensor } from 'onnxruntime-web'
import { curio } from '../../curio.ts'
import { loadFaceModel, isFaceModelDownloaded, type FaceModelId } from './modelAssets.ts'
import { arcFaceTransform, type FacePoint } from './alignment.ts'
import { decodeScrfd } from './scrfd.ts'
import type { Face } from './matching.ts'

type Runtime = typeof import('onnxruntime-web')
type YuNetBox = { x: number, y: number, width: number, height: number, points: FacePoint[], score: number }
export type FaceScanner = { identify(id: string): Promise<Face[]>; close(): Promise<void> }
const INPUT_SIZE = 640
const RECOGNITION_SIZE = 112

function yuNetBoxes(result: InferenceSession.OnnxValueMapType, detectionThreshold: number) {
  const candidates: YuNetBox[] = []
  for (const stride of [8, 16, 32]) {
    const grid = INPUT_SIZE / stride
    const data = (prefix: string) => (result[prefix + '_' + stride] as Tensor).data as Float32Array
    const cls = data('cls'), obj = data('obj'), rect = data('bbox'), landmarks = data('kps')
    for (let i = 0; i < grid * grid; i++) {
      const score = Math.sqrt(Math.min(1, cls[i]) * Math.min(1, obj[i]))
      if (!(score >= detectionThreshold)) continue
      const col = i % grid, row = Math.floor(i / grid)
      const cx = (col + rect[i * 4]) * stride, cy = (row + rect[i * 4 + 1]) * stride
      const w = Math.exp(rect[i * 4 + 2]) * stride, h = Math.exp(rect[i * 4 + 3]) * stride
      if (w < 16 || h < 16 || cx < 0 || cy < 0 || cx >= INPUT_SIZE || cy >= INPUT_SIZE) continue
      const points = Array.from({ length: 5 }, (_, j) => ({
        x: (col + landmarks[i * 10 + j * 2]) * stride,
        y: (row + landmarks[i * 10 + j * 2 + 1]) * stride,
      }))
      candidates.push({ x: cx - w / 2, y: cy - h / 2, width: w, height: h, score, points })
    }
  }
  const kept: YuNetBox[] = []
  for (const box of candidates.sort((a, b) => b.score - a.score)) {
    if (kept.some(previous => {
      const overlap = Math.max(0, Math.min(previous.x + previous.width, box.x + box.width) - Math.max(previous.x, box.x)) *
        Math.max(0, Math.min(previous.y + previous.height, box.y + box.height) - Math.max(previous.y, box.y))
      return overlap / (previous.width * previous.height + box.width * box.height - overlap) > 0.35
    })) continue
    kept.push(box)
    if (kept.length === 12) break
  }
  return kept
}

function imageTensor(ort: Runtime, ctx: CanvasRenderingContext2D, size: number, order: 'rgb' | 'bgr', normalized: boolean) {
  const plane = size * size
  const rgba = ctx.getImageData(0, 0, size, size).data
  const values = new Float32Array(plane * 3)
  const channel = (value: number) => normalized ? (value - 127.5) / 128 : value
  for (let i = 0; i < plane; i++) {
    const red = channel(rgba[i * 4]), green = channel(rgba[i * 4 + 1]), blue = channel(rgba[i * 4 + 2])
    values[i] = order === 'rgb' ? red : blue
    values[i + plane] = green
    values[i + plane * 2] = order === 'rgb' ? blue : red
  }
  return new ort.Tensor('float32', values, [1, 3, size, size])
}

function canvas(size: number) {
  const element = document.createElement('canvas')
  element.width = element.height = size
  const context = element.getContext('2d', { willReadFrequently: true })
  if (!context) throw new Error(t('face.canvasFailed'))
  return context
}

async function preview(id: string, signal: AbortSignal) {
  try {
    const { url } = await curio.item.previewUrl({ id, size: 1024 })
    const response = await fetch(url, { signal })
    if (!response.ok) throw new Error(t('face.previewFailed'))
    return await createImageBitmap(await response.blob())
  } catch {
    signal.throwIfAborted()
    return createImageBitmap(await curio.item.thumbnail({ id }))
  }
}

function vectorFrom(tensor: Tensor) {
  if (!(tensor.data instanceof Float32Array) || tensor.data.length < 128 || tensor.data.length > 4096)
    throw new Error(t('face.badDimension'))
  let norm = 0
  for (const value of tensor.data) norm += value * value
  norm = Math.sqrt(norm)
  if (!norm || !Number.isFinite(norm)) throw new Error(t('face.badFeature'))
  return Array.from(tensor.data, value => Math.round(value / norm * 1e5) / 1e5)
}

export async function createScanner(
  signal: AbortSignal, model: FaceModelId = 'builtin', detectionThreshold = 0.7,
): Promise<FaceScanner> {
  signal.throwIfAborted()
  if (!(await isFaceModelDownloaded(model))) throw new Error(t('face.modelMissing', { model }))
  signal.throwIfAborted()

  const base = new URL('./face-runtime/', document.baseURI)
  const ort: Runtime = await import(/* @vite-ignore */ new URL('ort.js', base).href)
  signal.throwIfAborted()
  ort.env.wasm.numThreads = 1
  ort.env.wasm.proxy = false
  ort.env.logLevel = 'error'

  const [detectorBytes, recognizerBytes] = await Promise.all([
    loadFaceModel(model, 'detection', signal), loadFaceModel(model, 'recognition', signal),
  ])
  signal.throwIfAborted()
  const options: InferenceSession.SessionOptions = { executionProviders: ['wasm'], logSeverityLevel: 3 }
  const detector = await ort.InferenceSession.create(detectorBytes, options)
  let recognizer: InferenceSession | undefined
  try {
    signal.throwIfAborted()
    recognizer = await ort.InferenceSession.create(recognizerBytes, options)
    signal.throwIfAborted()
  } catch (error) {
    await detector.release().catch(() => undefined)
    await recognizer?.release().catch(() => undefined)
    throw error
  }
  const activeRecognizer = recognizer
  const detectorCanvas = canvas(INPUT_SIZE), alignedCanvas = canvas(RECOGNITION_SIZE)
  let closePromise: Promise<void> | undefined
  const close = () => closePromise ??= Promise.allSettled([detector.release(), activeRecognizer.release()]).then(() => undefined)

  return {
    close,
    async identify(id: string) {
      signal.throwIfAborted()
      const bitmap = await preview(id, signal)
      try {
        signal.throwIfAborted()
        const scale = INPUT_SIZE / Math.max(bitmap.width, bitmap.height)
        const width = Math.max(1, Math.round(bitmap.width * scale))
        const height = Math.max(1, Math.round(bitmap.height * scale))
        detectorCanvas.clearRect(0, 0, INPUT_SIZE, INPUT_SIZE)
        detectorCanvas.drawImage(bitmap, 0, 0, width, height)
        const detectorInput = imageTensor(ort, detectorCanvas, INPUT_SIZE, 'bgr', model !== 'builtin')
        const detectorResults = await detector.run({
          [detector.inputNames[0]]: detectorInput,
        })
        signal.throwIfAborted()

        const boxes = model === 'builtin'
          ? yuNetBoxes(detectorResults, detectionThreshold).map(box => ({
            x: box.x / scale, y: box.y / scale, width: box.width / scale, height: box.height / scale,
            confidence: box.score,
            landmarks: box.points.map(point => ({ x: point.x / scale, y: point.y / scale })),
          }))
          : decodeScrfd(detector.outputNames.map(name => {
            const value = detectorResults[name]?.data
            if (!(value instanceof Float32Array)) throw new Error(t('face.scrfdType'))
            return value
          }), INPUT_SIZE, bitmap.width, bitmap.height, scale, detectionThreshold)

        const faces: Face[] = []
        for (const box of boxes) {
          signal.throwIfAborted()
          if (!box.landmarks || box.landmarks.length !== 5) continue
          const transform = arcFaceTransform(box.landmarks)
          alignedCanvas.setTransform(1, 0, 0, 1, 0, 0)
          alignedCanvas.clearRect(0, 0, RECOGNITION_SIZE, RECOGNITION_SIZE)
          alignedCanvas.setTransform(transform.a, transform.b, transform.c, transform.d, transform.e, transform.f)
          alignedCanvas.drawImage(bitmap, 0, 0)
          alignedCanvas.setTransform(1, 0, 0, 1, 0, 0)
          const input = imageTensor(ort, alignedCanvas, RECOGNITION_SIZE, 'rgb', model !== 'builtin')
          const output = await activeRecognizer.run({ [activeRecognizer.inputNames[0]]: input })
          signal.throwIfAborted()
          const vector = vectorFrom(output[activeRecognizer.outputNames[0]])
          faces.push({
            cx: Math.max(0, Math.min(1, (box.x + box.width / 2) / bitmap.width)),
            cy: Math.max(0, Math.min(1, (box.y + box.height / 2) / bitmap.height)),
            width: Math.min(1, box.width / bitmap.width),
            height: Math.min(1, box.height / bitmap.height),
            vector, person: crypto.randomUUID(), name: '',
          })
        }
        return faces
      } finally {
        bitmap.close()
      }
    },
  }
}
