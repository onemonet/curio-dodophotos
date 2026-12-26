import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { copyFileSync, mkdirSync, readdirSync, readFileSync, unlinkSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { FACE_MODEL_ASSETS } from '../src/features/faces/modelCatalog.ts'

const dist = 'dist/curio-dodophotos/'
const manifest = JSON.parse(readFileSync('plugin.json', 'utf8'))
assert.equal(manifest.id, 'net.onemo.dodophotos')
assert.equal(manifest.api, 1)
assert.equal(manifest.version, '0.4.3')
assert.deepEqual(manifest.permissions, ['metadata.read', 'files.read', 'ui', 'network'])
assert.deepEqual(manifest.network, ['*.is.autonavi.com', 'webapi.amap.com', '*.amap.com', '*.autonavi.com', 'restapi.amap.com', 'cdn-lfs-us-1.hf.co', 'cdn-lfs.hf.co',
  'cas-bridge.xethub.hf.co', 'huggingface.co', 'hf-mirror.com', 'cdn-lfs.huggingface.co', '*.xethub.hf.co'])
assert.deepEqual(manifest.fields.map(f => [f.key, f.type, f.indexed]), [
  ['taken_at','datetime',true], ['camera','text',true], ['lens','text',true], ['gps_lat','float',true],
  ['gps_lon','float',true], ['gps_alt','float',true],
])
const entries = [manifest.views[0].page, manifest.settings, manifest.extractors[0].page]
assert.deepEqual(entries, ['index.html', 'settings.html', 'extract.html'])
const files = readdirSync(dist + 'assets')
const used = new Set()
for (const entry of entries) {
  const html = readFileSync(dist + entry, 'utf8')
  assert.match(html, /lang="zh-CN"/)
  assert.match(html, /name="viewport"/)
  assert.doesNotMatch(html, /<style\b|https?:|<script(?![^>]* src=)|<script[^>]*>\s*[^<\s]/i)
  const sources = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map(m => m[1])
  assert.deepEqual(sources.slice(0, 2), ['/curio/ui/curio.css', '/curio/ui/curio.js'])
  const assets = new Set()
  for (const url of sources.slice(2)) {
    assert.match(url, /^\.\/assets\/[\w-]+\.(js|css)$/)
    assets.add(url.slice(9))
  }
  const totals = { js: [0,0], css: [0,0] }
  for (const asset of assets) {
    assert(files.includes(asset), asset)
    used.add(asset)
    const bytes = readFileSync(dist + 'assets/' + asset)
    const kind = asset.split('.').pop()
    const source = bytes.toString()
    totals[kind][0] += bytes.length
    totals[kind][1] += gzipSync(bytes).length
    assert.doesNotMatch(source, /\beval\s*\(|\bnew\s+Function\s*\(|@import\s+["']https?:/)
    if (entry !== 'index.html') assert.doesNotMatch(source, /appmaptile|未知日期|那年今日|IntersectionObserver/)
    if (entry === 'extract.html') assert.doesNotMatch(source, /openvue|__VUE__|vuejs\.org|createApp|document\.createElement|document\.querySelector/i)
    for (const m of source.matchAll(/(?:\bfrom|\bimport)\s*["']\.\/([\w-]+\.js)["']/g)) assets.add(m[1])
  }
  assert(totals.js[0] > 0)
  if (entry === 'index.html') assert(totals.js[1] + totals.css[1] < 600 * 1024)
  console.log(entry, 'bytes [raw, gzip]', totals)
}
assert.deepEqual(used, new Set(files))
for (const name of ['plugin.json', 'README.md', 'THIRD-PARTY.txt']) copyFileSync(name, dist + name)
mkdirSync(dist + 'patches', { recursive: true })
copyFileSync('patches/curio-v1.5.0-amap-csp.patch', dist + 'patches/curio-v1.5.0-amap-csp.patch')

// Publish validated assets first. The developer's existing Curio path stays usable.
mkdirSync('assets', { recursive: true })
for (const name of files) copyFileSync(dist + 'assets/' + name, 'assets/' + name)
for (const name of entries) copyFileSync(dist + name, name)
for (const name of readdirSync('assets')) {
  if (/^[\w-]+-[\w-]{8}\.(js|css)$/.test(name) && !used.has(name)) unlinkSync('assets/' + name)
}

const runtime = 'face-runtime/'
{
  for (const [model, digest] of Object.entries({
    'yunet.onnx': '8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4',
    'sface.onnx': '2b0e941e6f16cc048c20aee0c8e31f569118f65d702914540f7bfdc14048d78a',
  })) assert.equal(createHash('sha256').update(readFileSync(runtime + model)).digest('hex'), digest, model)
  const ort = 'node_modules/onnxruntime-web/dist/'
  const wasm = 'ort-wasm-simd-threaded.wasm'
  copyFileSync(ort + 'ort.wasm.bundle.min.mjs', runtime + 'ort.js')
  copyFileSync(ort + wasm, runtime + wasm)
  assert.doesNotMatch(readFileSync(runtime + 'ort.js', 'utf8'), /\beval\s*\(|\bnew\s+Function\s*\(/)
  mkdirSync(dist + runtime, {recursive: true})
  for (const name of ['yunet.onnx', 'sface.onnx', 'ort.js', wasm, 'README.md', 'ONNX-LICENSE',
      'face_detection_yunet_LICENSE', 'face_recognition_sface_LICENSE']) {
    copyFileSync(runtime + name, dist + runtime + name)
  }
  console.log('Local face models verified, runtime copied')
}
