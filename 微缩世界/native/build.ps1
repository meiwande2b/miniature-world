param([string]$ToolsRoot = $env:VCToolsInstallDir,[string]$Scratch = "$PSScriptRoot/build")
$ErrorActionPreference = 'Stop'
if (!$ToolsRoot) {
    $vswhere=Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio/Installer/vswhere.exe'
    $install = & $vswhere -latest -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
    if (!$install) {throw 'Set -ToolsRoot to a local MSVC version directory.'}
    $ToolsRoot=(Get-ChildItem "$install/VC/Tools/MSVC" -Directory | Sort-Object Name -Descending | Select-Object -First 1).FullName
}
$sdk=(Get-ItemProperty 'HKLM:/SOFTWARE/Microsoft/Windows Kits/Installed Roots').KitsRoot10
$ver=(Get-ChildItem "$sdk/Include" -Directory | Where-Object {Test-Path "$sdk/Lib/$($_.Name)/ucrt/x64/ucrt.lib"} | Sort-Object {[version]$_.Name} -Descending|Select-Object -First 1).Name
$bin="$ToolsRoot/bin/Hostx64/x64"
$incs=@("$ToolsRoot/include","$sdk/Include/$ver/um","$sdk/Include/$ver/ucrt","$sdk/Include/$ver/shared") | ForEach-Object {"/I$_"}
New-Item -Type Directory -Path $Scratch -Force | Out-Null
$dll="$PSScriptRoot/skin64.dll"
& "$bin/cl.exe" /nologo /std:c++17 /utf-8 /O2 /MT /EHsc /LD /fp:precise /DNOMINMAX @incs "$PSScriptRoot/skin.cpp" "/Fo$Scratch/skin.obj" "/Fe$dll" /link /Brepro "/IMPLIB:$Scratch/skin.lib" "/LIBPATH:$ToolsRoot/lib/x64" "/LIBPATH:$sdk/Lib/$ver/um/x64" "/LIBPATH:$sdk/Lib/$ver/ucrt/x64"
if ($LASTEXITCODE) {throw 'Native skinning build failed.'}
$code = (Get-FileHash "$PSScriptRoot/skin.cpp").Hash
$compiled = (Get-FileHash $dll).Hash
Set-Content "$dll.sha256" "$code $compiled" -Encoding ascii
Write-Output $compiled
