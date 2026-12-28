import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cameraCounts, facetsToCounts, formatCoord, groupByDay, hasGps, monthChips, onThisDay, photoDay, placeGroups } from '../src/lib/logic.ts'
import { normalizeSettings } from '../src/lib/settings.ts'
import { wgs84ToGcj02 } from '../src/lib/gcj02.ts'
import { parseExifHead } from '../src/lib/exif.ts'
import { clusterPoints } from '../src/lib/cluster.ts'

test('按本地日期回退、分组，年月只计已知日期', () => {
  const imported = new Date(2020, 9, 3, 23, 59).getTime()
  const modified = new Date(2022, 0, 2, 0, 1).getTime()
  const photos = [{ imported }, { modified, imported }, { fields: { taken_at: '2024-02-29 11:22:33' }, modified }, {}, { imported }]
  assert.deepEqual(photos.map(photoDay), ['2020-10-03', '2022-01-02', '2024-02-29', null, '2020-10-03'])
  assert.deepEqual(groupByDay(photos).map(g => g.items.length), [2, 1, 1, 1])
  assert.equal(groupByDay(photos).at(-1).day, '')
  assert.deepEqual(monthChips(photos), [{ym:'2024-02',count:1},{ym:'2022-01',count:1},{ym:'2020-10',count:2}])
})
test('那年今日排除当年、未来、无效闰日和相邻日期', () => {
  const photos = ['2016-02-29', '2020-02-29', '2021-02-28', '2023-02-29', '2024-02-29', '2028-02-29'].map(taken_at => ({fields:{taken_at}}))
  assert.deepEqual(onThisDay(photos, new Date(2024, 1, 29)).map(g => g.year), [2020,2016])
})
test('地点分格、质心、方向与相机统计', () => {
  const p = (gps_lat, gps_lon, camera) => ({ fields: { gps_lat, gps_lon, camera } })
  const photos = [p(31.231,121.471,'B'), p(31.233,121.473,'A'), p(31.236,121.47,'A'), p(null,2,' ')]
  assert.equal(hasGps(p(NaN,1)), false)
  const groups = placeGroups(photos)
  assert.deepEqual(groups.map(g => g.count), [2,1])
  assert.equal(groups[0].cover, photos[0])
  assert.equal(formatCoord(groups[0].lat, groups[0].lon), '31.232°N, 121.472°E')
  assert.equal(formatCoord(-1,-2), '1.000°S, 2.000°W')
  assert.deepEqual(facetsToCounts({ values: [['B',1],[' ',8],['A','2']] }), cameraCounts(photos))
  assert.equal(facetsToCounts(null), null)
})
test('设置默认值、取整、钳制与显式关闭', () => {
  assert.equal(normalizeSettings({amapJsKey:' JS ',amapSecurityCode:' SEC '}).amapJsKey, 'JS')
  assert.equal(normalizeSettings({amapJsKey:' JS ',amapSecurityCode:' SEC '}).amapSecurityCode, 'SEC')
  assert.deepEqual(normalizeSettings({ defaultTab:'x', pageSize:0, mapStyle:'x', extractorEnabled:0 }),
    {language:'auto',defaultTab:'timeline',pageSize:500,mapStyle:'road',extractorEnabled:true,mapSource:'amap',mapBasemap:'amap-road',photoPins:true,faceEnabled:false,
      amapWebServiceKey:'',amapJsKey:'',amapSecurityCode:'',placeNamesEnabled:false,faceModel:'builtin',faceModelSource:'huggingface',
      faceMinDetection:0.7,faceMaxDistance:0.5,faceMinCount:3})
  assert.deepEqual(normalizeSettings({ amapWebServiceKey:' SERVICE ',placeNamesEnabled:true,
    faceModel:'buffalo_s',faceModelSource:'hfMirror',faceMinDetection:0.33,faceMaxDistance:0.42,faceMinCount:8 }),
    {language:'auto',defaultTab:'timeline',pageSize:500,mapStyle:'road',extractorEnabled:true,mapSource:'amap',mapBasemap:'amap-road',photoPins:true,faceEnabled:false,
      amapWebServiceKey:'SERVICE',amapJsKey:'',amapSecurityCode:'',placeNamesEnabled:true,faceModel:'buffalo_s',faceModelSource:'hfMirror',
      faceMinDetection:0.33,faceMaxDistance:0.42,faceMinCount:8})
  assert.deepEqual(normalizeSettings({ amapWebServiceKey:'  ',placeNamesEnabled:'true',
    faceModel:'unknown',faceModelSource:'private',faceMinDetection:3,faceMaxDistance:-1,faceMinCount:1 }),
    {...normalizeSettings(),faceMinDetection:1,faceMaxDistance:0,faceMinCount:3})
  assert.deepEqual([-1, 100, '222.8', 1200, undefined].map(pageSize => normalizeSettings({pageSize}).pageSize), [100,100,223,1000,500])
  const valid = {mapSource:'offline',mapBasemap:'offline',photoPins:false,faceEnabled:true,defaultTab:'explore',pageSize:301,mapStyle:'road-labels-off',extractorEnabled:false}
  assert.deepEqual(normalizeSettings(valid),{...normalizeSettings(),...valid})
  assert.equal(normalizeSettings({mapStyle:'satellite'}).mapBasemap,'amap-satellite')
  assert.equal(normalizeSettings({mapSource:'offline'}).mapBasemap,'offline')
  assert.equal(normalizeSettings({mapBasemap:'esri-dark'}).mapBasemap,'esri-dark')
  assert.equal(normalizeSettings({mapBasemap:'carto-dark'}).mapBasemap,'esri-dark')
  assert.equal(normalizeSettings({mapBasemap:'bogus'}).mapBasemap,'amap-road')
})
test('上海投影偏移及境外恒等', () => {
  const [lat,lon] = wgs84ToGcj02(31.2304,121.4737)
  assert(Math.abs(lat - 31.228458) < 0.00001 && Math.abs(lon - 121.478223) < 0.00001)
  for (const pair of [[51.5,-0.12],[35.6,139.7],[-20,113],[60,111]]) assert.deepEqual(wgs84ToGcj02(...pair),pair)
})

