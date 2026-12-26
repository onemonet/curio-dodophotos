import { createApp, type Component } from 'vue'
import OpenVue from 'openvue/config'
import Aura from '@openvue/themes/aura'
import { curio } from './curio.ts'
import { setHostLanguage } from './lib/i18n.ts'
import './theme.css'

// Colour + language adapt to the Curio host: app.info().language drives the
// locale (unless overridden in settings); app.theme() tokens are applied as
// CSS variables and `dark` toggles the OpenVue dark selector. The host also
// injects curio.css, so this stays correct even if these calls fail.
function applyTheme(theme?: { dark: boolean, tokens: Record<string, string> }) {
  if (!theme) return
  const root = document.documentElement
  root.classList.toggle('app-dark', theme.dark)
  for (const [name, value] of Object.entries(theme.tokens ?? {}))
    root.style.setProperty('--' + name, value)
  window.dispatchEvent(new Event('curio-theme'))
}
async function syncHost() {
  try { setHostLanguage((await curio.app.info()).language) } catch { /* navigator fallback */ }
  try { applyTheme(await curio.app.theme()) } catch { /* curio.css variables already apply */ }
}

export function mount(component: Component) {
  const app = createApp(component)
  app.use(OpenVue, { theme: { preset: Aura, options: { darkModeSelector: '.app-dark', cssLayer: true } } })
  app.mount('#root')
  void syncHost()
  const themeSub = curio.on('app.themeChanged', ({ data }) => applyTheme(data))
  const exit = curio.on('plugin.beforeExit', () => {
    exit.close()
    themeSub.close()
    app.unmount()
  })
}
