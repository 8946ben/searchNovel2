$ErrorActionPreference = "SilentlyContinue"
$deadline = [DateTime]::UtcNow.AddSeconds(90)
$url = "http://127.0.0.1:41757"

while ([DateTime]::UtcNow -lt $deadline) {
  $client = New-Object Net.Sockets.TcpClient
  try {
    $connection = $client.ConnectAsync("127.0.0.1", 41757)
    if ($connection.Wait(500) -and $client.Connected) {
      $client.Dispose()
      Start-Process $url
      exit 0
    }
  } catch {
    # The app is still starting.
  } finally {
    $client.Dispose()
  }
  Start-Sleep -Milliseconds 650
}

exit 1
