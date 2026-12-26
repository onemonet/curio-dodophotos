// Local Curio bridge for the browser test. Every request is intercepted by Playwright.
const listeners = new Map()
const config = Object.fromEntries(new URLSearchParams(location.search))
const calls = window.calls = { reads: [], batches: [], selected: [], opened: [], settings: [], done: [], live: 0, peak: 0, urls: 0, previews: 0 }
for (const [name, delta] of [['createObjectURL', 1], ['revokeObjectURL', -1]]) {
  const fn = URL[name].bind(URL)
  URL[name] = (...args) => { calls.urls += delta; return fn(...args) }
}
const states = window.states = {}
const faceIndex = window.faceIndex = {}
const denied = { code: 'not_allowed' }
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
const today = new Date()
const year = today.getFullYear() - 1
const md = [today.getMonth()+1, today.getDate()].map(x => String(x).padStart(2, '0')).join('-')
const item = id => ({ id, name: '照片 ' + id, imported: 1735689600000 })
const photo = id => ({ ...item(id), fields: {
  taken_at: (id < 14 ? year + '-' + md : '2022-05-12') + ' 12:34:56',
  camera: +id % 2 ? 'Fujifilm' : 'Nikon',
  lens: +id % 2 ? 'AF 56/1.4 XF' : 'EF-S18-135mm f/3.5-5.6 IS STM',
  gps_lat: id < 4 ? 31.23 : 30.25, gps_lon: id < 4 ? 121.47 : 120.17
} })
window.emit = (event, data = {}) => listeners.get('plugin.' + event)?.forEach(cb => cb({data}))
window.Curio = { connect: () => ({
  app: {
    async info() { return { name: 'Curio', version: '1.5.0', apiVersion: 1, platform: 'linux', arch: 'x86_64', language: config.hostLang || 'zh-CN' } },
    async theme() { return { name: 'mock', dark: !!config.dark, tokens: {} } },
  },
  on(event, cb) {
    const subs = listeners.get(event) || new Set()
    listeners.set(event, subs)
    subs.add(cb)
    return { close() { subs.delete(cb); if (!subs.size) listeners.delete(event) } }
  },
  folder: { async list() {return [{ id:1,uid:'a',name:'相册',parentId:null },{id:2,uid:'b',name:'旅行',parentId:1}]} },
  location: { async list() {return [{ id:4,name:'影集', online:true }]} },
  plugin: {
    state: { async get({key}) {return {value:states[key]}},async set({key,value}) {states[key]=value} },
    itemState: {
      async getMany({ids}) {return Object.fromEntries(ids.filter(id=>faceIndex[id]).map(id=>[id,faceIndex[id]]))},
      async set({id,value}) { if(value) faceIndex[id]=value; else delete faceIndex[id] }
    },
    settings: {
    async get() {
      if (config.defaults) throw Error('offline')
      if (config.settings) return JSON.parse(config.settings)
      return { language: config.lang || 'auto', defaultTab: config.tab, pageSize: config.size || 100, extractorEnabled: !window.disabled,
        mapStyle: 'road', mapSource: 'amap', photoPins: true, faceEnabled: false, amapWebServiceKey: '',
        placeNamesEnabled: false, faceModel: 'builtin', faceModelSource: 'huggingface',
        faceMinDetection: 0.7, faceMaxDistance: 0.5, faceMinCount: 3 }
    },
    async set({ values }) { calls.settings.push(values); if (window.saveFail) throw Error('offline'); return values },
  } },
  item: {
    async query(params) {
      calls.reads.push(params)
      if (window.bad || config.bad || config.failMore && params.offset && !window.retry) throw denied
      if (config.fallback && params.sort !== 'modified') throw Error('not indexed')
      if (params.query.includes('slow')) await delay(850)
      if (config.delay) await delay(350)
      const total = params.query.includes('nothing') ? 0 : Number(config.total ?? 231)
      const n = Math.min(params.limit, total - params.offset)
      return { total, offset: params.offset, items: Array.from({ length: n }, (_, i) => item(String(params.offset + i))) }
    },
    async getMany({ids}) {
      calls.batches.push(ids.length)
      if (config.batchFail && ids[0] === '0') throw denied
      return ids.map(photo)
    },
    async thumbnail({id}) {
      calls.peak = Math.max(calls.peak, ++calls.live)
      await delay(12)
      calls.live--
      if (config.faces) {
        if (id !== '2') return (await fetch('test-portrait.jpg')).blob()
        return new Promise(resolve=>document.createElement('canvas').toBlob(resolve, 'image/png'))
      }
      if (id === '0' || config.noThumb) throw denied
      return new Blob(['<svg xmlns="http://www.w3.org/2000/svg" width="160" height="160"><rect width="160" height="160" fill="hsl(' + ((id*37)%360) + ',26%,68%)"/><text x="15" y="30">' + id + '</text></svg>'], {type:'image/svg+xml'})
    },
    async previewUrl({size,id}) {
      if (config.faces && size === 1024 && id !== '2') return {url:'test-portrait.jpg'}
      calls.previews++
      if ((size !== 256 && size !== 2048) || config.noThumb) throw denied
      return {url:'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="160" height="160"><rect fill="teal" width="160" height="160"/></svg>'}
    }
  },
  field: { async facets() { if (config.local) throw Error('not indexed'); return { values: [['全库相机', 240],['相机二',20]] } } },
  selection: { async set({ids}) { calls.selected.push(...ids) } },
  viewer: { async open({id}) { if(config.noUi) throw denied; calls.opened.push(id) } },
  extractDone(...args) { calls.done.push(args) },
}) }
window.liveCount = () => listeners.size
