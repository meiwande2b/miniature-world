# 自研引擎的硬件光追后端

## 微缩世界 3.0 · StudioRay

[工作室与命令行](../微缩世界/接入说明.md) 直接输出 `.mwrt` 和成片。当前入口为 `direct.cpp`，构建请运行 `.\自研引擎\DXR\build-studio.ps1`，用 `.\自研引擎\DXR\bin\StudioRay.exe --probe` 检查设备。程序内嵌标准固定、标准自适应与电影级三套着色器。将光追帧拖入程序即可按文件中的设置渲染。旧工具使用单独的构建脚本。

- `--film` 使用 [Open Image Denoise](https://www.openimagedenoise.org/documentation.html) 的线性 HDR、反照率和法线输入，以及辅助通道预滤。`--oidn` 不做辅助预滤，`--native` 使用引擎内置滤镜。库位于 `DXR/oidn`，也可用绝对目录 `MINI_OIDN` 指定。自研光追不启动 Blender。
- 本机的 OIDN 2.3.3 CUDA 路径可以直接使用 DXR 显存。`MINI_OIDN_HOST=1` 可回退到内存中转。`MINI_FULL_PACKETS=1` 可关闭连续帧网格差分。只在写完一整张图后计入进度。
- `.mwrt` 可包含一个、三个或五个子帧。多时刻先按工程的慢放时钟计算真实三维场景，再合并线性光并统一降噪。角色纹理随文件保存，片段中复用。轻量旧版帧仍可读取。水冠和软土由工作室物理求解，Cycles 的水膜材质和形状另行生成。

### 光追档位

- 标准档默认最多五段路径，保留原有固定采样和小模型。电影档默认最多十二段，使用打乱的 [Sobol 序列](https://www.pbr-book.org/4ed/Sampling_and_Reconstruction/Sobol_Samplers)、[GGX 微表面模型](https://www.pbr-book.org/4ed/Reflection_Models/Roughness_Using_Microfacet_Theory) 与 [多重重要性采样](https://www.pbr-book.org/4ed/Light_Transport_I_Surface_Reflection/A_Better_Path_Tracer)。每次反弹都会重新检查光源和遮挡，发光三角面按面积与发光强度选择。路径可提前终止。
- 电影档会把不透明的三角面前缀交给 [DXR 的不透明几何标志](https://learn.microsoft.com/en-us/windows/win32/api/d3d12/ne-d3d12-d3d12_raytracing_geometry_flags) 处理。可透光部分仍计算逐层透射。取样发光面时用分段索引缩小查找范围，保持每次取样的权重不变。
- 在 `StudioRay.exe` 的输入和 PNG 路径后加 `--cinema --film --uniform --spp 192` 可复算早期帧。加 `--standard` 回到原档位。`--film` 只控制降噪。电影档用 `--adaptive` 时按亮度方差和材质分配采样，默认固定。`--depth 1` 只保留首段，`--no-caustics` 关闭水下聚光，`--raw` 关闭降噪。
- 电影档在主视线计算[单次体积散射](https://www.pbr-book.org/4ed/Light_Transport_II_Volume_Rendering/Volume_Scattering_Integrators)，用邻域表面探针近似皮肤扩散。每个快门时刻从水面向接收面追踪折射光，用俯视网格累计通量。水池适用，叠层水体和垂直壁上的焦散仍有局限。高能离群值有软限幅。
- `--exr` 可同时保存未压缩的 [OpenEXR](https://openexr.com/en/latest/OpenEXRFileLayout.html)。RGB 使用 Rec.709 原色和线性光，包含已选的降噪，不含显示曝光、暗角、辉光和色调映射。Z 是快门中心的针孔相机轴向深度，单位米，天空记为 1500。四通道均为 32 位浮点数。1080p 每帧约 33 MB。
- `cinema.json` 按帧记录实际发出的查询次数。`paths` 为相机路径数，`segments` 包含首段和反弹段。`totalRays` 只累加路径段、遮挡查询、皮肤探针、聚光追踪、喷雾与可选深度探针。`secondaryShadow` 和 `volumeShadow` 已计入 `shadow`。`direct.json` 汇总本次执行，续跑时仅统计此次实际计算的帧。

用 `python .\自研引擎\DXR\cinema_check.py` 可运行小尺寸光学检查。它在临时目录构造单灯暗室、水池和静水面，验证反弹、遮光、聚光、RGBZ 与计数。可用 `--out` 指定一个新目录，保留可复算的测试帧。

## 旧版场景工具

这个目录把现有 WebGL 建模器导出的三角网格送入 Direct3D 12。离线出片和原生试玩共用场景、角色姿态、水面和加速结构。本机已在 GeForce RTX 2080 Ti 上运行。需要 Windows、DXR 1.1 和 Shader Model 6.5。

## 编译和看第一帧

在项目根目录运行 PowerShell。已安装 Visual Studio C++ Build Tools 和带 DXC 的 Windows SDK 时可直接编译，也可通过 `-MsvcRoot` 指定 VC 工具版本目录。

```powershell
& './自研引擎/DXR/build.ps1'
$bin = './自研引擎/DXR/bin'
$set = './outputs/邮务自行车 · 自研引擎/光追试片/工程'
& "$bin/render.exe" --probe
& "$bin/render.exe" "$set/river.bin" "$bin/transport.dxil" './work/river-frame' river 1920 1080 240 115 1 48 8 2 .24 1.12 24 6
```

帧号从零开始。上例生成第 115 帧的 PPM。机位 4 播放前 13 秒导演镜头，5 经过水线，6 保留主体及完整倒影。以 river-evening 模式、机位 7、48 fps 和帧号 624–767 生成三秒暮色尾镜。把 `river` 改为 `river-calm`，可在同一时间和机位检查关闭车轮排水后的结果。背景、风浪和物体位置都参与这组对照。

## 光与水

- 离线模式逐像素发射光线，金属和粗糙表面使用 GGX。面积灯、太阳及天空参与直接照明；漫反射和镜面反弹通过同一场景继续追踪。
- 水面使用 120 Hz 线性浅水方程，车轮按车速平方施加动压，扰动和泡沫随浅滩水流向下游传播，石子撞击施加局部速度脉冲。水滴按重力和阻力运动，回落时再扰动水面。求解区外延续风浪。
- 反射和折射分别采用菲涅耳能量分配及斯涅尔定律，水下能见度随传播距离按颜色衰减。透过水面的太阳光子落在河床或卵石上，给出浅水焦散。潜水机位另算一次体散射。求解器适合浅滩和轮迹，卷浪及瀑布需要另外的流体表示。
- 暮色模式支持纸灯和车灯等有限尺寸发光体，按光源所占立体角采样，使用同一场景查询遮挡。反射光线能击中实际灯笼。
- 试玩的流畅档用实际光线分别查询水的反射和折射，辅以九项球谐天光、局部遮蔽和时域重投影。精细档改为逐路径采样。定格时应用相机位置核对，累积至每像素 1024 个样本，移动镜头时重新累积。

试玩默认从 1080p 开始。轮廓和高反差像素使用八个子像素位置，轮辐按轮轴转角重投影。窗口尺寸变化时，引擎按显示像素重新采样。

可玩程序、成片和 4K 画面在 翠羽邮路场景目录。

## 场景里的局部光源

示例的九个光源定义在场景工程的「归航灯.csv」。改半径、线性 RGB 辐射亮度、父网格分组或渐亮时间，再运行「漓江浅滩.py」即可更新游戏与出片。

场景二进制网格后可追加 LGT1、一个小端 32 位光源数量，以及每光源 64 字节的记录。顺序是局部 XYZ、半径、RGB、父分组索引、渐亮起止秒与起止增益、纸面纹理强度和三个保留浮点。父索引为无符号整数，其余均为 32 位浮点；父索引 0xFFFFFFFF 代表世界空间。已有无光源表的场景仍可读取。球面灯罩可通过材质种类 13 和光源索引关联到同一发光体。

## 离线小模型采样 · 试用

同一条 `render.exe` 命令将第二个文件替换为 `transport-adaptive.dxil`，批大小选 `4`，采样上限至少 12，建议 32。默认 `transport.dxil` 和实时路径保留均匀采样。模型对 8×8 像素块的前 4 条路径、明暗变化、表面与深度做误差估计，按 4 个样本一档分配余量。边界残块保持全采样。适合高开销反射镜头的预演。短镜头启动开销可能盖过收益，细线闪烁和高光要与固定采样核对。

原型静帧和采样标定使用独立的 `studio3.hlsl` 和 `studio3-adaptive.dxil`，坐标为米、Z 朝上，首个遮罩几何块用于摄影机和光照元数据。`adaptive/calibration.py` 只按种子生成光学测试装置，训练与测试分开。复现时把 `bin/studio3.dxil` 复制到空工作目录并命名为 `uniform.dxil`，编译 `studio3.hlsl` 的 `main`，目标 `cs_6_5`，参数 `-D LEARNED_RAYS=1 -D TILE_FEATURES=1`，保存为 `features.dxil`。执行 `python adaptive/fit.py 工作目录` 从新生成的 12 与 96 采样图得到候选 `weights.hlsl`。独立测试通过后才替换权重。

