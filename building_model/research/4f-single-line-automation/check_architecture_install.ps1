[CmdletBinding()]
param()

$ErrorActionPreference = "Stop"

$logDir = Join-Path $env:LOCALAPPDATA "Autodesk\ODIS"
$acadPath = Join-Path $env:ProgramFiles "Autodesk\AutoCAD 2027\acad.exe"
$acadDir = Split-Path -Parent $acadPath
$progressRecords = @()
$restartRequired = $false
$latestLogWrite = $null

foreach ($name in @("DDA.log", "DDA.log.1")) {
    $path = Join-Path $logDir $name
    if (-not (Test-Path -LiteralPath $path)) {
        continue
    }

    $file = Get-Item -LiteralPath $path
    if ($null -eq $latestLogWrite -or $file.LastWriteTime -gt $latestLogWrite) {
        $latestLogWrite = $file.LastWriteTime
    }

    $stream = [IO.File]::Open(
        $path,
        [IO.FileMode]::Open,
        [IO.FileAccess]::Read,
        [IO.FileShare]::ReadWrite)
    try {
        $reader = [IO.StreamReader]::new($stream)
        $text = $reader.ReadToEnd()
    }
    finally {
        if ($null -ne $reader) {
            $reader.Dispose()
        }
        else {
            $stream.Dispose()
        }
    }

    if ($text -match "Restart required for package") {
        $restartRequired = $true
    }

    $matches = [regex]::Matches(
        $text,
        "(?<ts>\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d+).*?(?:InstallProgressUpdate\s+|UpdateBundleProgress is:\s*)(?<p>100|[1-9]?\d)(?=\s|$)")
    if ($matches.Count -gt 0) {
        $match = $matches[$matches.Count - 1]
        $progressRecords += [pscustomobject]@{
            file = $name
            timestamp = [datetime]$match.Groups["ts"].Value
            progress = [int]$match.Groups["p"].Value
        }
    }
}

# DDA rotates at roughly 10 MB. A restart requirement can disappear from the
# two files used for current progress, so scan older rotations line-by-line and
# stop at the first matching package record. This avoids loading every old log
# into memory on each check.
if (-not $restartRequired) {
    $historicalLogs = Get-ChildItem -LiteralPath $logDir -File -Filter "DDA.log.*" |
        Where-Object {
            $_.Name -notin @("DDA.log.1", "DDA.log.lock")
        } |
        Sort-Object LastWriteTime -Descending

    :historicalLogScan foreach ($file in $historicalLogs) {
        $stream = [IO.File]::Open(
            $file.FullName,
            [IO.FileMode]::Open,
            [IO.FileAccess]::Read,
            [IO.FileShare]::ReadWrite)
        try {
            $reader = [IO.StreamReader]::new($stream)
            while ($null -ne ($line = $reader.ReadLine())) {
                if ($line.Contains("Restart required for package")) {
                    $restartRequired = $true
                    break historicalLogScan
                }
            }
        }
        finally {
            if ($null -ne $reader) {
                $reader.Dispose()
            }
            else {
                $stream.Dispose()
            }
        }
    }
}

$latestProgress = $progressRecords |
    Sort-Object timestamp -Descending |
    Select-Object -First 1

$installerWindow = Get-Process -ErrorAction SilentlyContinue |
    Where-Object {
        $_.ProcessName -eq "AdskAccessUIHost" -and
        -not [string]::IsNullOrWhiteSpace($_.MainWindowTitle)
    } |
    Select-Object -First 1

$shortcutRecords = @()
$shortcutRoots = @(
    (Join-Path $env:ProgramData "Microsoft\Windows\Start Menu\Programs"),
    (Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs")
)
$shell = $null
try {
    $shell = New-Object -ComObject WScript.Shell
    foreach ($root in $shortcutRoots) {
        if (-not (Test-Path -LiteralPath $root)) {
            continue
        }
        $shortcuts = Get-ChildItem -LiteralPath $root -Filter "*.lnk" -Recurse -ErrorAction SilentlyContinue |
            Where-Object { $_.Name -match "Architecture|AutoCAD" }
        foreach ($shortcut in $shortcuts) {
            $resolved = $shell.CreateShortcut($shortcut.FullName)
            if ($resolved.TargetPath -like "*AutoCAD 2027*acad.exe") {
                $shortcutRecords += [pscustomobject]@{
                    name = $shortcut.Name
                    target = $resolved.TargetPath
                    arguments = $resolved.Arguments
                }
            }
        }
    }
}
finally {
    if ($null -ne $shell) {
        [void][Runtime.InteropServices.Marshal]::ReleaseComObject($shell)
    }
}

$architectureFiles = @{
    "AecBase.dbx" = Join-Path $acadDir "AecBase.dbx"
    "AecArchBase.dbx" = Join-Path $acadDir "AecArchBase.dbx"
    "AecXArchBase.dll" = Join-Path (Join-Path $acadDir "ACA") "AecXArchBase.dll"
}
$architectureFileStatus = @{}
foreach ($name in $architectureFiles.Keys) {
    $architectureFileStatus[$name] = Test-Path -LiteralPath $architectureFiles[$name]
}

$acadExists = Test-Path -LiteralPath $acadPath
$installerRunning = $null -ne $installerWindow
$status = if ($acadExists -and -not $installerRunning) {
    "installed"
}
elseif ($acadExists) {
    "installed_pending_installer_exit"
}
elseif ($installerRunning) {
    "installing"
}
else {
    "not_installed"
}

[pscustomobject]@{
    status = $status
    checkedAt = (Get-Date).ToString("o")
    progress = if ($status -eq "installed") {
        100
    }
    elseif ($null -ne $latestProgress) {
        $latestProgress.progress
    }
    else {
        $null
    }
    progressAt = if ($null -ne $latestProgress) { $latestProgress.timestamp.ToString("o") } else { $null }
    latestLogWrite = if ($null -ne $latestLogWrite) { $latestLogWrite.ToString("o") } else { $null }
    acadExists = $acadExists
    installerRunning = $installerRunning
    installerResponding = if ($installerRunning) { $installerWindow.Responding } else { $null }
    restartRequiredByPackage = $restartRequired
    architectureFiles = $architectureFileStatus
    architectureFilePaths = $architectureFiles
    shortcuts = $shortcutRecords
} | ConvertTo-Json -Depth 6
