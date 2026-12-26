<script setup lang="ts">
import type { Photo } from './curio.ts'
import { hasGps } from './lib/logic.ts'
import { openPhoto, vThumb } from './thumbnails.ts'
defineProps<{ photo: Photo, badge?: boolean }>()
</script>

<template>
  <button class="photo" type="button" :aria-label="photo.name"
    :title="[photo.name, photo.fields.taken_at, photo.fields.camera].filter(Boolean).join('\n')"
    @click="openPhoto(photo.id)">
    <img v-thumb :data-id="photo.id" alt="" loading="lazy" draggable="false">
    <span v-if="badge && hasGps(photo)" class="gps"><span aria-hidden="true"></span>GPS</span>
  </button>
</template>
