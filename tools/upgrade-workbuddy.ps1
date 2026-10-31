<#
    dsh-workbuddy-connect 0.7.9 -> 0.8.0 一键升级脚本
    适用：Windows + DSH 0.2.1-rc.2

    用法：
      1. 把本脚本和 dsh-workbuddy-connect-0.8.0.tgz 放在同一个目录
      2. 在 PowerShell 里执行：
         powershell -ExecutionPolicy Bypass -File .\upgrade-workbuddy.ps1
#>

$ErrorActionPreference = "Stop"

$ExpectedSha256 = "9d0d93ee7ad17af532c511d056799a44b39d54fb6678c8b1be97b3b9c4888b6c"
$TgzName        = "dsh-workbuddy-connect-0.8.0.tgz"

$DSH_HOME  = Join-Path $env:USERPROFILE ".dsh"
$Profile   = Join-Path $DSH_HOME "profiles\desktop"
$Runtime   = Join-Path $DSH_HOME "dsh-runtimes\dsh-primary-runtime"
$NodeExe   = Join-Path $Runtime "dependencies\node\bin\node.exe"
$PnpmMjs   = Join-Path $Runtime "dependencies\pnpm\bin\pnpm.mjs"
$LocalPkg  = Join-Path $DSH_HOME "local-packages"
$PluginDir = Join-Path $Profile "node_modules\dsh-workbuddy-connect"

function Say($m)  { Write-Host ""; Write-Host "== $m" -ForegroundColor Cyan }
function Ok($m)   { Write-Host "   [OK] $m" -ForegroundColor Green }
function Warn($m) { Write-Host "   [!!] $m" -ForegroundColor Yellow }
function Die($m)  { Write-Host ""; Write-Host "[中止] $m" -ForegroundColor Red; exit 1 }

Say "0. 环境检查"
if (-not (Test-Path $Profile)) { Die "找不到 profile 目录: $Profile  (请确认 DSH 已安装并运行过)" }
if (-not (Test-Path $NodeExe)) { Die "找不到 node: $NodeExe" }
if (-not (Test-Path $PnpmMjs)) { Die "找不到 pnpm: $PnpmMjs" }
Ok "profile : $Profile"
Ok "runtime : $Runtime"

$src = Join-Path $PSScriptRoot $TgzName
if (-not (Test-Path $src)) { Die "脚本同目录下找不到 $TgzName  (请把 tarball 和脚本放一起)" }

Say "0.1 校验文件完整性"
$hash = (Get-FileHash $src -Algorithm SHA256).Hash.ToLower()
if ($hash -ne $ExpectedSha256) {
    Warn "SHA256 不匹配"
    Warn "  期望: $ExpectedSha256"
    Warn "  实际: $hash"
    Die "文件可能传输损坏，请重新获取"
}
Ok "SHA256 匹配"

Say "1. 检查当前已装状态"
if (Test-Path $PluginDir) {
    $curVer = (Get-Content (Join-Path $PluginDir "package.json") -Raw | ConvertFrom-Json).version
    $hb = Get-ChildItem (Join-Path $PluginDir "lib\host-heartbeat-*.js") -ErrorAction SilentlyContinue
    $patchCount = 0
    if ($hb) { $patchCount = (Select-String -Path $hb.FullName -Pattern "normalizeSystemIdentity" -SimpleMatch).Count }
    Ok "当前版本: $curVer"
    Ok "身份补丁: $patchCount 处"
    if ($curVer -eq "0.8.0") { Warn "已经是 0.8.0，继续将重装一遍（无害）" }
} else {
    Warn "未检测到已安装的插件（将全新安装）"
}

Say "2. 备份"
$backup = Join-Path $env:USERPROFILE ("Desktop\dsh-backup-" + (Get-Date -Format "yyyyMMdd-HHmmss"))
New-Item -ItemType Directory -Path $backup -Force | Out-Null
foreach ($f in @("package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml")) {
    $s = Join-Path $Profile $f
    if (Test-Path $s) { Copy-Item $s $backup -Force }
}
if (Test-Path $PluginDir) { Copy-Item $PluginDir (Join-Path $backup "dsh-workbuddy-connect") -Recurse -Force }
if (-not (Test-Path (Join-Path $backup "package.json"))) { Die "备份失败，中止以免无回滚点" }
Ok "备份到: $backup"

