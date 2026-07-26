$ErrorActionPreference = "Stop"

$createdNew = $false
$mutex = [Threading.Mutex]::new($true, "Local\MiwenJjwxcBrowserBrokerV2", [ref]$createdNew)
if (-not $createdNew) {
  $mutex.Dispose()
  exit 0
}

try {
  $localRoot = if ($env:MIWEN_DATA_DIR) {
    [IO.Path]::GetFullPath($env:MIWEN_DATA_DIR)
  } else {
    Join-Path $env:LOCALAPPDATA "Miwen"
  }
  [IO.Directory]::CreateDirectory($localRoot) | Out-Null
  $requestPath = Join-Path $localRoot "browser-launch.request.json"
  $errorPath = Join-Path $localRoot "browser-launch.error.txt"
  $startedAt = [DateTime]::UtcNow
  $serviceSeen = $false
  $misses = 0

  while ($true) {
    if (Test-Path -LiteralPath $requestPath) {
      try {
        $request = Get-Content -LiteralPath $requestPath -Raw -Encoding UTF8 | ConvertFrom-Json
        [IO.Directory]::CreateDirectory([string]$request.profileDir) | Out-Null
        Remove-Item -LiteralPath $errorPath -Force -ErrorAction SilentlyContinue
        $background = $request.background -eq $true

        $arguments = @(
          "--remote-debugging-address=127.0.0.1",
          "--remote-debugging-port=$($request.debugPort)",
          "--user-data-dir=`"$($request.profileDir)`"",
          "--no-first-run",
          "--no-default-browser-check",
          "--new-window",
          [string]$request.url
        )
        if ($background) {
          $arguments += "--start-minimized"
        } else {
          $arguments += "--start-maximized"
        }

        # Prefer Edge because a Chrome executable can exist even when its
        # Windows side-by-side runtime is damaged and the app cannot start.
        $browserCandidates = @(
          [PSCustomObject]@{ Name = "Microsoft Edge"; Path = (Join-Path ${env:ProgramFiles(x86)} "Microsoft\Edge\Application\msedge.exe") },
          [PSCustomObject]@{ Name = "Microsoft Edge"; Path = (Join-Path $env:ProgramFiles "Microsoft\Edge\Application\msedge.exe") },
          [PSCustomObject]@{ Name = "Google Chrome"; Path = (Join-Path $env:LOCALAPPDATA "Google\Chrome\Application\chrome.exe") },
          [PSCustomObject]@{ Name = "Google Chrome"; Path = (Join-Path $env:ProgramFiles "Google\Chrome\Application\chrome.exe") },
          [PSCustomObject]@{ Name = "Google Chrome"; Path = (Join-Path ${env:ProgramFiles(x86)} "Google\Chrome\Application\chrome.exe") }
        )
        $seenPaths = @{}
        $availableBrowsers = $browserCandidates | Where-Object {
          if (-not $_.Path -or -not (Test-Path -LiteralPath $_.Path) -or $seenPaths.ContainsKey($_.Path)) {
            return $false
          }
          $seenPaths[$_.Path] = $true
          return $true
        }
        if (-not $availableBrowsers) {
          throw "No supported browser is installed."
        }

        $browserReady = $false
        foreach ($browser in $availableBrowsers) {
          try {
            $windowStyle = if ($background) { "Minimized" } else { "Normal" }
            Start-Process -FilePath $browser.Path -ArgumentList $arguments -WindowStyle $windowStyle -ErrorAction Stop
          } catch {
            continue
          }

          for ($probe = 0; $probe -lt 15; $probe += 1) {
            Start-Sleep -Milliseconds 400
            try {
              $debugStatus = Invoke-WebRequest -Uri "http://127.0.0.1:$($request.debugPort)/json/version" -TimeoutSec 1 -UseBasicParsing
              if ($debugStatus.StatusCode -eq 200) {
                $browserReady = $true
                break
              }
            } catch {
              # This candidate is still starting or cannot expose the debug port.
            }
          }
          if ($browserReady) { break }
        }

        if (-not $browserReady) {
          throw "No installed browser exposed the requested debug port."
        }
      } catch {
        Set-Content -LiteralPath $errorPath -Value "BROWSER_START_FAILED" -Encoding ASCII
      } finally {
        Remove-Item -LiteralPath $requestPath -Force -ErrorAction SilentlyContinue
      }
    }

    try {
      $health = Invoke-WebRequest -Uri "http://127.0.0.1:41766/health" -TimeoutSec 1 -UseBasicParsing
      if ($health.StatusCode -eq 200) {
        $serviceSeen = $true
        $misses = 0
      }
    } catch {
      if ($serviceSeen) { $misses += 1 }
    }

    if ($serviceSeen -and $misses -ge 20) { break }
    if (-not $serviceSeen -and ([DateTime]::UtcNow - $startedAt).TotalSeconds -ge 120) { break }
    Start-Sleep -Milliseconds 500
  }
} finally {
  $mutex.ReleaseMutex()
  $mutex.Dispose()
}
