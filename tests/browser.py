"""Optional integration check: Python playwright and local Chromium (offline routes only)."""
from pathlib import Path
from urllib.parse import parse_qs, urlsplit
import json
import os
import sys
from playwright.sync_api import sync_playwright, expect

root = Path(__file__).resolve().parents[1]
base = 'http://plugin.test.localhost/net.onemo.mophotos/'
errors, tiles, ranges = [], [], []
rest_calls, model_calls, sdk_calls = [], [], []
def handle(route):
    url = route.request.url.split('?')[0]
    if url == 'https://webapi.amap.com/maps':
        sdk_calls.append(route.request.url)
        return route.fulfill(path=root/'tests/mock-amap.js', content_type='text/javascript')
    if url.startswith('https://webrd0') and '.is.autonavi.com/appmaptile' in url:
        tiles.append(route.request.url)
        return route.abort()
    if url.startswith('https://restapi.amap.com/'):
        query = parse_qs(urlsplit(route.request.url).query)
        rest_calls.append({'path':urlsplit(url).path,**{key:values[-1] for key,values in query.items()}})
        if url.endswith('/v3/assistant/inputtips'):
            if query.get('keywords') == ['失败']:
                return route.fulfill(status=503,body='offline')
            return route.fulfill(content_type='application/json; charset=utf-8',body=json.dumps({
                'status':'1','tips':[
                    {'id':'fixture-shanghai','name':'上海人民广场','district':'上海市','address':'黄浦区','location':'121.4745349004,31.2280674819'},
                    {'id':'fixture-hangzhou','name':'杭州西湖','district':'杭州市','address':'西湖区','location':'120.1746483977,30.2476416156'},
                ]}))
        if url.endswith('/v3/geocode/regeo'):
            if query.get('location', [''])[0].startswith('120.174'):
                return route.fulfill(status=503,body='offline')
            return route.fulfill(content_type='application/json; charset=utf-8',body=json.dumps({
                'status':'1','regeocode':{'formatted_address':'浙江省杭州市西湖区',
                'addressComponent':{'country':'中国','province':'浙江省','city':'杭州市','district':'西湖区'}}}))
        return route.abort()
    if url.startswith(('https://huggingface.co/','https://hf-mirror.com/')):
        model_calls.append(route.request.url)
        if len(model_calls) == 3:
            page.wait_for_timeout(600)
            return route.fulfill(status=200,body=b'')
        return route.fulfill(status=200,body=b'bad')
    if url.endswith('/curio/ui/curio.js'):
        return route.fulfill(path=root/'tests/mock.js', content_type='text/javascript')
    if url.endswith('/curio/ui/curio.css'):
        return route.fulfill(path=root/'tests/mock.css', content_type='text/css')
    if url == base+'test-portrait.jpg' and len(sys.argv)>2:
        return route.fulfill(path=Path(sys.argv[2]), content_type='image/jpeg')
    if url.startswith(base+'face-runtime/'):
        name = url[len(base):]
        return route.fulfill(path=root/name, content_type='text/javascript' if name.endswith('.js') else
                             'application/wasm' if name.endswith('.wasm') else 'application/octet-stream')
    if url.startswith(base+'file'):
        ranges.append(route.request.headers.get('range'))
        return route.fulfill(status=403 if url.endswith('deny') else 206, body=b'no exif')
    if url.startswith(base):
        name = url[len(base):]
        if name in ('index.html','settings.html','extract.html') or name.startswith('assets/'):
            headers = {'Content-Security-Policy': "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; connect-src 'self' https://restapi.amap.com https://huggingface.co https://hf-mirror.com; img-src 'self' blob: data: https://*.is.autonavi.com"}
            if parse_qs(urlsplit(route.request.url).query).get('vector') == ['1']:
                headers['Content-Security-Policy'] = headers['Content-Security-Policy'].replace(
                    "script-src 'self'", "script-src 'self' https://webapi.amap.com")
            return route.fulfill(path=root/name, headers=headers, content_type='text/javascript' if name.endswith('.js') else 'text/css' if name.endswith('.css') else 'text/html')
    errors.append(url)
    route.abort()

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.environ.get('CHROME_PATH') or None, channel=None if os.environ.get('CHROME_PATH') else 'chrome', headless=True, args=['--disable-background-networking','--no-sandbox'])
    page = browser.new_page(viewport={'width': 1080, 'height': 740})
    page.set_default_timeout(5500)
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.on('console', lambda m: print(m.type, m.text[:300]) if m.type in ('warning','error') and 'ERR_FAILED' not in m.text and '503 (Service Unavailable)' not in m.text and '403 (Forbidden)' not in m.text else None)
    page.route('**/*', handle)
    def go(query='', name='index'):
        page.goto(base+name+'.html?'+query)
    def shot(name):
        if len(sys.argv) > 1:
            page.screenshot(path=Path(sys.argv[1])/(name+'.png'))
    def tab(name):
        return page.get_by_role('tab',name=name)
    def btn(name):
        return page.get_by_role('button',name=name,exact=True)
    ev = page.evaluate
    def wait(expression):
        for _ in range(100):
            if ev(expression):
                return
            page.wait_for_timeout(50)
        raise AssertionError((expression, errors))
    css = page.locator
    go('total=8&vector=1')
    btn('设置').click()
    dialog = page.get_by_role('dialog', name='设置')
    dialog.get_by_label('高德 JS API Key').fill('fixture-js-key')
    dialog.get_by_label('JS 安全密钥').fill('fixture-security')
    expect(dialog.locator('output')).to_contain_text('已保存')
    btn('关闭设置').click()
    tab('地图').click()
    expect(css('.vector-map')).to_be_visible()
    expect(css('.vector-pin').first).to_be_visible()
    assert len(sdk_calls) == 1 and 'key=fixture-js-key' in sdk_calls[0]
    assert ev("vectorCalls.some(c=>c[0]==='security' && c[1]==='fixture-security')")
    expect(css('.top')).to_have_count(0)  # no resident status bar on the map
    expect(css('.map-filter-panel')).to_have_count(0)  # collapsed: search row only
    btn('筛选条件').click()
    expect(css('.map-filter-panel')).to_be_visible()
    page.get_by_label('当前底图').select_option('satellite')
    wait("vectorCalls.some(c=>c[0]==='layers' && c[1]==='satellite')")
    btn('放大地图').click()
    css('.vector-pin').first.click()  # outside click closes the filter panel
    expect(css('.map-filter-panel')).to_have_count(0)
    btn('筛选条件').click()
    page.get_by_label('当前底图').select_option('offline')
    expect(css('.vector-map')).to_have_count(0)
    expect(css('.map-pin').first).to_be_visible()
    assert ev("vectorCalls.some(c=>c[0]==='destroy')")
    go('total=8&settings='+json.dumps({'amapJsKey':'fixture-js-key'},separators=(',',':')))
    tab('地图').click()
    expect(css('.map-warning')).to_contain_text('回退到栅格地图')
    expect(css('.map-pin').first).to_be_visible()
    assert len(sdk_calls) == 1
    print('AMap vector integration, style, offline switch and host CSP fallback passed')
    if len(sys.argv)>2:
        go('faces=1&total=3')
        tab('人物').click()
        btn('启用本机人脸识别').click()
        btn('开始扫描').click()
        expect(css('.person')).to_have_count(1,timeout=45000)
        expect(css('.person')).to_contain_text('2 张照片')
        assert ev('Object.values(faceIndex).map(v=>v.faces.length)') == [1,1,0], (ev('Object.values(faceIndex).map(v=>v.faces.length)'),css('.people').inner_text())
        css('.person').click()
        page.get_by_label('人物姓名').fill('测试人物')
        btn('保存姓名').click()
        expect(css('.people')).to_contain_text('已保存')
        btn('全部人物').click()
        expect(css('.person')).to_contain_text('测试人物')
        shot('people')
        btn('刷新').click()
        expect(css('.person')).to_contain_text('测试人物')
        css('.person').click()
        btn('移出此组').first.click()
        btn('全部人物').click()
        expect(css('.person')).to_have_count(2)
        css('.person').first.click()
        page.get_by_label('合并目标人物').select_option(index=1)
        btn('合并当前分组').click()
        expect(css('.person')).to_have_count(1)
        btn('清除索引').click()
        btn('确认清除').click()
        wait('Object.keys(faceIndex).length===0')
        print('WASM YuNet and SFace: detection, matching, persistent rename, split and erase passed')
    go('total=8&settings='+json.dumps({'faceEnabled':True},separators=(',',':')))
    nav = page.get_by_role('navigation',name='主导航')
    expect(nav.locator('.brand')).to_have_attribute('title', 'MoPhotos')
    expect(nav).to_have_css('width','60px')
    tab('时间线').press('ArrowDown')
    hint = tab('探索').get_by_text('探索')
    expect(hint).to_be_visible()
    assert hint.bounding_box()['x'] >= 60
    shot('sidebar-keyboard')
    expect(nav.get_by_role('tablist')).to_have_attribute('aria-orientation','vertical')
    expect(tab('时间线')).to_have_attribute('aria-selected','true')
    assert nav.bounding_box()['x'] == 0 and page.get_by_role('tabpanel').bounding_box()['x'] >= 60
    assert tab('时间线').bounding_box()['y'] < tab('探索').bounding_box()['y'] < tab('地图').bounding_box()['y']
    assert tab('人物').bounding_box()['y'] > 600
    btn('展开侧边栏').click()
    expect(nav).to_have_css('width','184px')
    btn('收起侧边栏').hover()
    assert btn('收起侧边栏').get_by_text('收起侧边栏').bounding_box()['x'] >= 184
    page.mouse.move(300,100)
    expect(tab('时间线')).to_have_text('时间线')
    tab('时间线').press('ArrowDown')
    expect(tab('探索')).to_be_focused()
    page.keyboard.press('Enter')
    expect(tab('探索')).to_have_attribute('aria-selected','true')
    shot('sidebar-expanded')
    btn('收起侧边栏').click()
    expect(nav).to_have_css('width','60px')
    expect(tab('探索')).to_have_attribute('aria-selected','true')
    print('left sidebar, keyboard navigation and collapse passed')
    assert btn('设置').bounding_box()['y'] > tab('人物').bounding_box()['y']
    btn('设置').click()
    dialog = page.get_by_role('dialog',name='设置')
    expect(dialog).to_be_visible()
    expect(dialog.get_by_label('时间线每页张数')).to_have_value('500')
    shot('sidebar-settings')
    dialog.get_by_label('时间线每页张数').fill('250')
    page.keyboard.press('Escape')
    expect(dialog).not_to_be_visible()
    expect(btn('设置')).to_be_focused()
    expect(tab('探索')).to_have_attribute('aria-selected','true')
    tab('时间线').click()
    btn('刷新').click()
    wait('calls.reads.at(-1).limit === 250')
    btn('设置').click()
    dialog.get_by_label('时间线每页张数').fill('350')
    ev("emit('settingsChanged',{mapSource:'offline',pageSize:250}); window.saveFail=true")
    expect(dialog.get_by_label('地图源')).to_have_value('offline')
    btn('关闭设置').click()
    expect(dialog).to_contain_text('保存失败')
    expect(dialog.get_by_label('时间线每页张数')).to_have_value('350')
    shot('sidebar-save-failure')
    ev('window.saveFail=false')
    btn('重试保存').click()
    expect(dialog).to_contain_text('已保存')
    assert ev('calls.settings.at(-1)') == {'pageSize':350}
    btn('关闭设置').click()
    tab('地图').click()
    btn('筛选条件').click()
    expect(page.get_by_label('当前底图')).to_have_value('offline')
    print('sidebar settings, immediate close, focus, retry and external changes passed')
    go('total=8&settings='+json.dumps({'faceEnabled':True,'pageSize':100,'faceModel':'builtin','faceModelSource':'huggingface','faceMinDetection':0.7,'faceMaxDistance':0.5,'faceMinCount':3},separators=(',',':')))
    rest_calls.clear()
    model_calls.clear()
    tab('地图').click()
    expect(css('.map-search')).to_be_visible()
    place_search = page.get_by_role('searchbox',name='搜索地点')
    assert not place_search.is_enabled()
    assert not btn('搜索').is_enabled()
    assert len(rest_calls) == 0
    shot('map-search-without-key')
    dialog = page.get_by_role('dialog',name='设置')
    btn('设置').click()
    key = dialog.get_by_label('高德 Web 服务 Key')
    key.fill('fixture-web-service-key')
    key.press('Tab')
    expect(key).to_have_value('fixture-web-service-key')
    toggle = dialog.get_by_role('switch',name='显示照片地点名称')
    assert toggle.is_enabled()
    assert not toggle.is_checked()
    assert len(rest_calls) == 0
    toggle.set_checked(True)
    expect(toggle).to_be_checked()
    page.wait_for_timeout(350)
    expect(dialog).to_contain_text('已保存')
    assert ev("calls.settings.at(-1).amapWebServiceKey === 'fixture-web-service-key' && calls.settings.at(-1).placeNamesEnabled === true")
    btn('关闭设置').click()
    expect(dialog).not_to_be_visible()
    rest_calls.clear()
    tab('地图').click()
    place_search = page.get_by_role('searchbox',name='搜索地点')
    assert place_search.is_enabled()
    assert len(rest_calls) == 0
    place_search.fill('测试地点')
    assert len(rest_calls) == 0
    btn('搜索').click()
    results = page.get_by_role('list',name='“测试地点”的搜索结果')
    expect(results).to_contain_text('上海人民广场')
    expect(results).to_contain_text('杭州西湖')
    assert len([r for r in rest_calls if r['path'].endswith('/inputtips')]) == 1
    assert rest_calls[-1]['key'] == 'fixture-web-service-key'
    assert rest_calls[-1]['keywords'] == '测试地点'
    css('.place-search__result').nth(1).click()
    expect(tab('地图')).to_have_attribute('aria-selected','true')
    shot('map-search-navigation')
    tab('探索').click()
    # Places grouped by city: one Hangzhou card, unresolved cell omitted.
    expect(css('.explore .place')).to_have_count(1)
    expect(css('.explore .place').first).to_contain_text('杭州市')
    assert any(r['path'].endswith('/geocode/regeo') and r['key'] == 'fixture-web-service-key' for r in rest_calls)
    page.screenshot(path='/home/hatch/workspace/your_files/mophotos-feedback-explore.png')
    tab('地图').click()
    with page.expect_response(lambda response: '/v3/assistant/inputtips' in response.url) as failed_search:
        place_search.fill('失败')
        btn('搜索').click()
    assert failed_search.value.status == 503
    expect(page.get_by_role('alert')).to_contain_text('地点搜索失败')
    print('AMap search submit, results, selection, opt-in names and coordinate fallback passed')
    go('total=8&settings='+json.dumps({'faceEnabled':True,'pageSize':100},separators=(',',':')))
    model_calls.clear()
    btn('设置').click()
    dialog = page.get_by_role('dialog',name='设置')
    model = dialog.get_by_role('combobox',name='人脸识别模型')
    expect(model).to_have_value('builtin')
    expect(dialog).to_contain_text('内置模型已随插件提供，可离线使用，不需要下载。')
    assert dialog.get_by_label('下载源').count() == 0
    assert len(model_calls) == 0
    model.select_option('buffalo_s')
    source = dialog.get_by_role('combobox',name='下载源')
    expect(source).to_have_value('huggingface')
    source.select_option('hfMirror')
    expect(source).to_have_value('hfMirror')
    assert len(model_calls) == 0
    download = btn('下载所选模型')
    download.click()
    expect(dialog.get_by_role('alert')).to_contain_text('模型大小校验失败')
    expect(btn('重试')).to_be_visible()
    assert len(model_calls) == 1
    assert model_calls[0].startswith('https://hf-mirror.com/immich-app/buffalo_s/')
    shot('face-model-download-failure')
    btn('重试').click()
    expect(dialog.get_by_role('alert')).to_contain_text('模型大小校验失败')
    assert len(model_calls) == 2
    source.select_option('huggingface')
    expect(source).to_have_value('huggingface')
    download.click()
    expect(dialog.get_by_role('alert')).to_contain_text('模型大小校验失败')
    assert len(model_calls) == 3
    print('face model default, buffalo_s, source, manual download and retry passed')

    go('total=1101&tab=people&settings='+json.dumps({'faceEnabled':True,'defaultTab':'people','pageSize':100},separators=(',',':')))
    expect(btn('开始扫描')).to_be_enabled()
    # Auto-pagination loads all 1101 without a load-more button; scan note
    # moved to settings, not shown on the People page.
    expect(css('.people')).to_contain_text('已扫描 0 / 1101 张')
    assert btn('加载更多照片').count() == 0
    assert '扫描说明' not in css('.people').inner_text()
    btn('设置').click()
    expect(page.get_by_role('dialog',name='设置')).to_contain_text('扫描说明 · 当前模型 builtin')
    btn('关闭设置').click()
    page.screenshot(path='/home/hatch/workspace/your_files/mophotos-feedback-people.png')
    print('people auto-loads all pages, scan note in settings')
    go('delay=1&failMore=1')
    expect(css('.pane:visible .placeholder')).to_have_count(12)
    wait('document.querySelectorAll(".timeline .photo").length > 0')  # virtualized list renders a window
    wait('calls.urls > 6')
    assert ev('calls.peak === 6 && calls.previews > 0')
    shot('timeline')
    first = css('.timeline .photo').first
    first.focus()
    page.keyboard.press('ArrowRight')
    expect(css('.timeline .photo').nth(1)).to_be_focused()
    page.keyboard.press('Enter')
    wait('calls.selected[0] === "1"')
    expect(css('.lightbox')).to_be_visible()
    assert ev('calls.opened.length === 0')
    page.keyboard.press('Escape')
    expect(css('.lightbox')).to_have_count(0)
    css('.timeline-rail .month-tick, .map-timeline-track .month-tick').last.click()
    wait('document.querySelector(".timeline").scrollTop > 150')
    ev('document.querySelector(".timeline").scrollTo(0, 99999)')
    expect(css('.banner')).to_contain_text('metadata.read')
    assert ev('calls.reads.length === 2 && calls.reads[1].sort === "field:taken_at"')
    ev('window.retry=true')
    btn('重试').click()
    wait('document.querySelectorAll(".timeline .photo").length > 0')
    assert ev('calls.reads[2].offset === 100')
    css('.more button').scroll_into_view_if_needed()
    css('.more button').click()
    wait('document.querySelectorAll(".timeline .photo").length > 0')
    wait('!document.querySelector(".more")')
    top = ev('document.querySelector(".timeline").scrollTop')
    tab('时间线').focus()
    page.keyboard.press('ArrowRight')
    page.keyboard.press('Enter')
    expect(css('.place')).to_have_count(2)
    expect(css('.explore .camera').first).to_contain_text('全库相机')
    expect(css('.explore section').nth(1).locator('.photo')).to_have_count(18)
    expect(css('.explore .gps')).to_have_count(0)
    shot('explore')
    css('.place').first.press('Enter')
    expect(css('.filmstrip')).to_have_count(0)
    assert any('style=8' in t and 'z=13' in t for t in tiles)
    wait('document.querySelector(".map-pin img")?.src')
    assert css('.map-pin').first.bounding_box()['width'] > 0
    expect(css('.map-pin b').first).to_have_text('227')
    btn('显示全部').click()
    wait('document.querySelectorAll(".map-pin").length >= 2')
    # White 3px frame, no gap; located pin (from Explore place) in accent.
    pin_style = ev('''(() => { const pins=[...document.querySelectorAll(".map-pin")];
      const cs=e=>getComputedStyle(e);
      return { normal: pins.filter(e=>!e.classList.contains("selected")).map(e=>[cs(e).borderTopWidth,cs(e).borderTopColor]),
        located: pins.filter(e=>e.classList.contains("selected")).map(e=>cs(e).borderTopColor),
        accent: cs(document.documentElement).getPropertyValue("--accent").trim() } })()''')
    assert pin_style['normal'] and all(w=='3px' and c=='rgb(255, 255, 255)' for w,c in pin_style['normal']), pin_style
    assert pin_style['located'] == ['rgb(22, 103, 188)'], pin_style  # mock --accent
    # Triangular tail 14x8px; white normally, accent when selected/located.
    tail = ev('''(() => [...document.querySelectorAll(".map-pin")].map(e => {
      const a=getComputedStyle(e,"::after");
      return [e.classList.contains("selected"), a.borderTopWidth, a.borderLeftWidth, a.borderTopColor] }))()''')
    assert tail and all(t[1]=='8px' and t[2]=='7px' for t in tail), tail
    assert all(t[3]==('rgb(22, 103, 188)' if t[0] else 'rgb(255, 255, 255)') for t in tail), tail
    pin_box = css('.map-pin').first.bounding_box()
    css('.map-pin').first.hover()
    page.wait_for_timeout(120)
    assert css('.map-pin').first.bounding_box() == pin_box  # hover does not enlarge
    page.screenshot(path='/home/hatch/workspace/your_files/mophotos-marker-tail.png')
    css('.map-pin.selected').first.click()
    wait('document.querySelector(".map-detail .photo")')
    rail = css('.map-detail .map-timeline-track')
    expect(rail).to_have_attribute('role','slider')
    expect(css('.map-detail .map-timeline-track .month-tick')).to_have_count(2)
    rail.focus()
    page.keyboard.press('End')
    expect(css('.map-detail-scroll')).to_have_js_property('scrollTop',css('.map-detail-scroll').evaluate('e=>e.scrollHeight-e.clientHeight'))
    page.keyboard.press('Home')
    expect(css('.map-detail-scroll')).to_have_js_property('scrollTop',0)
    shot('map')
    canvas = css('canvas')
    tile_mark = len(tiles)
    btn('放大地图').click()
    page.wait_for_timeout(150)
    assert len(tiles) > tile_mark
    before = ev('calls.opened.length')
    expect(css('.map-detail')).to_be_visible()
    css('.map-detail .photo').first.click()
    expect(css('.lightbox')).to_be_visible()
    assert ev('calls.opened.length') == before
    page.keyboard.press('Escape')
    expect(css('.lightbox')).to_have_count(0)
    pin_counts = ev('[...document.querySelectorAll(".map-pin b")].map(e=>e.textContent).sort().join(",")')
    page.mouse.move(200, 500)
    page.mouse.down()
    for step in range(1, 9):
        page.mouse.move(200 + step * 7, 500 + step * 3)
        page.wait_for_timeout(30)
        assert ev('[...document.querySelectorAll(".map-pin b")].map(e=>e.textContent).sort().join(",")') == pin_counts
    page.mouse.up()
    assert ev('calls.opened.length') == before
    page.mouse.wheel(0,90)
    btn('显示全部').click()
    for style,n in [('satellite',6),('road-labels-off',7)]:
        ev("emit('settingsChanged', { mapStyle:'"+style+"',defaultTab:'explore',pageSize:999 })")
        page.wait_for_timeout(180)
        assert any(f'style={n}' in t for t in tiles)
        expect(tab('地图')).to_have_attribute('aria-selected','true')
    ev("emit('hide');emit('show')")
    tab('时间线').click()
    assert ev('document.querySelector(".timeline").scrollTop') == top
    assert ev('calls.reads.length') == 6, ev('calls.reads')
    ev("emit('search',{text:'gone'});emit('search',{text:'sl\"ow'})")
    wait('calls.reads.length===7')
    assert ev('calls.reads.at(-1).query') == 'kind = image AND (name CONTAINS "slow" OR camera CONTAINS "slow")'
    ev("emit('search',{text:'nothing'})")
    expect(css('.empty:visible')).to_contain_text('没有匹配')
    page.wait_for_timeout(950)
    expect(css('.timeline .photo')).to_have_count(0)
    assert ev('calls.urls===0')
    ev("emit('search',{text:''})")
    wait('document.querySelectorAll(".timeline .photo").length > 0')
    wait('calls.urls > 6')
    ev("emit('beforeExit')")
    page.wait_for_timeout(180)
    assert ev('calls.urls === 0 && liveCount() === 0')
    print('timeline, keyboard, retry, exploration, map zoom, hot settings, search races, cleanup passed')
    go('fallback=1')
    assert page.get_by_label('相册文件夹',exact=True).count() == 0  # 主界面无相册行
    btn('设置').click()
    album=page.get_by_role('dialog',name='设置').get_by_label('相册文件夹',exact=True)
    album.select_option('folder:b')
    wait('calls.reads.at(-1).query==="kind = image AND folder IN (2)" && calls.reads.at(-1).sort==="modified"')
    assert ev('states["album.v1"]==="folder:b"')
    btn('关闭设置').click()
    expect(css('.scope-chip')).to_contain_text('旅行')
    tab('探索').click()
    expect(css('.explore')).to_contain_text('相册统计')
    css('.scope-chip').click()
    page.get_by_role('dialog',name='设置').get_by_label('相册文件夹',exact=True).select_option('root:4')
    wait('calls.reads.at(-1).query.includes("root = 4")')
    btn('关闭设置').click()
    go('total=8&settings='+json.dumps({'faceEnabled':True,'amapWebServiceKey':'fixture-key','placeNamesEnabled':True},separators=(',',':')))
    tab('地图').click()
    expect(css('.map-pin img')).to_have_count(2)
    expect(css('.top')).to_have_count(0)
    btn('筛选条件').click()
    page.get_by_role('button',name='筛选相机').click()
    page.get_by_label('Nikon').check()
    expect(css('.map-filter-badge')).to_contain_text('1')
    expect(css('.map-note')).to_contain_text('筛选后 4 张')
    page.get_by_role('button',name='筛选镜头').click()
    page.get_by_label('搜索镜头').fill('56/1.4')
    expect(css('.chip-pop label')).to_have_count(1)
    page.get_by_label('AF 56/1.4 XF').check()
    expect(css('.map-note')).to_contain_text('筛选后 0 张')
    page.get_by_label('AF 56/1.4 XF').uncheck()
    page.get_by_label('搜索镜头').fill('')
    page.get_by_label('EF-S18-135mm f/3.5-5.6 IS STM').check()
    expect(css('.map-note')).to_contain_text('筛选后 4 张')
    page.screenshot(path='/home/hatch/workspace/your_files/mophotos-lens-filter.png')
    # Dropdown closes on outside click and Esc; only one open at a time.
    page.mouse.click(30, 400)
    expect(css('.chip-pop')).to_have_count(0)
    expect(css('.map-filter-panel')).to_have_count(0)  # outside click closes panel too
    btn('筛选条件').click()
    page.get_by_role('button',name='筛选年份').click()
    expect(css('.chip-pop')).to_have_count(1)
    page.keyboard.press('Escape')
    expect(css('.chip-pop')).to_have_count(0)
    expect(css('.map-filter-panel')).to_have_count(0)
    btn('筛选条件').click()
    page.screenshot(path='/home/hatch/workspace/your_files/mophotos-feedback-map.png')
    btn('清除筛选').click()
    expect(css('.map-filter-badge')).to_have_count(0)
    expect(css('.map-note')).to_contain_text('8 张带坐标')
    time_chip = css('.filter-chips .chip', has_text='时间')
    time_chip.click()
    expect(css('.date-pop')).to_be_visible()
    time_chip.click()
    expect(css('.date-pop')).to_be_hidden()
    time_chip.click()
    expect(css('.date-pop')).to_be_visible()
    btn('关闭时间线').click()
    expect(css('.date-pop')).to_be_hidden()
    btn('筛选条件').click()  # timeline click was outside the float: panel closed
    page.get_by_label('当前底图').select_option('offline')
    page.wait_for_timeout(200)
    tile_count=len(tiles)
    btn('放大地图').click()
    page.wait_for_timeout(250)
    assert len(tiles)==tile_count
    ev("emit('settingsChanged',{photoPins:false,mapSource:'offline'})")
    expect(css('.map-pin')).to_have_count(0)
    go('total=5100&tab=explore&local=1')
    expect(css('.status')).to_contain_text('探索基于最近 5000 张（共 5100 张）')
    expect(css('.explore .camera').first).to_contain_text('2500 张')
    assert ev('calls.reads.length===6 && Math.max(...calls.batches)===250 && calls.batches.length===21')
    tab('地图').click()
    btn('筛选条件').click()
    expect(css('.map-note')).to_contain_text('共 5100 张，仅显示前 5000 张')
    assert ev('calls.reads.length===11 && calls.batches.length===41')
    css('.map-pin').first.click()
    expect(css('.map-detail .photo').first).to_be_visible()
    css('.map-detail .photo').first.click()
    expect(css('.lightbox')).to_be_visible()
    assert ev('calls.opened.length===0')
    css('.lightbox-host').click()
    wait('calls.opened.length===1')
    expect(css('.lightbox')).to_have_count(0)
    btn('刷新').click()
    wait('calls.reads.length===17')
    assert ev('calls.reads.filter(p=>p.query.includes("gps_lat")).length===10')
    ev("window.bad=true;emit('search',{text:'name'})")
    expect(css('.banner')).to_contain_text('gps_lat')
    tab('时间线').click()
    expect(css('.banner')).to_contain_text('metadata.read')
    go('fallback=1&noUi=1&noThumb=1')
    expect(css('.status')).to_contain_text('已按文件日期排序')
    assert ev('calls.reads[1].query==="kind = image" && calls.reads[1].sort==="modified"')
    expect(css('.hint')).to_contain_text('files.read')
    css('.timeline .photo').first.click()
    expect(css('.lightbox')).to_be_visible()
    expect(css('.lightbox')).to_contain_text('预览加载失败')
    page.keyboard.press('Escape')
    go('size=500&total=650&batchFail=1')
    wait('document.querySelectorAll(".timeline .photo").length > 0')
    ev('document.querySelector(".timeline").scrollTo(0, 99999)')
    wait('document.querySelectorAll(".timeline .gps").length > 0')
    go('total=0&defaults=1')
    expect(css('.timeline')).to_contain_text('Location')
    assert ev('calls.reads[0].limit===500')
    tab('探索').click()
    expect(css('.pane:visible')).to_contain_text('还没有照片数据')
    tab('地图').click()
    expect(css('.map-note')).to_contain_text('gps_lat')
    print('caps, refresh, partial batches, fallbacks, permissions and empty states passed')
    page.set_viewport_size({'width':360,'height':670})
    go()
    wait('document.querySelectorAll(".timeline .photo").length > 0')  # virtualized list renders a window
    ev("document.documentElement.classList.add('app-dark'); dispatchEvent(new Event('curio-theme'))")
    assert ev('getComputedStyle(document.querySelector(".photo")).borderRadius==="0px"')
    for t in ('时间线','探索','地图'):
        btn('展开侧边栏').click()
        expect(nav).to_have_css('width','184px')
        assert page.get_by_role('tabpanel').bounding_box()['width'] == 300
        if t == '时间线': shot('small-sidebar')
        tab(t).click()
        expect(nav).to_have_css('width','60px')
        page.wait_for_timeout(320)
        assert ev('[...document.querySelectorAll(".top,.pane,.scroller")].every(el=>el.scrollWidth<=el.clientWidth+1)')
        shot('small-'+str(['时间线','探索','地图'].index(t)))
    go('', 'settings')
    expect(css('#pageSize')).to_have_value('100')
    shot('settings')
    btn('探索').click()
    btn('卫星').click()
    css('label[for=extractorEnabled]').click()
    css('#pageSize').fill('1500')
    expect(css('output')).to_contain_text('已保存')
    page.wait_for_timeout(350)
    expect(css('#pageSize')).to_have_value('1000')
    assert ev('calls.settings.at(-1)') == {'language':'auto','defaultTab':'explore','pageSize':1000,'mapStyle':'satellite','extractorEnabled':False,'photoPins':True,'mapSource':'amap','faceEnabled':False,'amapWebServiceKey':'','amapJsKey':'','amapSecurityCode':'','placeNamesEnabled':False,'faceModel':'builtin','faceModelSource':'huggingface','faceMinDetection':0.7,'faceMaxDistance':0.5,'faceMinCount':3}
    assert ev('calls.settings.length') == 1
    ev('window.saveFail=true')
    css('#pageSize').fill('1')
    expect(css('output')).to_contain_text('保存失败')
    go('', 'extract')
    ev("emit('extract',{request:1,ext:'jpg',fileUrl:'file'})")
    wait('calls.done.length===1')
    assert ev('calls.done[0][1]') == {} and ranges == ['bytes=0-1048575']
    ev("window.disabled=true;emit('settingsChanged');emit('extract',{request:2,fileUrl:'filedeny'})")
    wait('calls.done.length===2')
    assert ev('calls.done[1][1]') == {} and len(ranges)==1
    ev("window.disabled=false;emit('settingsChanged');emit('extract',{request:3,fileUrl:'filedeny'})")
    wait('calls.done.length===3')
    assert ev('calls.done[2][1]===null && calls.done[2][2].includes("files.read")')
    ev("emit('beforeExit')")
    assert ev('liveCount()===0')
    browser.close()
    assert not errors, errors
    print('360px, dark mode, settings, EXIF protocol and browser checks passed')
