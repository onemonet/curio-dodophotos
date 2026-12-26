# DodoPhotos for Curio 0.3.0

按拍摄日期浏览照片，查看往年今天、近期照片、常用相机和拍摄地点。主视图、设置页、隐藏提取器分别构建。插件只读素材，照片信息复用 Curio 的字段，偏好保存在本机 Curio 设置中。不会导入 Pixcall 数据，也不创建自己的数据库。

## 安装与升级

1. 解压安装包，选中含 `plugin.json` 的 `curio-dodophotos` 目录。源码工程已构建时，也可直接选工程根目录或 `dist/curio-dodophotos/`，同一 ID 只加载一份。
2. 在 Curio 的「设置 › 插件 › 添加插件」选择该目录。原来已添加同一路径的用户可覆盖旧文件，点 Reload 后重开视图。库内安装会因文件变化而需要重新批准。
3. 确认四项权限。用 `metadata.read` 查询照片与字段，用 `files.read` 获取缩略图和读取 EXIF，用 `ui` 联动选中及查看器，用 `network` 加载高德地图瓦片。唯一白名单为 `*.is.autonavi.com`。
4. 左侧栏打开 DodoPhotos。先在测试库确认时间线、探索、地图和设置页，再用于主库。

## 首次扫描

启用插件后，在「设置 › 字段」检查 `taken_at`、`camera`、`gps_lat`、`gps_lon`、`gps_alt` 的索引。存量照片缺少数据时，选择全部重新扫描并检查失败记录。新文件或变更文件由 Curio 的元数据队列处理。插件隐藏提取器需要桌面窗口打开，后台或服务器模式会排队，大库和机械硬盘首次回填可能较慢。

五个键与内置 Camera EXIF reader 共享。兜底提取器通过 Range 请求读取前 1 MiB，支持 JPEG APP1、PNG eXIf、WebP EXIF、TIFF 及 TIFF 头 RAW（DNG、NEF、CR2、ARW）。缺少 EXIF 时返回空对象。HEIC、HEIF、AVIF 由内置 reader 处理。

## 使用

- **时间线**按拍摄时间倒序，分组日期依次取拍摄时间、文件修改时间、导入时间，再无日期则归入未知日期。滚动或点「加载更多」分页。年月条只列已加载的月份。方向键移动焦点，回车打开。
- **探索**显示那年今日、近期 18 张、最多 24 个地点和相机前 12 名。点击地点或按回车定位到地图 13 级。相机统计优先用全库图片的 facets，搜索时也保留全库口径，失败或无值才用本次采样，并显示来源。
- **地图**拖动平移，滚轮围绕光标缩放。点聚合标记放大，点单张或最深层聚合标记打开照片。「显示全部」重设视野，底部显示视野内最多 40 张。底图为高德地图，© 高德地图 Amap。
- **搜索和刷新**使用宿主工具栏按照片名或相机过滤。搜索停顿 300 ms 后刷新时间线与当前页，并清除其它页的缓存。点击照片先尝试在 Curio 选中，再打开查看器。主网格清单贡献包括「有 GPS 坐标的照片」筛选预设和「拍摄时间」排序。Curio 1.5.0 简体中文界面沿用共享字段名，位置为「显示方式 › 排序方式 › DodoPhotos › 拍摄日期」。

## 设置

在「设置 › 插件 › DodoPhotos」中调整，停止输入 250 ms 后自动保存，偏好在本机跨库生效。

| 选项 | 默认与生效方式 |
| --- | --- |
| 打开时默认页签 | 时间线，可选探索或地图，下次打开视图生效 |
| 时间线每页张数 | 500，取整并限制为 100–1000，下次加载时生效 |
| 地图底图 | 道路，可选卫星或无标注，当前地图即时更新 |
| 兜底 EXIF 提取器 | 默认开启，仅显式关闭时停用，内置 reader 不受影响 |

**关闭提取器后重新扫描会清空本插件提取器写入的字段值**，内置 reader 随后会重新填充其支持的数据，期间可能暂时为空。手动覆盖的值按宿主规则保留。

## 已知限制与隐私

