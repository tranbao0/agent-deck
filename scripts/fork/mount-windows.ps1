param(
  [switch]$Restore,
  [switch]$Force,
  [switch]$Restart,
  [string]$Resources,
  [string]$Dist,
  [string]$T3Home,
  [string]$RestoreDb
)

$ErrorActionPreference = "Stop"
$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$mountScript = Join-Path $scriptDir "mount-windows.mjs"

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  throw "Node.js is required on PATH. Install Node.js 22+ and retry."
}

$argsList = @($mountScript)
if ($Restore) { $argsList += "--restore" }
if ($Force) { $argsList += "--force" }
if ($Restart) { $argsList += "--restart" }
if ($PSBoundParameters.ContainsKey('Resources')) { $argsList += "--resources=$Resources" }
if ($PSBoundParameters.ContainsKey('Dist')) { $argsList += "--dist=$Dist" }
if ($PSBoundParameters.ContainsKey('T3Home')) { $argsList += "--t3-home=$T3Home" }
if ($PSBoundParameters.ContainsKey('RestoreDb')) { $argsList += "--restore-db=$RestoreDb" }

& node @argsList
if ($LASTEXITCODE -ne 0) {
  exit $LASTEXITCODE
}
