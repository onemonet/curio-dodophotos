import { LIMITS, MAP_COLORS } from './config.ts'
import { clusterPoints } from './cluster.ts'
// Minimal slippy map on canvas: raster tiles from several basemap
// sources (Amap, OSM, Esri), no library.
// Leaflet from a CDN would need network + script-src allowances Curio's
// CSP does not grant plugin pages, so tiles are drawn directly and the
// tile hosts are declared in plugin.json network[].
//
// Photo coordinates are WGS-84 (EXIF GPS). Amap tiles use GCJ-02, so
// markers are converted with the standard offset algorithm before
// projecting (no-op outside China); OSM/Esri tiles are WGS-84
// and take the coordinates as-is.

const TILE = 256;
const MIN_ZOOM = 3;
const MAX_ZOOM = 18;

import type { MapBasemap } from './settings.ts'

// Tile source registry: URL template, attribution, coordinate system.
const BASEMAPS: Record<Exclude<MapBasemap,'offline'>, { url: (x:number,y:number,z:number)=>string, credit: string, gcj02: boolean }> = {
  'amap-road': { gcj02: true, credit: '© 高德地图 Amap',
    url: (x,y,z) => `https://webrd0${1+Math.abs(x+y)%4}.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=1&style=8&x=${x}&y=${y}&z=${z}` },
  'amap-nolabels': { gcj02: true, credit: '© 高德地图 Amap',
    url: (x,y,z) => `https://webrd0${1+Math.abs(x+y)%4}.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=1&style=7&x=${x}&y=${y}&z=${z}` },
  'amap-satellite': { gcj02: true, credit: '© 高德地图 Amap',
    url: (x,y,z) => `https://webrd0${1+Math.abs(x+y)%4}.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=1&style=6&x=${x}&y=${y}&z=${z}` },
  // tile.openstreetmap.org blocks app traffic without a Referer
  // (403 tiles); the German OSM tile server serves the same data.
  osm: { gcj02: false, credit: '© OpenStreetMap',
    url: (x,y,z) => `https://tile.openstreetmap.de/${z}/${x}/${y}.png` },
  // CARTO basemaps now watermark app traffic with API KEY REQUIRED;
  // Esri gray canvas is the no-key light/dark equivalent.
  'esri-light': { gcj02: false, credit: 'Esri World Light Gray',
    url: (x,y,z) => `https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/${z}/${y}/${x}` },
  'esri-dark': { gcj02: false, credit: 'Esri World Dark Gray',
    url: (x,y,z) => `https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/${z}/${y}/${x}` },
  'esri-satellite': { gcj02: false, credit: 'Esri World Imagery',
    url: (x,y,z) => `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}` },
}
import type { GeoPhoto } from './logic.ts'
import { wgs84ToGcj02 } from './gcj02.ts'

type Pair = [number, number]
type Point = GeoPhoto & { dLat: number, dLon: number }
export type Cluster = { x: number, y: number, points: Point[] }

