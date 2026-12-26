<script setup lang="ts">
import { computed, onUnmounted, ref, shallowRef, watch } from 'vue'
import Button from 'openvue/button'
import PhotoCell from '../../PhotoCell.vue'
import Glyph from '../../Glyph.vue'
import { curio, message, type Photo } from '../../curio.ts'
import type { Settings } from '../../lib/settings.ts'
import { vThumb } from '../../thumbnails.ts'
import type { photoList } from '../../photos.ts'
import {
  faceModelKey, match, normalizeFaceSettings, remember, scanForModel, setModelScan, stamp, validScan,
  visiblePeople, type Person, type Scan,
} from './matching.ts'
import { createScanner } from './inference.ts'
import { isFaceModelDownloaded } from './modelAssets.ts'

const props = defineProps<{ list: ReturnType<typeof photoList>, active: boolean, settings: Settings }>()
const emit = defineEmits<{ more: [] }>()
const photos = computed(() => props.list.photos)
const groups = shallowRef<Person[]>([])
const scans = new Map<string, Scan>()
const index = new Map<string, Person>()
const ready = ref(false), modelReady = ref(false), busy = ref(false), confirmClear = ref(false)
const scanned = ref(0), stored = ref(0)
const status = ref('读取本机索引…'), error = ref('')
const selected = ref(''), name = ref(''), filter = ref(''), mergeTarget = ref('')
const person = computed(() => groups.value.find(group => group.id === selected.value))
const results = computed(() => groups.value.filter(group => group.name.toLowerCase().includes(filter.value.trim().toLowerCase())))
const mergeOptions = computed(() => {
  const ids = new Set(person.value?.photos.map(photo => photo.id))
  return groups.value.filter(group => group.id !== selected.value && !group.photos.some(photo => ids.has(photo.id)))
})
const normalized = computed(() => normalizeFaceSettings(props.settings))
const selectedModel = computed(() => props.settings.faceModel)
const selectedModelKey = computed(() => faceModelKey(selectedModel.value, normalized.value.faceMinDetection))
const modelStatus = computed(() => modelReady.value ? '' : `所选模型 ${selectedModel.value} 尚未下载，请先在设置中下载模型。`)
let disposed = false
let controller: AbortController | undefined
let readCount = 0
let reading = false

function rebuild() {
  index.clear()
  let count = 0
  for (const photo of photos.value) {
    const faces = scanForModel(scans.get(photo.id), selectedModel.value, normalized.value.faceMinDetection, stamp(photo))
    if (faces) {
      count++
      remember(index, photo, faces, selectedModelKey.value)
    }
  }
  scanned.value = count
  stored.value = scans.size
  groups.value = visiblePeople(index, normalized.value.faceMinCount).sort((a, b) => b.photos.length - a.photos.length)
}
async function checkModel() {
  const model = selectedModel.value
  modelReady.value = model === 'builtin'
  if (model === 'builtin') return
  try {
    const available = await isFaceModelDownloaded(model)
    if (!disposed && model === selectedModel.value) modelReady.value = available
  } catch {
    if (!disposed && model === selectedModel.value) modelReady.value = false
  }
}
async function read() {
  if (reading) return
  reading = true
  ready.value = false
  error.value = ''
  try {
    while (readCount < photos.value.length) {
      const ids = photos.value.slice(readCount, readCount + 100).map(photo => photo.id)
      const data = await curio.plugin.itemState.getMany({ ids })
      if (disposed) return
      for (const id of ids) {
        const record = data[id]
        if (record == null) continue
        if (!validScan(record)) throw Error('当前库含不兼容的索引，已停止读取以防覆盖。')
        scans.set(id, record)
      }
      readCount += ids.length
    }
    rebuild()
    ready.value = true
    status.value = ''
  } catch (e) { error.value = '无法读取人物索引，' + message(e); status.value = '' }
  finally { reading = false }
}
watch(photos, () => { void read() }, { immediate: true })
watch(() => props.settings, () => {
  controller?.abort()
  void checkModel()
  rebuild()
}, { deep: true, immediate: true })

