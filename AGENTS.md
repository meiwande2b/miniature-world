首要入口。每次用户要求使用自研引擎、微缩世界、Studio 4、StudioRay，或在本仓库开展动画、镜头、角色、动作、特效、渲染及引擎开发时，先读取本仓库的 [微缩世界技能](.agents/skills/miniature-world/SKILL.md) 全文，再选方案和调用。续做、上下文压缩后及新任务同样执行。只讨论、排查或暂停时，保持用户指定的范围。

以技能文件所在的仓库为准，按需读实际入口。新建人形主角优先从共用底模派生，沿用骨架、动作和独立衣物。保留已有项目和用户资产。仅把自写人物送去光追无法证明复用了角色和动作系统。找不到技能时先核对检出目录和隐藏文件，说明缺失项，不悄悄换一套简易制作流程。

更新引擎时，若本地有 `微缩世界/引擎迭代交接.md`，先读现状，完成后简记改动、实测、待办和验收状态。该本地笔记不随仓库分发。

以下正文由技能文件生成。修改用法时编辑技能源文件，运行 `python .agents/skills/miniature-world/scripts/sync_guide.py --write`，若父工作区也有同名标记，可加 `--outer` 同步。

<!-- miniature-world:begin -->
# 微缩世界制作入口（仅在调用自研引擎时适用）

每次调用前读完本页。用户只要求讨论、查问题、暂停或试一个环节时，只做该范围。尊重用户指定的角色、镜头、工程、画质及工具限制。

## 先找到能用的东西

1. 解析 `miniature-world/SKILL.md` 的真实路径，向上找到同时含 `微缩世界/shoot.py`、`README.md` 的仓库根目录。以下命令从该目录运行。先读 README 的启动段，检查已有环境。新机按它安装依赖。找不到文件先检查检出目录和版本，别照搬别台电脑的路径。
2. 续作先打开原工程，确认人物、动作、机位、音轨和原有修改。保留原件，工作文件另放到该项目的 `work` 子目录。维护引擎时先读本地交接（若存在），按仓库规则回写。
3. 选出这次最容易失败的一拍，例如踏地发力、衣袖碰手、击中后角色和地面同时反应。先用引擎跑通这一拍。找现成实现时，查下面对应的入口和实际示例，先试调用再决定补什么。

```powershell
$py = if (Test-Path .\.venv\Scripts\python.exe) { ".\.venv\Scripts\python.exe" } else { "python" }
$mw = ".\微缩世界\shoot.py"
& $py $mw studio4 act --list
```

## 从人物和动作开始

- **人形主角**。从 `微缩世界/dynamics/human.py` 的 `HumanBase.studio()` 派生。先定身高和四肢比例，再换头发、衣服、鞋、材质和表情。保留独立身体、衣物及其碰撞。换装后用同一套动作检查肩、胯、屈膝和袖口。已有适用的角色包、用户模型应保留或接入现有骨架。
- **换人不重写动作**。参考 `微缩世界/dynamics/studio4/examples/casting.py`。下面的示例会导出三套同源人物，真实项目按需改派生参数。用 `list.json` 对应行的 `model` 写入目标 `units[].model`，保持角色 `id` 和表演轨。将该行的 `file` 作为 `--avatar 文件路径` 传给检查、预览和渲染，多个包重复传参。只加载角色包不会替换演员。
- **动作选路**。普通行走、跑步、交互先查 `dynamics/studio4/studio.js` 的表演预设、`stride.js`、`footwork.js`、`props.js` 和 `wardrobe.js`（均在 `微缩世界` 下）。需要已有动捕时查 `studio4 import-motion --help`。双人过招用 `act`，先看 `--list` 和 `--plan`。不要给所有戏套上双人模板。

```powershell
# 按需执行换装示例，从仓库根目录出发
$pyForCast = (Get-Command $py).Source
Push-Location .\微缩世界
try { & $pyForCast -B -m dynamics.studio4.examples.casting ..\work\cast --detail 1 } finally { Pop-Location }
```

## 新建双人排演的最短路径

单独运行 `act` 的默认示例会用旧角色和带关键帧的机位。下面的助手只调用 `act.direct`、共用底模选角和 `act.report`，生成可编辑工程和接触记录。`--miniature` 选用固定远景素棚检查比例，去掉该参数可保留引擎默认运镜。输出目录须为新目录。已有双人戏用 `act ... --base 原工程 --keep-camera --out 新工程` 保留原机位。

```powershell
$take = ".\work\duet-01"
& $py $mw studio4 act "6秒，甲先手，步法为主，编号12" --plan
& $py .\.agents\skills\miniature-world\scripts\rehearse.py "6秒，甲先手，步法为主，编号12" --out $take --miniature
$shot = "$take\take.mw4.json"
& $py $mw studio4 preview $shot --backend WEBGL --width 960 --frames 1 90 180 --cache "$take\cache" --out "$take\preview"
```

每步确认成功再继续。检查 `contact.json`、实际人物和画面，必要时跑 `studio4 audit $shot --mesh --cloth --out "$take\audit.json"`。预览帧号从 1 开始，其余工程按实际帧数选帧。素棚用于排演，制作时换成完整场景。

## 确保最终画面用到了引擎

- **小人世界**。沿用用户给的比例。没有参考时可从人物全身约占画高 5% 的斜俯远景试起，靠建筑、道具和人群传达尺度。用户要求固定机位时关闭跟拍，检查镜头首中尾的视点、朝向和焦距。多场景可切固定机位。检查布景边缘、遮挡和人物可读性，别靠拉近或重虚化补救。
- **互动和特效**。按需查 `微缩世界/dynamics/` 下的 `foot-props.cjs`、`fracture_surface.py`、`structure.cjs` 和 `terrain.cjs`，先核对接口。把触碰时刻、世界位置和运动方向传给场景、碎片、光和声音。确认碰前、碰上、回弹和残留变化。MV 先听音乐，按乐句编排动作与情绪，再对重音。
- **能力缺口**。保留已经能用的身体、骨架、步态、衣物和渲染路径。缺少特殊服饰、飞行或特效时，只扩展缺的部分，拿同一拍验证。临时几何只用于走位草稿。遇到依赖或接口问题先查真实报错，仍不通时说明影响和可行替代，别悄悄交付简化人物、另写整套动作或降低画质。
- **出片**。要求电影光追时按 README 构建并执行 `StudioRay.exe --probe`，用 `studio4 preview` 的 `--backend DXR --tier cinema` 先验目标帧，再把同一工程、角色包及画质参数交给 `studio4 render`。WebGL 排演单独标明。正式导出遵守项目计时和自审规则，实看成片并核对声音、接缝及动作连续性。
- **交付前核实**。从最终工程和渲染记录反查哪个角色实际可见、模型来自哪个底模或包、动作轨是否驱动这个角色、互动是否入镜、渲染器实际用了哪档。只导入模块、生成过样例或单用 StudioRay 都不足以证明这些。简短说明实用功能、未验证处与替代项，区分助手自测和用户验收。
<!-- miniature-world:end -->
