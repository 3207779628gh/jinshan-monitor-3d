param(
    [string]$ProgId = "AutoCAD.Application.26",
    [string]$ResultDwg = "",
    [string]$LispPath = "",
    [string]$OutputJson = ""
)

$ErrorActionPreference = "Stop"
$Invariant = [System.Globalization.CultureInfo]::InvariantCulture
$ScriptRoot = Split-Path -Parent $MyInvocation.MyCommand.Path

if ([string]::IsNullOrWhiteSpace($ResultDwg)) {
    $ResultDwg = Join-Path $ScriptRoot "architecture-pilot\results\T1_4F_AEC_WALLS_2800.dwg"
}
if ([string]::IsNullOrWhiteSpace($LispPath)) {
    $LispPath = Join-Path $ScriptRoot "architecture-pilot\T1_4F_CREATE_AEC_WALLS.lsp"
}
if ([string]::IsNullOrWhiteSpace($OutputJson)) {
    $OutputJson = Join-Path $ScriptRoot "architecture-pilot\results\architecture-validation.json"
}

$ResultDwg = [IO.Path]::GetFullPath($ResultDwg)
$LispPath = [IO.Path]::GetFullPath($LispPath)
$OutputJson = [IO.Path]::GetFullPath($OutputJson)

function Invoke-AcadRetry {
    param(
        [Parameter(Mandatory = $true)][scriptblock]$Action,
        [int]$Attempts = 20
    )
    for ($attempt = 1; $attempt -le $Attempts; $attempt++) {
        try {
            return & $Action
        }
        catch [System.Runtime.InteropServices.COMException] {
            if ($attempt -eq $Attempts) {
                throw
            }
            Start-Sleep -Milliseconds 300
        }
    }
}

function Format-Coordinate {
    param([double]$Value)
    return $Value.ToString("F6", $Invariant)
}

function Get-CanonicalSignature {
    param(
        [string]$Layer,
        [double]$X1,
        [double]$Y1,
        [double]$X2,
        [double]$Y2
    )
    $point1 = "$(Format-Coordinate $X1),$(Format-Coordinate $Y1)"
    $point2 = "$(Format-Coordinate $X2),$(Format-Coordinate $Y2)"
    if ([string]::CompareOrdinal($point1, $point2) -gt 0) {
        $swap = $point1
        $point1 = $point2
        $point2 = $swap
    }
    return "$Layer|$point1|$point2"
}

function Get-SignatureCounts {
    param([string[]]$Signatures)
    $counts = @{}
    foreach ($signature in $Signatures) {
        if (-not $counts.ContainsKey($signature)) {
            $counts[$signature] = 0
        }
        $counts[$signature]++
    }
    return $counts
}

$lispText = Get-Content -LiteralPath $LispPath -Raw -Encoding UTF8
$pattern = '\(mon:add-wall "([^"]+)" \(list ([-0-9.]+) ([-0-9.]+) 0\.0\) \(list ([-0-9.]+) ([-0-9.]+) 0\.0\) height\)'
$expectedSignatures = @()
foreach ($match in [regex]::Matches($lispText, $pattern)) {
    $expectedSignatures += Get-CanonicalSignature `
        -Layer $match.Groups[1].Value `
        -X1 ([double]::Parse($match.Groups[2].Value, $Invariant)) `
        -Y1 ([double]::Parse($match.Groups[3].Value, $Invariant)) `
        -X2 ([double]::Parse($match.Groups[4].Value, $Invariant)) `
        -Y2 ([double]::Parse($match.Groups[5].Value, $Invariant))
}

$app = Invoke-AcadRetry {
    [Runtime.InteropServices.Marshal]::GetActiveObject($ProgId)
}

$document = $null
foreach ($candidate in @($app.Documents)) {
    if ([string]::Equals(
        [IO.Path]::GetFullPath([string]$candidate.FullName),
        $ResultDwg,
        [StringComparison]::OrdinalIgnoreCase
    )) {
        $document = $candidate
        break
    }
}
if ($null -eq $document) {
    throw "The derived Architecture result is not open: $ResultDwg"
}

$actualSignatures = @()
$layerCounts = @{}
$heights = @()
$widths = @()
$objectNames = @{}
$modelSpace = $document.ModelSpace
# Do not use the PowerShell COM foreach enumerator here. With AEC custom
# objects it can intermittently skip an item even though ModelSpace.Count is
# stable. Indexed Item(i) traversal is deterministic for acceptance.
for ($entityIndex = 0; $entityIndex -lt $modelSpace.Count; $entityIndex++) {
    $entity = $modelSpace.Item($entityIndex)
    $objectName = [string]$entity.ObjectName
    if (-not $objectNames.ContainsKey($objectName)) {
        $objectNames[$objectName] = 0
    }
    $objectNames[$objectName]++
    if ($objectName -ne "AecDbWall") {
        continue
    }

    $layer = [string]$entity.Layer
    if (-not $layerCounts.ContainsKey($layer)) {
        $layerCounts[$layer] = 0
    }
    $layerCounts[$layer]++

    $start = @($entity.StartPoint)
    $end = @($entity.EndPoint)
    $actualSignatures += Get-CanonicalSignature `
        -Layer $layer `
        -X1 ([double]$start[0]) `
        -Y1 ([double]$start[1]) `
        -X2 ([double]$end[0]) `
        -Y2 ([double]$end[1])
    $heights += [math]::Round([double]$entity.BaseHeight, 6)
    $widths += [math]::Round([double]$entity.Width, 6)
}

