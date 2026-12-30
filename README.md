# MoPhotos for Curio 0.5.13

原 DodoPhotos，现更名为 MoPhotos。

在 Curio 中按相册、日期、地点和人物浏览照片。默认显示全库。插件沿用 Curio 的照片、EXIF 字段和权限，识别在本机执行。

Browse photos in Curio by album, date, place and person. Shows the whole library by default, reuses Curio's photos, EXIF fields and permissions, and runs face recognition locally.

## 语言与主题 / Language & theme

界面支持中文和英文，默认跟随 Curio 的显示语言（`app.info().language`），可在插件设置中手动切换为中文或 English，切换即时生效。颜色、圆角和字体跟随 Curio 主题（`curio.css` 变量与 `app.theme()`），明暗自动适配。

The UI is available in Chinese and English. By default it follows Curio's display language (`app.info().language`); switch manually to 中文 or English in plugin settings — changes apply instantly. Colours, corner radius and fonts follow the Curio theme (`curio.css` variables and `app.theme()`), including light/dark mode.

## 安装与升级

1. 解压安装包，选择含 `plugin.json` 的 `curio-mophotos` 文件夹。
2. 在 Curio 打开「设置 › 插件 › 添加插件」。已从同一路径安装的用户覆盖文件后点 Reload，再重开 MoPhotos。
3. 授权 `metadata.read`、`files.read`、`ui`、`network`。网络白名单包括高德地图与 Web 服务域名，以及用户手动选择的 Hugging Face 模型下载源和其文件 CDN。模型文件只在点击下载时请求。升级后可能需要重新批准网络权限。
4. 先用测试库检查。首次扫描缺少 EXIF 的照片时，在「设置 › 字段」启用并扫描拍摄时间、相机和 GPS 字段。

## 打开方式 / Opening

两种入口：左侧栏导航打开的是主区视图，Curio 的左右侧栏仍在（按 **Tab** 可同时隐藏/恢复两侧栏）；工具栏 **Plugins 菜单 › MoPhotos** 打开独立窗口（1600×1000），没有宿主侧栏，照片区域最大。也可在「Edit layout」把窗口启动按钮放到工具栏。

Two entries: the sidebar navigation opens the main-area view with Curio's sidebars present (press **Tab** to hide/restore both); **Plugins menu › MoPhotos** opens a standalone 1600×1000 window with no host sidebars. The window launcher can also be placed on the toolbar via Edit layout.

## 相册

左侧栏默认显示图标，点顶部按钮可展开文字。上方可切换时间线、探索和地图，底部可进入人物或打开设置。用上下方向键移动焦点，按 Enter 或空格键切换视图。窄窗口下展开的侧栏会在选中视图后自动收起。

相册范围在插件设置（主界面左下角设置按钮或 Curio 插件设置页）中选择，主界面不再常驻相册行。默认全库，可选 Curio 文件夹或索引位置。文件夹包含子文件夹，位置包含该位置的文件。选择按资料库保存，搜索、时间线、探索、地图和人物共享范围；非全库时主界面顶部显示一个小指示，点击可打开设置更改。文件夹被删除后需在设置中重新选择。

时间线分页加载，右侧时间栏可拖动、点击刻度或用键盘按月跳转，拖到底部自动加载下一页；支持方向键、回车和缩略图预览。探索显示那年今日、近期照片、地点和相机统计。探索与地图各读取最多 5000 条候选记录，超出时界面显示采样说明。人物每次加载 500 张，可继续加载后扫描。

## 地图

设置中可选择高德地图或离线底图。高德提供道路、卫星和无标注样式。地图上用照片作为标记，聚合显示张数，点聚合放大，点单张打开 Curio 查看器。支持拖动、滚轮、缩放按钮、显示全部、年份、相机和镜头筛选（镜头可多选、带计数、可搜索）。可在设置中关闭照片标记，保留圆点及视野照片条。

