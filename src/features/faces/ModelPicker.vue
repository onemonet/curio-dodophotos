<script setup lang="ts">
import { onUnmounted, ref, watch } from 'vue'
import Button from 'openvue/button'
import {
  DEFAULT_FACE_MODEL_DOWNLOAD_SOURCE,
  FACE_MODEL_DOWNLOAD_SOURCE_IDS,
  FACE_MODEL_IDS,
  downloadFaceModel,
  faceModelTotalSize,
  isFaceModelDownloaded,
  type FaceModelDownloadProgress,
  type FaceModelDownloadSource,
  type FaceModelId,
} from './modelAssets.ts'

const model = defineModel<FaceModelId>('model', { required: true })
const source = defineModel<FaceModelDownloadSource>('source', { required: true })
const props = defineProps<{ disabled?: boolean }>()

const labels: Record<FaceModelId, string> = {
  builtin: '内置 YuNet + SFace',
  buffalo_s: 'Buffalo S',
  buffalo_m: 'Buffalo M',
  buffalo_l: 'Buffalo L',
  antelopev2: 'Antelope v2',
}
const installed = ref(false)
const busy = ref(false)
const error = ref('')
const progress = ref<FaceModelDownloadProgress | null>(null)
let controller: AbortController | undefined
let checkId = 0

function size(value: number) {
  return new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 1 }).format(value / 1_000_000) + ' MB'
}

async function refresh() {
  const current = ++checkId
  try {
    const available = await isFaceModelDownloaded(model.value)
    if (current === checkId) installed.value = available
  } catch (cause) {
    if (current === checkId) error.value = '无法检查模型缓存：' + String(cause)
  }
}

watch(model, () => {
  error.value = ''
  progress.value = null
  void refresh()
}, { immediate: true })

async function download() {
  if (props.disabled || busy.value || model.value === 'builtin') return
  const selected = model.value
  busy.value = true
  error.value = ''
  progress.value = null
  controller = new AbortController()
  try {
    await downloadFaceModel(selected, source.value || DEFAULT_FACE_MODEL_DOWNLOAD_SOURCE, value => {
      if (selected === model.value) progress.value = value
    }, controller.signal)
    installed.value = await isFaceModelDownloaded(selected)
  } catch (cause) {
    if (!controller.signal.aborted) error.value = '模型下载失败：' + String(cause)
  } finally {
    busy.value = false
    controller = undefined
    if (selected === model.value) void refresh()
  }
}

function cancel() {
  controller?.abort()
}

onUnmounted(cancel)
</script>

<template>
  <section class="model-picker" aria-labelledby="face-model-title">
    <div class="model-picker-row">
      <label for="face-model" id="face-model-title">人脸识别模型</label>
      <select id="face-model" v-model="model" :disabled="props.disabled || busy">
        <option v-for="id in FACE_MODEL_IDS" :key="id" :value="id">
          {{ labels[id] }}<template v-if="id !== 'builtin'"> · {{ size(faceModelTotalSize(id)) }}</template>
        </option>
      </select>
    </div>

    <p v-if="model === 'builtin'" class="model-picker-note">内置模型已随插件提供，可离线使用，不需要下载。</p>
    <template v-else>
      <div class="model-picker-row">
        <label for="face-model-source">下载源</label>
        <select id="face-model-source" v-model="source" :disabled="props.disabled || busy">
          <option v-for="id in FACE_MODEL_DOWNLOAD_SOURCE_IDS" :key="id" :value="id">
            {{ id === 'huggingface' ? 'Hugging Face' : 'HF 镜像' }}
          </option>
        </select>
      </div>
      <p class="model-picker-note">模型权重按需下载到本机 IndexedDB。下载后逐文件校验大小和 SHA-256，扫描不会自动下载模型。</p>
      <p class="model-picker-license" role="note">
        InsightFace 预训练权重仅限非商业研究用途。权重不随插件分发；其他用途或重新分发前请先取得许可。
        <a href="https://github.com/deepinsight/insightface#license" target="_blank" rel="noreferrer">查看许可</a>
      </p>
      <div class="model-picker-actions">
        <span v-if="installed" class="model-picker-ready" role="status">模型已安装并通过完整性校验</span>
        <Button v-if="busy" label="取消下载" size="small" variant="outlined" @click="cancel" />
        <Button v-else-if="!installed" label="下载所选模型" size="small" :disabled="props.disabled" @click="download" />
        <Button v-else label="重新校验" size="small" variant="text" :disabled="props.disabled" @click="refresh" />
      </div>
      <template v-if="busy && progress">
        <label class="model-picker-progress-label" for="face-model-progress">
          {{ progress.file }} / {{ progress.files }} · {{ progress.name === 'detection' ? '人脸检测' : '人脸识别' }} ·
          {{ size(progress.loaded) }} / {{ size(progress.total) }}
        </label>
        <progress id="face-model-progress" :max="progress.total" :value="progress.loaded" />
      </template>
    </template>
    <p v-if="error" class="model-picker-error" role="alert">
      {{ error }}<Button v-if="!busy && model !== 'builtin'" label="重试" size="small" variant="text" :disabled="props.disabled" @click="download" />
    </p>
  </section>
</template>

<style>
.model-picker { display: grid; gap: 8px; min-width: 0; }
.model-picker-row { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px; }
.model-picker-row select { max-width: 100%; }
.model-picker-note, .model-picker-license, .model-picker-progress-label { margin: 0; color: var(--text-muted); font-size: .92rem; line-height: 1.6; }
.model-picker-license a { color: var(--accent); }
.model-picker-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
.model-picker-ready { color: var(--text-muted); font-size: .92rem; }
.model-picker progress { width: 100%; accent-color: var(--accent); }
.model-picker-error { margin: 0; color: var(--danger); overflow-wrap: anywhere; }
</style>
