// Minimal EXIF reader for the DodoPhotos extractor page.
//
// Curio already ships a built-in Camera EXIF reader that fills the same
// field keys (taken_at / camera / lens / gps_lat / gps_lon / gps_alt); field
// declarations with an existing key + type are shared, and the first
// reader in precedence order wins. This parser is a fallback that keeps
// the plugin self-contained: it reads only the file head (Range request)
// and parses the TIFF structure inside JPEG APP1 / PNG eXIf / WebP EXIF
// chunks, or a bare TIFF header (TIFF and TIFF-based RAW: DNG/NEF/ARW,
// plus CR2 whose header is TIFF-like).
//
// Returns a flat object with any of:
//   taken_at  "YYYY-MM-DD HH:MM:SS" (EXIF DateTimeOriginal, falling back
//             to IFD0 DateTime)
//   camera    "Make Model" without duplicating the maker prefix
//   lens      EXIF LensModel, verbatim (matching the host reader)
//   gps_lat / gps_lon  signed decimal degrees, rounded to 6 dp
//   gps_alt   metres, rounded to 1 dp
// Missing or invalid values are omitted, never guessed.

import type { Fields } from '../curio.ts'

type Entry = { type: number, count: number, valueOffset: number }
const TYPE_SIZES: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8 };

class Tiff {
  view: DataView
  base: number
  le: boolean
  firstIfd: number

  constructor(view: DataView, base: number) {
    this.view = view;
    this.base = base;
    const bo = view.getUint16(base, false);
    if (bo === 0x4949) this.le = true;
    else if (bo === 0x4d4d) this.le = false;
    else throw new Error('not a TIFF header');
    const magic = this.u16(2);
    if (magic !== 42 && magic !== 0x4d4d) throw new Error('bad TIFF magic');
    this.firstIfd = this.u32(4);
  }

  u16(off: number) { return this.view.getUint16(this.base + off, this.le); }
  u32(off: number) { return this.view.getUint32(this.base + off, this.le); }
  i32(off: number) { return this.view.getInt32(this.base + off, this.le); }

  // Read one IFD into a Map<tag, {type, count, valueOffset}> where
  // valueOffset is relative to the TIFF base.
  ifd(offset: number) {
    const entries = new Map<number, Entry>();
    if (!offset || this.base + offset + 2 > this.view.byteLength) return entries;
    const count = this.u16(offset);
    for (let i = 0; i < count; i++) {
      const at = offset + 2 + i * 12;
      if (this.base + at + 12 > this.view.byteLength) break;
      const tag = this.u16(at);
      const type = this.u16(at + 2);
      const n = this.u32(at + 4);
      const size = (TYPE_SIZES[type] || 1) * n;
      const valueOffset = size <= 4 ? at + 8 : this.u32(at + 8);
      entries.set(tag, { type, count: n, valueOffset });
    }
    return entries;
  }

  ascii(entry?: Entry) {
    if (!entry) return '';
    const bytes = [];
    for (let i = 0; i < entry.count; i++) {
      const at = this.base + entry.valueOffset + i;
      if (at >= this.view.byteLength) break;
      const b = this.view.getUint8(at);
      if (b === 0) break;
      bytes.push(b);
    }
    return String.fromCharCode(...bytes).trim();
  }

  numbers(entry?: Entry) {
    if (!entry) return [];
    const out = [];
    const size = TYPE_SIZES[entry.type] || 1;
    for (let i = 0; i < entry.count; i++) {
      const off = entry.valueOffset + i * size;
      if (this.base + off + size > this.view.byteLength) break;
      switch (entry.type) {
        case 1: case 6: case 7: out.push(this.view.getUint8(this.base + off)); break;
        case 3: out.push(this.u16(off)); break;
        case 8: out.push(this.view.getInt16(this.base + off, this.le)); break;
        case 4: out.push(this.u32(off)); break;
        case 9: out.push(this.i32(off)); break;
        case 5: { const d = this.u32(off + 4); out.push(d ? this.u32(off) / d : 0); break; }
        case 10: { const d = this.i32(off + 4); out.push(d ? this.i32(off) / d : 0); break; }
        case 11: out.push(this.view.getFloat32(this.base + off, this.le)); break;
        case 12: out.push(this.view.getFloat64(this.base + off, this.le)); break;
        default: out.push(0);
      }
    }
    return out;
  }

  pointer(entry?: Entry) {
    const [v] = this.numbers(entry);
    return v || 0;
  }
}

