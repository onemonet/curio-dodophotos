<script setup lang="ts">
import { onUnmounted, ref, watch } from 'vue'
import Button from 'openvue/button'
import ModelPicker from './features/faces/ModelPicker.vue'
import AlbumPicker from './AlbumPicker.vue'
import ToggleSwitch from 'openvue/toggleswitch'
import InputText from 'openvue/inputtext'
import SelectButton from 'openvue/selectbutton'
import { curio, message } from './curio.ts'
import { normalizeSettings, type Settings } from './lib/settings.ts'
import { setLanguagePref } from './lib/i18n.ts'
import { t } from './lib/useT.ts'
import { LIMITS } from './lib/config.ts'
import { computed } from 'vue'

const props = defineProps<{ initial?: Settings }>()
const emit = defineEmits<{ saved: [changes: Partial<Settings>], discard: [] }>()

const tabs = computed(() => (['timeline', 'explore', 'map', 'people'] as const).map(value => ({ label: t('tab.' + value as never), value })))
const styles = computed(() => [
  { label: t('settings.styleRoad'), value: 'road' },
  { label: t('settings.styleSatellite'), value: 'satellite' },
  { label: t('settings.styleNoLabels'), value: 'road-labels-off' },
])
const languages = computed(() => [
  { label: t('settings.languageAuto'), value: 'auto' },
  { label: '中文', value: 'zh-CN' },
  { label: 'English', value: 'en' },
])
const form = ref(normalizeSettings())
const size = ref('500')
const amapKeyDraft = ref('')
const clearAmapKey = ref(false)
const status = ref('')
const ready = ref(false)
let timer: number | undefined
let syncing = false
let revision = 0
let saving = Promise.resolve(true)
let baseline = normalizeSettings()
const failed = ref(false)

async function init() {
  try {
    baseline = normalizeSettings(props.initial ?? await curio.plugin.settings.get())
    form.value = { ...baseline }
    setLanguagePref(form.value.language)
    size.value = String(form.value.pageSize)
  } catch {
    status.value = t('settings.loadFailed')
  }
  ready.value = true
}
void init()

function changesSinceLoad(values: Settings): Partial<Settings> {
  return Object.fromEntries(Object.entries(values).filter(
    ([key, value]) => value !== baseline[key as keyof Settings]
  ))
}
watch(() => props.initial, latest => {
  if (!latest) return
  syncing = true
  if (size.value === String(baseline.pageSize)) size.value = String(latest.pageSize)
  form.value = { ...latest, ...changesSinceLoad(form.value) }
  baseline = { ...latest }
  syncing = false
})

function flush() {
  if (timer === undefined && !failed.value) return saving
  failed.value = false
  status.value = t('settings.saving')
  clearTimeout(timer)
  timer = undefined
  const current = revision
  const values = normalizeSettings({
    ...form.value,
    pageSize: size.value,
    amapWebServiceKey: amapKeyDraft.value.trim() || (clearAmapKey.value ? '' : baseline.amapWebServiceKey),
  })
  syncing = true
  size.value = String(values.pageSize)
  syncing = false
  saving = saving.then(async () => {
    try {
      const changes = props.initial ? changesSinceLoad(values) : values
      if (Object.keys(changes).length) {
        await curio.plugin.settings.set({ values: changes })
        baseline = values
        emit('saved', changes)
      }
      syncing = true
      amapKeyDraft.value = ''
      clearAmapKey.value = false
      syncing = false
      if (revision === current) status.value = t('settings.saved')
      return true
    } catch (e) {
      if (revision === current) {
        failed.value = true
        status.value = t('settings.saveFailed', { error: message(e) })
      }
      return false
    }
  })
  return saving
}
defineExpose({ flush })
watch(() => form.value.language, language => setLanguagePref(language))
watch([form, size, amapKeyDraft, clearAmapKey], () => {
  if (!ready.value || syncing) return
  revision++
  failed.value = false
  status.value = t('settings.saving')
  clearTimeout(timer)
  timer = window.setTimeout(flush, LIMITS.settingsSaveDebounceMs)
}, { deep: true, flush: 'sync' })
onUnmounted(() => clearTimeout(timer))
</script>