// Little-endian TIFF, IFD0 at 8, Exif at 80, GPS at 112.
function tiff() {
  const a = new ArrayBuffer(384), v = new DataView(a)
  const u16 = (at,n) => v.setUint16(at,n,true)
  const u32 = (at,n) => v.setUint32(at,n,true)
  const text = (at,s) => new Uint8Array(a).set(new TextEncoder().encode(s),at)
  function ifd(at, rows) {
    u16(at,rows.length)
    for (const [tag,type,count,value] of rows) {
      at += 2
      u16(at,tag); u16(at+2,type); u32(at+4,count); u32(at+8,value)
      at += 10
    }
  }
  text(0,'II'); u16(2,42); u32(4,8)
  ifd(8,[[271,2,6,190],[272,2,9,200],[306,2,20,214],[34665,4,1,80],[34853,4,1,112]])
  ifd(80,[[36867,2,20,240],[42036,2,13,340]])
  ifd(112,[[1,2,2,83],[2,5,3,268],[3,2,2,87],[4,5,3,292],[5,1,1,1],[6,5,1,316]])
  text(190,'Canon'); text(200,'Canon R5')
  text(214,'2015:11:01 02:03:04'); text(240,'2020:02:29 11:22:33'); text(340,'AF 56/1.4 XF')
  ;[31,13,49,121,28,24,1234].forEach((n,i) => {u32(268+i*8,n); u32(272+i*8, i === 6 ? 100 : 1)})
  return a
}
const expected = { camera:'Canon R5', lens:'AF 56/1.4 XF', taken_at:'2020-02-29 11:22:33', gps_lat:-31.230278, gps_lon:-121.473333, gps_alt:-12.3 }
test('TIFF、RAW、JPEG APP1、PNG eXIf 与 WebP EXIF 解析一致', () => {
  for (const ext of ['tif','dng','nef','cr2','arw']) assert.deepEqual(parseExifHead(tiff(),ext),expected)
  for (const [ext, header] of [
    ['jpg',[255,216,255,225,1,136,69,120,105,102,0,0]],
    ['png',[137,80,78,71,13,10,26,10,0,0,1,128,101,88,73,102]],
    ['webp',[82,73,70,70,140,1,0,0,87,69,66,80,69,88,73,70,128,1,0,0]]
  ]) {
    const bytes = new Uint8Array([...header,...new Uint8Array(tiff())])
    assert.deepEqual(parseExifHead(bytes.buffer,ext),expected)
  }
})
test('空文件、无 EXIF、零坐标、越界、JSON 厂商名及日期回退', () => {
  assert.deepEqual(parseExifHead(new ArrayBuffer(0),'jpg'),{})
  assert.deepEqual(parseExifHead(new Uint8Array([255,216,255,217]).buffer,'jpg'),{})
  const buf=tiff(), v=new DataView(buf)
  v.setUint32(268,91,true)
  v.setUint8(200,123)
  v.setUint8(240,0)
  assert.deepEqual(parseExifHead(buf,'tif'),{camera:'Canon',lens:'AF 56/1.4 XF',taken_at:'2015-11-01 02:03:04'})
  new Uint8Array(buf,268,48).fill(0)
  new Uint8Array(buf,214,4).fill(48)
  assert.deepEqual(parseExifHead(buf,'tif'),{camera:'Canon',lens:'AF 56/1.4 XF'})
})

