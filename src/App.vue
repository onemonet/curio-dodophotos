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

const tabs = [
  { key: 'timeline', label: '时间线', icon: 'photo' },
  { key: 'explore', label: '探索', icon: 'compass' },
  { key: 'map', label: '地图', icon: 'map' },
  { key: 'people', label: '人物', icon: 'users' },
] as const
const expanded = ref(false)
const toggleLabel = computed(() => expanded.value ? '收起侧边栏' : '展开侧边栏')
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
const location = shallowRef<{ lat: number, lon: number }>()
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
      curio.plugin.state.get({ key: 'album.v1' }),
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
  albumChannel = new BroadcastChannel('net.onemo.dodophotos.album')
  albumChannel.onmessage = () => { void loadAlbum() }
} catch { /* opaque origins reload on show */ }
void loadAlbum()
let disposed = false
let timer: number | undefined

const status = computed(() => {
  const { total, photos, loading, ready, offset, error, fallback } = current.value
  if (!album.value) return albumLoaded ? '相册不可用，请在设置中重新选择' : '加载中…'
  if (tab.value === 'people' && !settings.value.faceEnabled) return '本机识别已关闭'
  if (loading || !ready && !error) return offset && tab.value !== 'timeline' ? `已读取 ${offset} / ${total} 张` : '加载中…'
  if (error) return '加载失败'
  if (tab.value === 'map') return `${photos.length} 张带坐标的照片`
  if (tab.value === 'people') return `共 ${total} 张照片，已加载 ${photos.length} 张`
  if (tab.value === 'explore') return total > photos.length
    ? `探索基于最近 ${photos.length} 张（共 ${total} 张）` : `共 ${total} 张照片`
  return fallback ? indexHint : `共 ${total} 张照片，已加载 ${photos.length} 张`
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
function goToPlace(place: { lat: number, lon: number }) {
  location.value = { lat: place.lat, lon: place.lon }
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
  } catch { notice.value = '无法保存人脸识别设置，请在设置 › 插件中启用。' }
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
    }, 300)
  }),
  curio.on('plugin.settingsChanged', ({ data }) => { settings.value = normalizeSettings(data) }),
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
  resetThumbs()
})
</script>

<template>
  <div class="album" :class="{ paused: !visible }" @keydown.esc="expanded = false">
    <div v-if="expanded" class="sidebar-shade" @click="expanded = false"></div>
    <nav class="sidebar" :class="{ expanded }" aria-label="主导航">
      <div class="sidebar-head">
        <div v-if="expanded" class="brand"><Glyph name="library-photo" />DodoPhotos</div>
        <button type="button" class="side-button" :aria-label="toggleLabel"
          :aria-expanded="expanded" aria-controls="views" @click="expanded = !expanded">
          <Glyph :name="expanded ? 'layout-sidebar-left-collapse' : 'layout-sidebar-left-expand'" />
          <span class="side-label">{{ toggleLabel }}</span>
        </button>
      </div>
      <div id="views" role="tablist" aria-label="相册视图" aria-orientation="vertical">
        <button v-for="(t, i) in tabs" :id="'tab-' + t.key" :key="t.key" type="button" class="side-button"
          role="tab" :aria-controls="'pane-' + t.key" :aria-selected="tab === t.key" :tabindex="tab === t.key ? 0 : -1"
          :aria-label="t.label" :disabled="!ready"
          @click="navigate(t.key)" @keydown="moveFocus($event, i)">
          <Glyph :name="t.icon" /><span class="side-label">{{ t.label }}</span>
        </button>
      </div>
      <div class="sidebar-foot">
        <button type="button" class="side-button" aria-label="设置" aria-haspopup="dialog" :disabled="!ready"
          @click="openSettings">
          <Glyph name="settings" /><span class="side-label">设置</span>
        </button>
      </div>
    </nav>
    <div class="workspace" @focusin="closeOverlay">
      <header class="top">
        <button v-if="album?.key" type="button" class="scope-chip" :title="'当前相册范围：' + album.label + '（含子文件夹），点击在设置中更改'"
          aria-label="当前相册范围，点击在设置中更改" @click="openSettings">
          <Glyph name="folder" /><span>{{ album.label }}</span>
        </button>
        <button v-else-if="albumLoaded && !album" type="button" class="scope-chip warn" title="原相册不可用，点击在设置中重新选择"
          @click="openSettings"><Glyph name="folder" /><span>相册不可用</span></button>
        <span class="status" role="status">{{ status }}</span>
        <Button class="reload" size="small" variant="text" :disabled="!ready" aria-label="刷新" title="刷新" @click="refresh">
          <Glyph name="refresh" /><span>刷新</span>
        </Button>
      </header>
      <Message v-if="current.error" severity="error" class="banner">
        {{ tabs.find(t => t.key === tab)?.label }}加载失败，{{ current.error }}
        <Button label="重试" size="small" variant="outlined" :disabled="current.loading" @click="load(tab)" />
      </Message>
      <div v-if="current.fallback && (tab === 'explore' || tab === 'people' || search)" class="hint">
        {{ tab === 'explore' ? indexHint : '' }}{{ search ? ' 当前显示相册范围内全部图片，搜索条件未生效。' : '' }}
      </div>
      <div v-if="notice || current.warning" class="hint" role="status">{{ notice || current.warning }}</div>
      <section v-for="t in tabs" v-show="tab === t.key" :id="'pane-' + t.key" :key="t.key" class="pane"
        role="tabpanel" :aria-labelledby="'tab-' + t.key" tabindex="0">
        <div v-if="!album" class="empty">原相册不可用，请在设置中重新选择相册范围。
          <Button label="打开设置" size="small" @click="openSettings" /></div>
        <div v-else-if="t.key === 'people' && !settings.faceEnabled" class="empty">
          <Glyph name="user-scan" /><h2>按人物浏览照片</h2>
          在本机识别并分组，启用后需要手动扫描。特征和姓名保存在当前资料库，随库备份。关闭识别会保留数据。
          <Button label="启用本机人脸识别" @click="enableFaces" />
        </div>
        <template v-else-if="pages[t.key].ready">
          <Timeline v-if="t.key === 'timeline'" :list="pages.timeline" :search="search"
            :active="tab === t.key && visible" @more="load('timeline')" />
          <Explore v-else-if="t.key === 'explore'" :scope="album.query" :photos="pages.explore.photos" :fallback="pages.explore.fallback"
            :settings="settings" @locate="goToPlace" />
          <People v-else-if="t.key === 'people'" :list="pages.people" :active="tab === 'people' && visible" :settings="settings"
            @more="load('people')" />
          <MapPane v-else :list="pages.map" :active="tab === 'map' && visible" :settings="settings"
            :location="location" @locate="goToPlace" />
        </template>
        <div v-else-if="!pages[t.key].error" class="grid skeletons" aria-busy="true">
          <Skeleton v-for="i in (t.key === 'timeline' ? 12 : 8)" :key="i" height="auto" class="placeholder" />
        </div>
      </section>
    </div>
  </div>
  <dialog ref="dialog" class="settings-dialog" aria-labelledby="settings-title" @cancel.prevent="closeSettings">
    <header>
      <h2 id="settings-title">设置</h2>
      <button type="button" aria-label="关闭设置" title="关闭设置" :disabled="closing" @click="closeSettings"><Glyph name="x" /></button>
    </header>
    <Settings v-if="editing" ref="preferences" :initial="settings" :inert="closing"
      @saved="settings = { ...settings, ...$event }" @discard="dismissSettings" />
  </dialog>
</template>
