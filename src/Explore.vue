<script setup lang="ts">
import { ref } from 'vue'
import { curio, message, type Photo } from './curio.ts'
import { cameraCounts, facetsToCounts, formatCoord, onThisDay, placeGroups } from './lib/logic.ts'
import { gpsHint } from './photos.ts'
import { vThumb } from './thumbnails.ts'
import PhotoCell from './PhotoCell.vue'
import Glyph from './Glyph.vue'
import PlaceName from './features/places/PlaceName.vue'
import type { Settings } from './lib/settings.ts'
import { formatDate } from './lib/i18n.ts'
import { t } from './lib/useT.ts'
import EmptyState from './ui/EmptyState.vue'
import type { MessageKey } from './locales/zh-CN.ts'

const props = defineProps<{ photos: Photo[], fallback: boolean, scope: string, settings: Settings }>()
defineEmits<{ locate: [place: { lat: number, lon: number }] }>()
const today = new Date()
const years = onThisDay(props.photos, today)
const places = placeGroups(props.photos)
const counts = ref(cameraCounts(props.photos).slice(0, 12))
const scope = ref<MessageKey>('explore.sampleStats')
const scopeNote = ref('')
async function cameras() {
  try {
    const result = facetsToCounts(await curio.field.facets({ key: 'camera', query: props.scope }))
    if (result?.length) {
      counts.value = result.slice(0, 12)
      scope.value = props.scope === 'kind = image' ? 'explore.allStats' : 'explore.albumStats'
    }
  } catch (e) {
    const reason = message(e, 'metadata.read')
    if (reason.includes('metadata.read')) scopeNote.value = ' · ' + reason
  }
}
if (props.photos.length) void cameras()
</script>

<template>
  <EmptyState v-if="!photos.length" icon="photo-off">{{ t('explore.empty') }}</EmptyState>
  <div v-else class="scroller explore">
    <section>
      <h2><Glyph name="history" />{{ t('explore.onThisDay') }}<small>{{ formatDate(today, { month: 'long', day: 'numeric' }) }}</small></h2>
      <p v-if="!years.length">{{ t('explore.onThisDayEmpty') }}</p>
      <div v-for="g in years" :key="g.year">
        <h3>{{ t('explore.yearPhotos', { year: g.year, count: g.items.length }) }}</h3>
        <div class="grid mini">
          <PhotoCell v-for="p in g.items.slice(0, 12)" :key="p.id" :photo="p" />
        </div>
      </div>
    </section>
    <section>
      <h2><Glyph name="photo" />{{ t('explore.recent') }}<small>{{ t(fallback ? 'explore.byFileDate' : 'explore.byTakenAt') }}</small></h2>
      <div class="grid mini">
        <PhotoCell v-for="p in photos.slice(0, 18)" :key="p.id" :photo="p" />
      </div>
    </section>
    <section>
      <h2><Glyph name="map-pin" />{{ t('explore.places') }}<small v-if="places.length">{{ t('explore.placesMeta', { count: places.length }) }}</small></h2>
      <p v-if="!places.length">{{ gpsHint() }}</p>
      <div v-else class="places">
        <button v-for="place in places.slice(0, 24)" :key="place.key" type="button" class="place"
          :title="t('explore.viewOnMap')" @click="$emit('locate', place)">
          <img v-thumb :data-id="place.cover.id" alt="" loading="lazy" draggable="false">
          <span><PlaceName v-if="settings.placeNamesEnabled && settings.amapWebServiceKey" :api-key="settings.amapWebServiceKey"
              :lat="place.lat" :lon="place.lon" />
            <template v-else>{{ formatCoord(place.lat, place.lon) }}</template><small>{{ t('common.photos', { count: place.count }) }}</small></span>
        </button>
      </div>
    </section>
    <section>
      <h2><Glyph name="camera" />{{ t('explore.cameras') }}<small>{{ t(scope) }}{{ scopeNote }}</small></h2>
      <p v-if="!counts.length">{{ t('explore.camerasEmpty') }}</p>
      <div v-for="c in counts" :key="c.camera" class="camera">
        <span :title="c.camera">{{ c.camera }}</span>
        <span class="track"><i :style="{ width: Math.max(2, c.count * 100 / (counts[0].count || 1)) + '%' }"></i></span>
        <small>{{ t('common.photos', { count: c.count }) }}</small>
      </div>
    </section>
  </div>
</template>
