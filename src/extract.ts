import { curio, message, type Extract, type Fields } from './curio.ts'
import { parseExifHead } from './lib/exif.ts'
import { normalizeSettings } from './lib/settings.ts'
import { setHostLanguage, setLanguagePref, t } from './lib/i18n.ts'

let enabled: Promise<boolean> | undefined
const subscriptions = [
  curio.on('plugin.settingsChanged', ({ data }) => { enabled = undefined; setLanguagePref(normalizeSettings(data).language) }),
  curio.on('plugin.extract', ({ data }) => { void extract(data) }),
  curio.on('plugin.beforeExit', () => subscriptions.forEach(s => s.close())),
]

async function extract({ request, ext, fileUrl }: Extract) {
  let values: Fields | null = {}
  let error: string | undefined
  try {
    enabled ??= Promise.all([curio.plugin.settings.get().catch(() => null), curio.app.info().catch(() => null)])
      .then(([s, info]) => { setHostLanguage(info?.language); const v = normalizeSettings(s); setLanguagePref(v.language); return v.extractorEnabled })
    if (await enabled) {
      const response = await fetch(fileUrl, {
        headers: { Range: 'bytes=0-1048575' }, signal: AbortSignal.timeout(50000),
      })
      if (!response.ok) throw Error(response.status === 403 ? t('extract.needPermission') : t('extract.readFailed', { status: response.status }))
      values = parseExifHead(await response.arrayBuffer(), ext)
    }
  } catch (e) {
    values = null
    error = message(e, 'files.read')
  }
  try {
    await curio.extractDone(request, values, error)
  } catch (e) {
    console.error(t('extract.submitFailed'), message(e, 'files.read'))
  }
}
