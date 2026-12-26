import { ref, type ObjectDirective } from 'vue'
import { curio, message } from './curio.ts'
import { LIMITS } from './lib/config.ts'
import { t } from './lib/i18n.ts'

export const notice = ref('')

// Photo preview stays inside the plugin (see ui/Lightbox.vue):
// viewer.open would switch the window to All items and lose this page.
export const lightboxId = ref('')

export async function openPhoto(id: string) {
  notice.value = ''
  lightboxId.value = id
  try { await curio.selection.set({ ids: [id] }) } catch { /* selection is optional */ }
}

export async function openInHostViewer(id: string) {
  lightboxId.value = ''
  try { await curio.viewer.open({ id }) } catch (e) { notice.value = t('thumb.openFailed', { error: message(e, 'ui') }) }
}

const urls = new Map<string, string>()
const queue: HTMLImageElement[] = []
const observer = new IntersectionObserver(entries => {
  for (const { target, isIntersecting } of entries) {
    if (!isIntersecting || !target.isConnected) continue
    observer.unobserve(target)
    queue.push(target as HTMLImageElement)
  }
  pump()
}, { rootMargin: '600px', scrollMargin: '600px' } as IntersectionObserverInit)

export function observeThumb(img: HTMLImageElement) {
  observer.observe(img)
  return () => observer.unobserve(img)
}

export const vThumb: ObjectDirective<HTMLImageElement> = {
  mounted(img) { observer.observe(img) },
  unmounted(img) { observer.unobserve(img) },
}

let active = 0
let generation = 0
let paused = false

export function pauseThumbs(value: boolean) {
  paused = value
  if (!paused) pump()
}

export function resetThumbs() {
  generation++
  observer.disconnect()
  queue.length = 0
  urls.forEach(url => URL.revokeObjectURL(url))
  urls.clear()
  notice.value = ''
}

function pump() {
  while (!paused && active < LIMITS.thumbConcurrency && queue.length) {
    const img = queue.shift()!
    if (!img.isConnected || img.src) continue
    active++
    load(img, generation).finally(() => { active--; pump() })
  }
}

async function load(img: HTMLImageElement, version: number) {
  const id = img.dataset.id!
  const valid = () => img.isConnected && generation === version
  try {
    let url = urls.get(id)
    if (!url) {
      const blob = await curio.item.thumbnail({ id })
      if (!valid()) return
      url = urls.get(id) || URL.createObjectURL(blob)
      urls.set(id, url)
    }
    img.src = url
  } catch {
    if (!valid()) return
    try {
      const { url } = await curio.item.previewUrl({ id, size: LIMITS.thumbPreviewSize })
      if (valid()) img.src = url
    } catch (e) {
      if (valid() && !notice.value) notice.value = t('thumb.previewUnavailable', { error: message(e, 'files.read') })
    }
  }
}