import { albumOptions } from '../src/lib/albums.ts'
import { match, remember, validScan } from '../src/features/faces/matching.ts'
test('相册用 UID 保存，按 ID 查询，同名子目录不混淆', () => {
  const options = albumOptions([
    { id: 2, parentId: 1, uid: 'b', name: '旅行' }, { id: 1, parentId: null, uid: 'a', name: '照片' },
  ], [{id: 8, name:'旅行', online:true}])
  assert.equal(options[0].query,'kind = image')
  assert.deepEqual(options.find(a => a.key === 'folder:b'),{key:'folder:b',label:'照片 / 旅行',query:'kind = image AND folder IN (2)'})
  assert.equal(options.at(-1).query,'kind = image AND root = 8')
})
test('人脸分组继承名称，合照不重复归组，损坏索引拒绝加载', () => {
  const people = new Map()
  const face = id => ({person:id,name:'',cx:.5,cy:.5,width:.1,height:.1,vector:[1,...Array(127).fill(0)]})
  remember(people,{id:'one'},[{...face('p'),name:'小明'}])
  const batch = [face('a'),face('b')]
  match(people,batch)
  assert.equal(batch[0].person,'p')
  assert.equal(batch[0].name,'小明')
  assert.equal(batch[1].person,'b')
  assert(validScan({version:1,stamp:'1',faces:batch}))
  assert(!validScan({version:1,stamp:'1',faces:[{...face('a'),vector:[0]}]}))
  remember(people,{id:'two'},[face('p2')])
  const ambiguous = [face('new')]
  match(people,ambiguous)
  assert.equal(ambiguous[0].person,'new')
})

import { buildPhotoTimeline, datedPhotos, MIN_GALLERY_WIDTH } from '../src/lib/photoTimeline.ts'
test('justified 行右缘齐平、窄宽有下限、月份标记在行首', () => {
  const photo = (id, day, width, height) => ({ id, width, height, fields: { taken_at: day + ' 10:00:00' } })
  const photos = [
    ...Array.from({ length: 9 }, (_, i) => photo('a' + i, '2024-05-02', 1600, 1200)),
    photo('b0', '2024-04-01', 800, 1600), photo('b1', '2024-04-01', 2400, 800),
  ]
  const layout = buildPhotoTimeline(datedPhotos(photos), 900)
  for (const row of layout.rows.filter(r => r.tiles.length >= 4)) {
    const last = row.tiles.at(-1)
    assert(Math.abs(last.left + last.width - 900) < 0.001, 'complete row fills width')
  }
  assert.deepEqual(layout.months.map(m => m.key), ['2024-05', '2024-04'])
  assert.equal(layout.months[1].top, layout.rows.find(r => r.month === '2024-04').top)
  const narrow = buildPhotoTimeline(datedPhotos(photos), 120)
  const first = narrow.rows[0], lastTile = first.tiles.at(-1)
  assert(Math.abs(lastTile.left + lastTile.width - MIN_GALLERY_WIDTH) < 0.001)
})

import { catalogs, resolveLocale, setHostLanguage, setLanguagePref, t } from '../src/lib/i18n.ts'
test('i18n 词条完整、占位符一致、语言解析与回退', () => {
  const zh = Object.keys(catalogs['zh-CN']).sort(), en = Object.keys(catalogs.en).sort()
  assert.deepEqual(en, zh)
  for (const key of zh) {
    const ph = v => [...v.matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort()
    assert.deepEqual(ph(catalogs.en[key]), ph(catalogs['zh-CN'][key]), key)
    assert.ok(catalogs['zh-CN'][key] && catalogs.en[key], key)
  }
  assert.equal(resolveLocale('zh-TW'), 'zh-CN')
  assert.equal(resolveLocale('en-US'), 'en')
  assert.equal(resolveLocale('fr'), 'en')
  setLanguagePref('auto'); setHostLanguage('en-GB')
  assert.equal(t('tab.timeline'), 'Timeline')
  setLanguagePref('zh-CN')
  assert.equal(t('common.photos', { count: 3 }), '3 张')
  setLanguagePref('auto'); setHostLanguage('zh-CN')
})

test('地图聚合贪心质心：近点同组、中心距不小于半径量级', () => {
  // Suzhou dense points ~200m apart at z13 plus one far point.
  const pts = [
    { lat: 31.300, lon: 120.600 }, { lat: 31.301, lon: 120.602 },
    { lat: 31.302, lon: 120.604 }, { lat: 31.320, lon: 120.650 },
    { lat: 39.900, lon: 116.400 },
  ]
  const clusters = clusterPoints(pts, 13, 76)
  assert.equal(clusters.reduce((n, c) => n + c.items.length, 0), 5)
  assert.ok(clusters.length < 5)
  for (let i = 0; i < clusters.length; i++) for (let j = i + 1; j < clusters.length; j++) {
    const d = Math.hypot(clusters[i].x - clusters[j].x, clusters[i].y - clusters[j].y)
    assert.ok(d > 40, `centres too close: ${d}`)
  }
  // Panning (same zoom, shifted view) must not regroup: world-anchored.
  assert.deepEqual(clusterPoints(pts, 13, 76).map(c => c.items.length),
    clusters.map(c => c.items.length))
})
test('地点 0.005 度格与粗归组', () => {
  const p = (gps_lat, gps_lon) => ({ fields: { gps_lat, gps_lon } })
  const photos = [p(31.3001, 120.6001), p(31.3002, 120.6002), p(31.3200, 120.6500)]
  assert.equal(placeGroups(photos, 0.005).length, 2)
  assert.equal(placeGroups(photos, 0.5).length, 1)
})
