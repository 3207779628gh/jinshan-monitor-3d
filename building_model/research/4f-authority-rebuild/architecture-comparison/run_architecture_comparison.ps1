[CmdletBinding()]
param(
    [ValidateSet("Both", "A", "B")][string]$Route = "Both",
    [string]$ProgId = "AutoCAD.Application.26",
    [int]$TimeoutSeconds = 1200
)

$ErrorActionPreference = "Stop"
$ScriptRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$ResultsRoot = [IO.Path]::GetFullPath((Join-Path $ScriptRoot "results"))
$ManifestPath = Join-Path $ScriptRoot "architecture-comparison-manifest.json"
$GeneratorPath = Join-Path $ScriptRoot "build_architecture_comparison.py"
$RouteALisp = Join-Path $ScriptRoot "T1_4F_ROUTE_A_FULL_SELECT.lsp"
$RouteBLisp = Join-Path $ScriptRoot "T1_4F_ROUTE_B_NORMALIZED.lsp"
$RouteADwg = Join-Path $ResultsRoot "T1_4F_ROUTE_A_FULL_SELECT_AEC_WALLS.dwg"
$RouteBDwg = Join-Path $ResultsRoot "T1_4F_ROUTE_B_NORMALIZED_AEC_WALLS.dwg"
$RouteASentinel = Join-Path $ResultsRoot "route-a-complete.txt"
$RouteBSentinel = Join-Path $ResultsRoot "route-b-complete.txt"
$SourceCopy = Join-Path $ResultsRoot "T1_4F_ROUTE_A_SOURCE_COPY.dwg"
$AcceptancePath = Join-Path $ResultsRoot "architecture-comparison-acceptance.json"
$OriginalDwg = "C:\Users\32077\Desktop\楼栋文件包\1楼\06-T1-4F-P-01~T1-4F-P-10 K-T1楼 四层平面图.dwg"

