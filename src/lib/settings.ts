import type { LanguagePref } from './i18n.ts'
import { FACE_MODEL_DOWNLOAD_SOURCE_IDS, FACE_MODEL_IDS, type FaceModelDownloadSource, type FaceModelId } from '../features/faces/modelCatalog.ts'

export type TabName = 'timeline' | 'explore' | 'map' | 'people'
export type MapStyle = 'road' | 'satellite' | 'road-labels-off'
export type MapBasemap = 'amap-road' | 'amap-satellite' | 'amap-nolabels' | 'osm' | 'esri-light' | 'esri-dark' | 'esri-satellite' | 'offline'
export const MAP_BASEMAPS: MapBasemap[] = ['amap-road','amap-satellite','amap-nolabels','osm','esri-light','esri-dark','esri-satellite','offline']
export type { FaceModelDownloadSource, FaceModelId, LanguagePref }
export type Settings = {
  language: LanguagePref, defaultTab: TabName, pageSize: number, mapStyle: MapStyle, extractorEnabled: boolean,
  mapSource: 'amap' | 'offline', mapBasemap: MapBasemap, photoPins: boolean, faceEnabled: boolean,
  amapWebServiceKey: string, placeNamesEnabled: boolean,
  amapJsKey: string, amapSecurityCode: string,
  faceModel: FaceModelId, faceModelSource: FaceModelDownloadSource,
  faceMinDetection: number, faceMaxDistance: number, faceMinCount: number
}
function settingText(value: unknown) { return typeof value === 'string' ? value.trim() : '' }
function settingNumber(value: unknown, fallback: number, min: number, max: number, integer = false) {
  const parsed = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : NaN
  if (!Number.isFinite(parsed)) return fallback
  const bounded = Math.max(min, Math.min(max, parsed))
  return integer ? Math.floor(bounded) : Math.round(bounded * 100) / 100
}

export function normalizeSettings(raw?: Record<string, unknown> | null): Settings {
  const {
    language, defaultTab, pageSize, mapStyle, extractorEnabled, mapSource, mapBasemap, photoPins, faceEnabled,
    amapWebServiceKey, placeNamesEnabled, amapJsKey, amapSecurityCode,
    faceModel, faceModelSource, faceMinDetection, faceMaxDistance, faceMinCount,
  } = raw ?? {}
  return {
    language: language === 'zh-CN' || language === 'en' ? language : 'auto',
    defaultTab: defaultTab === 'explore' || defaultTab === 'map' || defaultTab === 'people' ? defaultTab : 'timeline',
    pageSize: Math.max(100, Math.min(1000, Math.round(Number(pageSize) || 500))),
    mapStyle: mapStyle === 'satellite' || mapStyle === 'road-labels-off' ? mapStyle : 'road',
    extractorEnabled: extractorEnabled !== false,
    mapSource: mapSource === 'offline' ? 'offline' : 'amap',
    mapBasemap: mapBasemap === 'carto-light' ? 'esri-light' : mapBasemap === 'carto-dark' ? 'esri-dark'
      : MAP_BASEMAPS.includes(mapBasemap as MapBasemap) ? mapBasemap as MapBasemap
      : mapSource === 'offline' ? 'offline'
      : mapStyle === 'satellite' ? 'amap-satellite' : mapStyle === 'road-labels-off' ? 'amap-nolabels' : 'amap-road',
    photoPins: photoPins !== false,
    faceEnabled: faceEnabled === true,
    amapWebServiceKey: settingText(amapWebServiceKey),
    amapJsKey: settingText(amapJsKey),
    amapSecurityCode: settingText(amapSecurityCode),
    placeNamesEnabled: placeNamesEnabled === true,
    faceModel: FACE_MODEL_IDS.includes(faceModel as FaceModelId) ? faceModel as FaceModelId : 'builtin',
    faceModelSource: FACE_MODEL_DOWNLOAD_SOURCE_IDS.includes(faceModelSource as FaceModelDownloadSource)
      ? faceModelSource as FaceModelDownloadSource : 'huggingface',
    faceMinDetection: settingNumber(faceMinDetection, 0.7, 0, 1),
    faceMaxDistance: settingNumber(faceMaxDistance, 0.5, 0, 2),
    faceMinCount: settingNumber(faceMinCount, 3, 3, Number.MAX_SAFE_INTEGER, true),
  }
}