<template>
  <section class="prefs">
    <div><span id="language">{{ t('settings.language') }}</span>
      <SelectButton v-model="form.language" :options="languages" aria-labelledby="language"
        option-label="label" option-value="value" :allow-empty="false" :disabled="!ready" />
    </div>
    <div><span>{{ t('settings.albumScope') }} <small>{{ t('settings.albumScopeHint') }}</small></span><AlbumPicker /></div>
    <div><span id="defaultTab">{{ t('settings.defaultTab') }}</span>
      <SelectButton v-model="form.defaultTab" :options="tabs" aria-labelledby="defaultTab"
        option-label="label" option-value="value" :allow-empty="false" :disabled="!ready" />
    </div>
    <div><label for="pageSize">{{ t('settings.pageSize') }} <small>100–1000</small></label>
      <InputText unstyled id="pageSize" v-model="size" type="number" min="100" max="1000" :disabled="!ready" />
    </div>
    <div><label for="mapSource">{{ t('settings.mapSource') }}</label>
      <select id="mapSource" v-model="form.mapSource" :disabled="!ready">
        <option value="amap">{{ t('settings.mapAmap') }}</option><option value="offline">{{ t('settings.mapOffline') }}</option>
      </select>
    </div>
    <div v-if="form.mapSource === 'amap'"><span id="mapStyle">{{ t('settings.mapStyle') }}</span>
      <SelectButton v-model="form.mapStyle" :options="styles" aria-labelledby="mapStyle"
        option-label="label" option-value="value" :allow-empty="false" :disabled="!ready" />
    </div>
    <template v-if="form.mapSource === 'amap'">
      <div><label for="amapJsKey">{{ t('settings.amapJsKey') }}</label>
        <input id="amapJsKey" v-model="form.amapJsKey" type="password" autocomplete="new-password"
          :placeholder="t('settings.amapJsKeyPlaceholder')" :disabled="!ready" />
      </div>
      <div><label for="amapSecurityCode">{{ t('settings.amapSecurity') }}</label>
        <input id="amapSecurityCode" v-model="form.amapSecurityCode" type="password" autocomplete="new-password"
          :placeholder="t('settings.amapSecurityPlaceholder')" :disabled="!ready" />
      </div>
      <p>{{ t('settings.amapVectorNote') }}</p>
    </template>
    <div><label for="amapWebServiceKey">{{ t('settings.amapWebKey') }}</label>
      <input id="amapWebServiceKey" v-model="amapKeyDraft" type="password" autocomplete="new-password"
        :placeholder="t(baseline.amapWebServiceKey ? 'settings.keySavedPlaceholder' : 'settings.keyPlaceholder')" :disabled="!ready" />
      <Button v-if="baseline.amapWebServiceKey" :label="t('settings.removeKey')" size="small" variant="text"
        :disabled="!ready" @click="clearAmapKey = !clearAmapKey; amapKeyDraft = ''" />
      <small v-if="clearAmapKey">{{ t('settings.keyWillRemove') }}</small>
    </div>
    <div><label for="placeNamesEnabled">{{ t('settings.placeNames') }}</label>
      <ToggleSwitch v-model="form.placeNamesEnabled" input-id="placeNamesEnabled"
        :disabled="!ready || !(amapKeyDraft.trim() || baseline.amapWebServiceKey) || clearAmapKey" />
      <small v-if="!(amapKeyDraft.trim() || baseline.amapWebServiceKey)">{{ t('settings.placeNamesNeedKey') }}</small>
      <small v-else>{{ t('settings.placeNamesNote') }}</small>
      <small>{{ t('settings.placeCityNote') }}</small>
    </div>
    <div><label for="photoPins">{{ t('settings.photoPins') }}</label>
      <ToggleSwitch v-model="form.photoPins" input-id="photoPins" :disabled="!ready" />
    </div>
    <div><label for="faceEnabled">{{ t('settings.faceEnabled') }}</label>
      <ToggleSwitch v-model="form.faceEnabled" input-id="faceEnabled" :disabled="!ready" />
    </div>
    <p>{{ t('settings.faceNote') }}</p>
    <p>{{ t('people.scanNoteTitle', { model: form.faceModel }) }}：{{ t('people.scanNote', { detection: form.faceMinDetection.toFixed(2), distance: form.faceMaxDistance.toFixed(2), minCount: form.faceMinCount }) }}</p>
    <ModelPicker v-model:model="form.faceModel" v-model:source="form.faceModelSource" :disabled="!ready" />
    <div><label for="faceMinDetection">{{ t('settings.faceMinDetection') }} <small>{{ t('settings.faceMinDetectionHint') }}</small></label>
      <input id="faceMinDetection" v-model.number="form.faceMinDetection" type="number" min="0" max="1" step="0.01" :disabled="!ready" />
    </div>
    <div><label for="faceMaxDistance">{{ t('settings.faceMaxDistance') }} <small>{{ t('settings.faceMaxDistanceHint') }}</small></label>
      <input id="faceMaxDistance" v-model.number="form.faceMaxDistance" type="number" min="0" max="2" step="0.01" :disabled="!ready" />
    </div>
    <div><label for="faceMinCount">{{ t('settings.faceMinCount') }} <small>{{ t('settings.faceMinCountHint') }}</small></label>
      <input id="faceMinCount" v-model.number="form.faceMinCount" type="number" min="2" step="1" :disabled="!ready" />
    </div>
    <div><label for="extractorEnabled">{{ t('settings.extractor') }}</label>
      <ToggleSwitch v-model="form.extractorEnabled" input-id="extractorEnabled" :disabled="!ready" />
    </div>
    <p>{{ t('settings.extractorNote') }}<strong>{{ t('settings.extractorWarn') }}</strong>{{ t('settings.extractorNoteTail') }}</p>
    <output aria-live="polite">{{ status }}</output>
    <div v-if="failed">
      <Button :label="t('settings.retrySave')" size="small" @click="flush" />
      <Button v-if="initial" :label="t('settings.discard')" size="small" variant="text" @click="emit('discard')" />
    </div>
  </section>
</template>

<style>
.prefs { padding: 4px 12px; font-size: 1rem; }
.prefs > div { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px; padding: 12px 0; }
.prefs > div + div { border-top: 1px solid var(--border-subtle); }
.prefs p, .prefs small, .prefs output { color: var(--text-muted); line-height: 1.65; font-size: .92rem; margin: 0; }
.prefs strong { color: var(--text); font-weight: 600; }
.prefs output { display: block; min-height: 1.65em; margin-top: 4px; }
.prefs input[type=number] { width: 7em; text-align: right; }
.prefs input[type=password] { width: min(19em, 65vw); }
.prefs .p-togglebutton { padding: 3px; }
.prefs .p-togglebutton-content { padding: 4px 9px; }
</style>
