"""Publish indexed GPU frames directly, without evaluating a .blend file."""

from __future__ import annotations
from pathlib import Path
import subprocess, json, os, shutil, wave, struct, errno, uuid
from ..cache import ENGINE, atomic, canonical, digest, sources
from PIL import Image

HERE = Path(__file__).resolve().parent
DXR = ENGINE.parent / "DXR"
EXE = DXR / "bin" / "StudioRay.exe"


def runtime():
    root = os.getenv("MINI_OIDN")
    return Path(root) if root and Path(root).is_absolute() else DXR / "oidn"


def choose_mode(mode):
    home = runtime()
    present = all((home / name).is_file() for name in ("OpenImageDenoise.dll", "OpenImageDenoise_core.dll"))
    if mode == "auto":
        return "film" if present else "native"
    if mode != "native" and not present:
        raise FileNotFoundError("请指定 MINI_OIDN 为 OIDN 2 目录，或选择 --denoise native")
    return mode


def picture_fingerprint(job):
    # Ignore only the project mix controls. All embedded meshes, all browser
    # code and the full timeline remain in the digest. If the verified literal
    # cannot be located exactly once, keep the conservative full-page hash.
    from . import inline

    html = (job / "预演.html").read_bytes()
    try:
        data = json.loads((job / "scene.mw3.json").read_bytes())
        prefix = b";const INITIAL="
        needle = prefix + inline(data).encode("utf8") + b";"
        if html.count(needle) == 1 and isinstance(data, dict):
            data.pop("sound", None)
            html = html.replace(needle, prefix + inline(data).encode("utf8") + b";", 1)
    except (OSError, ValueError):
        pass
    return digest(html)


def key(job, clock, args):
    # Include the self-contained editor (all assets, shaders, trajectories and the
    # project) and the exact binary (all DXIL kernels and model weights).
    kernel = [EXE]
    if args.denoise != "native":
        kernel.extend(runtime().glob("OpenImageDenoise*.dll"))
    return sources(
        {
            "tier": getattr(args, "tier", "standard"),
            "exr": bool(getattr(args, "exr", False)),
            "picture": picture_fingerprint(Path(job)),
            "width": args.width,
            "denoise": args.denoise,
            "spp": args.samples,
            "adaptive": bool(args.adaptive and args.samples >= 12),
            "fps": int(getattr(clock, "fps", 30)),
            "frames": clock.frames,
            "shutter": float(getattr(args, "shutter", 0) or 0),
        },
        kernel,
    )


