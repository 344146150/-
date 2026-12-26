# 胡闹厨房 Android 更新发布

## 手机怎么用

从 1.0.1 开始，冷启动先读取 Supabase 上的版本清单。未配置项目、连接失败或清单无效时再查 GitHub Releases API。0.0.13 至 1.0.0 仍直接查 GitHub。旧版没有弹窗时，可从 Releases 手动下载签名相同的 APK 覆盖安装，保留本地数据。切回前台不重复检查。

- 发现更高的 versionCode 时，可选「本次跳过」或「下载更新」。跳过后下次冷启动再检查。
- 下载有进度，可随时取消。验证文件长度、SHA-256、包名、版本和签名通过后会打开系统安装器。首次可能需要允许胡闹厨房安装应用，返回后由用户确认更新。
- 无网络、无新版本时，照常进入应用。网络不通或安装包校验失败时保留当前版本。安装包仍从 GitHub 下载。中国大陆的网络连通性需要在实际运营商网络下验证。

## 第一次接入 GitHub

部署 `supabase/functions/hcf-release/index.ts`，函数通过应用内置的公开客户端标识校验请求，部署时设置 `--no-verify-jwt`。该函数只读公开发布附件 `update.json`，实例内缓存 5 分钟。构建前将环境变量 `HCF_UPDATE_PROJECT` 设为函数所在项目的 20 位项目编号。未设置时仅启用 GitHub 检查。项目编号会出现在 APK 内，不要设置任何服务端密钥。

1. 仓库必须保持公开，私有仓库的 Release 无法匿名下载。
2. 每次发布为正式 Release（非草稿、非预发布），标签形如 `v1.0.1`，附件名形如 `hcf-16.apk`。
3. 已配置[发布工作流](../../.github/workflows/release.yml)。推送版本标签会触发校验和发布。

## 每次发版

本机和 GitHub Actions 使用 Android SDK Build Tools 36.0.0 校验签名。使用本机原有的 Android 签名密钥。当前构建使用本机 debug 签名，请离线保管好原密钥库，不要上传到 Git。更换电脑或重建密钥会影响覆盖安装。应用包名是 `com.hunaochufang.app`。每次都递增 `android/app/build.gradle.kts` 中的 versionCode 和 versionName，再构建、测试并提交同版本 APK。

以 1.0.1 为例，仓库根目录执行。先递增 `android/app/build.gradle.kts` 中的版本号，再构建、校验并上传。

```powershell
Push-Location android
.\gradlew.bat :app:assembleDebug
Pop-Location
Copy-Item android/app/build/outputs/apk/debug/app-debug.apk dist/胡闹厨房-v1.0.1.apk
./scripts/prepare-release.ps1 -Tag v1.0.1 -OutDir $env:TEMP
```

提交当前版本的源码及对应 APK 后，把版本标签与主分支一起推送。请按实际版本调整命令。

```powershell
git tag v1.0.1
git push origin HEAD:main v1.0.1
```

仅当工作流没有成功创建 Release 时，才手动发布同一个已验签的 APK。

```powershell
./scripts/update-manifest.ps1 -Tag v1.0.1 -Apk "$env:TEMP/hcf-16.apk"
gh release create v1.0.1 "$env:TEMP/hcf-16.apk" "$env:TEMP/update.json" -R "344146150/-" --title "胡闹厨房 v1.0.1"
```

备用入口从 [GitHub 最新正式 Release](https://docs.github.com/en/rest/releases/releases#get-the-latest-release) 读取版本标签、附件大小与 GitHub 的 SHA-256 摘要。跳过草稿、预发布、无摘要、超过 100 MiB 或命名不匹配的文件。

发布后确认 GitHub 上的 Latest 指向正确标签，再用装有上一版且支持更新的手机冷启动验证。设备端要求安装包与已安装应用签名一致、versionCode 更大。只提交 Git、只推普通分支或只更新源码，手机都不会收到新版提示。
