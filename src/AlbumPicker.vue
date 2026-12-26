<script setup lang="ts">
import { onUnmounted, ref } from 'vue'
import { curio, message } from './curio.ts'
import { all, albumOptions, type Album } from './lib/albums.ts'
import { ALBUM_CHANNEL, ALBUM_STATE_KEY } from './lib/config.ts'
import { subscribeLocale } from './lib/i18n.ts'
import { t } from './lib/useT.ts'
const emit = defineEmits<{ change: [album: Album | undefined] }>()
const key = ALBUM_STATE_KEY
const options = ref([all])
const selected = ref('')
const error = ref('')
const busy = ref(false)
let channel: BroadcastChannel | undefined
let revision = 0
let current: Album | undefined
let initialized = false
function apply(value: string) {
  const album = options.value.find(a => a.key === value)
  selected.value = value
  if (!album) error.value = t('album.unavailable')
  if (!initialized || current?.key !== album?.key || current?.query !== album?.query) {
    initialized = true
    current = album
    emit('change', album)
  }
}
async function reload() {
  const id = ++revision
  busy.value = true
  error.value = ''
  try {
    const [state, folders, roots] = await Promise.all([
      curio.plugin.state.get({ key }),
      curio.folder.list().catch(e => { error.value = message(e,'metadata.read'); return [] }),
      curio.location.list().catch(e => { error.value = message(e,'metadata.read'); return [] }),
    ])
    if (id !== revision) return
    options.value = albumOptions(folders, roots)
    apply(state.value == null ? '' : String(state.value))
  } catch (e) {
    if (id !== revision) return
    error.value = t('album.readFailed', { error: message(e) })
    emit('change', undefined)
    initialized = false
  } finally {
    if (id === revision) busy.value = false
  }
}
async function save(event: Event) {
  const input = event.target as HTMLSelectElement
  const value = input.value
  if (!options.value.some(a => a.key === value)) return
  busy.value = true
  error.value = ''
  try {
    await curio.plugin.state.set({ key, value: value || null })
    apply(value)
    channel?.postMessage('reload')
  } catch (e) {
    input.value = selected.value
    error.value = t('album.saveFailed', { error: message(e) })
  } finally { busy.value = false }
}
try {
  channel = new BroadcastChannel(ALBUM_CHANNEL)
  channel.onmessage = () => { if (!busy.value) void reload() }
} catch { /* opaque origins reload on show */ }
const show = curio.on('plugin.show', () => { if (!busy.value) void reload() })
const offLocale = subscribeLocale(() => { if (!busy.value) void reload() })
onUnmounted(() => { revision++; show.close(); offLocale(); channel?.close() })
void reload()
</script>

<template>
  <span class="album-choice">
    <select :value="selected" :aria-label="t('album.folder')" :title="t('album.folderTitle')" :disabled="busy" @change="save">
      <option v-if="!options.some(o => o.key === selected)" :value="selected">{{ t('album.unavailableOption') }}</option>
      <option v-for="o in options" :key="o.key" :value="o.key">{{ o.label }}</option>
    </select>
    <button v-if="error" type="button" class="picker-error" @click="reload">{{ error }} {{ t('common.retry') }}</button>
  </span>
</template>

<style>
.album-choice { display: inline-flex; align-items: center; flex-wrap: wrap; gap: 5px; min-width: 0; }
.album-choice select { width: clamp(128px, 22vw, 260px); max-width: 100%; text-overflow: ellipsis; }
.picker-error { background: none; border: 0; color: var(--danger); }
</style>
