# 胡闹厨房

一个本地优先的 Android 厨房与饮食记录应用。核心页面是离线 HTML/CSS/JS，Android 端用 WebView 封装；可选接入自建 Supabase 做两人实时同步。

## 功能

- 点菜、荤素搭配等分类、收藏与菜品搜索
- 食材库存分组、组内排序与菜谱管理
- 确认吃完后按日记餐，可编辑菜名、日期、时间、热量和原料
- 按库存缺口生成购物清单
- 本地 ZIP 备份与恢复
- 可选的两人实时同步（自建 Supabase）
- 启动时通过 Supabase 检查更新，GitHub Release 备用

当前版本为 `1.0.1`（versionCode `16`），安装包见 [Releases](https://github.com/344146150/-/releases/latest)。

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
node --test test/*.test.js tests/*-domain.test.mjs tests/w5-backup.test.mjs tests/v008-ui.test.mjs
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
