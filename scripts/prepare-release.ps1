param(
    [Parameter(Mandatory)] [ValidatePattern('^v[0-9]+\.[0-9]+\.[0-9]+$')] [string]$Tag,
    [Parameter(Mandatory)] [string]$OutDir
)

$ErrorActionPreference = 'Stop'
# Keep the signer output format identical on Android Studio and the release runner.
$tools = Join-Path $env:ANDROID_HOME 'build-tools/36.0.0'
if (!(Test-Path $tools)) { throw '请安装 Android SDK Build Tools 36.0.0 并配置 ANDROID_HOME' }
$source = Join-Path $PSScriptRoot "../dist/胡闹厨房-$Tag.apk"
if ((Get-Item -LiteralPath $source).Length -gt 100MB) { throw '安装包超过更新接口的大小限制' }

# Older Windows builds of aapt cannot read Chinese paths.
$temp = Join-Path $OutDir "hcf-$([guid]::NewGuid()).apk"
Copy-Item -LiteralPath $source -Destination $temp
try {
    $info = & "$tools/aapt" dump badging $temp
    if ($LASTEXITCODE -ne 0 -or $info[0] -cnotmatch "^package: name='com\.hunaochufang\.app' versionCode='([1-9]\d*)' versionName='([^']+)'") {
        throw 'APK 包名或版本格式错误'
    }
    $code = $Matches[1]
    if ("v$($Matches[2])" -cne $Tag) { throw 'APK 版本与 Git 标签不一致' }
    $cert = & "$tools/apksigner" verify --print-certs $temp
    $fingerprint = '92cfe5391570e9795261dfdfe7cf0a95f67c569fb65d99c059c5658349221b42'
    if ($LASTEXITCODE -ne 0 -or $cert -notcontains "Signer #1 certificate SHA-256 digest: $fingerprint") {
        Write-Host ($cert -join [Environment]::NewLine)
        throw 'APK 验签失败，请使用原安装包的签名密钥'
    }
    $output = Join-Path $OutDir "hcf-$code.apk"
    Copy-Item -LiteralPath $temp -Destination $output
    $output
} finally {
    Remove-Item -LiteralPath $temp
}
