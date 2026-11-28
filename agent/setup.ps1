# Academic Harness public bootstrap. Windows PowerShell 5.1 / PowerShell 7.
# Downloads are pinned by agent/distribution.json. No admin, autorun or model setup.
[CmdletBinding()]
param(
    [ValidateSet('Desktop', 'Skills', 'All')][string]$Mode = 'Desktop',
    [string]$ProjectPath,
    [switch]$AllSkills,
    [switch]$NoBrowser,
    [string]$InstallRoot = (Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'AcademicHarness'),
    [string]$ManifestPath
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$AhRepository = 'Beyondstand/academic-harness'
$AhManifestUrl = 'https://raw.githubusercontent.com/Beyondstand/academic-harness/main/agent/distribution.json'

function Get-AhChildPath([string]$Root, [string]$Child) {
    $base = [IO.Path]::GetFullPath($Root).TrimEnd([char[]]'\/')
    $result = [IO.Path]::GetFullPath((Join-Path $base $Child))
    if (-not $result.StartsWith($base + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) {
        throw 'Destination must remain inside its declared root.'
    }
    return $result
}

function Assert-AhAssetUrl([string]$Value) {
    $uri = [Uri]$Value
    if ($uri.Scheme -ne 'https' -or $uri.Host -ne 'github.com' -or
        -not $uri.AbsolutePath.StartsWith('/' + $AhRepository + '/releases/download/', [StringComparison]::Ordinal) -or
        $uri.UserInfo -or $uri.Query -or $uri.Fragment) {
        throw 'An asset must be an HTTPS release URL in Beyondstand/academic-harness.'
    }
}

function Test-AhAsset([string]$Path, $Asset) {
    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { return $false }
    if ((Get-Item -LiteralPath $Path).Length -ne [long]$Asset.bytes) { return $false }
    return (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash -eq $Asset.sha256
}

function Get-AhAsset($Asset, [string]$CacheRoot) {
    Assert-AhAssetUrl $Asset.url
    if ($Asset.sha256 -notmatch '^[0-9a-fA-F]{64}$' -or [long]$Asset.bytes -lt 1 -or
        $Asset.filename -notmatch '^[a-zA-Z0-9][a-zA-Z0-9._-]+$') { throw 'Invalid asset metadata.' }
    $target = Get-AhChildPath $CacheRoot $Asset.filename
    if (Test-AhAsset $target $Asset) { return $target }
    New-Item -ItemType Directory -Path $CacheRoot -Force | Out-Null
    $part = Get-AhChildPath $CacheRoot ('download-' + [Guid]::NewGuid().ToString('N') + '.part')
    try {
        Write-Host ('Downloading ' + $Asset.filename)
        Invoke-WebRequest -Uri $Asset.url -OutFile $part -UseBasicParsing -TimeoutSec 120 -MaximumRedirection 8
        if (-not (Test-AhAsset $part $Asset)) { throw ('SHA256/size mismatch: ' + $Asset.filename) }
        Move-Item -LiteralPath $part -Destination $target -Force
    } finally {
        if (Test-Path -LiteralPath $part) { Remove-Item -LiteralPath $part -Force }
    }
    return $target
}

function Expand-AhPackage([string]$ZipPath, [string]$Destination) {
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    New-Item -ItemType Directory -Path $Destination -Force | Out-Null
    $archive = [IO.Compression.ZipFile]::OpenRead($ZipPath)
    try {
        foreach ($entry in $archive.Entries) {
            if ($entry.FullName.Contains(':') -or $entry.FullName.StartsWith('/') -or $entry.FullName.StartsWith('\')) {
                throw 'Invalid path in skill archive.'
            }
            $null = Get-AhChildPath $Destination $entry.FullName
            if ((($entry.ExternalAttributes -shr 16) -band 0xF000) -eq 0xA000) { throw 'Archive symlinks are not accepted.' }
        }
    } finally { $archive.Dispose() }
    [IO.Compression.ZipFile]::ExtractToDirectory($ZipPath, $Destination)
}

function Install-AhSkills($Manifest, [string]$CacheRoot, [string]$Project, [bool]$Everything) {
    $asset = if ($Everything) { $Manifest.agent } else { $Manifest.entry }
    $zip = Get-AhAsset $asset $CacheRoot
    $staging = Get-AhChildPath $CacheRoot ('s-' + [Guid]::NewGuid().ToString('N').Substring(0,10))
    try {
        Expand-AhPackage $zip $staging
        $bundle = Get-AhChildPath $staging $asset.root
        $manifestName = if ($Everything) { 'manifest.json' } else { 'bundle-manifest.json' }
        $manifestFile = Get-AhChildPath $bundle $manifestName
        $package = Get-Content -LiteralPath $manifestFile -Raw -Encoding UTF8 | ConvertFrom-Json
        foreach ($item in $package.files) {
            $file = Get-AhChildPath $bundle $item.path
            if (-not (Test-Path -LiteralPath $file -PathType Leaf) -or
                (Get-Item -LiteralPath $file).Length -ne [long]$item.bytes -or
                (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -ne $item.sha256) { throw ('Invalid package file: ' + $item.path) }
        }
        if ($Project) {
            $projectRoot = (Resolve-Path -LiteralPath $Project).Path
            if (-not (Test-Path -LiteralPath $projectRoot -PathType Container)) { throw 'ProjectPath must be a directory.' }
            $skillRoot = Get-AhChildPath $projectRoot '.agents/skills'
        } else {
            $skillRoot = Get-AhChildPath ([Environment]::GetFolderPath('UserProfile')) '.agents/skills'
        }
        New-Item -ItemType Directory -Path $skillRoot -Force | Out-Null
        if ($Everything) {
            $sourceRoot = Get-AhChildPath $bundle 'skills'
            $sources = @(Get-ChildItem -LiteralPath $sourceRoot -Directory | Where-Object { Test-Path -LiteralPath (Join-Path $_.FullName 'SKILL.md') })
        } else { $sources = @(Get-Item -LiteralPath $bundle) }
        if ($sources.Count -eq 0) { throw 'No requested skills were present.' }
        $results = @()
        foreach ($source in $sources) {
            if ($source.Name -notmatch '^[a-z0-9-]+$') { throw 'Invalid skill folder name.' }
            $target = Get-AhChildPath $skillRoot $source.Name
            $status = 'installed'
            if (Test-Path -LiteralPath $target) {
                $same = Test-Path -LiteralPath $target -PathType Container
                foreach ($file in Get-ChildItem -LiteralPath $source.FullName -Recurse -File) {
                    $relative = $file.FullName.Substring($source.FullName.Length + 1)
                    $existing = Get-AhChildPath $target $relative
                    if (-not (Test-Path -LiteralPath $existing -PathType Leaf) -or
                        (Get-FileHash -LiteralPath $existing -Algorithm SHA256).Hash -ne (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash) { $same = $false; break }
                }
                if ($same) { $status = 'already-present' } else { $status = 'conflict-kept-existing' }
            } else {
                Copy-Item -LiteralPath $source.FullName -Destination $target -Recurse
            }
            $results += [pscustomobject]@{ name = $source.Name; status = $status; path = $target }
        }
        return $results
    } finally {
        $verifiedStaging = Get-AhChildPath $CacheRoot ([IO.Path]::GetFileName($staging))
        if (Test-Path -LiteralPath $verifiedStaging) { Remove-Item -LiteralPath $verifiedStaging -Recurse -Force }
    }
}

function Test-AhService([string]$Url, [int]$LauncherPid, $Asset) {
    try {
        $uri = [Uri]$Url
        if ($uri.Scheme -ne 'http' -or $uri.Host -ne '127.0.0.1' -or $uri.Port -lt 1 -or $uri.UserInfo -or $uri.Query -or $uri.Fragment -or $uri.AbsolutePath -ne '/') { return $false }
        $process = Get-Process -Id $LauncherPid -ErrorAction Stop
        if (-not (Test-AhAsset $process.Path $Asset)) { return $false }
        $status = Invoke-RestMethod -Uri ($Url.TrimEnd('/') + '/api/status') -TimeoutSec 2 -UseBasicParsing
        return $status.version -eq $Asset.version -and $status.storage -eq 'memory'
    } catch { return $false }
}

function Start-AhDesktop($Manifest, [string]$CacheRoot, [string]$RuntimeRoot) {
    $exe = Get-AhAsset $Manifest.desktop $CacheRoot
    $version = $Manifest.desktop.version
    if ($version -notmatch '^\d+\.\d+\.\d+$') { throw 'Invalid desktop version.' }
    $statePath = Get-AhChildPath $RuntimeRoot ('quickstart-' + $version + '.json')
    $nativeEndpoint = Get-AhChildPath $RuntimeRoot ('running-session-' + $version + '.0-url.txt')
    if (Test-Path -LiteralPath $statePath -PathType Leaf) {
        try {
            $prior = Get-Content -LiteralPath $statePath -Raw -Encoding UTF8 | ConvertFrom-Json
            if (Test-AhService $prior.url ([int]$prior.launcher_pid) $Manifest.desktop) {
                return [pscustomobject]@{ status = 'already-running'; version = $version; url = $prior.url; launcher_pid = $prior.launcher_pid; executable = $exe }
            }
        } catch { Write-Verbose 'Ignored a stale startup state file.' }
    }
    if (Test-Path -LiteralPath $nativeEndpoint -PathType Leaf) {
        $lines = @(Get-Content -LiteralPath $nativeEndpoint)
        if ($lines.Count -eq 2 -and $lines[0] -match '^\d+$' -and (Test-AhService $lines[1] ([int]$lines[0]) $Manifest.desktop)) {
            return [pscustomobject]@{ status = 'already-running'; version = $version; url = $lines[1]; launcher_pid = [int]$lines[0]; executable = $exe }
        }
    }
    $id = [Guid]::NewGuid().ToString('N')
    $stdout = Get-AhChildPath $RuntimeRoot ('startup-' + $id + '.stdout.log')
    $stderr = Get-AhChildPath $RuntimeRoot ('startup-' + $id + '.stderr.log')
    $previousHome = [Environment]::GetEnvironmentVariable('HARNESS_HOME', 'Process')
    try {
        $env:HARNESS_HOME = $RuntimeRoot
        $child = Start-Process -FilePath $exe -ArgumentList '--no-browser' -WindowStyle Hidden -PassThru -RedirectStandardOutput $stdout -RedirectStandardError $stderr
    } finally { [Environment]::SetEnvironmentVariable('HARNESS_HOME', $previousHome, 'Process') }
    $deadline = [DateTime]::UtcNow.AddSeconds(45)
    while ([DateTime]::UtcNow -lt $deadline) {
        $child.Refresh()
        if ($child.HasExited) { throw ('Application exited before readiness. See ' + $stderr) }
        $content = if (Test-Path -LiteralPath $stdout) { Get-Content -LiteralPath $stdout -Raw -ErrorAction SilentlyContinue } else { '' }
        if ($content -match 'ready at (http://127\.0\.0\.1:\d+)') {
            $url = $Matches[1]
            if (Test-AhService $url $child.Id $Manifest.desktop) {
                $state = [pscustomobject]@{ status = 'started'; version = $version; url = $url; launcher_pid = $child.Id; executable = $exe }
                $state | ConvertTo-Json | Set-Content -LiteralPath $statePath -Encoding UTF8
                return $state
            }
        }
        Start-Sleep -Milliseconds 250
    }
    # Only the process created by this call can be stopped on startup failure.
    if (-not $child.HasExited) {
        $ownedChildren = @(Get-CimInstance Win32_Process -Filter ('ParentProcessId=' + $child.Id) -ErrorAction SilentlyContinue)
        foreach ($owned in $ownedChildren) {
            if ($owned.CommandLine -and $owned.CommandLine.Contains($RuntimeRoot) -and $owned.CommandLine -match 'app\.py') { Stop-Process -Id $owned.ProcessId -ErrorAction SilentlyContinue }
        }
        Stop-Process -Id $child.Id -ErrorAction SilentlyContinue
    }
    throw ('Application did not become ready in 45 seconds. See ' + $stderr)
}

function Invoke-AhSetup {
    if ([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT) { throw 'This launcher requires Windows. See agent/INSTALL.md for other platforms.' }
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
    $root = [IO.Path]::GetFullPath($InstallRoot)
    New-Item -ItemType Directory -Path $root -Force | Out-Null
    $cacheRoot = Get-AhChildPath $root 'downloads'
    if ($ManifestPath) { $manifest = Get-Content -LiteralPath $ManifestPath -Raw -Encoding UTF8 | ConvertFrom-Json }
    else { $manifest = Invoke-RestMethod -Uri $AhManifestUrl -TimeoutSec 30 -UseBasicParsing }
    if ($manifest.schema -ne 1 -or $manifest.repository -ne $AhRepository) { throw 'Unsupported distribution manifest.' }
    if ($manifest.tutorial -ne 'https://beyondstand.github.io/academic-harness/') { throw 'Unexpected tutorial URL.' }
    $result = [ordered]@{ mode = $Mode; skills = @(); desktop = $null; tutorial = $manifest.tutorial }
    if ($Mode -in @('Skills','All')) { $result.skills = @(Install-AhSkills $manifest $cacheRoot $ProjectPath ([bool]$AllSkills)) }
    if ($Mode -in @('Desktop','All')) { $result.desktop = Start-AhDesktop $manifest $cacheRoot $root }
    if (-not $NoBrowser) {
        if ($null -ne $result.desktop) { Start-Process -FilePath $result.desktop.url }
        Start-Process -FilePath $manifest.tutorial
    }
    return [pscustomobject]$result
}

if ($MyInvocation.InvocationName -ne '.') { Invoke-AhSetup | ConvertTo-Json -Depth 6 }
