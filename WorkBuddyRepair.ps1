<#
  WorkBuddy Electron auto-detect + repair

  DISCOVERY IS REGISTRY-BASED - no drive letter is hard-coded.
  Paths come from DisplayIcon / UninstallString / InstallLocation of the
  WorkBuddy uninstall entry, so C:\, D:\, E:\ or a custom location all work.

  What it does:
    1. Discovers every WorkBuddy install root from the registry
    2. Collects candidate binaries and keeps the one that is really Electron
    3. Verifies the at-rest key helper (probe runs as a .js file, no -e quoting)
    4. Writes the winner into the user env var WORKBUDDY_ELECTRON_BIN

  Why:
    WorkBuddy 5.12+ encrypts auth.accessToken/refreshToken. The plugin decrypts
    them by running WorkBuddy Electron with ELECTRON_RUN_AS_NODE=1 to fetch the
    at-rest secret. Its discovery reads the registry DisplayIcon, which points at
    WorkBuddy.exe - a small launcher, not Electron - so no secret comes back,
    the plugin reports signed-out, and the model list goes empty.

  Usage:
    powershell -ExecutionPolicy Bypass -File WorkBuddyRepair.ps1
#>

$ErrorActionPreference = "Stop"

function Say($m)  { Write-Host ""; Write-Host "== $m" -ForegroundColor Cyan }
function Ok($m)   { Write-Host "   [OK] $m" -ForegroundColor Green }
function Warn($m) { Write-Host "   [!!] $m" -ForegroundColor Yellow }
function Die($m)  { Write-Host ""; Write-Host "[STOP] $m" -ForegroundColor Red; exit 1 }

Say "1. Discover WorkBuddy install roots from the registry"
$uninstallKeys = @(
    "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall",
    "HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall",
    "HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall"
)

$quote = [char]34
$roots = @()
foreach ($k in $uninstallKeys) {
    $subs = Get-ChildItem $k -ErrorAction SilentlyContinue
    if (-not $subs) { continue }
    foreach ($sub in $subs) {
        $p = Get-ItemProperty $sub.PSPath -ErrorAction SilentlyContinue
        if (-not $p) { continue }
        if ($p.DisplayName -notlike "*WorkBuddy*") { continue }

        if ($p.DisplayIcon) {
            $icon = ($p.DisplayIcon -split ",")[0].Trim()
            $icon = $icon.Trim($quote)
            if ($icon -and (Test-Path $icon)) { $roots += (Split-Path $icon -Parent) }
        }
        if ($p.InstallLocation -and (Test-Path $p.InstallLocation)) { $roots += $p.InstallLocation }

        if ($p.UninstallString) {
            $u = $p.UninstallString.Trim()
            $exe = $null
            if ($u.StartsWith($quote)) {
                $end = $u.IndexOf($quote, 1)
                if ($end -gt 0) { $exe = $u.Substring(1, $end - 1) }
            } else {
                $exe = ($u -split "\s+/")[0].Trim()
            }
            if ($exe -and (Test-Path $exe)) { $roots += (Split-Path $exe -Parent) }
        }
    }
}

$roots = $roots | Where-Object { $_ -and (Test-Path $_) } | Select-Object -Unique
if ($roots.Count -eq 0) { Die "No WorkBuddy install root found in the registry. Is WorkBuddy installed?" }
foreach ($r in $roots) { Ok $r }

Say "2. Collect candidate binaries"
$candidates = @()
foreach ($r in $roots) {
    $vd = Join-Path $r "versions"
    if (Test-Path $vd) {
        foreach ($d in (Get-ChildItem $vd -Directory -ErrorAction SilentlyContinue)) {
            foreach ($name in @("WorkBuddy-app.exe", "WorkBuddy.exe")) {
                $exe = Join-Path $d.FullName $name
                if (Test-Path $exe) { $candidates += Get-Item $exe }
            }
        }
    }
    foreach ($name in @("WorkBuddy-app.exe", "WorkBuddy.exe")) {
        $exe = Join-Path $r $name
        if (Test-Path $exe) { $candidates += Get-Item $exe }
    }
    foreach ($d in (Get-ChildItem $r -Directory -ErrorAction SilentlyContinue)) {
        foreach ($name in @("WorkBuddy-app.exe", "WorkBuddy.exe")) {
            $exe = Join-Path $d.FullName $name
            if (Test-Path $exe) { $candidates += Get-Item $exe }
        }
    }
}
$candidates = $candidates | Sort-Object Length -Descending | Select-Object -Unique
if ($candidates.Count -eq 0) { Die "No candidate binaries found under the discovered roots" }

Say "3. Pick the one that is really Electron"
$isElectron = {
    param($p)
    try {
        $fs = [IO.File]::OpenRead($p)
        $buf = New-Object byte[] 4194304
        $n = $fs.Read($buf, 0, $buf.Length)
        $fs.Close()
        $s = [Text.Encoding]::ASCII.GetString($buf, 0, $n)
        return $s.Contains("Electron")
    } catch { return $false }
}

$chosen = $null
foreach ($c in $candidates) {
    if (& $isElectron $c.FullName) {
        Ok ("electron : " + $c.FullName + "  (" + [math]::Round($c.Length / 1MB) + " MB)")
        if ($null -eq $chosen) { $chosen = $c }
    } else {
        Warn ("launcher : " + $c.FullName + "  (" + [math]::Round($c.Length / 1KB) + " KB)  skipped")
    }
}
if ($null -eq $chosen) { Die "No candidate contains the Electron marker" }

Say "4. Verify the at-rest key helper"
# Run the probe as a .js FILE. Passing it through -e mangles the quotes and
# Electron receives the binding name unquoted, which is a syntax error.
$probeFile = Join-Path ([IO.Path]::GetTempPath()) ("wb-key-probe-" + [guid]::NewGuid().ToString("N") + ".js")
$binding = "electron_browser_workbuddy_storage"
$js = 'process.stdout.write(String(process._linkedBinding(' + $quote + $binding + $quote + ').loggerGet()));'
Set-Content -LiteralPath $probeFile -Value $js -Encoding ASCII
$env:ELECTRON_RUN_AS_NODE = "1"
try {
    $out = & $chosen.FullName $probeFile 2>&1 | Out-String
} catch {
    Die ("failed to run: " + $_.Exception.Message)
} finally {
    Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
    Remove-Item -LiteralPath $probeFile -ErrorAction SilentlyContinue
}
try { $json = $out.Trim() | ConvertFrom-Json } catch {
    $preview = $out.Trim()
    if ($preview.Length -gt 200) { $preview = $preview.Substring(0, 200) }
    Die ("output is not JSON, wrong binary? " + $preview)
}
if (-not $json.atRestSecretKey) { Die "payload has no atRestSecretKey" }
Ok ("secret obtained (" + $json.atRestSecretKey.Length + " chars)")

Say "5. Write the user environment variable"
[Environment]::SetEnvironmentVariable("WORKBUDDY_ELECTRON_BIN", $chosen.FullName, "User")
Ok ("WORKBUDDY_ELECTRON_BIN = " + [Environment]::GetEnvironmentVariable("WORKBUDDY_ELECTRON_BIN", "User"))

Write-Host ""
Write-Host "================================================" -ForegroundColor Green
Write-Host " DONE" -ForegroundColor Green
Write-Host "================================================" -ForegroundColor Green
Write-Host ""
Write-Host " Next: fully quit DSH (tray icon too) and start it again."
Write-Host " The env var is read at process start; refreshing the UI is not enough."
Write-Host ""
Write-Host " If WorkBuddy updates again and models vanish, rerun this script." -ForegroundColor DarkGray