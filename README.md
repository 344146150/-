# 胡闹厨房

一个本地优先的 Android 厨房与饮食记录应用。核心页面是离线 HTML/CSS/JS，Android 端用 WebView 封装；可选接入自建 Supabase 做两人实时同步。

## 功能

- 点菜、荤素搭配等分类、收藏与菜品搜索
- 食材库存分组、组内排序与菜谱管理
- 写新菜时从小菜园点选食材并预览剩余量。保存后扣减普通食材，常备食材免扣。首次在本机做饭只补扣超出部分，少用不自动退回。预扣记录随本地 ZIP 备份保存，暂不跨设备同步。
- 确认吃完后按日记餐，可编辑菜名、日期、时间、热量和原料
- 按库存缺口生成购物清单
- 本地 ZIP 备份与恢复
- 可选的两人实时同步（自建 Supabase）
- 启动时通过 Supabase 检查更新，GitHub Release 备用

当前本地版本为 `1.1.4`（versionCode `21`），安装包在 `dist/`。已发布版本见 [Releases](https://github.com/344146150/-/releases/latest)。

## 1.1.4 小菜园

- 更新西兰花、玉米馒头、水面筋、包菜、甜玉米、秋葵、紫菜的插画。
- 添加已有食材时，输入完整名称或点选建议即可带出当前数量、单位、分类和常备状态。可直接修改总量或移除食材。

## 1.1.3 小菜园与写新菜

- 新增车厘子插画，车厘子与樱桃默认归入水果。
- 写新菜时，输入关键词后点选小菜园里的食材，再输入用量。可预览剩余库存，库存不足时无法保存。
- 保存新菜时扣库存，首次在本机做饭仅扣超出部分。两台设备共用厨房时，请在写菜的设备上首次确认做饭，避免重复扣减。

## 1.1.2 点菜与卡包

- 点分类筛选菜品，点菜品查看食材和步骤。点「编辑」修改菜谱，点加号或勾选切换清单。
- 做饭时点加减号调节用量，点数字精确输入，点单位可换算或移除本次食材。
- 卡包展示收集进度和 12 款图鉴，可按稀有度筛选，按获得时间或稀有度排序。
- 安卓状态栏沿用当前页背景。详情和卡包使用圆形关闭按钮。

## 1.1.1 厨房手账

- 点菜改为横向分类和插画菜谱。做饭支持在用量和步骤间切换，调整数量后可查看整餐与个人热量。
- 小菜园提供库存搜索和采购清单入口。个人手账改为热量仪表、体重走势和里程碑进度，卡包可按稀有度筛选和时间排序。
- 厨房插画在 `assets/kitchen/`，食材在 `assets/pantry/`，卡面在 `assets/cards/`，公共图标在 `assets/icons/`。旧卡片编号和数据格式不变。

## 1.1.0 个人手账

- 点击「我的」头像可管理本机头像、昵称、双人连接与 ZIP 备份。备份含个人健康数据，请勿公开或在双方之间互相覆盖。
- 新餐默认平分，确认前可改个人百分比或独食。旧记录保持原有数值。编辑饮食记录时填写整道菜的热量。独食记录本身不上传，厨房共用库存和点菜单仍会更新。
- 自愿启用计划。体重优先使用每天最后一次晨重。七天都有记录后，以均重判断阶段达标。计划开始后同日记餐和称重累计每八天发卡。每天最多使用一张，当天预算恢复到维持水平。
- 计划以 Mifflin–St Jeor 公式和自选活动系数粗估消耗。预计日期按现有缺口线性估算，仅供参考。周报和月报为近 7 / 30 天。餐次以当地记录时间分组。
- 新建双人项目先部署厨房脚本，再一次性执行 `supabase/rewards.sql`。共享卡面、获得与使用日期、点赞，体重和个人计划留在本机。互动在前台同步时提示。
- Android 提醒按本机时间和星期调度。系统省电可能延迟送达。跨日尚未打开手账时只提醒查看，避免引用昨天的剩余热量。

## 目录

| 路径 | 说明 |
| --- | --- |
| `index.html`、`css/`、`js/`、`assets/` | 离线 Web 基座 |
| `android/` | Android WebView 壳、签名配置与更新检查 |
| `supabase/` | 两人同步数据库脚本 |
| `tests/`、`test/` | Node 领域测试与 Chrome 无头浏览器测试 |
| `docs/` | 需求、设计、部署与更新文档 |
| `dist/` | 发布用 APK |
| `scripts/prepare-release.ps1` | 发布前 APK 校验脚本 |

## 本地运行

直接用浏览器打开 `index.html`，保持 `assets/` 等目录在同一级。

## 构建 Android

需要 JDK 17+、Android SDK（compileSdk 37）。

```powershell
Push-Location android
.\gradlew.bat :app:assembleDebug
Pop-Location
```

产物在 `android/app/build/outputs/apk/debug/app-debug.apk`。每次发版先递增 `android/app/build.gradle.kts` 中的 `versionCode` 和 `versionName`。发布与校验流程见 [docs/dev/Android更新发布.md](docs/dev/Android更新发布.md)。

## 测试

需要 Node.js 20+；浏览器测试还需要本机 Chrome（可用环境变量 `CHROME_PATH` 指定）。

```powershell
node --test test/*.test.js tests/*-domain.test.mjs tests/w5-backup.test.mjs tests/v008-ui.test.mjs tests/health-ui.test.mjs
```

## 更新机制

1.0.1 起从 Supabase 查询版本清单，失败时使用 GitHub API。安装包仍由 GitHub Releases 提供，覆盖前检查大小、摘要、包名、版本和签名。旧版没有收到提示时，可手动下载 APK 覆盖安装。

## 两人同步

不绑定也可以单机使用。已绑定的两台设备会同步首页菜谱和缩略图、点菜单、库存、计划、购物清单和饮食记录，包括已有历史。原图、评分和库存显示顺序留在本机。需要两人同步时，按 [docs/dev/双人厨房使用与部署.md](docs/dev/双人厨房使用与部署.md) 自建 Supabase 项目并在应用内配置。

## 文档

- [PRD.md](PRD.md) — 产品需求与范围
- [GLOSSARY.md](GLOSSARY.md) — 领域术语
- [docs/ui-spec.md](docs/ui-spec.md) — 界面规范
- [docs/dev/接口约定.md](docs/dev/接口约定.md) — 模块接口约定
- [docs/dev/Android更新发布.md](docs/dev/Android更新发布.md) — 发版与自动更新

## 许可

[MIT](LICENSE)
