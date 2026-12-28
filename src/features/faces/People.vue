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
import { LIMITS } from '../../lib/config.ts'
import { t } from '../../lib/useT.ts'
import EmptyState from '../../ui/EmptyState.vue'

const props = defineProps<{ list: ReturnType<typeof photoList>, active: boolean, settings: Settings, initialPerson?: string }>()
const emit = defineEmits<{ more: [] }>()
const photos = computed(() => props.list.photos)
const groups = shallowRef<Person[]>([])
const scans = new Map<string, Scan>()
const index = new Map<string, Person>()
const ready = ref(false), modelReady = ref(false), busy = ref(false), confirmClear = ref(false)
const scanned = ref(0), stored = ref(0)
const status = ref(t('people.reading')), error = ref('')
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
const modelStatus = computed(() => modelReady.value ? '' : t('people.modelMissing', { model: selectedModel.value }))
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
        if (!validScan(record)) throw Error(t('people.incompatible'))
        scans.set(id, record)
      }
      readCount += ids.length
    }
    rebuild()
    ready.value = true
    status.value = ''
  } catch (e) { error.value = t('people.readFailed', { error: message(e) }); status.value = '' }
  finally { reading = false }
}
watch(photos, () => { void read() }, { immediate: true })
watch(() => props.settings, () => {
  controller?.abort()
  void checkModel()
  rebuild()
}, { deep: true, immediate: true })

async function save(id: string, value: Scan | null) {
  if (value && new TextEncoder().encode(JSON.stringify(value)).length > LIMITS.itemStateMaxBytes) throw Error(t('people.tooLarge'))
  await curio.plugin.itemState.set({ id, value })
  if (value) scans.set(id, value)
  else scans.delete(id)
}
async function scan() {
  if (!modelReady.value || busy.value) return
  // Photos auto-load in batches; wait for the full set + index read so one
  // scan covers everything without manual paging.
  busy.value = true
  try {
    while (!disposed && (props.list.loading || props.list.more || !ready.value)) {
      status.value = t('people.loadingAll', { loaded: photos.value.length, total: props.list.total })
      if (props.list.more && !props.list.loading) emit('more')
      await new Promise(resolve => setTimeout(resolve, 120))
      if (props.list.error) throw Error(props.list.error)
    }
  } catch (e) {
    error.value = t('people.readFailed', { error: message(e) })
    busy.value = false
    return
  }
  busy.value = false
  if (!ready.value) return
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
    status.value = t('people.loadingModel', { model })
    scanner = await createScanner(signal, model, threshold)
    for (const photo of pending) {
      signal.throwIfAborted()
      if (model !== selectedModel.value || modelKey !== selectedModelKey.value) { controller.abort(); break }
      status.value = t('people.scanning', { model, current: completed + failed + 1, total: pending.length })
      try {
        const faces = await scanner.identify(photo.id)
        signal.throwIfAborted()
        match(index, faces, distance, modelKey)
        await save(photo.id, setModelScan(scans.get(photo.id), model, threshold, stamp(photo), faces))
        remember(index, photo, faces, modelKey)
        scanned.value++
        completed++
        if (completed % 25 === 0) rebuild()
      } catch (e) {
        if (signal.aborted) break
        failed++
        error.value = t('people.someFailed', { error: message(e, 'files.read') })
        if (failed >= 3 && !completed) break
      }
      await new Promise(resolve => setTimeout(resolve, 0))
    }
  } catch (e) {
    if (!signal.aborted) error.value = t('people.startFailed', { error: message(e) })
  } finally {
    await scanner?.close()
    rebuild()
    status.value = t('people.scanSummary', { state: signal.aborted ? t('people.stopped') : t('people.scanDone', { model }), done: completed, failed })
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
    status.value = t(mode === 'clear' ? 'people.cleared' : mode === 'merge' ? 'people.merged' : 'settings.saved')
    if (mode === 'merge') { selected.value = ''; mergeTarget.value = '' }
  } catch (e) { error.value = t('people.savePartial', { error: message(e) }) }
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
// Jumped here from Explore's people row: open that person once groups load.
watch([() => props.initialPerson, groups], ([id]) => {
  if (!id) return
  const group = groups.value.find(g => g.id === id)
  if (group) { selected.value = group.id; name.value = group.name }
}, { immediate: true })
onUnmounted(() => { disposed = true; controller?.abort() })
</script>

