<script setup lang="ts">
import { computed, onUnmounted, ref, shallowRef, watch } from 'vue'
import Button from 'openvue/button'
import Skeleton from 'openvue/skeleton'
import Message from 'openvue/message'
import { curio } from './curio.ts'
import { normalizeSettings, type TabName } from './lib/settings.ts'
import { photoList, loadPhotos, indexHint } from './photos.ts'
import { notice, pauseThumbs, resetThumbs } from './thumbnails.ts'
import Glyph from './Glyph.vue'
import Settings from './Settings.vue'
import { albumOptions, type Album } from './lib/albums.ts'
import People from './features/faces/People.vue'
import Timeline from './Timeline.vue'
import Explore from './Explore.vue'
import MapPane from './MapPane.vue'
import './view.css'
import { ALBUM_CHANNEL, ALBUM_STATE_KEY, LIMITS } from './lib/config.ts'
import { setLanguagePref, subscribeLocale } from './lib/i18n.ts'
import { t } from './lib/useT.ts'
import type { MessageKey } from './locales/zh-CN.ts'
import EmptyState from './ui/EmptyState.vue'
import IconButton from './ui/IconButton.vue'
import Lightbox from './ui/Lightbox.vue'

const tabs = [
  { key: 'timeline', labelKey: 'tab.timeline', icon: 'photo' },
  { key: 'explore', labelKey: 'tab.explore', icon: 'compass' },
  { key: 'map', labelKey: 'tab.map', icon: 'map' },
  { key: 'people', labelKey: 'tab.people', icon: 'users' },
] as const satisfies readonly { key: TabName, labelKey: MessageKey, icon: string }[]
const expanded = ref(false)
const toggleLabel = computed(() => t(expanded.value ? 'app.collapseSidebar' : 'app.expandSidebar'))
function closeOverlay() {
  if (expanded.value && window.matchMedia('(max-width: 640px)').matches) expanded.value = false
}
function navigate(key: TabName) {
  tab.value = key
  closeOverlay()
}
function moveFocus(event: KeyboardEvent, index: number) {
  const last = tabs.length - 1
  let next: number
  switch (event.key) {
    case 'ArrowUp': case 'ArrowLeft': next = index === 0 ? last : index - 1; break
    case 'ArrowDown': case 'ArrowRight': next = index === last ? 0 : index + 1; break
    case 'Home': next = 0; break
    case 'End': next = last; break
    default: return
  }
  event.preventDefault()
  document.getElementById('tab-' + tabs[next].key)?.focus()
}

const settings = ref(normalizeSettings())
const dialog = ref<HTMLDialogElement>()
const preferences = ref<InstanceType<typeof Settings>>()
const editing = ref(false)
const closing = ref(false)
function openSettings() {
  closeOverlay()
  editing.value = true
  dialog.value?.showModal()
}
function dismissSettings() {
  dialog.value?.close()
  editing.value = false
}
async function closeSettings() {
  if (closing.value) return
  closing.value = true
  const saved = await preferences.value?.flush()
  closing.value = false
  if (saved) dismissSettings()
  else dialog.value?.querySelector('output')?.scrollIntoView({ block: 'center' })
}
const tab = ref<TabName>('timeline')
const visible = ref(true)
const search = ref('')
const location = shallowRef<{ lat: number, lon: number, id?: string }>()
const fresh = () => ({ timeline: photoList(), explore: photoList(), map: photoList(), people: photoList() })
const pages = shallowRef(fresh())
const current = computed(() => pages.value[tab.value])
const ready = ref(false)
const album = shallowRef<Album>()
function setAlbum(value?: Album) {
  if (album.value?.key === value?.key && album.value?.query === value?.query && albumLoaded) return
  albumLoaded = true
  album.value = value
  if (ready.value) refresh()
}
let albumLoaded = false
let albumRevision = 0
async function loadAlbum() {
  const id = ++albumRevision
  try {
    const [state, folders, roots] = await Promise.all([
      curio.plugin.state.get({ key: ALBUM_STATE_KEY }),
      curio.folder.list().catch(() => []),
      curio.location.list().catch(() => []),
    ])
    if (id !== albumRevision || disposed) return
    const key = state.value == null ? '' : String(state.value)
    setAlbum(albumOptions(folders, roots).find(a => a.key === key))
  } catch {
    if (id === albumRevision && !disposed) setAlbum(undefined)
  }
}
let albumChannel: BroadcastChannel | undefined
try {
  albumChannel = new BroadcastChannel(ALBUM_CHANNEL)
  albumChannel.onmessage = () => { void loadAlbum() }
} catch { /* opaque origins reload on show */ }
void loadAlbum()
const offLocale = subscribeLocale(() => { void loadAlbum() })
let disposed = false
let timer: number | undefined