地图右侧会按当前视野展示缩略图和拍摄日期，点击标记可查看对应照片分组。最右侧年份栏可快速切换时间范围，点击侧栏照片会在 Curio 中打开。

在设置中填写「高德 JS API Key」及对应的「JS 安全密钥」后，地图优先加载高德 JS API 2.0 矢量图。请在高德控制台选择 Web 端（JS API）申请 Key。Web 服务 Key 独立用于地点搜索和可选的地点名称解析。没有 JS API Key 时使用栅格瓦片，离线模式不请求底图。

**Curio 1.5.0 默认 CSP 禁止外部脚本，填写有效 Key 也会回退到栅格地图。** 高德要求 JS API 从线上加载。若使用自行构建的 Curio，可在 v1.5.0 源码根目录审查并应用 `patches/curio-v1.5.0-amap-csp.patch`，然后按 Curio 的构建流程重新编译。补丁仅对 MoPhotos 且明确声明高德域名的插件放行高德脚本，会让这些远程脚本在插件页面执行。请先评估信任范围。补丁不开放 `unsafe-eval`。其他宿主版本需自行核对 CSP。没有有效 JS Key 时无法验证线上鉴权与最终渲染。

参考[高德 JS API 加载说明](https://developer.amap.com/api/javascript-api-v2/guide/abc/load)、[安全密钥说明](https://developer.amap.com/api/javascript-api-v2/guide/abc/jscode)和 [Curio 插件运行时说明](https://erehr.github.io/curio/plugins/pages/runtime/)。

搜索只在提交关键词时请求。地点名称解析默认关闭，开启后会将照片 GPS 坐标发送给高德并缓存地点名。EXIF 坐标在本机转换为高德使用的坐标系。加载高德底图会向高德透露所查看的地图区域。照片文件和文件名不会发送给高德。JS 安全密钥保存在 Curio 插件设置中并用于高德客户端鉴权，高德建议生产环境通过可信代理保护密钥。

## 人物

1. 在插件设置启用「本机人脸识别」，或在「人物」页启用。默认的 YuNet + SFace 随插件提供；选择其他模型前须在插件设置中手动下载。
2. 选择相册后点「开始扫描」。未下载所选模型时扫描会被阻止，并提示先下载。每批最多 500 张，可加载更多照片继续扫描。离开人物页会停止当前扫描，已保存的结果可继续使用。
3. 点击人物头像查看照片并命名。可将误归组的照片移出该组，也可将当前分组合并到另一组。包含同一张照片的两个分组不能合并。命名与合并作用于当前已加载的照片。分组可能有误，请人工核对。
4. 「清除索引」需要再次确认，删除当前已加载照片的人脸特征、分组和姓名。同一照片在其他相册中的索引也会删除，原图保留。

默认使用随插件安装的 YuNet + SFace，通过本地 ONNX Runtime Web 的 WebAssembly 推理。也可在设置选择 Buffalo S、Buffalo M、Buffalo L 或 Antelope v2，并手动选择 Hugging Face 或 HF 镜像下载到本机 IndexedDB。下载逐文件验证预期大小和 SHA-256；模型下载不会随设置选择或扫描自动启动。InsightFace 预训练权重受非商业研究用途限制，不随插件分发；请在下载、使用或再分发前确认许可适用。

检测置信度默认 0.70，最大余弦距离默认 0.50（越小匹配越严格），未命名分组默认至少包含 3 张照片。更改模型或检测置信度会建立独立索引；旧索引按内置模型读取，各模型的特征不会混合。特征和分组通过 Curio `plugin.itemState` 按素材保存在资料库，随库备份；关闭识别会保留索引。识别使用宿主 1024 像素预览，失败时尝试缩略图。低分辨率、遮挡和侧脸可能影响结果。每张最多保存 12 张脸，避免单张索引超过 Curio 的 64 KiB 保存上限。

## EXIF 与限制

插件使用 Curio 的 `taken_at`、`camera`、`lens`、`gps_lat`、`gps_lon`、`gps_alt` 字段，均与宿主内置 Camera EXIF reader 同名共享（`lens` 为 EXIF LensModel）。存量照片需在「设置 › 字段」启用 `lens` 索引并重扫才有镜头值；兜底提取器版本升级会在插件窗口打开时自动触发一次重扫回填。兜底提取器读取文件头 1 MiB，支持 JPEG、PNG、WebP、TIFF 及 TIFF 系 RAW。无 EXIF 返回空值。HEIC 等由宿主 reader 处理。关闭兜底提取器后重扫可能清空其写入的字段，内置 reader 随后回填。

字段未索引时，时间线和探索回退到文件日期，保留相册范围，搜索条件暂不生效，界面会提示。地图依赖 GPS 索引。位置聚合按经纬度两位小数分格，相邻照片可能分到不同地点。地图卫星与无标注样式沿用 v0.2 高德参数，具体显示受服务响应影响。

## 构建与验证

Node.js 24 推荐，最低 22.18。

```sh
npm ci
npm run build
npm test
```

构建产物在 `dist/curio-mophotos/`，并同步入口和资源到工程根目录。模型位于 `face-runtime/`，构建时校验 SHA-256，从锁定的 npm 包复制 WASM 运行时。安装时需保留整个文件夹。

可选浏览器测试需要 Python、Playwright 和本机 Chrome。运行 `python tests/browser.py`。如需实测模型，使用 `python tests/browser.py <截图目录> <人脸照片路径>`。测试使用本机照片作为模拟返回值，网络请求由测试拦截。

## 来源与许可

- MoPhotos 的界面与五点人脸对齐代码参考了 Pixcall 版，MIT，版权声明见 `THIRD-PARTY.txt`。
- [YuNet](https://github.com/opencv/opencv_zoo/tree/main/models/face_detection_yunet) 使用 2023mar 模型，MIT。
- [SFace](https://github.com/opencv/opencv_zoo/tree/main/models/face_recognition_sface) 使用 2021dec int8 模型，Apache-2.0。
- [ONNX Runtime](https://github.com/microsoft/onnxruntime) 1.31.1，MIT。Vue、OpenVue、Iconify 和 Tabler 的声明见 `THIRD-PARTY.txt` 与 `face-runtime/` 内许可文件。
- Curio 类型声明来自 v1.5.0，许可见 `vendor/LICENSE`。宿主提供运行时。

## 更新日志

- **0.5.13** 插件更名为 MoPhotos，插件 ID 改为 `net.onemo.mophotos`。旧设置和索引不会迁移，需重新设置并扫描。

- **0.5.12** 探索页按 Immich 式重排：人物、地点各一行横向滚动（头像圆图/地点卡片），右上角「查看全部」分别跳人物页/地图页，点人物直达该分组；那年今日、近期、相机统计在后。左侧栏移除展开/收起，只保留折叠图标栏。

- **0.5.11** CARTO 底图对应用请求加 API KEY REQUIRED 水印，浅色/深色改用 Esri 灰色画布（旧选择自动迁移）；设置页高德 Key 与地点名称选项仅在地图源为高德时显示。

- **0.5.10** OSM 底图改用德国 OSM 瓦片服务器（主站对无 Referer 的应用请求返回 403 拦截图）；瓦片加载失败不再缓存坏图。

- **0.5.9** 地图源扩充：高德（道路/卫星/无标注）之外新增 OpenStreetMap、CARTO 浅色/深色、Esri 卫星与离线，地图页浮层与设置页同一列表切换；非高德底图按 WGS-84 原坐标落点，高德仍做 GCJ-02 转换，切换时自动重投影。旧设置自动迁移。

- **0.5.8** 地图页移除顶部常驻状态栏（张数/刷新行），地图占满高度；搜索框改为悬浮在地图左上角的浮层卡片，筛选入口聚合在搜索框右侧（点开展开「筛选条件」面板：年份/GPS/相机/镜头/时间 chip、底图切换、清除筛选，张数与相册范围在面板底部小字），生效筛选时图标显示角标；刷新改为浮层内小图标。点空白或 Esc 收起面板。

- **0.5.7** 地图标记底部尾巴改为 14×8px 小三角尖（栅格与矢量一致，普通白色、选中/定位 accent），尖端对齐精确坐标点；照片标记开启时不再在画布上重复绘制聚合圆（消除标记下方露出的半圆）。

- **0.5.6** 地图标记改为白色 3px 粗描边（图片贴满内沿无缝隙，尾巴同色）；移除悬浮放大；仅选中或从探索页定位到的标记显示主题 accent 描边，普通标记白色，数量徽章保持主题色。

- **0.5.5** 筛选下拉点击空白/Esc 关闭；人物照片自动分批加载全部并一键连续扫描（进度/可停止），扫描说明移至设置页；地图聚合改为 Pixcall 的 76px 贪心质心（单图 48px、多图 68px 标记，不再堆叠）；探索页地点按城市归组（0.005° 格逆地理缓存持久化，未开启解析时坐标粗归组）。

- **0.5.4** 修复地图底部直方图时间线无法关闭：时间 chip 改为点击切换开/关，浮层右上角 X 改为真正的关闭（原为清除筛选，清除改刷新图标），改为点击打开、hover 不再自动展开，已选时间范围保留。
- **0.5.3** 地图照片标记移除黑色粗描边（改细主题边+阴影，数量徽章保留主题色）；点击标记打开右侧面板时该标记以宿主 accent 高亮（描边+光晕），聚合与单张均适用，关闭面板恢复。
- **0.5.2** 新增独立窗口入口（Plugins 菜单 › MoPhotos，1600×1000）：宿主没有插件隐藏左右侧栏的 API，主区视图两侧栏仍在（可按 Tab 隐藏），独立窗口天然无侧栏。原侧栏导航视图保留。

- **0.5.0** 模块化与国际化：常量/字段/权限集中到 `src/lib/config.ts`（发布脚本断言与 plugin.json 同步），文案全部抽离到 `src/locales/` 中英词条（完整性单测），语言默认跟随 Curio 并可在设置中覆盖，颜色只走宿主主题变量；UI 控件统一：共享 FilterChip/EmptyState/IconButton 与主题层控件样式，地图筛选、空状态、搜索与输入框不再各写一套。

- **0.4.4** 界面整洁化：移除主界面顶部相册行，相册范围改在设置中选择（非全库时顶部保留小指示，点击打开设置）；地图地点搜索与筛选 chip、底图选择合并为一条紧凑工具栏，搜索结果改为浮层；人物页模型参数与扫描说明收进折叠区，人物搜索移入标题行。

- **0.4.3** 增加镜头字段与地图镜头筛选：声明与宿主共享的 `lens` 字段（EXIF LensModel），兜底提取器同步解析并升级版本触发重扫回填；地图筛选增加镜头 chip，多选、带计数、可搜索，与年份/GPS/相机/时间组合生效。
- **0.4.2** 地图右侧照片面板与底部直方图时间线对齐 Pixcall 版：面板加宽、地址兜底显示坐标，筛选改年份/GPS/相机/时间 chip 多选（带计数），时间线标题与计数提示、92px 直方图、单框日期范围、hover 延迟收起；时间线主视图移除顶部年月条，右侧栏拖动气泡跟随、首尾年份不裁切，拖到底自动加载下一页且追加不拽回滚动，跳转先挂载目的地行，justified 行右缘齐平。
- **0.4.1** 增加高德 JS API 矢量地图接入、Key 设置和栅格回退，附 Curio 1.5.0 可选 CSP 补丁。
- **0.4.0** 增加按库保存的相册范围、高德和离线设置、照片地图标记、地图筛选和缩放控件、本机人脸识别及人物管理。
- **0.3.0** Vue 3、OpenVue、TypeScript 重写，保留时间线、探索、地图、设置和 EXIF 提取。
