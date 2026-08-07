[CmdletBinding()]
param(
    [ValidateSet("Architecture", "AsAutoCAD")]
    [string]$Mode = "Architecture",
    [ValidateSet("None", "NoHardware", "SafeMode")]
    [string]$DiagnosticSwitch = "None",
    [ValidateRange(5, 90)]
    [int]$TimeoutSeconds = 45,
    [switch]$CloseAfterProbe
)

$ErrorActionPreference = "Stop"
$existing = @(Get-Process acad -ErrorAction SilentlyContinue)
if ($existing.Count -gt 0) {
    throw "Startup probe requires no existing acad.exe process."
}

$shell = New-Object -ComObject WScript.Shell
$shortcutCandidates = Get-ChildItem `
    -LiteralPath "C:\ProgramData\Microsoft\Windows\Start Menu\Programs" `
    -Recurse -File -Filter "*.lnk" |
    Where-Object {
        $_.Name -like "AutoCAD Architecture 2027*Simplified Chinese*.lnk"
    } |
    ForEach-Object {
        $link = $shell.CreateShortcut($_.FullName)
        [pscustomobject]@{
            File = $_
            TargetPath = [string]$link.TargetPath
            Arguments = [string]$link.Arguments
            WorkingDirectory = [string]$link.WorkingDirectory
        }
    }
$shortcut = if ($Mode -eq "Architecture") {
    $shortcutCandidates |
        Where-Object {
            $_.Arguments -match 'AutoCAD Architecture' -and
            $_.Arguments -match 'AecBase\.dbx'
        } |
        Select-Object -First 1
}
else {
    $shortcutCandidates |
        Where-Object {
            $_.Arguments -match '/p "AutoCAD"' -and
            $_.Arguments -notmatch 'AutoCAD Architecture'
        } |
        Select-Object -First 1
}
if ($null -eq $shortcut) {
    throw "Autodesk shortcut not found for mode: $Mode"
}

$extraArguments = switch ($DiagnosticSwitch) {
    "NoHardware" { " /nohardware" }
    "SafeMode" { " /safemode" }
    default { "" }
}
if ($DiagnosticSwitch -eq "None") {
    Start-Process -FilePath $shortcut.File.FullName | Out-Null
}
else {
    Start-Process `
        -FilePath $shortcut.TargetPath `
        -ArgumentList ($shortcut.Arguments + $extraArguments) `
        -WorkingDirectory $shortcut.WorkingDirectory |
        Out-Null
}
$deadline = [DateTime]::UtcNow.AddSeconds($TimeoutSeconds)
$verdict = "timeout"
$process = $null
$application = $null

while ([DateTime]::UtcNow -lt $deadline) {
    $process = Get-Process acad -ErrorAction SilentlyContinue |
        Select-Object -First 1
    if ($null -eq $process) {
        Start-Sleep -Milliseconds 500
        continue
    }

    $process.Refresh()
    $fatalChineseTitle = "AutoCAD " +
        [char]0x9519 + [char]0x8BEF + [char]0x4E2D + [char]0x65AD
    if (
        $process.MainWindowTitle -eq $fatalChineseTitle -or
        $process.MainWindowTitle -match "Fatal Error|Error Report"
    ) {
        $verdict = "fatal-window"
        break
    }

    try {
        $application = [Runtime.InteropServices.Marshal]::GetActiveObject(
            "AutoCAD.Application.26")
    }
    catch {
        $application = $null
    }
    if ($null -ne $application) {
        $verdict = "ready"
        break
    }
    Start-Sleep -Milliseconds 500
}

$result = [ordered]@{
    schema = "monitor-aca-startup-probe/v1"
    testedAt = [DateTimeOffset]::Now.ToString("o")
    mode = $Mode
    diagnosticSwitch = $DiagnosticSwitch
    shortcut = $shortcut.File.FullName
    verdict = $verdict
    processId = if ($null -ne $process) { [int]$process.Id } else { $null }
    responding = if ($null -ne $process) { [bool]$process.Responding } else { $null }
    windowTitle = if ($null -ne $process) {
        [string]$process.MainWindowTitle
    }
    else {
        $null
    }
    comAvailable = ($null -ne $application)
    caption = if ($null -ne $application) {
        [string]$application.Caption
    }
    else {
        $null
    }
    documentCount = if ($null -ne $application) {
        [int]$application.Documents.Count
    }
    else {
        $null
    }
}

if ($CloseAfterProbe -and $null -ne $process) {
    $process.Refresh()
    if ($result.documentCount -notin @($null, 0)) {
        throw "Refusing to close AutoCAD because documents are open."
    }
    [void]$process.CloseMainWindow()
    if (-not $process.WaitForExit(5000)) {
        Stop-Process -Id $process.Id -Force
    }
}

$result | ConvertTo-Json -Depth 4
if ($verdict -ne "ready") {
    exit 1
}