const status = computed(() => {
  const { total, photos, loading, ready, offset, error, fallback } = current.value
  if (!album.value) return t(albumLoaded ? 'app.albumUnavailable' : 'common.loading')
  if (tab.value === 'people' && !settings.value.faceEnabled) return t('app.faceDisabled')
  if (loading || !ready && !error) return offset && tab.value !== 'timeline' ? t('app.readProgress', { offset, total }) : t('common.loading')
  if (error) return t('app.loadFailed')
  if (tab.value === 'map') return t('app.mapStatus', { count: photos.length })
  if (tab.value === 'people') return t('app.peopleStatus', { total, loaded: photos.length })
  if (tab.value === 'explore') return total > photos.length
    ? t('app.exploreSample', { loaded: photos.length, total }) : t('app.totalPhotos', { total })
  return fallback ? indexHint() : t('app.peopleStatus', { total, loaded: photos.length })
})

function load(key: TabName) {
  if (!album.value || (key === 'people' && !settings.value.faceEnabled)) return
  const list = pages.value[key]
  return loadPhotos(list, key, search.value, settings.value.pageSize, album.value.query, () => disposed || list !== pages.value[key])
}
function refresh() {
  resetThumbs()
  location.value = undefined
  pages.value = fresh()
  void load('timeline')
  if (tab.value !== 'timeline') void load(tab.value)
}
function goToPlace(place: { lat: number, lon: number, id?: string }) {
  location.value = { lat: place.lat, lon: place.lon, id: place.id }
  tab.value = 'map'
}

watch(() => settings.value.faceEnabled, enabled => {
  pages.value = { ...pages.value, people: photoList() }
  if (ready.value && enabled && tab.value === 'people') void load('people')
})
async function enableFaces() {
  try {
    const updated = await curio.plugin.settings.set({ values: { faceEnabled: true } })
    settings.value = normalizeSettings({ ...settings.value, ...updated, faceEnabled: true })
  } catch { notice.value = t('app.faceSaveFailed') }
}
watch(tab, key => {
  if (ready.value && !pages.value[key].ready && !pages.value[key].error) void load(key)
})

const subscriptions = [
  curio.on('plugin.search', ({ data }) => {
    clearTimeout(timer)
    timer = window.setTimeout(() => {
      const text = String(data?.text ?? '').trim()
      if (search.value === text) return
      search.value = text
      if (ready.value) refresh()
    }, LIMITS.searchDebounceMs)
  }),
  curio.on('plugin.settingsChanged', ({ data }) => { settings.value = normalizeSettings(data); setLanguagePref(settings.value.language) }),
  curio.on('plugin.show', () => { visible.value = true; pauseThumbs(false); void loadAlbum() }),
  curio.on('plugin.hide', () => { visible.value = false; pauseThumbs(true) }),
]

async function init() {
  const original = settings.value
  try {
    const values = await curio.plugin.settings.get()
    if (original === settings.value) settings.value = normalizeSettings(values)
  } catch { /* keep defaults */ }
  if (disposed) return
  setLanguagePref(settings.value.language)
  tab.value = settings.value.defaultTab
  ready.value = true
  refresh()
}
void init()

onUnmounted(() => {
  disposed = true
  clearTimeout(timer)
  subscriptions.forEach(s => s.close())
  albumChannel?.close()
  offLocale()
  resetThumbs()
})
</script>

