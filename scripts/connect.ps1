# Run on the Windows computer after configuring .env on the VPS.
param(
    [Parameter(Mandatory)][ValidatePattern('^[a-zA-Z0-9_][a-zA-Z0-9_.-]*@[a-zA-Z0-9][a-zA-Z0-9.-]*$')][string]$Server,
    [ValidateSet('main', 'hospital')][string]$Mode = 'main',
    [string]$KeyFile,
    [ValidateRange(1,65535)][int]$Port = 10000
)
$ErrorActionPreference = 'Stop'
$address = "http://127.0.0.1:$Port"
$sshArgs = @('-t', '-o', 'ExitOnForwardFailure=yes', '-L', "127.0.0.1:${Port}:127.0.0.1:$Port")
if ($KeyFile) { $sshArgs += @('-i', (Resolve-Path -LiteralPath $KeyFile).Path) }
$sshArgs += @($Server, "cd ~/WhResponse && npm run $Mode")
# Wait for the dashboard, leaving the foreground console available to SSH.
if (Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue) {
    throw "Local port $Port is busy. Close the previous connection first."
}
$opener = Start-Job -ArgumentList $address -ScriptBlock {
    param($url)
    for ($attempt = 0; $attempt -lt 90; $attempt++) {
        Start-Sleep -Seconds 2
        try {
            $result = Invoke-WebRequest -UseBasicParsing -Uri "$url/healthz" -TimeoutSec 2 -MaximumRedirection 0
            if (([string]$result.Content).Trim() -eq 'ok') {
                Start-Process $url
                break
            }
        } catch { continue }
    }
}
try { & ssh @sshArgs }
finally { Remove-Job -Job $opener -Force }
