/** Pure SCRFD decoding and suppression. No ONNX or UI dependency. */
import type { FacePoint } from './alignment.ts'

export type ScrfdBox = {
  x: number, y: number, width: number, height: number, confidence: number, landmarks: FacePoint[],
}
type Anchor = { x: number, y: number }

export function makeScrfdAnchors(size: number, stride: number): Anchor[] {
  const anchors: Anchor[] = []
  const grid = Math.floor(size / stride)
  for (let y = 0; y < grid; y++) for (let x = 0; x < grid; x++) for (let k = 0; k < 2; k++)
    anchors.push({ x: x * stride, y: y * stride })
  return anchors
}

function iou(a: ScrfdBox, b: ScrfdBox) {
  const left = Math.max(a.x, b.x), top = Math.max(a.y, b.y)
  const right = Math.min(a.x + a.width, b.x + b.width), bottom = Math.min(a.y + a.height, b.y + b.height)
  const intersection = Math.max(0, right - left) * Math.max(0, bottom - top)
  const union = a.width * a.height + b.width * b.height - intersection
  return union > 0 ? intersection / union : 0
}

export function suppressScrfd(boxes: ScrfdBox[], limit = 12, threshold = 0.4) {
  const sorted = boxes.filter(box => box.width > 0 && box.height > 0).sort((a, b) => b.confidence - a.confidence)
  const kept: ScrfdBox[] = []
  for (const box of sorted) {
    if (kept.every(previous => iou(previous, box) < threshold)) kept.push(box)
    if (kept.length >= limit) break
  }
  return kept
}

/** Decode SCRFD-500MF score, bbox and landmark outputs in stride 8/16/32 order. */
export function decodeScrfd(
  outputs: Float32Array[], inputSize: number, originalWidth: number, originalHeight: number,
  scale: number, confidenceThreshold = 0.7,
): ScrfdBox[] {
  if (outputs.length < 9 || ![inputSize, originalWidth, originalHeight, scale, confidenceThreshold].every(Number.isFinite) ||
      inputSize <= 0 || originalWidth <= 0 || originalHeight <= 0 || scale <= 0 || confidenceThreshold < 0 || confidenceThreshold > 1)
    throw new Error('Invalid SCRFD output or decode parameters')
  const candidates: ScrfdBox[] = []
  for (const [level, stride] of [8, 16, 32].entries()) {
    const anchors = makeScrfdAnchors(inputSize, stride)
    const scores = outputs[level], distances = outputs[level + 3], landmarks = outputs[level + 6]
    if (!scores || !distances || !landmarks || scores.length < anchors.length ||
        distances.length < anchors.length * 4 || landmarks.length < anchors.length * 10)
      throw new Error(`Unexpected SCRFD tensor shape for stride ${stride}`)
    for (let index = 0; index < anchors.length; index++) {
      const confidence = scores[index]
      if (confidence < confidenceThreshold) continue
      const anchor = anchors[index], offset = index * 4
      const x1 = Math.max(0, Math.min(originalWidth, (anchor.x - distances[offset] * stride) / scale))
      const y1 = Math.max(0, Math.min(originalHeight, (anchor.y - distances[offset + 1] * stride) / scale))
      const x2 = Math.max(0, Math.min(originalWidth, (anchor.x + distances[offset + 2] * stride) / scale))
      const y2 = Math.max(0, Math.min(originalHeight, (anchor.y + distances[offset + 3] * stride) / scale))
      if (![confidence, x1, y1, x2, y2].every(Number.isFinite) || x2 - x1 < 20 || y2 - y1 < 20) continue
      const faceLandmarks = Array.from({ length: 5 }, (_, point) => ({
        x: Math.max(0, Math.min(originalWidth, (anchor.x + landmarks[index * 10 + point * 2] * stride) / scale)),
        y: Math.max(0, Math.min(originalHeight, (anchor.y + landmarks[index * 10 + point * 2 + 1] * stride) / scale)),
      }))
      if (faceLandmarks.some(point => !Number.isFinite(point.x) || !Number.isFinite(point.y))) continue
      candidates.push({ x: x1, y: y1, width: x2 - x1, height: y2 - y1, confidence, landmarks: faceLandmarks })
    }
  }
  return suppressScrfd(candidates)
}
