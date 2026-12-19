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
  # Make the release before the builder uploads: it uploads several files at once, and each upload tries to create
  # a missing release, so two of them clash (GitHub answers 422) and the build stops before latest.yml goes up.
  $api = 'https://api.github.com/repos/RL-Gaming/rl-vantage/releases'
  $headers = @{ Authorization = "Bearer $env:GH_TOKEN"; Accept = 'application/vnd.github+json'; 'X-GitHub-Api-Version' = '2022-11-28' }
  try { Invoke-RestMethod -Uri "$api/tags/v$version" -Headers $headers | Out-Null }
  catch {
    # The release page's own install steps, so players who land here see them next to the download.
    $notes = @"
> [!CAUTION]
> ## **WARNING: THIS WILL MAKE YOUR SAVE FILE SHOW AS MODIFIED**
> **X4 marks your saves as modified once Vantage's game extension, Vantage Link, is added.** Vantage asks you first.
>
> **Only continue if you are happy with this.**

## Install: 2 steps

**1. Download ``Vantage-Setup-$version.exe`` below (Assets) and run it.** That's the only file you need: the others (``.blockmap``, ``latest.yml``) are for Vantage's automatic updates.
If Windows says it protected your PC, click **More info -> Run anyway**. Vantage finds X4 and asks before adding its Vantage Link extension to the game: press **CONTINUE AND ADD IT** for live data.

**2. In Steam: right-click X4: Foundations -> Properties -> General -> Launch options, and add:**
``````
-logfile debuglog.txt
``````
**Then start (or restart) X4.** The badge at the top of Vantage turns LIVE.

Already have Vantage? It updates itself.
"@
    $body = @{ tag_name = "v$version"; name = $version; body = $notes; draft = $false; prerelease = $false } | ConvertTo-Json
    Invoke-RestMethod -Method Post -Uri $api -Headers $headers -Body $body -ContentType 'application/json' | Out-Null
    Write-Host "Made the GitHub release v$version" -ForegroundColor Cyan
  }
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
