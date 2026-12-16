param([string]$MsvcRoot = $env:VCToolsInstallDir, [string]$OutDir = "$PSScriptRoot/bin")
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot/toolchain.ps1"
$tools = Get-RayToolchain $MsvcRoot
$flags = $tools.Flags
$libs = $tools.Libs
New-Item -ItemType Directory -Force $OutDir | Out-Null
$OutDir = (Resolve-Path -LiteralPath $OutDir).Path

Build-RayShader $tools $OutDir direct Direct
Build-RayShader $tools $OutDir direct DirectLearn LEARNED_RAYS
Build-RayShader $tools $OutDir direct Cinema CINEMA

Push-Location -LiteralPath $OutDir
try {
    @('101 RCDATA "Direct.dxil"', '102 RCDATA "DirectLearn.dxil"', '103 RCDATA "Cinema.dxil"') |
        Set-Content -LiteralPath 'StudioRay.rc' -Encoding ascii
    & $tools.Rc /nologo /fo StudioRay.res StudioRay.rc
    if ($LASTEXITCODE) { throw 'Cannot embed shaders.' }
    & $tools.Cxx @flags /DUNICODE /D_UNICODE "$PSScriptRoot/direct.cpp" /FoStudioRay.obj /FeStudioRay.exe StudioRay.res /link @libs windowscodecs.lib ole32.lib user32.lib comdlg32.lib
    if ($LASTEXITCODE) { throw 'StudioRay compilation failed.' }
} finally {
    Pop-Location
}
