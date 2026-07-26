$ErrorActionPreference = "SilentlyContinue"
$deadline = [DateTime]::UtcNow.AddSeconds(90)
$url = "http://127.0.0.1:41757"

while ([DateTime]::UtcNow -lt $deadline) {
  try {
    $response = Invoke-WebRequest -Uri $url -Method Head -TimeoutSec 2 -UseBasicParsing
    $data = Invoke-WebRequest -Uri "http://127.0.0.1:41766/health" -Method Get -TimeoutSec 2 -UseBasicParsing
    if ($response.StatusCode -ge 200 -and $response.StatusCode -lt 500 -and $data.StatusCode -eq 200) {
      Start-Process $url
      exit 0
    }
  } catch {
    # The app is still starting.
  }
  Start-Sleep -Milliseconds 650
}

exit 1
