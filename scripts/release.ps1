# Builds the Vantage installer and publishes it as a GitHub release on RL-Gaming/rl-vantage.
#
#   npm run release            publish the version in package.json (also: finish a release that failed)
#   npm run release -- patch   raise the version first (patch: 0.1.0 -> 0.1.1; or minor / major)
#
# It asks for your GitHub token (fine-grained, RL-Gaming/rl-vantage, Contents: Read and write). The token is
# typed hidden, kept only in this window's memory for the upload, and never written to disk.
# Everything the build prints is also saved to out\release.log (the token is blanked out if it ever appears).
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

# Put the commit on GitHub first, so the release's tag points at the code it was built from.
# (git prints progress on stderr, which Windows PowerShell would treat as an error under 'Stop'.)
$ErrorActionPreference = 'Continue'
git push origin HEAD 2>&1 | Out-Null
git push origin "v$version" 2>&1 | Out-Null   # fails harmlessly if GitHub already has this tag
$ErrorActionPreference = 'Stop'

$secure = Read-Host 'GitHub token (hidden)' -AsSecureString
$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
$log = Join-Path (Get-Location) 'out\release.log'
New-Item -ItemType Directory -Force (Split-Path $log) | Out-Null
try {
  $env:GH_TOKEN = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
  if (-not $env:GH_TOKEN) { Write-Host 'No token given.' -ForegroundColor Yellow; exit 1 }
  $ErrorActionPreference = 'Continue'   # the builder writes progress to stderr; don't stop on that
  npx electron-builder --win --publish always 2>&1 | ForEach-Object { "$_".Replace($env:GH_TOKEN, '***') } | Tee-Object -FilePath $log
  $code = $LASTEXITCODE
  $ErrorActionPreference = 'Stop'
  if ($code -ne 0) {
    Write-Host "The build or upload failed. The full output is in $log" -ForegroundColor Red
    Write-Host 'Run "npm run release" again (without patch) to finish this same version.' -ForegroundColor Yellow
    exit 1
  }
} finally {
  Remove-Item Env:GH_TOKEN -ErrorAction SilentlyContinue
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
}

Write-Host "Done: Vantage $version is on https://github.com/RL-Gaming/rl-vantage/releases" -ForegroundColor Green
