/// <reference path="../vendor/curio.d.ts" />
import type { Settings } from './lib/settings.ts'

export type Fields = {
  taken_at?: string, camera?: string, lens?: string, gps_lat?: number, gps_lon?: number, gps_alt?: number
}
export type Photo = Curio.ItemWithFields & { fields: Fields }
export type Facets = Curio.FieldFacets
export type Query = Omit<Curio.ItemQueryParams, 'library'>
export type Extract = { request: number, ext: string, fileUrl: string }
type Events = {
  'plugin.search': { text: string }
  'plugin.show': unknown
  'plugin.hide': unknown
  'plugin.beforeExit': unknown
  'plugin.settingsChanged': Settings
  'plugin.extract': Extract
}
// v1.5.0 的通用声明没有无参连接、页面本地事件和 extractDone，按同版 curio.js 补齐。
type PageClient = Pick<Curio.Client, 'item' | 'field' | 'selection' | 'viewer' | 'plugin' | 'folder' | 'location'> & {
  on<K extends keyof Events>(event: K, callback: (event: { data: Events[K] }) => void): Curio.Subscription
  extractDone(request: number, values: Fields | null, error?: string): Promise<unknown>
}
export const curio = (Curio as unknown as { connect(): PageClient }).connect()

export function message(error: unknown, permission?: 'metadata.read' | 'files.read' | 'ui') {
  if (error && typeof error === 'object') {
    if (permission && 'code' in error && error.code === 'not_allowed')
      return '需要 ' + permission + ' 权限，请在设置 › 插件中授权'
    if ('message' in error) return String(error.message)
  }
  return String(error)
}