$expectedCounts = Get-SignatureCounts $expectedSignatures
$actualCounts = Get-SignatureCounts $actualSignatures
$missing = @()
$unexpected = @()
foreach ($signature in $expectedCounts.Keys) {
    $actualCount = if ($actualCounts.ContainsKey($signature)) { $actualCounts[$signature] } else { 0 }
    if ($actualCount -ne $expectedCounts[$signature]) {
        $missing += [ordered]@{
            signature = $signature
            expected = $expectedCounts[$signature]
            actual = $actualCount
        }
    }
}
foreach ($signature in $actualCounts.Keys) {
    $expectedCount = if ($expectedCounts.ContainsKey($signature)) { $expectedCounts[$signature] } else { 0 }
    if ($expectedCount -ne $actualCounts[$signature]) {
        $unexpected += [ordered]@{
            signature = $signature
            expected = $expectedCount
            actual = $actualCounts[$signature]
        }
    }
}

$uniqueHeights = @($heights | Sort-Object -Unique)
$uniqueWidths = @($widths | Sort-Object -Unique)
$checks = [ordered]@{
    nativeObjectType = ($objectNames["AecDbWall"] -eq 101)
    wallCount = ($actualSignatures.Count -eq 101)
    layerCounts = (
        $layerCounts["MON-AEC-OUTER-WALL"] -eq 12 -and
        $layerCounts["MON-AEC-INNER-CAD"] -eq 89 -and
        $layerCounts.Keys.Count -eq 2
    )
    baseHeightMm = ($uniqueHeights.Count -eq 1 -and $uniqueHeights[0] -eq 2800)
    widthMm = ($uniqueWidths.Count -eq 1 -and $uniqueWidths[0] -eq 200)
    exactEndpointSignatures = (
        $expectedSignatures.Count -eq 101 -and
        $missing.Count -eq 0 -and
        $unexpected.Count -eq 0
    )
}
$passed = -not ($checks.Values -contains $false)

$result = [ordered]@{
    schema = "monitor-architecture-validation-v1"
    validatedAt = [DateTimeOffset]::Now.ToString("o")
    passed = $passed
    program = [ordered]@{
        progId = $ProgId
        caption = [string]$app.Caption
        hwnd = [int64]$app.HWND
    }
    document = [ordered]@{
        fullName = [string]$document.FullName
        readOnly = [bool]$document.ReadOnly
        dbmod = Invoke-AcadRetry { [int]$document.GetVariable("DBMOD") }
    }
    nativeGeometry = [ordered]@{
        objectName = "AecDbWall"
        wallCount = $actualSignatures.Count
        layerCounts = $layerCounts
        baseHeightProperty = "BaseHeight"
        baseHeightsMm = $uniqueHeights
        widthProperty = "Width"
        widthsMm = $uniqueWidths
        expectedEndpointCount = $expectedSignatures.Count
        missingEndpointSignatures = $missing
        unexpectedEndpointSignatures = $unexpected
    }
    checks = $checks
}

$outputDirectory = Split-Path -Parent $OutputJson
if (-not (Test-Path -LiteralPath $outputDirectory)) {
    New-Item -ItemType Directory -Path $outputDirectory | Out-Null
}
$result | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $OutputJson -Encoding UTF8
$result | ConvertTo-Json -Depth 8

if (-not $passed) {
    exit 1
}