function parseTiff(view: DataView, base: number) {
  const tiff = new Tiff(view, base);
  const ifd0 = tiff.ifd(tiff.firstIfd);
  const out: Fields = {};

  const make = tiff.ascii(ifd0.get(0x010f));
  const model = tiff.ascii(ifd0.get(0x0110));
  // Ignore embedded JSON graphs some tools stuff into Make/Model.
  const clean = (s: string) => (s && !s.includes('{') && s.length <= 128 ? s : '');
  const mk = clean(make);
  const md = clean(model);
  const camera = !mk ? md
    : !md ? mk
    : md.toLowerCase().startsWith(mk.toLowerCase()) ? md
    : `${mk} ${md}`;
  if (camera) out.camera = camera;

  const exifIfd = tiff.ifd(tiff.pointer(ifd0.get(0x8769)));
  const lens = clean(tiff.ascii(exifIfd.get(0xa434)));
  if (lens) out.lens = lens;
  const taken = tiff.ascii(exifIfd.get(0x9003)) || tiff.ascii(ifd0.get(0x0132));
  const m = taken.match(/^(\d{4}):(\d{2}):(\d{2})[ ](\d{2}):(\d{2}):(\d{2})/);
  if (m && m[1] !== '0000') out.taken_at = `${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}:${m[6]}`;

  const gps = tiff.ifd(tiff.pointer(ifd0.get(0x8825)));
  const dms = (entry?: Entry) => {
    const [d = 0, min = 0, s = 0] = tiff.numbers(entry);
    return d + min / 60 + s / 3600;
  };
  if (gps.has(0x0002) && gps.has(0x0004)) {
    let lat = dms(gps.get(0x0002));
    let lon = dms(gps.get(0x0004));
    if (/^S/i.test(tiff.ascii(gps.get(0x0001)))) lat = -lat;
    if (/^W/i.test(tiff.ascii(gps.get(0x0003)))) lon = -lon;
    if (Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && !(lat === 0 && lon === 0)) {
      out.gps_lat = Math.round(lat * 1e6) / 1e6;
      out.gps_lon = Math.round(lon * 1e6) / 1e6;
      const [alt] = tiff.numbers(gps.get(0x0006));
      if (typeof alt === 'number' && Number.isFinite(alt)) {
        const ref = tiff.numbers(gps.get(0x0005))[0];
        out.gps_alt = Math.round((ref === 1 ? -alt : alt) * 10) / 10;
      }
    }
  }
  return out;
}

// Locate the TIFF block inside a file head buffer. Returns the offset of
// the TIFF header, or -1.
export function findExifOffset(buf: ArrayBuffer, ext: string) {
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);
  const tag = (at: number, s: string) => s.split('').every((c, i) => bytes[at + i] === c.charCodeAt(0));

  // Bare TIFF / TIFF-based RAW.
  if ((tag(0, 'II') && bytes[2] === 42) || (tag(0, 'MM') && bytes[3] === 42)) return 0;

  // JPEG: walk segments looking for APP1 "Exif\0\0".
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    let at = 2;
    while (at + 4 <= bytes.length) {
      if (bytes[at] !== 0xff) break;
      const marker = bytes[at + 1];
      if (marker === 0xda || marker === 0xd9) break; // SOS / EOI
      const len = view.getUint16(at + 2, false);
      if (marker === 0xe1 && tag(at + 4, 'Exif\0\0')) return at + 10;
      at += 2 + len;
    }
    return -1;
  }

  // PNG: walk chunks looking for eXIf (payload is a bare TIFF block).
  if (tag(1, 'PNG')) {
    let at = 8;
    while (at + 8 <= bytes.length) {
      const len = view.getUint32(at, false);
      if (tag(at + 4, 'eXIf')) return at + 8;
      if (tag(at + 4, 'IEND')) break;
      at += 12 + len;
    }
    return -1;
  }

  // WebP: RIFF chunks, EXIF payload is a bare TIFF block.
  if (tag(0, 'RIFF') && tag(8, 'WEBP')) {
    let at = 12;
    while (at + 8 <= bytes.length) {
      const len = view.getUint32(at + 4, true);
      if (tag(at, 'EXIF')) return at + 8;
      at += 8 + len + (len % 2);
    }
    return -1;
  }

  void ext;
  return -1;
}

export function parseExifHead(buf: ArrayBuffer, ext: string): Fields {
  const offset = findExifOffset(buf, ext);
  if (offset < 0) return {};
  return parseTiff(new DataView(buf), offset);
}
