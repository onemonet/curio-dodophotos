"""Offline iframe check with the official curio.js and curio.css in argv[1]."""
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
import sys

sdk = Path(sys.argv[1])
root = Path(__file__).resolve().parents[1]
host = 'http://curio.localhost/'
origin = 'http://plugin.test.localhost/'
base = origin + 'net.onemo.dodophotos/'
bridge = """
const api = Curio.connect()
const subs = new Map()
let seq = 0
window.send = msg => document.querySelector('iframe').contentWindow.postMessage({curio:1,...msg}, '*')
window.fire = (key,data) => subs.forEach((names,sub) => {
  const name='plugin.'+key
  if (names.includes(name)) send({sub,event:{name,data}})
})
window.addEventListener('message', async ({data:m,source}) => {
  if (!m || m.curio !== 1 || source !== document.querySelector('iframe').contentWindow) return
  let ok
  try {
    if (m.hello) send({role:location.search.slice(1),theme:{tokens:{'font-size':'14px',accent:'#1066bc',r:'1'},dark:false}})
    if (m.subscribe) {
      subs.set(++seq,m.subscribe.events)
      ok={sub:seq}
    }
    if (m.unsubscribe) subs.delete(m.unsubscribe)
    if (m.height) window.reported=m.height
    if (m.op) ok=await m.op.split('.').reduce((obj,k)=>obj[k],api)(m.args)
    if (m.extractDone) calls.done.push(m.extractDone)
    if (m.id) send({id:m.id,ok})
  } catch (e) { send({id:m.id,error:{message:String(e),code:e.code || 'failed'}}) }
})
"""

def serve(route):
    url = route.request.url.split('?')[0]
    if url == host:
        return route.fulfill(content_type='text/html', body='<html><body></body></html>')
    if url in (origin+'curio/ui/curio.js',origin+'curio/ui/curio.css'):
        name = url.split('/')[-1]
        return route.fulfill(content_type='text/css' if name.endswith('css') else 'text/javascript',
                             body=(sdk/name).read_text(encoding='utf-8'))
    if url == base+'empty':
        return route.fulfill(status=206,body=b'empty')
    if url.startswith(base):
        name = url[len(base):]
        if name in ['index.html','settings.html','extract.html'] or name.startswith('assets/'):
            return route.fulfill(path=root/name,content_type='text/javascript' if name.endswith('.js') else
                                 'text/css' if name.endswith('.css') else 'text/html',
                                 headers={'Content-Security-Policy':"script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://*.is.autonavi.com"})
    return route.abort()

with sync_playwright() as pw:
    errors = []
    browser = pw.chromium.launch(channel='chrome',headless=True)
    page = browser.new_page()
    page.set_default_timeout(6000)
    page.on('pageerror',lambda e: errors.append(str(e)))
    page.route('**/*',serve)
    def load(role, name):
        page.goto(host+'?'+role)
        page.add_script_tag(path=root/'tests/mock.js')
        page.add_script_tag(content=bridge)
        page.evaluate("""url => {
          const frame=document.createElement('iframe')
          frame.width='360';frame.height='640'
          frame.sandbox='allow-scripts allow-same-origin'
          frame.src=url;document.body.appendChild(frame)
        }""",base+name+'.html')
        return page.frame_locator('iframe')
    f=load('view','index')
    expect(f.locator('.timeline .photo')).to_have_count(100)
    expect(f.locator('html')).to_have_class('curio-kit curio-role-view')
    f.locator('.timeline .photo').nth(1).click()
    page.wait_for_function('calls.opened[0]==="1"')
    page.evaluate("send({theme:{tokens:{accent:'#98befe',r:'0'},dark:true}})")
    expect(f.locator('.photo').first).to_have_css('border-radius','0px')
    page.evaluate("fire('search',{text:'nothing'})")
    expect(f.locator('.empty')).to_contain_text('没有匹配')
    page.evaluate("fire('beforeExit',{})")
    page.wait_for_function('subs.size===0')
    f=load('settings','settings')
    expect(f.locator('#pageSize')).to_have_value('100')
    f.locator('#pageSize').fill('700')
    page.wait_for_function('calls.settings[0]?.pageSize===700 && window.reported>0')
    f=load('extractor','extract')
    page.wait_for_function('[...subs.values()].flat().includes("plugin.extract")')
    page.wait_for_timeout(100)
    page.evaluate("fire('extract',{request:9,ext:'jpg',fileUrl:'empty'})")
    page.wait_for_function('calls.done.length===1')
    assert page.evaluate('calls.done[0]') == {'request':9, 'values':{}, 'error':None}
    assert not errors, errors
    print('Official Curio client and CSS, sandboxed iframe, simulated host: pass')
    browser.close()