async function save(id: string, value: Scan | null) {
  if (value && new TextEncoder().encode(JSON.stringify(value)).length > 65536) throw Error('单张照片索引超出 64 KiB')
  await curio.plugin.itemState.set({ id, value })
  if (value) scans.set(id, value)
  else scans.delete(id)
}
async function scan() {
  if (!ready.value || !modelReady.value || busy.value) return
  const model = selectedModel.value
  const threshold = normalized.value.faceMinDetection
  const distance = normalized.value.faceMaxDistance
  const minCount = normalized.value.faceMinCount
  const modelKey = faceModelKey(model, threshold)
  const pending = photos.value.filter(photo => !scanForModel(scans.get(photo.id), model, threshold, stamp(photo)))
  if (!pending.length) return
  busy.value = true
  confirmClear.value = false
  error.value = ''
  controller = new AbortController()
  const { signal } = controller
  let scanner: Awaited<ReturnType<typeof createScanner>> | undefined
  let completed = 0, failed = 0
  try {
    status.value = `正在加载 ${model} 模型…`
    scanner = await createScanner(signal, model, threshold)
    for (const photo of pending) {
      signal.throwIfAborted()
      if (model !== selectedModel.value || modelKey !== selectedModelKey.value) { controller.abort(); break }
      status.value = `正在扫描 ${model} · ${completed + failed + 1} / ${pending.length}`
      try {
        const faces = await scanner.identify(photo.id)
        signal.throwIfAborted()
        match(index, faces, distance, modelKey)
        await save(photo.id, setModelScan(scans.get(photo.id), model, threshold, stamp(photo), faces))
        remember(index, photo, faces, modelKey)
        scanned.value++
        completed++
      } catch (e) {
        if (signal.aborted) break
        failed++
        error.value = '有照片未完成识别，' + message(e, 'files.read')
        if (failed >= 3 && !completed) break
      }
      await new Promise(resolve => setTimeout(resolve, 0))
    }
  } catch (e) {
    if (!signal.aborted) error.value = '识别启动失败，请检查 face-runtime 组件、模型下载和 WebAssembly 支持。' + message(e)
  } finally {
    await scanner?.close()
    rebuild()
    status.value = `${signal.aborted ? '已停止' : model + ' 扫描完成'} · 已处理 ${completed} 张，失败 ${failed} 张`
    busy.value = false
    controller = undefined
  }
}

async function edit(mode: 'name' | 'split' | 'merge' | 'clear', item?: Photo) {
  if (busy.value) return
  const target = mode === 'merge' ? mergeOptions.value.find(group => group.id === mergeTarget.value) : undefined
  if (mode === 'merge' && !target) return
  const targets = mode === 'clear' ? photos.value : item ? [item] : person.value?.photos ?? []
  busy.value = true
  confirmClear.value = false
  error.value = status.value = ''
  try {
    for (const photo of targets) {
      if (disposed) break
      const scan = scans.get(photo.id)
      if (!scan) continue
      if (mode === 'clear') await save(photo.id, null)
      else {
        const update = (faces: Scan['faces']) => faces.map(face => face.person !== selected.value ? face : mode === 'split'
          ? { ...face, person: crypto.randomUUID(), name: '' }
          : mode === 'merge' && target ? { ...face, person: target.id, name: target.name || face.name }
          : { ...face, name: name.value.trim().slice(0, 48) })
        await save(photo.id, {
          ...scan,
          faces: update(scan.faces),
          modelScans: scan.modelScans && Object.fromEntries(Object.entries(scan.modelScans).map(([key, faces]) => [key, update(faces)])),
        })
      }
    }
    status.value = mode === 'clear' ? '已清除当前结果的人脸索引' : mode === 'merge' ? '已合并当前加载的照片' : '已保存'
    if (mode === 'merge') { selected.value = ''; mergeTarget.value = '' }
  } catch (e) { error.value = '更改未全部保存，' + message(e) }
  finally { rebuild(); busy.value = false }
}

function portrait(group: Person) {
  const { cx, cy, width, height } = group.cover
  const photo = group.photos[0]
  const aspect = (photo.width || 1) / (photo.height || 1)
  const size = Math.max(width * aspect, height, .01) * 1.55
  return { width: aspect * 100 / size + '%', height: 100 / size + '%', transform: `translate(${-cx * 100}%,${-cy * 100}%)` }
}
watch(() => props.active, value => { if (!value) controller?.abort() })
onUnmounted(() => { disposed = true; controller?.abort() })
</script>

