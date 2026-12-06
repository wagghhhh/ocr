# Start ScreenWord. Uses Node from PATH, or the portable copy in ..\.toolchain if there is none.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  $portable = Join-Path $root '..\.toolchain\node-v26.14.0-win-x64'
  if (Test-Path (Join-Path $portable 'node.exe')) {
    $env:Path = "$portable;$env:Path"
  } else {
    throw 'Node.js was not found. Install Node.js 20 or newer, or add it to PATH.'
  }
}
if (-not (Test-Path (Join-Path $root 'node_modules\electron\dist\electron.exe'))) {
  Write-Host 'Installing dependencies...'
  & npm install
  if ($LASTEXITCODE -ne 0) { throw 'npm install failed.' }
}
Set-Location $root
& npm start
