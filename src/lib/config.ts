// Single source for cross-module constants. plugin.json mirrors FIELD_KEYS /
// PERMISSIONS / NETWORK_HOSTS; scripts/release.mjs asserts they stay in sync.
export const PLUGIN_ID = 'net.onemo.dodophotos'
export const FIELD_KEYS = ['taken_at', 'camera', 'lens', 'gps_lat', 'gps_lon', 'gps_alt'] as const
export type FieldKey = typeof FIELD_KEYS[number]
export const PERMISSIONS = ['metadata.read', 'files.read', 'ui', 'network'] as const
export const NETWORK_HOSTS = [
  '*.is.autonavi.com', 'webapi.amap.com', '*.amap.com', '*.autonavi.com', 'restapi.amap.com',
  'tile.openstreetmap.org', 'basemaps.cartocdn.com', 'server.arcgisonline.com',
  'cdn-lfs-us-1.hf.co', 'cdn-lfs.hf.co', 'cas-bridge.xethub.hf.co', 'huggingface.co',
  'hf-mirror.com', 'cdn-lfs.huggingface.co', '*.xethub.hf.co',
] as const
export const ALBUM_STATE_KEY = 'album.v1'
export const ALBUM_CHANNEL = PLUGIN_ID + '.album'
export const UNKNOWN_DAY = '' // sentinel for photos without a date; label via i18n
export const LIMITS = {
  sampleCap: 5000,          // explore/map candidate cap
  peoplePage: 500,
  queryPage: 1000,
  getManyChunk: 250,
  thumbConcurrency: 6,
  thumbPreviewSize: 256,
  facePreviewSize: 1024,
  itemStateMaxBytes: 65536, // host plugin.itemState cap (64 KiB)
  maxFacesPerPhoto: 12,
  searchDebounceMs: 300,
  mapClusterRadius: 76, // px, Pixcall greedy-centroid radius
  placeCellStep: 0.005, // degrees, reverse-geocode cache cell (~0.5 km)
  settingsSaveDebounceMs: 250,
} as const
// Map marker colours that cannot come from theme tokens (drawn on tiles /
// photos). Kept here, named, instead of scattered literals.
export const MAP_COLORS = {
  pinStroke: '#fff',
  badgeBg: 'rgba(255,255,255,0.85)',
  badgeText: 'rgba(0,0,0,0.82)',
  fallbackSurface: '#888',
  fallbackAccent: '#2f7d4f',
} as const
