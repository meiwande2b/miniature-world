param([string]$MsvcRoot = $env:VCToolsInstallDir, [string]$OutDir = "$PSScriptRoot/bin")
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot/toolchain.ps1"
$tools = Get-RayToolchain $MsvcRoot
$flags = $tools.Flags
$libs = $tools.Libs
New-Item -ItemType Directory -Force $OutDir | Out-Null
$OutDir = (Resolve-Path -LiteralPath $OutDir).Path

Build-RayShader $tools $OutDir transport transport
Build-RayShader $tools $OutDir transport transport-adaptive LEARNED_RAYS
Build-RayShader $tools $OutDir studio3 studio3
Build-RayShader $tools $OutDir studio3 studio3-adaptive LEARNED_RAYS
Build-RayShader $tools $OutDir studio3 studio3-still STUDIO_STILL
Build-RayShader $tools $OutDir studio3 studio3-still-adaptive @('STUDIO_STILL','LEARNED_RAYS')
Build-RayShader $tools $OutDir transport coverage -Entry coverageMain
Build-RayShader $tools $OutDir transport game INTERACTIVE_BEAUTY
Build-RayShader $tools $OutDir temporal temporal
Build-RayShader $tools $OutDir viewport viewport

& $tools.Cxx @flags "$PSScriptRoot/render.cpp" "/Fo$OutDir/render.obj" "/Fe$OutDir/render.exe" /link @libs
if ($LASTEXITCODE) { throw 'C++ compilation failed.' }
& $tools.Cxx @flags "$PSScriptRoot/river-play.cpp" "/Fo$OutDir/river-play.obj" "/Fe$OutDir/river-play.exe" /link /SUBSYSTEM:WINDOWS @libs user32.lib gdi32.lib shell32.lib winmm.lib windowscodecs.lib ole32.lib
if ($LASTEXITCODE) { throw 'River viewer compilation failed.' }
