param(
    [Parameter(Mandatory)] [ValidatePattern('^v[0-9]+\.[0-9]+\.[0-9]+$')] [string]$Tag,
    [Parameter(Mandatory)] [string]$Apk
)
$ErrorActionPreference = 'Stop'
$file = Get-Item -LiteralPath $Apk
if ($file.Name -cnotmatch '^hcf-[1-9][0-9]*\.apk$') { throw '无效安装包文件名' }
$manifest = Join-Path $file.DirectoryName 'update.json'
@{
    tag_name = $Tag
    assets = @(@{
        state = 'uploaded'
        name = $file.Name
        size = $file.Length
        digest = 'sha256:' + (Get-FileHash -LiteralPath $Apk -Algorithm SHA256).Hash.ToLowerInvariant()
        browser_download_url = "https://github.com/344146150/-/releases/download/$Tag/$($file.Name)"
    })
} | ConvertTo-Json -Depth 4 -Compress | Set-Content -LiteralPath $manifest -Encoding utf8NoBOM
$manifest