<template>
  <div class="scroller people">
    <template v-if="!person">
      <div class="people-actions">
        <h2>{{ t('people.title') }} <small>{{ t('people.meta', { groups: groups.length, scanned, total: list.total || photos.length }) }}</small></h2>
        <Button v-if="busy && controller" :label="t('people.stopScan')" size="small" variant="outlined" @click="controller.abort()" />
        <Button v-else :disabled="!modelReady || busy || (ready && !list.more && scanned === photos.length && photos.length > 0)" size="small" @click="scan">
          <Glyph name="user-scan" />{{ t(ready && !list.more && scanned === photos.length && photos.length ? 'people.allScanned' : scanned ? 'people.continueScan' : 'people.startScan') }}
        </Button>
        <Button v-if="stored" :label="t('people.clearIndex')" size="small" variant="text" :disabled="busy" @click="confirmClear = true" />
        <Button v-if="!ready && error" :label="t('common.retry')" @click="read" />
        <input v-if="groups.length" type="search" v-model="filter" class="people-search ui-input" :aria-label="t('people.searchAria')" :placeholder="t('people.searchPlaceholder')" />
      </div>
      <p v-if="modelStatus" role="status">{{ modelStatus }}</p>
      <progress v-if="busy" :max="list.total || photos.length" :value="scanned"></progress>
      <div v-if="confirmClear" class="people-actions ui-actions confirm" role="alert">
        {{ t('people.clearConfirm', { count: stored }) }}
        <Button :label="t('people.confirmClear')" size="small" severity="danger" @click="edit('clear')" />
        <Button :label="t('common.cancel')" size="small" variant="text" @click="confirmClear = false" />
      </div>
    </template>
    <div v-else class="people-actions">
      <Button :label="t('people.all')" variant="text" :disabled="busy" @click="selected = ''" />
      <input type="text" v-model="name" :placeholder="t('people.namePlaceholder')" :aria-label="t('people.nameAria')" maxlength="48" :disabled="busy" @keydown.enter.prevent="edit('name')" />
      <Button :label="t('people.saveName')" size="small" :disabled="busy" @click="edit('name')" />
      <small>{{ t('people.groupPhotos', { count: person.photos.length }) }}</small>
    </div>
    <div v-if="person && mergeOptions.length" class="people-actions">
      <select v-model="mergeTarget" :aria-label="t('people.mergeTarget')" :disabled="busy">
        <option value="">{{ t('people.chooseMerge') }}</option>
        <option v-for="group in mergeOptions" :key="group.id" :value="group.id">{{ group.name || t('people.unnamedId', { id: group.id.slice(0, 8) }) }} · {{ t('common.photos', { count: group.photos.length }) }}</option>
      </select>
      <Button :label="t('people.merge')" size="small" variant="outlined" :disabled="busy || !mergeTarget" @click="edit('merge')" />
    </div>
    <p v-if="status" role="status">{{ status }}</p>
    <p v-if="error" role="alert">{{ error }}</p>
    <div v-if="person" class="grid">
      <div v-for="photo in person.photos" :key="photo.id">
        <PhotoCell :photo="photo" />
        <Button v-if="person.photos.length > 1" size="small" :label="t('people.split')" variant="text" :disabled="busy" @click="edit('split', photo)" />
      </div>
    </div>
    <template v-else-if="groups.length">
      <div class="people-grid">
        <button v-for="group in results" :key="group.id" type="button" class="person" :disabled="busy"
          @click="selected = group.id; name = group.name; status = ''">
          <span class="portrait"><img v-thumb :data-id="group.photos[0].id" :style="portrait(group)" alt="" draggable="false" /></span>
          <strong>{{ group.name || t('people.unnamed') }}</strong><small>{{ t('people.photoCount', { count: group.photos.length }) }}</small>
        </button>
      </div>
      <p v-if="!results.length">{{ t('people.noMatch') }}</p>
    </template>
    <EmptyState v-else-if="ready && !busy && !error" icon="users">{{ t(!photos.length ? 'people.emptyNone' : scanned ? 'people.emptyFew' : 'people.emptyStart') }}
    </EmptyState>
  </div>
</template>

<style>
.people { padding-top: 14px; }
.people-search { margin-left: auto; width: min(220px, 60vw); border-radius: var(--round); }
.people-actions { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin: 0 0 12px; }
.people-actions h2 { margin: 0 auto 0 0; }
.people p { color: var(--text-muted); line-height: 1.65; }
.people p[role=alert] { color: var(--danger); }
.people progress { width: 100%; }
.people input { max-width: 100%; }
.people .confirm { background: var(--surface-2); border-radius: var(--radius); padding: 12px; }
.people-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(132px,1fr)); margin-top: 6px; gap: 12px; }
.person { display: grid; justify-items: center; gap: 4px; min-width: 0; padding: 10px; border: 0; color: var(--text); background: transparent; border-radius: var(--radius); }
.person:hover { background: var(--hover); }
.person strong { max-width: 100%; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.portrait { position: relative; width: 100%; max-width: 132px; aspect-ratio: 1; border-radius: 50%; background: var(--surface-2); overflow: hidden; margin-bottom: 6px; }
.portrait img { position: absolute; left: 50%; top: 50%; max-width: none; }
</style>