<template>
  <div class="album" :class="{ paused: !visible }" @keydown.esc="expanded = false">
    <div v-if="expanded" class="sidebar-shade" @click="expanded = false"></div>
    <nav class="sidebar" :class="{ expanded }" :aria-label="t('app.mainNav')">
      <div class="sidebar-head">
        <div v-if="expanded" class="brand"><Glyph name="library-photo" />DodoPhotos</div>
        <button type="button" class="side-button" :aria-label="toggleLabel"
          :aria-expanded="expanded" aria-controls="views" @click="expanded = !expanded">
          <Glyph :name="expanded ? 'layout-sidebar-left-collapse' : 'layout-sidebar-left-expand'" />
          <span class="side-label">{{ toggleLabel }}</span>
        </button>
      </div>
      <div id="views" role="tablist" :aria-label="t('app.views')" aria-orientation="vertical">
        <button v-for="(item, i) in tabs" :id="'tab-' + item.key" :key="item.key" type="button" class="side-button"
          role="tab" :aria-controls="'pane-' + item.key" :aria-selected="tab === item.key" :tabindex="tab === item.key ? 0 : -1"
          :aria-label="t(item.labelKey)" :disabled="!ready"
          @click="navigate(item.key)" @keydown="moveFocus($event, i)">
          <Glyph :name="item.icon" /><span class="side-label">{{ t(item.labelKey) }}</span>
        </button>
      </div>
      <div class="sidebar-foot">
        <button type="button" class="side-button" :aria-label="t('common.settings')" aria-haspopup="dialog" :disabled="!ready"
          @click="openSettings">
          <Glyph name="settings" /><span class="side-label">{{ t('common.settings') }}</span>
        </button>
      </div>
    </nav>
    <div class="workspace" @focusin="closeOverlay">
      <!-- Map keeps the full height: its search/filter/refresh float over the map. -->
      <header v-if="tab !== 'map'" class="top">
        <button v-if="album?.key" type="button" class="scope-chip" :title="t('app.albumScopeTitle', { label: album.label })"
          :aria-label="t('app.albumScopeAria')" @click="openSettings">
          <Glyph name="folder" /><span>{{ album.label }}</span>
        </button>
        <button v-else-if="albumLoaded && !album" type="button" class="scope-chip warn" :title="t('app.albumUnavailableTitle')"
          @click="openSettings"><Glyph name="folder" /><span>{{ t('app.albumUnavailableShort') }}</span></button>
        <span class="status" role="status">{{ status }}</span>
        <Button class="reload" size="small" variant="text" :disabled="!ready" :aria-label="t('common.refresh')" :title="t('common.refresh')" @click="refresh">
          <Glyph name="refresh" /><span>{{ t('common.refresh') }}</span>
        </Button>
      </header>
      <Message v-if="current.error" severity="error" class="banner">
        {{ t('app.tabLoadFailed', { tab: t(tabs.find(x => x.key === tab)!.labelKey), error: current.error }) }}
        <Button :label="t('common.retry')" size="small" variant="outlined" :disabled="current.loading" @click="load(tab)" />
      </Message>
      <div v-if="current.fallback && (tab === 'explore' || tab === 'people' || search)" class="hint">
        {{ tab === 'explore' ? indexHint() : '' }}{{ search ? t('app.searchFallback') : '' }}
      </div>
      <div v-if="notice || current.warning" class="hint" role="status">{{ notice || current.warning }}</div>
      <section v-for="item in tabs" v-show="tab === item.key" :id="'pane-' + item.key" :key="item.key" class="pane"
        role="tabpanel" :aria-labelledby="'tab-' + item.key" tabindex="0">
        <EmptyState v-if="!album">{{ t('app.albumReselect') }}
          <Button :label="t('app.openSettings')" size="small" @click="openSettings" /></EmptyState>
        <EmptyState v-else-if="item.key === 'people' && !settings.faceEnabled" icon="user-scan"><h2>{{ t('app.peopleIntroTitle') }}</h2>
          {{ t('app.peopleIntro') }}
          <Button :label="t('app.enableFaces')" @click="enableFaces" />
        </EmptyState>
        <template v-else-if="pages[item.key].ready">
          <Timeline v-if="item.key === 'timeline'" :list="pages.timeline" :search="search"
            :active="tab === item.key && visible" @more="load('timeline')" />
          <Explore v-else-if="item.key === 'explore'" :scope="album.query" :photos="pages.explore.photos" :fallback="pages.explore.fallback"
            :settings="settings" @locate="goToPlace" />
          <People v-else-if="item.key === 'people'" :list="pages.people" :active="tab === 'people' && visible" :settings="settings"
            @more="load('people')" />
          <MapPane v-else :list="pages.map" :active="tab === 'map' && visible" :settings="settings"
            :location="location" :scope-label="album.key ? album.label : undefined"
            @locate="goToPlace" @refresh="refresh" @open-settings="openSettings" />
        </template>
        <div v-else-if="!pages[item.key].error" class="grid skeletons" aria-busy="true">
          <Skeleton v-for="i in (item.key === 'timeline' ? 12 : 8)" :key="i" height="auto" class="placeholder" />
        </div>
      </section>
    </div>
  </div>
  <Lightbox />
  <dialog ref="dialog" class="settings-dialog" aria-labelledby="settings-title" @cancel.prevent="closeSettings">
    <header>
      <h2 id="settings-title">{{ t('common.settings') }}</h2>
      <IconButton icon="x" :label="t('app.closeSettings')" :disabled="closing" @click="closeSettings" />
    </header>
    <Settings v-if="editing" ref="preferences" :initial="settings" :inert="closing"
      @saved="settings = { ...settings, ...$event }; setLanguagePref(settings.language)" @discard="dismissSettings" />
  </dialog>
</template>
