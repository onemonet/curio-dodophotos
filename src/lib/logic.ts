import type { Facets, Photo } from '../curio.ts'
import { UNKNOWN_DAY } from './config.ts'

export type GeoPhoto = Photo & { fields: { gps_lat: number, gps_lon: number } }

const pad = (n: number) => String(n).padStart(2, '0');

// 'YYYY-MM-DD' from a taken_at field value or epoch ms; null if unknown.
export function photoDay(photo: Photo) {
  const taken = photo?.fields?.taken_at;
  if (typeof taken === 'string' && /^\d{4}-\d{2}-\d{2}/.test(taken)) return taken.slice(0, 10);
  const ms = photo?.modified || photo?.imported;
  if (!ms) return null;
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function groupByDay(photos: Photo[]) {
  const groups = new Map<string, Photo[]>();
  for (const photo of photos) {
    const day = photoDay(photo) || UNKNOWN_DAY;
    if (!groups.has(day)) groups.set(day, []);
    groups.get(day)!.push(photo);
  }
  return [...groups.entries()].map(([day, items]) => ({ day, items }));
}

// Year-month chips derived from loaded photos, newest first.
export function monthChips(photos: Photo[]) {
  const counts = new Map<string, number>();
  for (const photo of photos) {
    const day = photoDay(photo);
    if (!day) continue;
    const ym = day.slice(0, 7);
    counts.set(ym, (counts.get(ym) || 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([ym, count]) => ({ ym, count }));
}

// Photos taken on the same month/day in earlier years.
// Returns [{ year, items }] newest year first. Feb 29 only matches Feb 29.
export function onThisDay(photos: Photo[], today = new Date()) {
  const md = `${pad(today.getMonth() + 1)}-${pad(today.getDate())}`;
  const byYear = new Map<number, Photo[]>();
  for (const photo of photos) {
    const day = photoDay(photo);
    if (!day || day.slice(5) !== md) continue;
    const year = Number(day.slice(0, 4));
    if (year >= today.getFullYear() || (md === '02-29' && new Date(year, 1, 29).getMonth() !== 1)) continue;
    if (!byYear.has(year)) byYear.set(year, []);
    byYear.get(year)!.push(photo);
  }
  return [...byYear.entries()]
    .sort((a, b) => b[0] - a[0])
    .map(([year, items]) => ({ year, items }));
}

export function hasGps(photo: Photo): photo is GeoPhoto {
  return Number.isFinite(photo?.fields?.gps_lat) && Number.isFinite(photo?.fields?.gps_lon);
}

// Cluster geotagged photos into place groups by rounding coordinates.
// decimals=2 ≈ 1.1 km cells at the equator — a neighbourhood, not a pin.
// Returns [{ key, lat, lon, count, items, cover }] by count desc; lat/lon
// are the centroid of members (WGS-84).
export function placeGroups(photos: Photo[], decimals = 2) {
  const cells = new Map<string, { key: string, latSum: number, lonSum: number, items: Photo[] }>();
  const f = 10 ** decimals;
  for (const photo of photos) {
    if (!hasGps(photo)) continue;
    const { gps_lat: lat, gps_lon: lon } = photo.fields;
    const key = `${Math.round(lat * f) / f},${Math.round(lon * f) / f}`;
    const cell = cells.get(key) || { key, latSum: 0, lonSum: 0, items: [] as Photo[] };
    cell.latSum += lat; cell.lonSum += lon; cell.items.push(photo);
    cells.set(key, cell);
  }
  return [...cells.values()]
    .map((c) => ({
      key: c.key,
      lat: c.latSum / c.items.length,
      lon: c.lonSum / c.items.length,
      count: c.items.length,
      items: c.items,
      cover: c.items[0],
    }))
    .sort((a, b) => b.count - a.count);
}

// Camera counts from loaded photos (fallback when field.facets fails).
export function cameraCounts(photos: Photo[]) {
  const counts = new Map<string, number>();
  for (const photo of photos) {
    const cam = photo?.fields?.camera;
    if (typeof cam === 'string' && cam.trim()) counts.set(cam, (counts.get(cam) || 0) + 1);
  }
  return [...counts.entries()]
    .map(([camera, count]) => ({ camera, count }))
    .sort((a, b) => b.count - a.count);
}

// Normalise field.facets output ([[value, count], ...]) to cameraCounts shape.
export function facetsToCounts(facets: Facets) {
  if (!Array.isArray(facets?.values)) return null;
  return facets.values
    .filter((row): row is [string, number] => typeof row[0] === 'string' && !!row[0].trim())
    .map(([camera, count]) => ({ camera, count: Number(count) || 0 }))
    .sort((a, b) => b.count - a.count);
}

export function formatCoord(lat: number, lon: number) {
  const ns = lat >= 0 ? 'N' : 'S';
  const ew = lon >= 0 ? 'E' : 'W';
  return `${Math.abs(lat).toFixed(3)}°${ns}, ${Math.abs(lon).toFixed(3)}°${ew}`;
}
