$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$manifest = Get-Content -LiteralPath (Join-Path $projectRoot 'manifest.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$runtimeFiles = @('manifest.json') + @($manifest.content_scripts | ForEach-Object { $_.js }) + @($manifest.background.service_worker)
$docs = @(Get-ChildItem -LiteralPath $projectRoot -Filter '*.md' -File | ForEach-Object { $_.Name })
$names = @($runtimeFiles + $docs | Select-Object -Unique)
$paths = @($names | ForEach-Object {
    $resolved = [IO.Path]::GetFullPath((Join-Path $projectRoot $_))
    if (-not $resolved.StartsWith($projectRoot + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) { throw 'Package path is outside repository' }
    if (-not (Test-Path -LiteralPath $resolved -PathType Leaf)) { throw "Missing file: $_" }
    $resolved
})
$outputDir = Join-Path $projectRoot 'dist'
New-Item -ItemType Directory -Force -Path $outputDir | Out-Null
$archive = Join-Path $outputDir "boss-resume-helper-v$($manifest.version).zip"
Compress-Archive -LiteralPath $paths -DestinationPath $archive -Force
$digest = (Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash.ToLowerInvariant()
"$digest  $([IO.Path]::GetFileName($archive))" | Set-Content -LiteralPath "$archive.sha256" -Encoding ascii
Write-Output "Created: $archive"
Write-Output "SHA256: $digest"
