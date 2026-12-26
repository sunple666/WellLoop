$ErrorActionPreference = 'Stop'
$stamp = Join-Path $PSScriptRoot 'server/data/preview-api.pid'
$listener = Get-NetTCPConnection -State Listen -LocalPort 3016 -ErrorAction SilentlyContinue
if ($listener) {
    $old = Get-Process -Id $listener.OwningProcess
    $identity = "$($old.Id) $($old.StartTime.ToUniversalTime().Ticks)"
    $health = Invoke-RestMethod 'http://127.0.0.1:3016/health' -TimeoutSec 5
    if ($health.data.service -ne 'wellloop-server' -or $old.ProcessName -ne 'node' -or
        !(Test-Path $stamp) -or (Get-Content -LiteralPath $stamp -Raw).Trim() -ne $identity) {
        throw '无法确认 3016 是此副本启动的预览服务。未停止任何进程。'
    }
}
Write-Host '将验证 DeepSeek 密钥并重启本机预览后端。生成内容时会发送目标、时间偏好和统计摘要，可能产生 API 费用。'
$secret = Read-Host '粘贴 DeepSeek API Key 后按回车（隐藏输入，留空取消）' -AsSecureString
if (!$secret.Length) { return }
try {
    $key = [System.Net.NetworkCredential]::new('', $secret).Password.Trim()
    if (!$key -or $key -match '\s') { throw '请只输入 API Key。' }
    try {
        $models = (Invoke-RestMethod 'https://api.deepseek.com/models' -Headers @{Authorization="Bearer $key"} -TimeoutSec 15 -MaximumRedirection 0).data.id
    } catch { throw 'DeepSeek 验证失败，请检查网络和密钥。现有服务未改动。' }
    $modelName = @('deepseek-v4-flash','deepseek-flash','deepseek-chat') | Where-Object { $models -contains $_ } | Select-Object -First 1
    if (!$modelName) {
        Write-Host ('账号可用模型为 ' + ($models -join ', '))
        $modelName = Read-Host '输入要使用的模型名称'
        if ($models -notcontains $modelName) {throw '模型不可用，现有服务未改动。'}
    }
    Write-Host "已通过模型列表验证，选用 $modelName。"
    if ($listener) {
        if ($old.HasExited) {throw '预览服务已变化，请重新运行。'}
        Stop-Process -InputObject $old
        if (!$old.WaitForExit(5000)) {throw '后端未退出，请稍后重试。'}
    }
    $env:DEEPSEEK_API_KEY = $key
    $env:DEEPSEEK_MODEL = $modelName
    $env:DEEPSEEK_BASE_URL = 'https://api.deepseek.com'
    & (Join-Path $PSScriptRoot 'preview-pc.ps1')
    Write-Host '请刷新 http://localhost:8086/review ，打开原因分析，检查是否出现 AI 分析。'
} finally {
    $secret.Dispose()
    $key = $null
    $env:DEEPSEEK_API_KEY = $null
}
