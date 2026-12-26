<script setup lang="ts">
import { onUnmounted, ref, watch } from 'vue'
import { curio } from '../curio.ts'
import { lightboxId, openInHostViewer } from '../thumbnails.ts'
import { t } from '../lib/useT.ts'
import IconButton from './IconButton.vue'

// In-plugin preview. Curio's viewer.open switches the window to All
// items when it does not already show the item (a plugin view never
// does), so returning from the host viewer loses the plugin page.
// Previewing here keeps tab, album and scroll position intact; the
// host viewer stays available as an explicit action.
const url = ref('')
const failed = ref(false)
watch(lightboxId, async id => {
  url.value = ''
  failed.value = false
  if (!id) return
  try {
    const preview = await curio.item.previewUrl({ id, size: 2048 })
    if (lightboxId.value === id) url.value = preview.url
  } catch {
    if (lightboxId.value === id) failed.value = true
  }
})
function close() { lightboxId.value = '' }
function onKey(event: KeyboardEvent) {
  if (lightboxId.value && event.key === 'Escape') { event.stopPropagation(); close() }
}
window.addEventListener('keydown', onKey, true)
onUnmounted(() => window.removeEventListener('keydown', onKey, true))
</script>

<template>
  <div v-if="lightboxId" class="lightbox" role="dialog" aria-modal="true" :aria-label="t('thumb.previewAria')"
    @click.self="close" @keydown.esc.stop.prevent="close">
    <img v-if="url" :src="url" alt="" draggable="false">
    <p v-else-if="failed" class="lightbox-note" role="alert">{{ t('thumb.previewFailed') }}</p>
    <p v-else class="lightbox-note" role="status">{{ t('common.loading') }}</p>
    <div class="lightbox-actions">
      <button type="button" class="lightbox-host" @click="openInHostViewer(lightboxId)">{{ t('thumb.openInViewer') }}</button>
      <IconButton icon="x" :label="t('thumb.closePreview')" @click="close" />
    </div>
  </div>
</template>

<style scoped>
.lightbox { position: fixed; inset: 0; z-index: 30; display: grid; place-items: center;
  background: rgb(0 0 0 / 82%); padding: 24px; }
.lightbox img { max-width: 100%; max-height: 100%; object-fit: contain; border-radius: var(--radius);
  -webkit-user-drag: none; user-select: none; }
.lightbox-note { color: var(--text); background: var(--panel); padding: 10px 14px; border-radius: var(--radius); }
.lightbox-actions { position: absolute; top: 14px; right: 14px; display: flex; gap: 8px; align-items: center; }
.lightbox-host { font: inherit; cursor: pointer; padding: 6px 12px; border-radius: var(--round);
  border: 1px solid var(--border); background: var(--panel); color: var(--text); }
.lightbox-host:hover { background: var(--surface-2); }
</style>
