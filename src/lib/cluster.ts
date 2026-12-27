// Greedy nearest-centroid clustering in world-pixel space (ported from the
// Pixcall version): a point joins the nearest cluster whose centroid is
// within `radius` screen px, otherwise it starts a new cluster. Unlike a
// hard grid, nearby points never split across a cell boundary, so marker
// centres stay ~radius apart and pins do not stack. World-pixel anchoring
// means panning only moves markers, never regroups them.
export type ClusterPoint = { lat: number, lon: number }
export type PointCluster<T extends ClusterPoint> = {
  x: number, y: number, lat: number, lon: number, items: T[]
}

export function projectWorld(lat: number, lon: number, zoom: number): [number, number] {
  const scale = 256 * 2 ** Math.round(zoom)
  const sin = Math.sin(Math.max(-85.05112878, Math.min(85.05112878, lat)) * Math.PI / 180)
  return [((lon + 180) / 360) * scale, (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * scale]
}

export function clusterPoints<T extends ClusterPoint>(points: T[], zoom: number, radius = 76): PointCluster<T>[] {
  const buckets = new Map<string, PointCluster<T>[]>()
  const clusters: PointCluster<T>[] = []
  for (const point of points) {
    const [px, py] = projectWorld(point.lat, point.lon, zoom)
    const bx = Math.floor(px / radius), by = Math.floor(py / radius)
    let best: PointCluster<T> | undefined, bestDist = radius
    for (let ix = bx - 1; ix <= bx + 1; ix++) for (let iy = by - 1; iy <= by + 1; iy++) {
      for (const c of buckets.get(ix + ',' + iy) ?? []) {
        const d = Math.hypot(c.x - px, c.y - py)
        if (d < bestDist) { best = c; bestDist = d }
      }
    }
    if (best) {
      const n = best.items.length
      best.x = (best.x * n + px) / (n + 1)
      best.y = (best.y * n + py) / (n + 1)
      best.lat = (best.lat * n + point.lat) / (n + 1)
      best.lon = (best.lon * n + point.lon) / (n + 1)
      best.items.push(point)
    } else {
      const cluster: PointCluster<T> = { x: px, y: py, lat: point.lat, lon: point.lon, items: [point] }
      clusters.push(cluster)
      const key = bx + ',' + by
      buckets.set(key, [...(buckets.get(key) ?? []), cluster])
    }
  }
  // South (larger y) on top, like the Pixcall version.
  return clusters.sort((a, b) => a.y - b.y)
}
