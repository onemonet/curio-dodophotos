export type FaceModelFile = 'detection' | 'recognition'

export const FACE_MODEL_ASSETS = {
  builtin: {
    detection: { path: 'face-runtime/yunet.onnx', sha256: '8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4', size: 232_589 },
    recognition: { path: 'face-runtime/sface.onnx', sha256: '2b0e941e6f16cc048c20aee0c8e31f569118f65d702914540f7bfdc14048d78a', size: 9_896_933 },
  },
  antelopev2: {
    detection: { path: '/immich-app/antelopev2/resolve/main/detection/model.onnx', sha256: '5838f7fe053675b1c7a08b633df49e7af5495cee0493c7dcf6697200b85b5b91', size: 16_923_827 },
    recognition: { path: '/immich-app/antelopev2/resolve/main/recognition/model.onnx', sha256: '4ab1d6435d639628a6f3e5008dd4f929edf4c4124b1a7169e1048f9fef534cdf', size: 260_665_334 },
  },
  buffalo_l: {
    detection: { path: '/immich-app/buffalo_l/resolve/main/detection/model.onnx', sha256: '5838f7fe053675b1c7a08b633df49e7af5495cee0493c7dcf6697200b85b5b91', size: 16_923_827 },
    recognition: { path: '/immich-app/buffalo_l/resolve/main/recognition/model.onnx', sha256: '4c06341c33c2ca1f86781dab0e829f88ad5b64be9fba56e56bc9ebdefc619e43', size: 174_383_860 },
  },
  buffalo_m: {
    detection: { path: '/immich-app/buffalo_m/resolve/main/detection/model.onnx', sha256: '041f73f47371333d1d17a6fee6c8ab4e6aecabefe398ff32cca4e2d5eaee0af9', size: 3_292_009 },
    recognition: { path: '/immich-app/buffalo_m/resolve/main/recognition/model.onnx', sha256: '4c06341c33c2ca1f86781dab0e829f88ad5b64be9fba56e56bc9ebdefc619e43', size: 174_383_860 },
  },
  buffalo_s: {
    detection: { path: '/immich-app/buffalo_s/resolve/main/detection/model.onnx', sha256: '5e4447f50245bbd7966bd6c0fa52938c61474a04ec7def48753668a9d8b4ea3a', size: 2_524_817 },
    recognition: { path: '/immich-app/buffalo_s/resolve/main/recognition/model.onnx', sha256: '9cc6e4a75f0e2bf0b1aed94578f144d15175f357bdc05e815e5c4a02b319eb4f', size: 13_616_099 },
  },
} as const

export type FaceModelId = keyof typeof FACE_MODEL_ASSETS
export const FACE_MODEL_IDS = Object.keys(FACE_MODEL_ASSETS) as FaceModelId[]
export const DEFAULT_FACE_MODEL: FaceModelId = 'builtin'

export const FACE_MODEL_DOWNLOAD_SOURCES = {
  huggingface: 'https://huggingface.co',
  hfMirror: 'https://hf-mirror.com',
} as const
export type FaceModelDownloadSource = keyof typeof FACE_MODEL_DOWNLOAD_SOURCES
export const FACE_MODEL_DOWNLOAD_SOURCE_IDS = Object.keys(FACE_MODEL_DOWNLOAD_SOURCES) as FaceModelDownloadSource[]
export const DEFAULT_FACE_MODEL_DOWNLOAD_SOURCE: FaceModelDownloadSource = 'huggingface'