<template>
  <div class="scroller people">
    <template v-if="!person">
      <div class="people-actions">
        <h2>人物 <small>{{ groups.length }} 组 · 已扫描 {{ scanned }} / {{ photos.length }} 张</small></h2>
        <Button v-if="busy && controller" label="停止扫描" size="small" variant="outlined" @click="controller.abort()" />
        <Button v-else :disabled="!ready || !modelReady || busy || scanned === photos.length" size="small" @click="scan">
          <Glyph name="user-scan" />{{ scanned === photos.length && ready ? '已全部扫描' : scanned ? '继续扫描' : '开始扫描' }}
        </Button>
        <Button v-if="stored" label="清除索引" size="small" variant="text" :disabled="busy" @click="confirmClear = true" />
        <Button v-if="!ready && error" label="重试" @click="read" />
        <input v-if="groups.length" type="search" v-model="filter" class="people-search" aria-label="搜索人物" placeholder="搜索人物姓名" />
      </div>
      <p v-if="modelStatus" role="status">{{ modelStatus }}</p>
      <details class="people-note">
        <summary>扫描说明 · 当前模型 {{ settings.faceModel }}</summary>
        <p>检测阈值 {{ normalized.faceMinDetection.toFixed(2) }}；最大识别距离 {{ normalized.faceMaxDistance.toFixed(2) }}；最少识别次数 {{ normalized.faceMinCount }}。模型与阈值在设置中调整。只扫描当前相册和搜索结果中的照片，离开人物页可暂停。分组按余弦距离归并，同一合照不会把两张脸归入同组。</p>
      </details>
      <progress v-if="busy && controller" :max="photos.length" :value="scanned"></progress>
      <div v-if="confirmClear" class="people-actions confirm" role="alert">
        将删除当前已加载的 {{ stored }} 张照片的特征、分组和姓名。同一照片在其他相册中的索引也会删除，原图不变。
        <Button label="确认清除" size="small" severity="danger" @click="edit('clear')" />
        <Button label="取消" size="small" variant="text" @click="confirmClear = false" />
      </div>
    </template>
    <div v-else class="people-actions">
      <Button label="全部人物" variant="text" :disabled="busy" @click="selected = ''" />
      <input type="text" v-model="name" placeholder="输入人物姓名" aria-label="人物姓名" maxlength="48" :disabled="busy" @keydown.enter.prevent="edit('name')" />
      <Button label="保存姓名" size="small" :disabled="busy" @click="edit('name')" />
      <small>当前分组 · {{ person.photos.length }} 张</small>
    </div>
    <div v-if="person && mergeOptions.length" class="people-actions">
      <select v-model="mergeTarget" aria-label="合并目标人物" :disabled="busy">
        <option value="">选择合并目标</option>
        <option v-for="group in mergeOptions" :key="group.id" :value="group.id">{{ group.name || '未命名 · ' + group.id.slice(0, 8) }} · {{ group.photos.length }} 张</option>
      </select>
      <Button label="合并当前分组" size="small" variant="outlined" :disabled="busy || !mergeTarget" @click="edit('merge')" />
    </div>
    <p v-if="status" role="status">{{ status }}</p>
    <p v-if="error" role="alert">{{ error }}</p>
    <div v-if="person" class="grid">
      <div v-for="photo in person.photos" :key="photo.id">
        <PhotoCell :photo="photo" />
        <Button v-if="person.photos.length > 1" size="small" label="移出此组" variant="text" :disabled="busy" @click="edit('split', photo)" />
      </div>
    </div>
    <template v-else-if="groups.length">
      <div class="people-grid">
        <button v-for="group in results" :key="group.id" type="button" class="person" :disabled="busy"
          @click="selected = group.id; name = group.name; status = ''">
          <span class="portrait"><img v-thumb :data-id="group.photos[0].id" :style="portrait(group)" alt="" /></span>
          <strong>{{ group.name || '未命名' }}</strong><small>{{ group.photos.length }} 张照片</small>
        </button>
      </div>
      <p v-if="!results.length">没有匹配的人物。</p>
    </template>
    <div v-else-if="ready && !busy && !error" class="empty">
      <Glyph name="users" />{{ !photos.length ? '当前范围没有照片' : scanned ? '尚未识别到足够多的重复人脸' : '点击「开始扫描」，将相似面孔归到一组。' }}
    </div>
    <div v-if="!person && list.more" class="more">
      <Button :label="list.loading ? '加载中…' : '加载更多照片'" variant="outlined" :disabled="busy || !ready || list.loading" @click="emit('more')" />
    </div>
  </div>
</template>

<style>
.people { padding-top: 14px; }
.people-search { margin-left: auto; width: min(220px, 60vw); padding: 6px 10px; color: var(--text);
  background: var(--input); border: 1px solid var(--input-border); border-radius: var(--round); font: inherit; }
.people-note { margin: 0 0 10px; color: var(--text-muted); font-size: .92rem; }
.people-note summary { cursor: pointer; width: fit-content; }
.people-note p { margin: 6px 0 0; }
.people-actions { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin: 0 0 12px; }
.people-actions h2 { margin: 0 auto 0 0; }
.people p { color: var(--text-muted); line-height: 1.65; }
.people p[role=alert] { color: var(--danger); }
.people progress { width: 100%; accent-color: var(--accent); }
.people input { max-width: 100%; }
.people .confirm { background: var(--surface-2); border-radius: var(--radius); padding: 12px; }
.people-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(132px,1fr)); margin-top: 6px; gap: 12px; }
.person { display: grid; justify-items: center; gap: 4px; min-width: 0; padding: 10px; border: 0; color: var(--text); background: transparent; border-radius: var(--radius); }
.person:hover { background: var(--hover); }
.person strong { max-width: 100%; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.portrait { position: relative; width: 100%; max-width: 132px; aspect-ratio: 1; border-radius: 50%; background: var(--surface-2); overflow: hidden; margin-bottom: 6px; }
.portrait img { position: absolute; left: 50%; top: 50%; max-width: none; }
</style>
