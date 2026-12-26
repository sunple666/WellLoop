# Run from PowerShell with a Node 24 workspace installation (npm ci).
$ErrorActionPreference = 'Stop'
$node = (Get-Command node.exe).Source
$logs = Join-Path $PSScriptRoot 'server/data'
$web = 'http://localhost:8086'
$api = 'http://127.0.0.1:3016'

function Test-WellLoopPort([int]$Port) {
    $listeners = [System.Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners()
    return $listeners.Port -contains $Port
}

function Start-WellLoopServer {
    $env:PORT = '3016'
    $env:HOST = '127.0.0.1'
    $env:DATABASE_PATH = 'data/abcd-local.sqlite'
    $env:CLEANUP_GUARD_PATH = 'data/abcd-local.sqlite.guard.sqlite'
    $env:WELLLOOP_WEB_ORIGIN = $web
    $worker = Start-Process -FilePath $node -WorkingDirectory (Join-Path $PSScriptRoot 'server') -ArgumentList 'src/index.ts' -WindowStyle Hidden -RedirectStandardOutput "$logs/abcd-api.log" -RedirectStandardError "$logs/abcd-api-error.log" -PassThru
    "$($worker.Id) $($worker.StartTime.ToUniversalTime().Ticks)" | Set-Content -Encoding ascii "$logs/preview-api.pid"
    $worker
}

function Start-WellLoopWeb {
    $env:DEEPSEEK_API_KEY = $null
    $env:EXPO_PUBLIC_API_URL = $api
    # Override any older development preview in mobile/.env.
    $env:EXPO_PUBLIC_PREVIEW_API_URL = ' '
    $env:EXPO_PUBLIC_DEMO = '0'
    $env:EXPO_OFFLINE = '1'
    Start-Process -FilePath $node -WorkingDirectory (Join-Path $PSScriptRoot 'mobile') -ArgumentList '../node_modules/expo/bin/cli','start','--localhost','--go','--port','8086' -WindowStyle Hidden -RedirectStandardOutput "$logs/abcd-web.log" -RedirectStandardError "$logs/abcd-web-error.log" -PassThru
}

$names = 'DEEPSEEK_API_KEY','PORT','HOST','DATABASE_PATH','CLEANUP_GUARD_PATH','WELLLOOP_WEB_ORIGIN','EXPO_PUBLIC_API_URL','EXPO_PUBLIC_PREVIEW_API_URL','EXPO_PUBLIC_DEMO','EXPO_OFFLINE'
$saved = @{}
foreach ($name in $names) { $saved[$name] = [Environment]::GetEnvironmentVariable($name) }
try {
    if (-not (Test-WellLoopPort 3016)) { Start-WellLoopServer | Select-Object Id, ProcessName }
    if (-not (Test-WellLoopPort 8086)) { Start-WellLoopWeb | Select-Object Id, ProcessName }
} finally {
    foreach ($name in $names) { [Environment]::SetEnvironmentVariable($name, $saved[$name]) }
}
for ($i=0; $i -lt 30; $i++) {
    if ((Test-WellLoopPort 3016) -and (Test-WellLoopPort 8086)) {
        $health = Invoke-RestMethod -Uri "$api/health" -TimeoutSec 5
        if ($health.data.service -ne 'wellloop-server') { throw 'Port 3016 is in use by another service.' }
        Write-Output "WellLoop web: $web"
        return
    }
    Start-Sleep -Seconds 1
}
throw "Check the logs under $logs"