def valid(path, w):
    try:
        with path.open("rb") as src:
            src.seek(-12, 2)
            if src.read() != bytes.fromhex("0000000049454e44ae426082"):
                return False
        with Image.open(path) as p:
            if p.size != (w, w * 9 // 16) or p.format != "PNG":
                return False
            p.verify()
        return True
    except (OSError, EOFError, IndexError, ValueError, SyntaxError, struct.error):
        return False


def soundtrack(path, n, fps=30):
    length = n * 48000 // int(fps)
    try:
        with wave.open(str(path), "rb") as s:
            return (s.getnchannels(), s.getframerate(), s.getnframes(), s.getsampwidth()) == (
                2,
                48000,
                length,
                2,
            ) and len(s.readframes(length)) == length * 4
    except (ValueError, EOFError, OSError, wave.Error):
        return False


def exr_path(folder, args, preview=False):
    if not getattr(args, "exr", False):
        return None
    if preview:
        return folder
    # Leave the linear masters next to the deliverable, outside temporary
    # frame caches. Settings get their own immutable namespace across resumes.
    return args.out.parent / (args.out.stem + " · EXR") / folder.name[:16]


def valid_exr(path, w, frame):
    """Check the exact StudioRay RGBZ scanline layout, including the last row."""
    try:
        with path.open("rb") as f:
            head = f.read(4096)
            if struct.unpack_from("<II", head) != (20000630, 2):
                return False
            p = 8
            attrs = {}
            while head[p]:
                end = head.index(0, p)
                name = head[p:end]
                p = head.index(0, end + 1) + 1
                n = struct.unpack_from("<I", head, p)[0]
                p += 4
                if n > 2048:
                    return False
                attrs[name] = head[p : p + n]
                p += n
            h = w * 9 // 16
            p += 1
            if attrs[b"compression"] != b"\0" or attrs[b"channels"][::18] != b"BGRZ\0":
                return False
            if struct.unpack("<4i", attrs[b"dataWindow"]) != (0, 0, w - 1, h - 1):
                return False
            if struct.unpack("<i", attrs[b"mwFrame"])[0] != frame:
                return False
            length = 16 * w + 8
            if path.stat().st_size != p + h * (8 + length):
                return False
            f.seek(p)
            offsets = struct.unpack(f"<{h}Q", f.read(h * 8))
            if any(x != p + h * 8 + i * length for i, x in enumerate(offsets)):
                return False
            f.seek(offsets[-1])
            return struct.unpack("<ii", f.read(8)) == (h - 1, w * 16)
    except (OSError, ValueError, IndexError, struct.error, KeyError):
        return False


def available(folder, w, requested, exr=None):
    # The desktop allocates a new destination on each click. Until a whole
    # movie succeeds, pending linear frames must follow its cache key instead.
    pending = folder / "linear"

    def ready(f):
        name = f"f{f:04d}.exr"
        return (
            exr is None
            or valid_exr(exr / name, w, f)
            or (exr != folder and valid_exr(pending / name, w, f))
        )

    return [f for f in requested if valid(folder / f"f{f:04d}.png", w) and ready(f)]


def commit_linear(folder, destination, w, frames):
    # One scanline file at a time. Local renames don't require a second
    # movie's worth of disk space. Never touch unrelated files in the folder.
    destination.mkdir(parents=True, exist_ok=True)
    for f in frames:
        name = f"f{f:04d}.exr"
        src = folder / "linear" / name
        out = destination / name
        if not valid_exr(src, w, f):
            if not valid_exr(out, w, f):
                raise ValueError("EXR 未完整写入，第 " + str(f) + " 帧")
            continue
        try:
            os.replace(src, out)
        except OSError as exc:
            if exc.errno != errno.EXDEV and getattr(exc, "winerror", None) != 17:
                raise
            stage = out.with_name("." + out.name + "." + uuid.uuid4().hex + ".partial")
            try:
                shutil.copyfile(src, stage)
                if not valid_exr(stage, w, f):
                    raise ValueError("跨盘复制的 EXR 校验失败")
                os.replace(stage, out)
            finally:
                stage.unlink(missing_ok=True)
            src.unlink()


def plan(job, clock, args):
    assert job.is_dir()
    if not EXE.is_file():
        raise FileNotFoundError("找不到 StudioRay.exe，请编译 DXR/build-studio.ps1")
    directory = job / "frames" / key(job, clock, args)
    requested = range(1, clock.frames + 1)
    done = set(available(directory, args.width, requested, exr_path(directory, args)))
    return directory, [f for f in requested if f not in done]


def render(job, args, clock, drive, *, preview=False):
    if not EXE.is_file():
        raise FileNotFoundError("找不到 StudioRay.exe，请编译 DXR/build-studio.ps1")
    if preview:
        folder = job
        needed = list(dict.fromkeys(args.frames or [1]))
        requested = needed
    else:
        folder, needed = plan(job, clock, args)
        requested = range(1, clock.frames + 1)
    exr = exr_path(folder, args, preview)
    receive = folder / "linear" if exr and not preview else exr
    audio = not args.mute and not preview
    mix = folder / "mix.wav"
    folder.mkdir(exist_ok=True, parents=True)
    if not preview:
        from .resume import mode

        mode(job, clock.frames - len(needed), len(needed))
        print("DXR 复用", clock.frames - len(needed), "帧，需渲染", len(needed), "帧", flush=True)
    sound_stamp = folder / ".sound-identity"
    identity = digest((job / "预演.html").read_bytes()) if audio else None

    def voice_id():
        return sources(identity, [mix, folder / "mix.cues.json"]).encode("ascii")

    reuse = False
    if audio and not needed and soundtrack(mix, clock.frames, getattr(clock, "fps", 30)):
        try:
            reuse = sound_stamp.read_bytes() == voice_id()
        except OSError:
            pass
    if needed or audio and not reuse:
        # A shot's project directory changes after an edit. Keep the last
        # verified PNG per frame in a stable sibling scoped to its output.
        index = None
        if not preview and not exr:
            index = (job if args.work else job.parent) / ".ray-reuse" / args.out.stem
        snap = drive(
            job,
            "direct",
            args,
            options=dict(
                frames=needed,
                denoise=args.denoise,
                adaptive=args.adaptive,
                packets=args.packets,
                destination=folder,
                reuseDirectory=index,
                sound=audio,
                tier=getattr(args, "tier", "standard"),
                exr=bool(exr),
                exrDirectory=receive,
            ),
        )
        if snap["frames"] != clock.frames or snap["fps"] != int(getattr(clock, "fps", 30)):
            raise ValueError("本地与浏览器时间轴长度不一致")
        if snap.get("direct"):
            atomic(folder / "direct.json", canonical(snap["direct"]))
    if len(available(folder, args.width, needed, exr)) != len(needed) or any(
        not (folder / f"f{i:04d}.png").exists() for i in requested
    ):
        raise ValueError("有光追帧或 EXR 缺失、损坏，可用同一条命令续跑")
    if audio and not soundtrack(mix, clock.frames, getattr(clock, "fps", 30)):
        raise ValueError("光追声音缓存不完整")
    if exr and not preview:
        commit_linear(folder, exr, args.width, requested)
    if audio:
        if not reuse:
            atomic(sound_stamp, voice_id())
        for k in ["mix.wav", "mix.cues.json"]:
            if (folder / k).is_file():
                atomic(job / k, (folder / k).read_bytes())
    return folder


def mux(folder, dest, clock, args):
    fps = int(getattr(clock, "fps", 30))
    cmd = [
        "ffmpeg",
        "-nostdin",
        "-v",
        "error",
        "-y",
        "-framerate",
        str(fps),
        "-start_number",
        "1",
        "-i",
        str(folder / "f%04d.png"),
    ]
    if not args.mute:
        cmd += ["-i", str(folder / "mix.wav"), "-c:a", "aac", "-b:a", "256k", "-ar", "48000", "-ac", "2"]
    cmd += [
        "-c:v",
        "libx264",
        "-threads",
        "6",
        "-crf",
        "15",
        "-preset",
        "medium",
        "-vf",
        "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p",
        "-colorspace",
        "bt709",
        "-color_primaries",
        "bt709",
        "-color_trc",
        "bt709",
        "-movflags",
        "+faststart",
        "-t",
        format(clock.frames / fps, ".9f"),
        str(dest),
    ]
    subprocess.run(cmd, check=True, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
