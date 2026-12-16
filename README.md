# 微缩世界 · Miniature World

一个在 Windows 本地运行的三维动画工作室。用可编辑的工程描述角色、动作、道具、相机与声音，在 WebGL2 中排演，再按需要用 StudioRay 做硬件光追。工作室支持微缩世界 4.0 和旧版 3.0 工程。

## 用 Codex 调用引擎

换电脑时带上整个仓库（包括隐藏目录 `.agents`）。用 Codex 把含有本文件和 [AGENTS.md](AGENTS.md) 的目录作为项目打开，开启新会话。[微缩世界技能](.agents/skills/miniature-world/SKILL.md) 随项目提供，正文也随项目指令加载，无须装到用户目录。可直接说“用自研引擎”，也可输入 `$miniature-world`。首次只验证时说“用自研引擎列出可用动作和共用底模，不渲染”。

从仓库外层的工作区发起任务时，外层不会向下发现所有子项目。可在外层的 `AGENTS.md` 加一句“每次使用自研引擎前先读 `引擎目录名/.agents/skills/miniature-world/SKILL.md` 全文”，把目录名换成实际相对路径。

## 从新目录启动

使用 Windows x64、Python 3.11 或更高版本、Node.js 22.12 或更高版本、Chrome 或 Edge。视频编码另外需要 PATH 中的 FFmpeg 和 FFprobe。以下 PowerShell 命令在仓库根目录运行。

```powershell
python -m venv .venv
$py = ".\.venv\Scripts\python.exe"
& $py -m pip install -r requirements.txt
npm.cmd ci --prefix ".\微缩世界" --ignore-scripts --no-audit --no-fund
if (Test-Path -LiteralPath .git) {
    & $py tests/check.py
} else {
    # 源码压缩包没有 Git 索引，先核对启动说明和可用动作。
    & $py .\.agents\skills\miniature-world\scripts\sync_guide.py
    & $py .\微缩世界\shoot.py studio4 act --list
}
```

生成一个可在浏览器打开的离线工作室。第一次构建会准备本地人物资源。用 `--cache` 指定缓存目录可将其留在当前目录内。

```powershell
$mw = ".\微缩世界\shoot.py"
& $py $mw studio4 build --cache ".\work\assets" --out ".\work\studio.html"
Start-Process ".\work\studio.html"
```

新建双人排演时可直接选用共用底模，保存动作检查结果和三张预览图。下例要求一个新目录，`--miniature` 采用固定远景素棚。已有工程请按技能中的保留机位步骤操作。

```powershell
$take = ".\work\duet-01"
& $py .\.agents\skills\miniature-world\scripts\rehearse.py "6秒，甲先手，步法为主，编号12" --out $take --miniature
& $py $mw studio4 preview "$take\take.mw4.json" --backend WEBGL --width 960 --frames 1 90 180 --cache "$take\cache" --out "$take\preview"
```

## StudioRay 光追

需要支持 DXR 1.1 和 Shader Model 6.5 的显卡、MSVC x64 编译工具以及带 DXC 的 Windows SDK。使用 64 位 PowerShell。

```powershell
.\DXR\build-studio.ps1
.\DXR\bin\StudioRay.exe --probe
if (Test-Path -LiteralPath .git) { & $py tests/check.py --dxr --studio }
& $py $mw studio4 preview "$take\take.mw4.json" --backend DXR --tier cinema --denoise native --samples 32 --frames 48 --cache "$take\cache" --out "$take\light"
```

- 需要外部降噪时将 `MINI_OIDN` 指向含 Open Image Denoise 2 动态库的绝对目录。内置滤镜可直接使用。EXR 保持独立输出。
- 普通 DXR 成片和 4.0 合片可跨修订复用画面。每个镜头按帧号保留最近一次 PNG 和校验信息，位于工程旁的 `.ray-reuse`。目录可能接近一份图片序列的体积。停止渲染后可移除。设置 `$env:MINI_RAY_CACHE = "off"` 可关闭，原有断点续跑仍然有效。
- 默认素材和测试可以离线使用。可选的 Blender 适配器读取 `MINI_BLENDER`，浏览器路径可由 `MINI_CHROME` 指定。MotionBricks 补间的外部模型和解释器另配，详见 `studio4 inbetween --help`。旧片模板、工作文件、本机程序及影片不随仓库分发。

## 项目结构

| 路径 | 用途 |
| --- | --- |
| [微缩世界](微缩世界/接入说明.md) | 命令行、镜头编排、角色资产、场景、声音与导出 |
| [工作室 4.0](微缩世界/dynamics/studio4/) | 动作、接触、衣物、轨迹、编排和多镜头合片 |
| [共享工作室](微缩世界/dynamics/studio3/) | 编辑器、网格打包、预览与渲染桥接 |
| [WebGL2](WebGL2/接入说明.md) | 实时画面、相机、光照、姿态与水面 |
| [DXR](DXR/README.md) | 原生渲染、着色器、EXR 和独立校准场景 |
| [测试](tests/) | 仓库检查、编辑器回归和光追缓存验证 |
| [性能记录](docs/performance.md) | 测试条件、局部返修和首次渲染的区别 |
| [渲染计时](渲染计时.py) | 记录导出命令耗时，默认写入仓库上级的工作目录 |

## 素材与依赖

引擎源码和第三方素材各自保留原有权利。这里没有为整套引擎授予新的开源许可。随附资源说明见[人物](微缩世界/assets/human/NOTICE.md)、[动作片段](微缩世界/assets/clips/README.txt)、[动作捕捉](微缩世界/assets/mocap/NOTICE.md)、[双人表演](微缩世界/dynamics/studio4/motions/来源.md)、[拟音](微缩世界/assets/acoustics/NOTICE.md)和[表演音效](微缩世界/dynamics/studio4/audio/来源.md)。表面与环境光资源来自 [Poly Haven](https://polyhaven.com/)。使用 ACCAD 动捕素材制作作品时保留相应署名和加工说明。
