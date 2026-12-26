import { locale, t } from './i18n.ts'
type Folder = Pick<Curio.Folder, 'id' | 'uid' | 'name' | 'parentId'>
export type Album = { key: string, label: string, query: string }
export const all: Album = { key: '', get label() { return t('album.all') }, query: 'kind = image' }

export function albumOptions(folders: Folder[], locations: Pick<Curio.Location, 'name' | 'id' | 'online'>[]) {
  const byId = new Map(folders.map(f => [f.id, f]))
  const options = folders.map(f => {
    const path = [f.name]
    const seen = new Set([f.id])
    let parent = f.parentId
    while (parent != null && !seen.has(parent)) {
      seen.add(parent)
      const next = byId.get(parent)
      if (!next) break
      path.unshift(next.name)
      parent = next.parentId
    }
    return { key: 'folder:' + f.uid, label: path.join(' / '), query: 'kind = image AND folder IN (' + f.id + ')' }
  }).sort((a, b) => a.label.localeCompare(b.label, locale.value))
  for (const loc of locations) options.push({
    key: 'root:' + loc.id, label: t('album.location', { name: loc.name }) + (loc.online ? '' : t('album.offline')),
    query: 'kind = image AND root = ' + loc.id,
  })
  return [all, ...options]
}
