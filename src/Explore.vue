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

const props = defineProps<{ photos: Photo[], fallback: boolean, scope: string, settings: Settings }>()
defineEmits<{ locate: [place: { lat: number, lon: number }] }>()
const today = new Date()
const years = onThisDay(props.photos, today)
const places = placeGroups(props.photos)
const counts = ref(cameraCounts(props.photos).slice(0, 12))
const scope = ref('采样统计')
async function cameras() {
  try {
    const result = facetsToCounts(await curio.field.facets({ key: 'camera', query: props.scope }))
    if (result?.length) {
      counts.value = result.slice(0, 12)
      scope.value = props.scope === 'kind = image' ? '全库统计' : '相册统计'
    }
  } catch (e) {
    const reason = message(e, 'metadata.read')
    if (reason.includes('metadata.read')) scope.value += ' · ' + reason
  }
}
if (props.photos.length) void cameras()
</script>

<template>
  <div v-if="!photos.length" class="empty">
    <Glyph name="photo-off" />还没有照片数据。先在时间线确认照片已加载、字段已扫描。
  </div>
  <div v-else class="scroller explore">
    <section>
      <h2><Glyph name="history" />那年今日<small>{{ today.getMonth() + 1 }} 月 {{ today.getDate() }} 日</small></h2>
      <p v-if="!years.length">往年今天没有拍过照片（或拍摄时间字段尚未扫描）。</p>
      <div v-for="g in years" :key="g.year">
        <h3>{{ g.year }} 年 · {{ g.items.length }} 张</h3>
        <div class="grid mini">
          <PhotoCell v-for="p in g.items.slice(0, 12)" :key="p.id" :photo="p" />
        </div>
      </div>
    </section>
    <section>
      <h2><Glyph name="photo" />近期照片<small>{{ fallback ? '按文件日期' : '按拍摄时间' }}</small></h2>
      <div class="grid mini">
        <PhotoCell v-for="p in photos.slice(0, 18)" :key="p.id" :photo="p" />
      </div>
    </section>
    <section>
      <h2><Glyph name="map-pin" />地点概览<small v-if="places.length">{{ places.length }} 个地点 · 约 1 km 聚合</small></h2>
      <p v-if="!places.length">{{ gpsHint }}</p>
      <div v-else class="places">
        <button v-for="place in places.slice(0, 24)" :key="place.key" type="button" class="place"
          title="在地图上查看" @click="$emit('locate', place)">
          <img v-thumb :data-id="place.cover.id" alt="" loading="lazy">
          <span><PlaceName v-if="settings.placeNamesEnabled && settings.amapWebServiceKey" :api-key="settings.amapWebServiceKey"
              :lat="place.lat" :lon="place.lon" />
            <template v-else>{{ formatCoord(place.lat, place.lon) }}</template><small>{{ place.count }} 张</small></span>
        </button>
      </div>
    </section>
    <section>
      <h2><Glyph name="camera" />相机统计<small>{{ scope }}</small></h2>
      <p v-if="!counts.length">还没有相机字段数据（设置 › 字段启用 camera 并扫描）。</p>
      <div v-for="c in counts" :key="c.camera" class="camera">
        <span :title="c.camera">{{ c.camera }}</span>
        <span class="track"><i :style="{ width: Math.max(2, c.count * 100 / (counts[0].count || 1)) + '%' }"></i></span>
        <small>{{ c.count }} 张</small>
      </div>
    </section>
  </div>
</template>
