import { createApp, type Component } from 'vue'
import OpenVue from 'openvue/config'
import Aura from '@openvue/themes/aura'
import { curio } from './curio.ts'
import './theme.css'

export function mount(component: Component) {
  const app = createApp(component)
  app.use(OpenVue, { theme: { preset: Aura, options: { darkModeSelector: '.app-dark', cssLayer: true } } })
  app.mount('#root')
  const exit = curio.on('plugin.beforeExit', () => {
    exit.close()
    app.unmount()
  })
}