function project(lat: number, lon: number, zoom: number): Pair {
  const scale = TILE * 2 ** zoom;
  const x = ((lon + 180) / 360) * scale;
  const sin = Math.sin((Math.max(-85.0511, Math.min(85.0511, lat)) * Math.PI) / 180);
  const y = (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * scale;
  return [x, y];
}

function unproject(x: number, y: number, zoom: number): Pair {
  const scale = TILE * 2 ** zoom;
  const lon = (x / scale) * 360 - 180;
  const n = Math.PI - (2 * Math.PI * y) / scale;
  const lat = (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
  return [lat, lon];
}

export class PhotoMap {
  private canvas: HTMLCanvasElement
  private ctx: CanvasRenderingContext2D
  private onPick: (points: GeoPhoto[]) => void
  private onMove: (points: GeoPhoto[]) => void
  private style: MapBasemap
  onPins?: (clusters: Cluster[]) => void
  // When DOM photo pins are shown they replace the canvas cluster circles;
  // drawing both leaves a semicircle peeking out under each pin.
  photoPins = false
  private points: Point[] = []
  private center: Pair = [35, 105]
  private zoom = 4
  private tiles = new Map<string, HTMLImageElement>()
  private clusters: Cluster[] = []
  private drag: { x: number, y: number, center: Pair, moved: boolean } | null = null
  private controller = new AbortController()
  private autoFit = true
  paused = false

  constructor(canvas: HTMLCanvasElement, style: MapBasemap, onPick: (points: GeoPhoto[]) => void,
    onMove: (points: GeoPhoto[]) => void) {
    this.canvas = canvas
    this.ctx = canvas.getContext('2d')!
    this.onPick = onPick
    this.onMove = onMove
    this.style = style
    this.bind()
  }

  private clearTiles() {
    this.tiles.forEach(tile => { tile.onload = null })
    this.tiles.clear()
  }

  destroy() {
    this.paused = true
    this.controller.abort()
    this.clearTiles()
  }

  private display(lat: number, lon: number): Pair {
    return this.style !== 'offline' && BASEMAPS[this.style].gcj02
      ? wgs84ToGcj02(lat, lon) : [lat, lon]
  }

  setPoints(points: GeoPhoto[]) {
    this.autoFit = true
    this.points = points.map((p) => {
      const [lat, lon] = this.display(p.fields.gps_lat, p.fields.gps_lon);
      return { ...p, dLat: lat, dLon: lon };
    });
    this.fit();
    this.draw();
    this.emitMove();
  }

  fit() {
    if (!this.points.length) return;
    const lats = this.points.map((p) => p.dLat);
    const lons = this.points.map((p) => p.dLon);
    const [s, n] = [Math.min(...lats), Math.max(...lats)];
    const [w, e] = [Math.min(...lons), Math.max(...lons)];
    // Use the projected midpoint so distant latitudes fit the same margin.
    const [left, top] = project(n, w, 0)
    const [right, bottom] = project(s, e, 0)
    this.center = unproject((left + right) / 2, (top + bottom) / 2, 0)
    const { width, height } = this.viewport();
    for (let z = MAX_ZOOM; z >= MIN_ZOOM; z--) {
      const [x1, y1] = project(n, w, z);
      const [x2, y2] = project(s, e, z);
      if (x2 - x1 <= width * 0.85 && y2 - y1 <= height * 0.85) { this.zoom = z; return; }
    }
    this.zoom = MIN_ZOOM;
  }

  viewport() {
    const rect = this.canvas.getBoundingClientRect();
    return { width: Math.max(rect.width, 1), height: Math.max(rect.height, 1) };
  }

  resize() {
    if (this.paused) return
    const dpr = window.devicePixelRatio || 1;
    const { width, height } = this.viewport();
    this.canvas.width = Math.round(width * dpr);
    this.canvas.height = Math.round(height * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (this.autoFit) this.fit()
    this.draw();
    this.emitMove();
  }

  tileUrl(x: number, y: number, z: number) {
    return this.style === 'offline' ? '' : BASEMAPS[this.style].url(x, y, z)
  }

  setStyle(style: MapBasemap) {
    if (style === this.style) return;
    const wasGcj = this.style !== 'offline' && BASEMAPS[this.style].gcj02
    this.style = style;
    this.clearTiles();
    // Coordinate system changed: reproject points and keep the same
    // real-world centre by converting through WGS-84.
    const isGcj = style !== 'offline' && BASEMAPS[style].gcj02
    if (wasGcj !== isGcj && this.points.length) {
      const { center, zoom } = this
      this.setPoints(this.points.map(p => ({ ...p })))
      this.center = center; this.zoom = zoom; this.autoFit = false
      this.draw(); this.emitMove()
      return
    }
    this.draw();
  }

  // Center on a WGS-84 coordinate (e.g. an Explore place group).
  centerOn(lat: number, lon: number, zoom: number) {
    this.autoFit = false
    this.center = this.display(lat, lon);
    if (zoom) this.zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom));
    this.draw();
    this.emitMove();
  }

  fitAll() { this.autoFit = true; this.fit(); this.draw(); this.emitMove(); }

  // Points currently inside the viewport (for the photo strip).
  visiblePoints(limit = 60) {
    const { width, height } = this.viewport();
    const [cx, cy] = project(this.center[0], this.center[1], this.zoom);
    const out = [];
    for (const p of this.points) {
      const [px, py] = project(p.dLat, p.dLon, this.zoom);
      if (Math.abs(px - cx) <= width / 2 && Math.abs(py - cy) <= height / 2) {
        out.push(p);
        if (out.length >= limit) break;
      }
    }
    return out;
  }

  emitMove() { this.onMove?.(this.visiblePoints()); }

  draw() {
    if (this.paused) return
    const { ctx } = this;
    const { width, height } = this.viewport();
    const styles = getComputedStyle(document.documentElement);
    ctx.fillStyle = styles.getPropertyValue('--surface-2') || MAP_COLORS.fallbackSurface;
    ctx.fillRect(0, 0, width, height);

    const [cx, cy] = project(this.center[0], this.center[1], this.zoom);
    const originX = cx - width / 2;
    const originY = cy - height / 2;
    const maxTile = 2 ** this.zoom;
    const x0 = Math.floor(originX / TILE);
    const x1 = Math.floor((originX + width) / TILE);
    const y0 = Math.floor(originY / TILE);
    const y1 = Math.floor((originY + height) / TILE);
    if (this.style !== 'offline') for (let tx = x0; tx <= x1; tx++) {
      for (let ty = y0; ty <= y1; ty++) {
        if (ty < 0 || ty >= maxTile) continue;
        const wrapped = ((tx % maxTile) + maxTile) % maxTile;
        const key = `${this.zoom}/${wrapped}/${ty}`;
        let img = this.tiles.get(key);
        if (!img) {
          img = new Image();
          img.onload = () => this.draw();
          img.onerror = () => { this.tiles.delete(key) };
          img.src = this.tileUrl(wrapped, ty, this.zoom);
          this.tiles.set(key, img);
          if (this.tiles.size > 400) {
            const oldest = this.tiles.keys().next().value!
            this.tiles.get(oldest)!.onload = null
            this.tiles.delete(oldest)
          }
        }
        if (img.complete && img.naturalWidth) {
          const dpr = window.devicePixelRatio || 1
          const snap = (v: number) => Math.round(v * dpr) / dpr
          const x = tx * TILE - originX, y = ty * TILE - originY
          ctx.drawImage(img, snap(x), snap(y), snap(x + TILE) - snap(x), snap(y + TILE) - snap(y))
        }
      }
    }

    // Greedy nearest-centroid clustering (76px, Pixcall): centres stay
    // ~76px apart so 48/68px photo pins do not stack; world-pixel
    // anchoring means panning never regroups.
    const visible = this.points.filter(p => {
      const [px, py] = project(p.dLat, p.dLon, this.zoom)
      const sx = px - originX, sy = py - originY
      return sx >= -80 && sy >= -80 && sx <= width + 80 && sy <= height + 80
    })
    this.clusters = clusterPoints(
      visible.map(p => ({ ...p, lat: p.dLat, lon: p.dLon })), this.zoom, LIMITS.mapClusterRadius,
    ).map(c => ({ x: c.x - originX, y: c.y - originY, points: c.items }))
    this.onPins?.(this.clusters)
    const accent = styles.getPropertyValue('--accent') || MAP_COLORS.fallbackAccent;
    for (const c of this.photoPins ? [] : this.clusters) {
      const r = c.points.length === 1 ? 7 : Math.min(12 + Math.log10(c.points.length) * 6, 24);
      ctx.beginPath();
      ctx.arc(c.x, c.y, r, 0, Math.PI * 2);
      ctx.fillStyle = accent;
      ctx.globalAlpha = 0.88;
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.lineWidth = 2;
      ctx.strokeStyle = styles.getPropertyValue('--panel') || MAP_COLORS.pinStroke;
      ctx.stroke();
      if (c.points.length > 1) {
        ctx.fillStyle = styles.getPropertyValue('--accent-text') || MAP_COLORS.pinStroke;
        ctx.font = '600 11px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(c.points.length), c.x, c.y);
      }
    }

    if (this.style === 'offline') return
    const credit = BASEMAPS[this.style].credit
    ctx.font = '11px sans-serif';
    const w = Math.ceil(ctx.measureText(credit).width) + 16
    ctx.fillStyle = MAP_COLORS.badgeBg
    ctx.fillRect(width - w, height - 20, w, 20)
    ctx.fillStyle = MAP_COLORS.badgeText
    ctx.textAlign = 'right';
    ctx.textBaseline = 'bottom';
    ctx.fillText(credit, width - 8, height - 6);
  }

  bind() {
    const el = this.canvas;
    const { signal } = this.controller
    el.addEventListener('pointercancel', () => { this.drag = null; this.emitMove() }, { signal })
    el.addEventListener('pointerdown', (e) => {
      this.drag = { x: e.clientX, y: e.clientY, center: [...this.center], moved: false };
      el.setPointerCapture(e.pointerId);
    }, { signal });
    el.addEventListener('pointermove', (e) => {
      if (!this.drag) return;
      const dx = e.clientX - this.drag.x;
      const dy = e.clientY - this.drag.y;
      if (Math.abs(dx) + Math.abs(dy) > 4) this.drag.moved = true;
      if (!this.drag.moved) return
      this.autoFit = false
      const [cx, cy] = project(this.drag.center[0], this.drag.center[1], this.zoom);
      this.center = unproject(cx - dx, cy - dy, this.zoom);
      this.draw();
    }, { signal });
    el.addEventListener('pointerup', (e) => {
      if (!this.drag) return
      const wasDrag = this.drag.moved;
      this.drag = null;
      if (wasDrag) { this.emitMove(); return; }
      const rect = el.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      const hit = this.clusters
        .map((c) => ({ c, d: Math.hypot(c.x - mx, c.y - my) }))
        .filter(({ d }) => d <= 26)
        .sort((a, b) => a.d - b.d)[0]?.c;
      if (hit) this.pick(hit)
    }, { signal });
    el.addEventListener('wheel', (e) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect()
      this.zoomBy(e.deltaY < 0 ? 1 : -1, e.clientX - rect.left, e.clientY - rect.top)
    }, { passive: false, signal })
  }

  pick(hit: Cluster) {
    this.onPick(hit.points)
  }

  focus(lat: number, lon: number, group = false) {
    this.centerOn(lat, lon, group ? this.zoom + 2 : Math.max(15, this.zoom))
  }

  zoomBy(delta: number, x?: number, y?: number) {
      this.autoFit = false
      const { width, height } = this.viewport()
      const mx = x ?? width / 2, my = y ?? height / 2
      const [cx, cy] = project(this.center[0], this.center[1], this.zoom);
      const [lat, lon] = unproject(cx + mx - width / 2, cy + my - height / 2, this.zoom);
      this.zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, this.zoom + delta));
      const [px, py] = project(lat, lon, this.zoom);
      this.center = unproject(px - mx + width / 2, py - my + height / 2, this.zoom);
      this.draw();
      this.emitMove();
  }
}
