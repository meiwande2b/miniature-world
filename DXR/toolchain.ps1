# Shared x64 tools for StudioRay and the interactive DXR viewer.
function Get-RayToolchain {
    param([string]$MsvcRoot)
    if (!$MsvcRoot) {
        $finder = Join-Path ([Environment]::GetFolderPath('ProgramFilesX86')) 'Microsoft Visual Studio/Installer/vswhere.exe'
        if (!(Test-Path -LiteralPath $finder)) { throw 'Install MSVC x64 tools or specify -MsvcRoot.' }
        $vs = & $finder -latest -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
        if (!$vs) { throw 'No MSVC x64 toolchain detected.' }
        $MsvcRoot = (Get-ChildItem "$vs/VC/Tools/MSVC" -Directory |
            Sort-Object { [version]$_.Name } -Descending | Select-Object -First 1).FullName
    }
    $sdk = (Get-ItemProperty 'HKLM:/SOFTWARE/Microsoft/Windows Kits/Installed Roots').KitsRoot10
    $ver = (Get-ChildItem "$sdk/Include" -Directory |
        Where-Object { Test-Path "$sdk/bin/$($_.Name)/x64/dxc.exe" } |
        Sort-Object { [version]$_.Name } -Descending | Select-Object -First 1).Name
    if (!$ver) { throw 'The Windows SDK with dxc.exe is required.' }
    $headers = @("$MsvcRoot/include", "$sdk/Include/$ver/um", "$sdk/Include/$ver/ucrt",
                 "$sdk/Include/$ver/shared", "$sdk/Include/$ver/winrt")
    [pscustomobject]@{
        Cxx = "$MsvcRoot/bin/Hostx64/x64/cl.exe"
        Dxc = "$sdk/bin/$ver/x64/dxc.exe"
        Rc = "$sdk/bin/$ver/x64/rc.exe"
        Flags = @('/nologo','/std:c++17','/utf-8','/EHsc','/O2','/MT','/DNOMINMAX') +
                 @($headers | ForEach-Object { "/I$_" })
        Libs = @("/LIBPATH:$MsvcRoot/lib/x64", "/LIBPATH:$sdk/Lib/$ver/um/x64",
                 "/LIBPATH:$sdk/Lib/$ver/ucrt/x64", 'd3d12.lib', 'dxgi.lib', 'dxguid.lib')
    }
}

function Build-RayShader {
    param($Toolchain, [string]$OutDir, [string]$Source, [string]$Name,
          [string[]]$Defines = @(), [string]$Entry = 'main')
    $options = @($Defines | ForEach-Object { "-D$_=1" })
    & $Toolchain.Dxc -T cs_6_5 -E $Entry -O3 @options -Fo "$OutDir/$Name.dxil" "$PSScriptRoot/$Source.hlsl"
    if ($LASTEXITCODE) { throw "Shader compilation failed for $Name." }
}
