<script setup lang="ts">
import { Icon } from '@iconify/vue/offline'
import type { IconifyIcon } from '@iconify/vue/offline'

declare const __TABLER__: Record<string, IconifyIcon>
const icons = __TABLER__
defineProps<{ name: string }>()
</script>

<template>
  <Icon :icon="icons[name]" aria-hidden="true" width="1.2em" height="1.2em" />
</template>
