param([string]$MsvcRoot = $env:VCToolsInstallDir, [string]$OutDir = "$PSScriptRoot")
$ErrorActionPreference = 'Stop'
if (!$MsvcRoot) {
    $vswhere = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio/Installer/vswhere.exe'
    $vs = & $vswhere -latest -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
    if (!$vs -or !(Test-Path $vs)) { throw 'Pass -MsvcRoot with the installed VC/Tools/MSVC/version directory.' }
    $MsvcRoot = (Get-ChildItem -Directory "$vs/VC/Tools/MSVC" | Sort-Object Name -Descending | Select-Object -First 1).FullName
}
$sdk = (Get-ItemProperty 'HKLM:/SOFTWARE/Microsoft/Windows Kits/Installed Roots').KitsRoot10
$ver = (Get-ChildItem "$sdk/Include" -Directory | Where-Object { Test-Path "$sdk/bin/$($_.Name)/x64/dxc.exe" } | Sort-Object { [version]$_.Name } -Descending | Select-Object -First 1).Name
$bin = "$MsvcRoot/bin/Hostx64/x64"
New-Item -ItemType Directory -Force $OutDir | Out-Null
& "$sdk/bin/$ver/x64/dxc.exe" -T cs_6_5 -E main -O3 -Fo "$OutDir/light.dxil" "$PSScriptRoot/light.hlsl"
if ($LASTEXITCODE) {throw "Shader compile"}
& "$sdk/bin/$ver/x64/dxc.exe" -T cs_6_5 -E main -O3 -D DISCOVER=1 -Fo "$OutDir/discover.dxil" "$PSScriptRoot/light.hlsl"
if ($LASTEXITCODE) {throw "Cache classifier compile"}
$includes = @("$MsvcRoot/include", "$sdk/Include/$ver/um", "$sdk/Include/$ver/ucrt", "$sdk/Include/$ver/shared", "$sdk/Include/$ver/winrt") | ForEach-Object { "/I$_" }
& "$bin/cl.exe" /nologo /std:c++17 /utf-8 /EHsc /O2 /MT /DNOMINMAX @includes "$PSScriptRoot/film.cpp" "/Fo$OutDir/film.obj" "/Fe$OutDir/film.exe" /link "/LIBPATH:$MsvcRoot/lib/x64" "/LIBPATH:$sdk/Lib/$ver/um/x64" "/LIBPATH:$sdk/Lib/$ver/ucrt/x64" d3d12.lib dxgi.lib dxguid.lib

if ($LASTEXITCODE) {throw "Film compile"}