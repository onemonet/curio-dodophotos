<script setup lang="ts">
import { onUnmounted, ref, watch } from 'vue'
import Button from 'openvue/button'
import { computed } from 'vue'
import { formatNumber } from '../../lib/i18n.ts'
import { t } from '../../lib/useT.ts'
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

const labels = computed<Record<FaceModelId, string>>(() => ({
  builtin: t('model.builtin'),
  buffalo_s: 'Buffalo S',
  buffalo_m: 'Buffalo M',
  buffalo_l: 'Buffalo L',
  antelopev2: 'Antelope v2',
}))
const installed = ref(false)
const busy = ref(false)
const error = ref('')
const progress = ref<FaceModelDownloadProgress | null>(null)
let controller: AbortController | undefined
let checkId = 0

function size(value: number) {
  return formatNumber(Math.round(value / 100_000) / 10) + ' MB'
}

async function refresh() {
  const current = ++checkId
  try {
    const available = await isFaceModelDownloaded(model.value)
    if (current === checkId) installed.value = available
  } catch (cause) {
    if (current === checkId) error.value = t('model.cacheCheckFailed', { error: String(cause) })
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
    if (!controller.signal.aborted) error.value = t('model.downloadFailed', { error: String(cause) })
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
      <label for="face-model" id="face-model-title">{{ t('model.title') }}</label>
      <select id="face-model" v-model="model" :disabled="props.disabled || busy">
        <option v-for="id in FACE_MODEL_IDS" :key="id" :value="id">
          {{ labels[id] }}<template v-if="id !== 'builtin'"> · {{ size(faceModelTotalSize(id)) }}</template>
        </option>
      </select>
    </div>

    <p v-if="model === 'builtin'" class="ui-note">{{ t('model.builtinNote') }}</p>
    <template v-else>
      <div class="model-picker-row">
        <label for="face-model-source">{{ t('model.source') }}</label>
        <select id="face-model-source" v-model="source" :disabled="props.disabled || busy">
          <option v-for="id in FACE_MODEL_DOWNLOAD_SOURCE_IDS" :key="id" :value="id">
            {{ id === 'huggingface' ? 'Hugging Face' : t('model.mirror') }}
          </option>
        </select>
      </div>
      <p class="ui-note">{{ t('model.note') }}</p>
      <p class="model-picker-license ui-note" role="note">
        {{ t('model.license') }}
        <a href="https://github.com/deepinsight/insightface#license" target="_blank" rel="noreferrer">{{ t('model.viewLicense') }}</a>
      </p>
      <div class="ui-actions">
        <span v-if="installed" class="ui-note" role="status">{{ t('model.installed') }}</span>
        <Button v-if="busy" :label="t('model.cancelDownload')" size="small" variant="outlined" @click="cancel" />
        <Button v-else-if="!installed" :label="t('model.download')" size="small" :disabled="props.disabled" @click="download" />
        <Button v-else :label="t('model.recheck')" size="small" variant="text" :disabled="props.disabled" @click="refresh" />
      </div>
      <template v-if="busy && progress">
        <label class="ui-note" for="face-model-progress">
          {{ progress.file }} / {{ progress.files }} · {{ t(progress.name === 'detection' ? 'model.detection' : 'model.recognition') }} ·
          {{ size(progress.loaded) }} / {{ size(progress.total) }}
        </label>
        <progress id="face-model-progress" :max="progress.total" :value="progress.loaded" />
      </template>
    </template>
    <p v-if="error" class="ui-error" role="alert">
      {{ error }}<Button v-if="!busy && model !== 'builtin'" :label="t('common.retry')" size="small" variant="text" :disabled="props.disabled" @click="download" />
    </p>
  </section>
</template>

<style>
.model-picker { display: grid; gap: 8px; min-width: 0; }
.model-picker-row { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px; }
.model-picker-row select { max-width: 100%; }
.model-picker-license a { color: var(--accent); }
.ui-note { margin: 0; }
.model-picker progress { width: 100%; }
</style>
