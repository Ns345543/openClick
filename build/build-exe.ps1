# Builds dist\openClick-Setup.exe (self-contained Windows installer with embedded extension payload).
$ErrorActionPreference = 'Stop'

$BuildDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$Root     = Split-Path -Parent $BuildDir
$ExtSrc   = Join-Path $Root 'extension'
$Dist     = Join-Path $Root 'dist'
$SetupCs  = Join-Path $Root 'installer\OpenClickSetup.cs'
$IconFile = Join-Path $BuildDir 'icon.ico'
$IconPng  = Join-Path $ExtSrc 'assets\icon.png'
$OutExe   = Join-Path $Dist 'openClick-Setup.exe'

$Csc = 'C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path -LiteralPath $Csc)) {
    throw "C# compiler not found at $Csc"
}

$Stage = Join-Path $BuildDir 'stage-exe'
$PayloadZip = Join-Path $BuildDir 'extension.zip'
if (Test-Path -LiteralPath $Stage) { Remove-Item -LiteralPath $Stage -Recurse -Force }
if (Test-Path -LiteralPath $PayloadZip) { Remove-Item -LiteralPath $PayloadZip -Force }
New-Item -ItemType Directory -Path $Stage -Force | Out-Null

Copy-Item -Path (Join-Path $ExtSrc '*') -Destination $Stage -Recurse -Force
Get-ChildItem -LiteralPath $Stage -Recurse -Force -File |
    Where-Object { $_.Name -in @('.debug', 'Thumbs.db', 'desktop.ini', '.DS_Store') -or $_.Extension -in @('.bak', '.tmp', '.log') } |
    Remove-Item -Force

Add-Type -AssemblyName System.IO.Compression.FileSystem
[System.IO.Compression.ZipFile]::CreateFromDirectory($Stage, $PayloadZip, [System.IO.Compression.CompressionLevel]::Optimal, $false)

if (-not (Test-Path -LiteralPath $Dist)) { New-Item -ItemType Directory -Path $Dist -Force | Out-Null }
if (Test-Path -LiteralPath $OutExe) { Remove-Item -LiteralPath $OutExe -Force }

& $Csc `
    /nologo `
    /target:winexe `
    /optimize+ `
    /platform:anycpu `
    "/out:$OutExe" `
    "/win32icon:$IconFile" `
    "/resource:$PayloadZip,extension.zip" `
    "/resource:$IconPng,icon.png" `
    /reference:System.dll `
    /reference:System.Drawing.dll `
    /reference:System.Windows.Forms.dll `
    /reference:System.IO.Compression.dll `
    /reference:System.IO.Compression.FileSystem.dll `
    "$SetupCs"

if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $OutExe)) {
    throw 'Failed to compile openClick-Setup.exe'
}

Remove-Item -LiteralPath $Stage -Recurse -Force
Remove-Item -LiteralPath $PayloadZip -Force

$size = (Get-Item -LiteralPath $OutExe).Length
$sha = (Get-FileHash -LiteralPath $OutExe -Algorithm SHA256).Hash.ToLower()
Write-Host "Built: $OutExe ($size bytes, sha256=$sha)"
