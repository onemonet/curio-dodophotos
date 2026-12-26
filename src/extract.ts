import { curio, message, type Extract, type Fields } from './curio.ts'
import { parseExifHead } from './lib/exif.ts'
import { normalizeSettings } from './lib/settings.ts'

let enabled: Promise<boolean> | undefined
const subscriptions = [
  curio.on('plugin.settingsChanged', () => { enabled = undefined }),
  curio.on('plugin.extract', ({ data }) => { void extract(data) }),
  curio.on('plugin.beforeExit', () => subscriptions.forEach(s => s.close())),
]

async function extract({ request, ext, fileUrl }: Extract) {
  let values: Fields | null = {}
  let error: string | undefined
  try {
    enabled ??= curio.plugin.settings.get().then(s => normalizeSettings(s).extractorEnabled, () => true)
    if (await enabled) {
      const response = await fetch(fileUrl, {
        headers: { Range: 'bytes=0-1048575' }, signal: AbortSignal.timeout(50000),
      })
      if (!response.ok) throw Error(response.status === 403 ? '需要 files.read 权限' : '读取失败 HTTP ' + response.status)
      values = parseExifHead(await response.arrayBuffer(), ext)
    }
  } catch (e) {
    values = null
    error = message(e, 'files.read')
  }
  try {
    await curio.extractDone(request, values, error)
  } catch (e) {
    console.error('EXIF 结果提交失败', message(e, 'files.read'))
  }
}
