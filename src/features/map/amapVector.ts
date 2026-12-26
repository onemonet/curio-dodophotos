type Position = [number, number] // AMap uses longitude, latitude.
type Pixel = { getX(): number, getY(): number }
type Bounds = object
type Marker = object
type Layer = object
type MapInstance = {
  on(name: string, handler: () => void): void
  off(name: string, handler: () => void): void
  add(markers: Marker[]): void
  remove(markers: Marker[]): void
  destroy(): void
  resize?(): void
  getZoom(): number
  setZoom(zoom: number): void
  setZoomAndCenter(zoom: number, center: Position): void
  setBounds(bounds: Bounds, immediately: boolean, padding: number[]): void
  setLayers(layers: Layer[]): void
  setFeatures(features: string[]): void
  lngLatToContainer(position: Position): Pixel
}
type Amap = {
  Map: new (element: HTMLElement, options: Record<string, unknown>) => MapInstance
  Marker: new (options: Record<string, unknown>) => Marker
  Pixel: new (x: number, y: number) => object
  LngLat: new (lng: number, lat: number) => object
  Bounds: new (southwest: object, northeast: object) => Bounds
  TileLayer: { new (): Layer, Satellite: new () => Layer }
}
type AmapWindow = Window & { AMap?: Amap, _AMapSecurityConfig?: { securityJsCode: string } }

let loading: { key: string, security: string, promise: Promise<Amap> } | undefined

export function loadAmap(key: string, security: string): Promise<Amap> {
  if (loading) {
    if (loading.key === key && loading.security === security) return loading.promise
    return Promise.reject(Error('高德 Key 已变更，请重新打开 DodoPhotos 视图。'))
  }
  const scope = window as AmapWindow
  const script = document.createElement('script')
  let blocked = false
  const promise = new Promise<Amap>((resolve, reject) => {
    const violation = (event: SecurityPolicyViolationEvent) => {
      if (event.blockedURI.includes('webapi.amap.com')) blocked = true
    }
    const finish = () => {
      clearTimeout(timer)
      document.removeEventListener('securitypolicyviolation', violation)
      script.onload = script.onerror = null
    }
    const fail = () => {
      finish()
      script.remove()
      reject(Error(blocked
        ? 'Curio 插件安全策略禁止加载高德外部脚本，请使用栅格地图。'
        : '高德 JS API 加载失败，请检查 Key、网络和 Curio 脚本安全策略。'))
    }
    const timer = window.setTimeout(fail, 12000)
    document.addEventListener('securitypolicyviolation', violation)
    scope._AMapSecurityConfig = security ? { securityJsCode: security } : undefined
    script.async = true
    script.onload = () => {
      finish()
      if (scope.AMap?.Map) resolve(scope.AMap)
      else fail()
    }
    script.onerror = fail
    script.src = 'https://webapi.amap.com/maps?v=2.0&key=' + encodeURIComponent(key)
    document.head.appendChild(script)
  })
  loading = { key, security, promise }
  void promise.catch(() => { if (loading?.promise === promise) loading = undefined })
  return promise
}

export type { Amap, MapInstance, Marker, Position }
