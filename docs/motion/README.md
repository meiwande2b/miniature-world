# MotionBricks 人体动作补间

只在本机生成新轨迹时需要本目录。生成好的轨迹可随工程保存，离线编辑、检查和出片不需要模型。生成使用 ONNX Runtime 的 CPU 后端，默认 3 线程。

- 模型来自 [NVlabs/motionbricks 的 SOMA FP32](https://github.com/NVlabs/motionbricks/blob/54fc563aeaaf819a753d72cc9fdc6713989cdd43/motionbricks/assets/onnx/soma/mmm_v6_soma_fp32.onnx)，本机名为 `soma.f32.onnx`。原许可说明见 [MODEL-LICENSE.md](MODEL-LICENSE.md)。本机文件 757864273 字节，SHA-256 为 `856419dc72aeb14e591eebf4dd0ea05734a2506ddb00bcd39dd6dac2ad60f4fb`。每次启动推理前重新核对。
- `env` 是独立的 CPython 3.12 环境。若需迁移，将本目录中的 requirements.txt 复制到 微缩世界/runtime/motion4，在该运行目录用 `uv venv --python 3.12 env` 和 `uv pip install --python env/Scripts/python.exe -r requirements.txt` 建立新环境。当前安装引用原机的 Python 3.12 解释器，不能直接把虚拟环境移动到另一台电脑。
- 运行入口在 [studio4](../../微缩世界/dynamics/studio4/__init__.py)。命令行可指定 `--model` 和 `--python`。输入坐标以米计，X 向前、Y 向左、Z 向上，正转角向左。桌面编辑器按一次“本机生成并应用”才会运行，不自动联网。