Say "3. 放置安装包"
New-Item -ItemType Directory -Path $LocalPkg -Force | Out-Null
$dst = Join-Path $LocalPkg $TgzName
Copy-Item $src $dst -Force
if ((Get-FileHash $dst -Algorithm SHA256).Hash.ToLower() -ne $ExpectedSha256) { Die "复制后哈希不一致" }
Ok $dst

Say "4. 执行安装"
Push-Location $Profile
try { & $NodeExe $PnpmMjs add $dst --prefer-offline; $code = $LASTEXITCODE }
finally { Pop-Location }
if ($code -ne 0) {
    Warn "pnpm 返回 exit code = $code"
    Warn "若只有 cpu-features / cloudflared / protobufjs 的 postinstall 失败，可忽略"
}
Ok "安装命令执行完毕"

Say "5. 验证结果"
$fail = 0
$v = $null
if (Test-Path (Join-Path $PluginDir "package.json")) {
    $v = (Get-Content (Join-Path $PluginDir "package.json") -Raw | ConvertFrom-Json).version
}
if ($v -eq "0.8.0") { Ok "版本 0.8.0" } else { Warn "版本是 $v (期望 0.8.0)"; $fail++ }

$hb2 = Get-ChildItem (Join-Path $PluginDir "lib\host-heartbeat-*.js") -ErrorAction SilentlyContinue
$pc = 0
if ($hb2) { $pc = (Select-String -Path $hb2.FullName -Pattern "normalizeSystemIdentity" -SimpleMatch).Count }
if ($pc -ge 1) { Ok "身份补丁在位 ($pc 处)" } else { Warn "身份补丁缺失 - 上游可能报 HTTP 400 11128"; $fail++ }

$prof = Get-Content (Join-Path $Profile "package.json") -Raw | ConvertFrom-Json
$spec = $prof.dependencies."dsh-workbuddy-connect"
if ($spec -like "file:*") { Ok "依赖写法正确: $spec" }
elseif ($spec -like "link:*") { Warn "依赖是 link: 形式，不正确（应重装 tgz）"; $fail++ }
else { Warn "依赖写法异常: $spec"; $fail++ }

if ($prof.dsh.profile.bundles -contains "dsh-workbuddy-connect") { Ok "已注册为 bundle" }
else {
    Warn "未在 bundles 中，正在补写..."
    $prof.dsh.profile.bundles = @($prof.dsh.profile.bundles) + "dsh-workbuddy-connect"
    $prof | ConvertTo-Json -Depth 20 | Set-Content (Join-Path $Profile "package.json") -Encoding UTF8
    Ok "已补写 dsh-workbuddy-connect 到 bundles"
}

Write-Host ""
if ($fail -eq 0) {
    Write-Host "================================================" -ForegroundColor Green
    Write-Host " 全部检查通过" -ForegroundColor Green
    Write-Host "================================================" -ForegroundColor Green
    Write-Host ""
    Write-Host " 下一步:" -ForegroundColor Cyan
    Write-Host "   1. 完全退出 DSH（含托盘图标）"
    Write-Host "   2. 重新启动 DSH"
    Write-Host "   3. 模型列表里确认有 workbuddy 模型"
    Write-Host "   4. 发一条消息，确认正常回复且流式输出正常"
    Write-Host ""
    Write-Host " 备份位置（确认稳定后再删）:" -ForegroundColor DarkGray
    Write-Host "   $backup" -ForegroundColor DarkGray
} else {
    Write-Host "================================================" -ForegroundColor Red
    Write-Host " 有 $fail 项未通过" -ForegroundColor Red
    Write-Host "================================================" -ForegroundColor Red
    Write-Host ""
    Write-Host " 回滚:" -ForegroundColor Cyan
    Write-Host ('   Copy-Item "' + $backup + '\package.json"       "' + $Profile + '\package.json" -Force')
    Write-Host ('   Copy-Item "' + $backup + '\pnpm-lock.yaml"     "' + $Profile + '\pnpm-lock.yaml" -Force')
    Write-Host ('   Remove-Item "' + $PluginDir + '" -Recurse -Force')
    Write-Host ('   Copy-Item "' + $backup + '\dsh-workbuddy-connect" "' + $PluginDir + '" -Recurse')
    exit 1
}
