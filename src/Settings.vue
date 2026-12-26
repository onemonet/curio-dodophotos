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

const props = defineProps<{ initial?: Settings }>()
const emit = defineEmits<{ saved: [changes: Partial<Settings>], discard: [] }>()

const tabs = [{ label: '时间线', value: 'timeline' }, { label: '探索', value: 'explore' }, { label: '地图', value: 'map' }, { label: '人物', value: 'people' }]
const styles = [{ label: '道路', value: 'road' }, { label: '卫星', value: 'satellite' }, { label: '无标注', value: 'road-labels-off' }]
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
    size.value = String(form.value.pageSize)
  } catch {
    status.value = '设置读取失败，已采用默认值'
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
  status.value = '保存中…'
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
      if (revision === current) status.value = '已保存'
      return true
    } catch (e) {
      if (revision === current) {
        failed.value = true
        status.value = '保存失败：' + message(e)
      }
      return false
    }
  })
  return saving
}
defineExpose({ flush })
watch([form, size, amapKeyDraft, clearAmapKey], () => {
  if (!ready.value || syncing) return
  revision++
  failed.value = false
  status.value = '保存中…'
  clearTimeout(timer)
  timer = window.setTimeout(flush, 250)
}, { deep: true, flush: 'sync' })
onUnmounted(() => clearTimeout(timer))
</script>

<template>
  <section class="prefs">
    <div v-if="!initial"><span>相册文件夹 <small>本库 · 包含子文件夹</small></span><AlbumPicker /></div>
    <div><span id="defaultTab">打开时默认视图</span>
      <SelectButton v-model="form.defaultTab" :options="tabs" aria-labelledby="defaultTab"
        option-label="label" option-value="value" :allow-empty="false" :disabled="!ready" />
    </div>
    <div><label for="pageSize">时间线每页张数 <small>100–1000</small></label>
      <InputText unstyled id="pageSize" v-model="size" type="number" min="100" max="1000" :disabled="!ready" />
    </div>
    <div><label for="mapSource">地图源</label>
      <select id="mapSource" v-model="form.mapSource" :disabled="!ready">
        <option value="amap">高德地图</option><option value="offline">离线 · 不加载底图</option>
      </select>
    </div>
    <div v-if="form.mapSource === 'amap'"><span id="mapStyle">高德地图底图</span>
      <SelectButton v-model="form.mapStyle" :options="styles" aria-labelledby="mapStyle"
        option-label="label" option-value="value" :allow-empty="false" :disabled="!ready" />
    </div>
    <template v-if="form.mapSource === 'amap'">
      <div><label for="amapJsKey">高德 JS API Key</label>
        <input id="amapJsKey" v-model="form.amapJsKey" type="password" autocomplete="new-password"
          placeholder="Web 端（JS API）Key" :disabled="!ready" />
      </div>
      <div><label for="amapSecurityCode">JS 安全密钥</label>
        <input id="amapSecurityCode" v-model="form.amapSecurityCode" type="password" autocomplete="new-password"
          placeholder="对应 JS API Key 的安全密钥" :disabled="!ready" />
      </div>
      <p>填写 JS API Key 后优先使用高德矢量地图。新 Key 通常还需安全密钥。Curio 1.5 默认限制外部脚本，加载失败时自动回退到栅格地图并提示原因。</p>
    </template>
    <div><label for="amapWebServiceKey">高德 Web 服务 Key</label>
      <input id="amapWebServiceKey" v-model="amapKeyDraft" type="password" autocomplete="new-password"
        :placeholder="baseline.amapWebServiceKey ? '已保存，留空保持不变' : '输入 Web 服务 Key'" :disabled="!ready" />
      <Button v-if="baseline.amapWebServiceKey" label="移除 Key" size="small" variant="text"
        :disabled="!ready" @click="clearAmapKey = !clearAmapKey; amapKeyDraft = ''" />
      <small v-if="clearAmapKey">保存后将移除 Key</small>
    </div>
    <div><label for="placeNamesEnabled">显示照片地点名称</label>
      <ToggleSwitch v-model="form.placeNamesEnabled" input-id="placeNamesEnabled"
        :disabled="!ready || !(amapKeyDraft.trim() || baseline.amapWebServiceKey) || clearAmapKey" />
      <small v-if="!(amapKeyDraft.trim() || baseline.amapWebServiceKey)">输入并保存高德 Web 服务 Key 后可开启地点名称解析。</small>
      <small v-else>开启后会把照片坐标发送至高德进行逆地理解析，并缓存返回的地点名称。</small>
    </div>
    <div><label for="photoPins">地图标记显示照片</label>
      <ToggleSwitch v-model="form.photoPins" input-id="photoPins" :disabled="!ready" />
    </div>
    <div><label for="faceEnabled">本机人脸识别</label>
      <ToggleSwitch v-model="form.faceEnabled" input-id="faceEnabled" :disabled="!ready" />
    </div>
    <p>启用后，在「人物」页手动扫描。特征和分组在本机计算。切换模型会保留原有索引，但不同模型生成的特征不会混合匹配。</p>
    <ModelPicker v-model:model="form.faceModel" v-model:source="form.faceModelSource" :disabled="!ready" />
    <div><label for="faceMinDetection">人脸检测置信度 <small>0–1 · 默认 0.70</small></label>
      <input id="faceMinDetection" v-model.number="form.faceMinDetection" type="number" min="0" max="1" step="0.01" :disabled="!ready" />
    </div>
    <div><label for="faceMaxDistance">人脸最大识别距离 <small>0–2 · 越低越严格</small></label>
      <input id="faceMaxDistance" v-model.number="form.faceMaxDistance" type="number" min="0" max="2" step="0.01" :disabled="!ready" />
    </div>
    <div><label for="faceMinCount">分组最少照片数 <small>默认 3 张</small></label>
      <input id="faceMinCount" v-model.number="form.faceMinCount" type="number" min="2" step="1" :disabled="!ready" />
    </div>
    <div><label for="extractorEnabled">兜底 EXIF 提取器</label>
      <ToggleSwitch v-model="form.extractorEnabled" input-id="extractorEnabled" :disabled="!ready" />
    </div>
    <p>关闭后，本插件不再解析 EXIF，Curio 内置 Camera EXIF reader 不受影响。<strong>关闭状态下重新扫描会清空本插件提取器写入的字段值</strong>，内置 reader 随后会重新填充。</p>
    <output aria-live="polite">{{ status }}</output>
    <div v-if="failed">
      <Button label="重试保存" size="small" @click="flush" />
      <Button v-if="initial" label="放弃未保存的修改" size="small" variant="text" @click="emit('discard')" />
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
.prefs input[type=password] { width: min(19em, 65vw); padding: 7px 9px; color: var(--text); background: var(--input);
  border: 1px solid var(--input-border); border-radius: var(--radius); font: inherit; }
.prefs input[type=number] { min-height: 32px; padding: 5px 7px; color: var(--text); background: var(--input);
  border: 1px solid var(--input-border); border-radius: var(--radius); font: inherit; }
.prefs input:disabled { opacity: .62; }
.prefs .p-togglebutton { padding: 3px; }
.prefs .p-togglebutton-content { padding: 4px 9px; }
</style>
