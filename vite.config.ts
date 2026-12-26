import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

const { icons } = JSON.parse(readFileSync('node_modules/@iconify-json/tabler/icons.json', 'utf8'))
const names = [
  'photo', 'compass', 'map', 'refresh', 'calendar-event', 'history', 'map-pin', 'camera', 'aperture', 'focus-2', 'photo-off',
  'users', 'folder', 'zoom-in', 'zoom-out', 'adjustments-horizontal', 'user-scan', 'library-photo',
  'layout-sidebar-left-expand', 'layout-sidebar-left-collapse', 'settings', 'x', 'clock', 'calendar',
]
const selected = Object.fromEntries(names.map(name => {
  if (!icons[name]) throw Error('Missing Tabler icon ' + name)
  return [name, { width: 24, height: 24, ...icons[name] }]
}))

export default defineConfig({
  root: 'src',
  base: './',
  publicDir: false,
  define: { __TABLER__: JSON.stringify(selected) },
  plugins: [vue()],
  build: {
    outDir: '../dist/curio-dodophotos',
    emptyOutDir: true,
    modulePreload: false,
    rolldownOptions: {
      input: ['index', 'settings', 'extract'].map(page => resolve('src', page + '.html')),
    },
  },
})