- 时间线或探索的首批字段排序查询失败时，回退为按修改时间读取全部图片，搜索条件会被丢弃，界面有提示。地图查询需要相关字段索引。单批字段读取失败仍显示照片，但该批缺少字段，可能不进入地图。
- 探索只采样前 5000 张。地图只读取最多 5000 条带纬度的候选记录，再过滤缺失或非有限的经纬度。超过范围会显示提示。地点按经纬度各保留两位小数分格，跨格的邻近照片可能分开，卡片坐标为组内质心。
- 存储与地点显示使用 WGS-84，绘制高德标记时在本地转换到 GCJ-02。无逆地理编码、无埋点，不发送照片、文件名或原始坐标。联网加载瓦片会向高德透露视野所在区域。离线时底图空白，标记与照片条仍可用。
- 已在 Windows Curio 1.5.0 便携版独立库实测。应用级插件获四项授权，五个共享字段的 owner 为 builtin.format.image。两张合成 JPEG 可在时间线打开，探索统计、上海地点定位、道路瓦片和主网格 GPS 预设正常。桌面端已看到排序入口，未完成切换后顺序、检查器展开值与设置页保存复验。卫星和无标注按 v0.2 参数请求，未确认线上返回的图层内容。多 reader 冲突优先级、关闭后重扫、实地坐标误差及十万级真实图库性能也未验证。测试未读取用户主库。
- 本期不含人物识别。第二期模块边界见 `src/features/faces/README.md`。

## 源码与构建

建议使用 Node.js 24 LTS，本次使用 Node.js 24.14.0 和 npm 11.9.0。最低 Node.js 22.18。源码包在工程根目录执行下列命令。

```sh
npm ci && npm run build
npm test
```

构建先执行 strict 类型检查，再从 `src/` 的三个 HTML 入口构建到 `dist/curio-dodophotos/`，检查清单、CSP、入口隔离和体积后，同步三个 HTML 和哈希资源到工程根目录。只清理生成的目标目录和过期哈希资源，源码请编辑 `src/`，手改根目录的生成页面会被覆盖。插件安装包取 `dist/` 下的完整 `curio-dodophotos/`。打开 HTML 文件本身无法提供 Curio 桥接环境。

`npm test` 运行 Node 纯逻辑与合成 EXIF 测试。可选浏览器测试需要 Python、Playwright 和本机 Chrome，运行 `python tests/browser.py`。另可用 `python tests/bridge.py <SDK目录>` 检查真实客户端与模拟父窗口的消息传递。该目录需要 [curio.js](https://github.com/Erehr/curio/blob/v1.5.0/src/core/api/client/curio.js) 和 [curio.css](https://github.com/Erehr/curio/blob/v1.5.0/web/src/shared/curio.css)。测试拦截网络，不加载线上瓦片。403 是提取器拒绝读取测试的预期响应。

## 依赖与许可

- 运行时使用 Vue 3、OpenVue、@openvue/themes、OpenUXKit、@iconify/vue 的离线组件及 @iconify-json/tabler 中的 Tabler 图标，均为 MIT。版权与许可见 `THIRD-PARTY.txt`。主题按 [OpenVue 官方配置](https://openvue.dev/theming/styled) 跟随宿主的 `.app-dark`。
- 构建使用 Vite、@vitejs/plugin-vue、vue-tsc、@types/node（MIT）和 TypeScript（Apache-2.0）。确切版本见 `package-lock.json`。
- Curio 为 GPL-3.0。源码目录 `vendor/curio.d.ts` 为 [Curio v1.5.0 官方声明](https://github.com/Erehr/curio/blob/v1.5.0/src/core/api/client/curio.d.ts)，许可见 `vendor/LICENSE`。通用声明未覆盖插件无参连接、页面事件和提取器应答，补充类型集中在 `src/curio.ts`。安装包由宿主提供运行时，不内嵌 Curio 客户端或类型文件。插件自身许可由作者决定。

## 更新日志

- **0.3.0** 使用 Vue 3、OpenVue、Vite 和严格 TypeScript 重写。沿用 v0.2 字段、提取规则、权限和白名单。修复搜索并发结果覆盖、分页降级排序不连续、地图聚合点击后照片条未更新等问题。
- **0.2.0** 新增探索、设置、年月跳转、无限滚动、键盘导航、显示全部、视野照片条、加载占位和错误重试。
- **0.1.0** 时间线、GPS 地图和 EXIF 兜底提取器。