function Assert-ResultPath {
    param([Parameter(Mandatory = $true)][string]$Path)
    $full = [IO.Path]::GetFullPath($Path)
    $rootWithSeparator = $ResultsRoot.TrimEnd("\") + "\"
    if (-not $full.StartsWith($rootWithSeparator, [StringComparison]::OrdinalIgnoreCase)) {
        throw "Refusing to mutate a path outside the comparison results directory: $full"
    }
    return $full
}

function Move-PreviousResult {
    param([Parameter(Mandatory = $true)][string]$Path)
    $full = Assert-ResultPath $Path
    if (Test-Path -LiteralPath $full) {
        $timestamp = Get-Date -Format "yyyyMMdd-HHmmss"
        $archive = "$full.previous-$timestamp"
        Move-Item -LiteralPath $full -Destination $archive
    }
}

function Reset-Sentinel {
    param([Parameter(Mandatory = $true)][string]$Path)
    $full = Assert-ResultPath $Path
    if ([IO.File]::Exists($full)) {
        [IO.File]::Delete($full)
    }
}

function Invoke-AcadRetry {
    param(
        [Parameter(Mandatory = $true)][scriptblock]$Action,
        [int]$Attempts = 30
    )
    for ($attempt = 1; $attempt -le $Attempts; $attempt++) {
        try {
            return & $Action
        }
        catch [System.Runtime.InteropServices.COMException] {
            if ($attempt -eq $Attempts) {
                throw
            }
            Start-Sleep -Milliseconds 400
        }
    }
}

function Wait-Sentinel {
    param(
        [Parameter(Mandatory = $true)][string]$Path,
        [Parameter(Mandatory = $true)][string]$RouteName
    )
    $deadline = [DateTime]::UtcNow.AddSeconds($TimeoutSeconds)
    while ([DateTime]::UtcNow -lt $deadline) {
        if (Test-Path -LiteralPath $Path) {
            $content = Get-Content -LiteralPath $Path -Encoding UTF8
            if ($content -contains "status=complete") {
                return $content
            }
        }
        Start-Sleep -Milliseconds 500
    }
    throw "Timed out waiting for Architecture route ${RouteName}: $Path"
}

function Convert-Sentinel {
    param([string[]]$Lines)
    $result = [ordered]@{}
    foreach ($line in $Lines) {
        $parts = $line -split "=", 2
        if ($parts.Count -eq 2) {
            $value = $parts[1]
            if ($value -match "^-?\d+$") {
                $result[$parts[0]] = [int]$value
            }
            else {
                $result[$parts[0]] = $value
            }
        }
    }
    return $result
}

function Send-LispCommand {
    param(
        [Parameter(Mandatory = $true)]$Document,
        [Parameter(Mandatory = $true)][string]$LispPath,
        [Parameter(Mandatory = $true)][string]$Command
    )
    $forwardPath = ([IO.Path]::GetFullPath($LispPath)).Replace("\", "/")
    Invoke-AcadRetry { $Document.Activate() }
    $payload = "(load `"$forwardPath`")`n$Command`n"
    Invoke-AcadRetry { $Document.SendCommand($payload) }
}

function Find-OpenDocument {
    param(
        [Parameter(Mandatory = $true)]$Application,
        [Parameter(Mandatory = $true)][string]$FullName
    )
    $target = [IO.Path]::GetFullPath($FullName)
    foreach ($candidate in @($Application.Documents)) {
        if ([string]::IsNullOrWhiteSpace([string]$candidate.FullName)) {
            continue
        }
        if ([string]::Equals(
            [IO.Path]::GetFullPath([string]$candidate.FullName),
            $target,
            [StringComparison]::OrdinalIgnoreCase
        )) {
            return $candidate
        }
    }
    return $null
}

function Inspect-ArchitectureDocument {
    param(
        [Parameter(Mandatory = $true)]$Document,
        [Parameter(Mandatory = $true)][string]$Name
    )
    $objectNames = @{}
    $wallLayers = @{}
    $heights = @()
    $widths = @()
    $modelSpace = $Document.ModelSpace
    for ($index = 0; $index -lt $modelSpace.Count; $index++) {
        $entity = Invoke-AcadRetry { $modelSpace.Item($index) }
        $objectName = [string]$entity.ObjectName
        if (-not $objectNames.ContainsKey($objectName)) {
            $objectNames[$objectName] = 0
        }
        $objectNames[$objectName]++
        if ($objectName -ne "AecDbWall") {
            continue
        }
        $layer = [string]$entity.Layer
        if (-not $wallLayers.ContainsKey($layer)) {
            $wallLayers[$layer] = 0
        }
        $wallLayers[$layer]++
        $heights += [math]::Round([double]$entity.BaseHeight, 6)
        $widths += [math]::Round([double]$entity.Width, 6)
    }
    return [ordered]@{
        route = $Name
        document = [string]$Document.FullName
        readOnly = [bool]$Document.ReadOnly
        modelSpaceCount = [int]$modelSpace.Count
        objectNames = $objectNames
        nativeWallCount = if ($objectNames.ContainsKey("AecDbWall")) {
            [int]$objectNames["AecDbWall"]
        }
        else {
            0
        }
        wallLayers = $wallLayers
        baseHeightsMm = @($heights | Sort-Object -Unique)
        widthsMm = @($widths | Sort-Object -Unique)
    }
}

[IO.Directory]::CreateDirectory($ResultsRoot) | Out-Null
$env:PYTHONUTF8 = "1"
$env:PYTHONIOENCODING = "utf-8"
& python $GeneratorPath
if ($LASTEXITCODE -ne 0) {
    throw "Architecture comparison generator failed with exit code $LASTEXITCODE"
}
$manifest = Get-Content -LiteralPath $ManifestPath -Raw -Encoding UTF8 | ConvertFrom-Json
$app = Invoke-AcadRetry {
    [Runtime.InteropServices.Marshal]::GetActiveObject($ProgId)
}
$app.Visible = $true

$routeAResult = $null
$routeBResult = $null

if ($Route -in @("Both", "B")) {
    Move-PreviousResult $RouteBDwg
    Reset-Sentinel $RouteBSentinel
    $docB = Invoke-AcadRetry { $app.Documents.Add() }
    Send-LispCommand -Document $docB -LispPath $RouteBLisp -Command "MONROUTEB"
    $routeBResult = Convert-Sentinel (Wait-Sentinel -Path $RouteBSentinel -RouteName "B")
}

if ($Route -in @("Both", "A")) {
    Move-PreviousResult $RouteADwg
    Move-PreviousResult $SourceCopy
    Reset-Sentinel $RouteASentinel
    [IO.File]::Copy($OriginalDwg, $SourceCopy, $false)
    $docA = Invoke-AcadRetry { $app.Documents.Open($SourceCopy, $false) }
    Send-LispCommand -Document $docA -LispPath $RouteALisp -Command "MONROUTEA"
    $routeAResult = Convert-Sentinel (Wait-Sentinel -Path $RouteASentinel -RouteName "A")
}

$docAOpen = Find-OpenDocument -Application $app -FullName $RouteADwg
$docBOpen = Find-OpenDocument -Application $app -FullName $RouteBDwg
$routeAInspection = if ($null -ne $docAOpen) {
    Inspect-ArchitectureDocument -Document $docAOpen -Name "A_FULL_SELECT"
}
else {
    $null
}
$routeBInspection = if ($null -ne $docBOpen) {
    Inspect-ArchitectureDocument -Document $docBOpen -Name "B_NORMALIZED"
}
else {
    $null
}

$routeBExpected = [int]$manifest.route_b.expected_wall_count
$checks = [ordered]@{
    routeBCompleted = ($null -ne $routeBResult -and $routeBResult.status -eq "complete")
    routeBExactWallCount = (
        $null -ne $routeBInspection -and
        $routeBInspection.nativeWallCount -eq $routeBExpected -and
        $routeBResult.wall_count -eq $routeBExpected
    )
    routeBHeight2800Mm = (
        $null -ne $routeBInspection -and
        $routeBInspection.baseHeightsMm.Count -eq 1 -and
        $routeBInspection.baseHeightsMm[0] -eq 2800
    )
    routeBWidth200Mm = (
        $null -ne $routeBInspection -and
        $routeBInspection.widthsMm.Count -eq 1 -and
        $routeBInspection.widthsMm[0] -eq 200
    )
    routeACompleted = ($null -ne $routeAResult -and $routeAResult.status -eq "complete")
    routeADemonstratesOverConversion = (
        $null -ne $routeAInspection -and
        $routeAInspection.nativeWallCount -gt ($routeBExpected * 2) -and
        $routeAResult.source_count -gt $routeBExpected
    )
}
if ($Route -eq "A") {
    foreach ($key in @("routeBCompleted", "routeBExactWallCount", "routeBHeight2800Mm", "routeBWidth200Mm")) {
        $checks.Remove($key)
    }
}
if ($Route -eq "B") {
    foreach ($key in @("routeACompleted", "routeADemonstratesOverConversion")) {
        $checks.Remove($key)
    }
}

$acceptance = [ordered]@{
    schema = "monitor-architecture-comparison-acceptance/v1"
    validatedAt = [DateTimeOffset]::Now.ToString("o")
    program = [ordered]@{
        progId = $ProgId
        caption = [string]$app.Caption
        hwnd = [int64]$app.HWND
    }
    routeA = [ordered]@{
        sentinel = $routeAResult
        inspection = $routeAInspection
    }
    routeB = [ordered]@{
        sentinel = $routeBResult
        inspection = $routeBInspection
    }
    checks = $checks
    passed = -not ($checks.Values -contains $false)
    conclusion = (
        "AutoCAD Architecture converts selected linework deterministically but " +
        "does not infer monitoring-wall semantics. Route B is the production route."
    )
}
$acceptance | ConvertTo-Json -Depth 10 |
    Set-Content -LiteralPath $AcceptancePath -Encoding UTF8
$acceptance | ConvertTo-Json -Depth 10

if (-not $acceptance.passed) {
    exit 1
}
