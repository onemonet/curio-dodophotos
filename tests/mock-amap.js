// AMap API surface used by VectorMap. Browser tests serve this locally.
window.vectorCalls = []
class Pixel {
  constructor(x,y) { this.x=x; this.y=y }
  getX() { return this.x }
  getY() { return this.y }
}
class LngLat {
  constructor(lng,lat) { this.lng=lng; this.lat=lat }
}
class Bounds {
  constructor(sw,ne) { this.sw=sw; this.ne=ne }
}
class Marker {
  constructor(options) { Object.assign(this, options) }
}
class TileLayer {}
TileLayer.Satellite = class extends TileLayer {}
class FakeMap {
  constructor(host,options) {
    this.host=host; this.zoom=options.zoom; this.center=options.center; this.events=new Map(); this.markers=[]
    setTimeout(()=>this.fire('complete'),0)
  }
  on(name,fn) { this.events.set(name,fn) }
  off(name) { this.events.delete(name) }
  fire(name) { this.events.get(name)?.() }
  getZoom() { return this.zoom }
  setZoom(zoom) { this.zoom=zoom; this.fire('zoomend') }
  setZoomAndCenter(zoom,center) { this.zoom=zoom; this.center=center; this.fire('zoomend') }
  setBounds(bounds) {
    this.center=[(bounds.sw.lng+bounds.ne.lng)/2,(bounds.sw.lat+bounds.ne.lat)/2]
    this.zoom=5; this.fire('moveend')
  }
  setLayers(layers) { vectorCalls.push(['layers',layers[0] instanceof TileLayer.Satellite ? 'satellite' : 'road']) }
  setFeatures(features) { vectorCalls.push(['features',features]) }
  lngLatToContainer([lng,lat]) {
    const scale=2**this.zoom
    return new Pixel(this.host.clientWidth/2+(lng-this.center[0])*scale,
      this.host.clientHeight/2-(lat-this.center[1])*scale)
  }
  add(markers) {
    this.markers.push(...markers)
    for (const marker of markers) {
      const p=this.lngLatToContainer(marker.position)
      Object.assign(marker.content.style,{position:'absolute',left:p.getX()+'px',top:p.getY()+'px'})
      this.host.append(marker.content)
    }
  }
  remove(markers) { markers.forEach(m=>m.content.remove()); this.markers=[] }
  resize() { this.fire('resize') }
  destroy() { this.remove(this.markers); vectorCalls.push(['destroy']) }
}
window.AMap = {Map:FakeMap, Marker, Pixel, LngLat, Bounds, TileLayer}
vectorCalls.push(['security',window._AMapSecurityConfig?.securityJsCode || ''])
