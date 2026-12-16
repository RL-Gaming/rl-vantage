# Builds the Vantage installer and publishes it as a GitHub release on RL-Gaming/rl-vantage.
#
#   npm run release            publish the version in package.json
#   npm run release -- patch   raise the version first (patch: 0.1.0 -> 0.1.1; or minor / major)
#
# It asks for your GitHub token (fine-grained, RL-Gaming/rl-vantage, Contents: Read and write). The token is
# typed hidden, kept only in this window's memory for the upload, and never written to disk.
param([ValidateSet('', 'patch', 'minor', 'major')][string]$Bump = '')
$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')

if ((git status --porcelain) -ne $null) {
  Write-Host 'There are uncommitted changes. Commit them first, so the release matches what is on GitHub.' -ForegroundColor Yellow
  exit 1
}
if ($Bump) {
  npm version $Bump -m "Vantage %s" | Out-Null
  if ($LASTEXITCODE -ne 0) { exit 1 }
}
$version = (Get-Content package.json -Raw | ConvertFrom-Json).version
Write-Host "Releasing Vantage $version to RL-Gaming/rl-vantage" -ForegroundColor Cyan

$secure = Read-Host 'GitHub token (hidden)' -AsSecureString
$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
try {
  $env:GH_TOKEN = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
  if (-not $env:GH_TOKEN) { Write-Host 'No token given.' -ForegroundColor Yellow; exit 1 }
  npx electron-builder --win --publish always
  if ($LASTEXITCODE -ne 0) { Write-Host 'The build or upload failed (see above).' -ForegroundColor Red; exit 1 }
} finally {
  Remove-Item Env:GH_TOKEN -ErrorAction SilentlyContinue
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
}

git push --follow-tags | Out-Null
Write-Host "Done: Vantage $version is on https://github.com/RL-Gaming/rl-vantage/releases" -ForegroundColor Green
