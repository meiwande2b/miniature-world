"""Assemble short studio projects without decoding or re-encoding intermediate movies."""

from __future__ import annotations
import argparse, json, math, os, shutil, subprocess, sys, tempfile, uuid, wave
from pathlib import Path
from types import SimpleNamespace
import numpy as np
from ..cache import ENGINE, atomic, canonical, digest, sources
from ..studio3 import publish as pub, ray_export as ray, resume
from ..movie import verify

RATE = 48000


def samples(path):
    with wave.open(str(path), "rb") as w:
        if (w.getframerate(), w.getnchannels(), w.getsampwidth()) != (RATE, 2, 2):
            raise ValueError("音轨需为 48 kHz 立体声 16 位 PCM WAV")
        frames = w.getnframes()
        data = np.frombuffer(w.readframes(frames), "<i2")
        if data.size != frames * 2:
            raise ValueError(f"音轨不完整 {path}")
        return data.reshape(-1, 2).astype(np.float32) / 32768


def write_wave(path, a):
    with wave.open(str(path), "wb") as f:
        f.setparams((2, 2, RATE, 0, "NONE", "PCM"))
        f.writeframes(np.clip(np.rint(a * 32768), -32768, 32767).astype("<i2").tobytes())


def fade(data, n):
    n = min(n, len(data) // 2)
    if n:
        curve = np.sin(np.linspace(0, np.pi * 0.5, n))[:, None] ** 2
        data[:n] *= curve
        data[-n:] *= curve[::-1]


def level(x):
    if isinstance(x, bool) or not isinstance(x, (float, int)) or not -96 <= x <= 18:
        raise ValueError("增益超出范围")
    return 10.0 ** (x / 20.0)


def limit(mix, ceiling=0.838):
    """Linked stereo gain. A short forward envelope catches impulsive peaks
    before the attack, and a longer release avoids clipping the clap tail."""
    block = 96
    amplitudes = np.max(np.abs(mix), axis=1)
    peaks = np.maximum.reduceat(amplitudes, np.arange(0, len(mix), block))
    gain = np.minimum(1.0, ceiling / np.maximum(peaks, 1.0e-6))
    if gain.min() >= 1.0:
        return mix
    for i in range(len(gain) - 2, -1, -1):
        gain[i] = min(gain[i], gain[i + 1] + 0.181)
    for i in range(1, len(gain)):
        gain[i] = min(gain[i], gain[i - 1] + 0.032)
    edges = np.minimum(np.r_[gain[0], gain], np.r_[gain, gain[-1]])
    g = np.interp(np.arange(len(mix)), np.arange(len(edges)) * block, edges)
    return mix * g[:, None]


def compose(shots, meta, stage):
    fps = meta["fps"]
    hop = RATE // fps
    if not shots:
        raise ValueError("缺少镜头")
    size = sum(s.stop - s.first for s in shots)
    mix = np.zeros((size * hop, 2), dtype=np.float32)
    cues = []
    at = 0
    for i, s in enumerate(shots):
        start = s.first * hop
        stop = s.stop * hop
        chunk = samples(s.frames / "mix.wav")[start:stop].copy()
        if len(chunk) != stop - start:
            raise ValueError(f"第 {i + 1} 段音轨长度无效")
        # Do not shift a contact by overlapping the shots. Smooth only
        # the cut edges, and keep a continuous track for music/room tone.
        fade(chunk, min(384, len(chunk) // 2))
        chunk *= level(s.gain)
        mix[at : at + len(chunk)] = chunk
        for x in pub.load(s.frames / "mix.cues.json"):
            if start <= x["start"] < stop:
                offset = x["start"] - start + at
                cues.append(
                    {
                        **x,
                        "start": offset,
                        "at": offset / RATE,
                        "gain": x["gain"] * level(s.gain),
                        "shot": i,
                    }
                )
        at += len(chunk)
    if "music" in meta:
        bed = samples(stage / meta["music"])
        if len(bed) < len(mix):
            raise ValueError("底乐不足以覆盖全片")
        bed = bed[: len(mix)].copy()
        fade(bed, min(1600, len(mix) // 2))
        mix += bed * level(meta.get("musicDb", 0))
    mix *= level(meta.get("gainDb", 0))
    return limit(mix), cues


def identity(shot):
    src = shot.work / "预演.html"
    return sources({"fps": shot.options.fps}, [src])


def valid_mix(s):
    try:
        if not ray.soundtrack(s.frames / "mix.wav", s.clock.frames, s.options.fps):
            return False
        return (s.frames / "sound4.hash").read_text("ascii") == sources(
            s.audio_id, [s.frames / "mix.wav", s.frames / "mix.cues.json"]
        )
    except OSError:
        return False


def resolve_shots(args, meta, work):
    stage = args.file.parent
    paths = meta.get("shots")
    if not isinstance(paths, list) or not 1 <= len(paths) <= 64:
        raise ValueError("镜头数应在 1–64 之间")
    cache = args.cache or ENGINE.parents[1] / "work" / "微缩世界缓存" / "3"
    result = []
    for i, x in enumerate(paths):
        o = SimpleNamespace(**vars(args))
        o.file = (stage / x["file"]).resolve(strict=True)
        o.shutter = x.get("shutter", o.shutter)
        o.frames = []
        o.exr = False
        o.packets = False
        o.mute = False
        data, clock = pub.checked(o)
        first = x.get("in", 0)
        stop = x.get("out", clock.frames)
        if type(first) != int or type(stop) != int or not 0 <= first < stop <= clock.frames:
            raise ValueError(f"镜头 {i + 1} 请设置 [入,出) 在 0 到 {clock.frames} 之间")
        name = digest(canonical({k: v for k, v in data.items() if k != "sound"}))[:16]
        job = work / (f"shot{i + 1:02d}-" + name)
        pub.prepare(job, o, data, cache)
        if o.backend == "DXR":
            fingerprint = ray.key(job, clock, o)
        else:
            fingerprint = digest(
                canonical(
                    dict(
                        backend=o.backend,
                        page=ray.picture_fingerprint(job),
                        width=o.width,
                        fps=o.fps,
                        shutter=o.shutter,
                        samples=o.samples,
                    )
                )
            )
        folder = job / "frames" / fingerprint
        folder.mkdir(exist_ok=True, parents=True)
        full = list(range(first + 1, stop + 1))
        existing = set(ray.available(folder, o.width, full)) if not args.sound_only else set()
        seq = SimpleNamespace(
            options=o,
            clock=clock,
            first=first,
            stop=stop,
            frames=folder,
            work=job,
            reuse=work / ".ray-reuse" / f"shot{i + 1:02d}",
            gain=x.get("gainDb", 0.0),
            requested=full,
            needed=[j for j in full if j not in existing],
            file=x["file"],
        )
        seq.audio_id = identity(seq)
        result.append(seq)
    return result


def drive(s, batch, sound):
    o = s.options
    opts = dict(
        destination=s.frames,
        reuseDirectory=s.reuse,
        frames=batch,
        sound=sound,
        tier=o.tier,
        adaptive=o.adaptive,
        denoise=o.denoise,
        packets=False,
        exr=False,
        restMs=o.rest_ms,
        targetC=o.pace,
    )
    snap = pub.drive(s.work, "direct" if o.backend == "DXR" else "reel4", o, options=opts)
    if snap["frames"] != s.clock.frames or snap["fps"] != o.fps:
        raise ValueError("渲染器帧率或长度不匹配")
    if len(ray.available(s.frames, o.width, batch)) != len(batch):
        raise ValueError("批次中有缺帧或 PNG 校验失败，可重跑续算")
    if sound:
        if not ray.soundtrack(s.frames / "mix.wav", s.clock.frames, o.fps):
            raise ValueError("音频帧数无效")
        atomic(
            s.frames / "sound4.hash",
            sources(s.audio_id, [s.frames / "mix.wav", s.frames / "mix.cues.json"]).encode("ascii"),
        )
    return snap.get("direct", {})


def render(a, meta):
    root = a.work.resolve()
    root.mkdir(parents=True, exist_ok=True)
    shots = resolve_shots(a, meta, root)
    total = sum(len(s.requested) for s in shots)
    missing = sum(len(s.needed) for s in shots)
    if not a.sound_only:
        resume.mode(root, total - missing, missing)
    order = []
    batches = []
    at = 0
    for i, s in enumerate(shots):
        step = a.batch or max(1, len(s.needed))
        order.append(
            dict(
                file=s.file,
                start=at,
                sourceIn=s.first,
                sourceOut=s.stop,
                frames=s.stop - s.first,
                cache=s.frames,
                shutter=s.options.shutter,
            )
        )
        at += s.stop - s.first
        use_audio = not valid_mix(s)
        print(
            "镜头",
            i + 1,
            "/",
            len(shots),
            s.file,
            "声音待混" if use_audio else "声音已缓存",
            "帧数",
            len(s.requested),
            "需算",
            0 if a.sound_only else len(s.needed),
            flush=True,
        )
        if not a.sound_only:
            for j in range(0, len(s.needed), step):
                part = s.needed[j : j + step]
                snap = drive(s, part, use_audio)
                use_audio = False
                batches.append(
                    {"shot": i, "first": part[0], "last": part[-1], "count": len(part), "render": snap}
                )
                atomic(
                    root / "progress.json", canonical(dict(timeline=order, batches=batches, total=total))
                )
        if use_audio:
            drive(s, [], True)
    mix, cues = compose(shots, meta, a.file.parent)
    write_wave(root / "mix.wav", mix)
    atomic(root / "mix.cues.json", canonical(cues))
    record = dict(
        width=a.width,
        fps=a.fps,
        frames=total,
        shots=order,
        batches=batches,
        backend=a.backend,
        samples=a.samples,
        tier=a.tier,
        cues=len(cues),
        reuse=total - missing,
    )
    atomic(root / "reel.json", canonical(record))
    a.out.parent.mkdir(exist_ok=True, parents=True)
    if a.sound_only:
        if a.out.resolve() != (root / "mix.wav").resolve():
            atomic(a.out, (root / "mix.wav").read_bytes())
        print("PCM", len(mix), "采样帧，", len(cues), "个音效分层")
        return
    tmp = a.out.with_name("." + a.out.stem + "-" + uuid.uuid4().hex + ".pending.mp4")
    try:
        # All frames are immutable. Joining them does not duplicate the
        # cache on a shared volume or introduce new video compression.
        with tempfile.TemporaryDirectory(prefix="cut-", dir=root) as joined:
            dest = Path(joined)

            def link(p, q):
                try:
                    q.hardlink_to(p)
                except OSError:
                    shutil.copyfile(p, q)

            j = 0
            for s in shots:
                for f in s.requested:
                    j += 1
                    link(s.frames / f"f{f:04d}.png", dest / f"f{j:04d}.png")
            link(root / "mix.wav", dest / "mix.wav")
            ray.mux(dest, tmp, SimpleNamespace(frames=total, fps=a.fps), a)
        stream = verify(tmp, {"fps": a.fps, "frames": total}, True, a.width)
        atomic(root / "render.json", canonical({**record, **stream}))
        tmp.replace(a.out)
    finally:
        tmp.unlink(missing_ok=True)
    print("MP4", a.out, total, "frames")


def run(argv):
    ap = argparse.ArgumentParser(
        prog="shoot.py studio4 reel", description="按成片帧号的半开区间组合工作室工程"
    )
    ap.add_argument("file", type=Path)
    ap.add_argument("--out", type=Path, required=True)
    ap.add_argument("--work", type=Path)
    ap.add_argument("--cache", type=Path)
    ap.add_argument("--width", type=int, default=1920)
    ap.add_argument("--samples", type=int)
    ap.add_argument("--backend", choices=("WEBGL", "DXR"), default="DXR")
    ap.add_argument("--tier", choices=("standard", "cinema"), default="cinema")
    ap.add_argument("--adaptive", action="store_true")
    ap.add_argument("--denoise", choices=("auto", "native", "oidn", "film"), default="auto")
    ap.add_argument("--shutter", type=float, default=0.22)
    ap.add_argument("--batch", type=int, default=120, help="每次启动渲染器连续处理的帧数。0 为完整镜头")
    ap.add_argument("--rest-ms", type=int, default=0, help="向光追加发下一帧前的等待毫秒数")
    ap.add_argument(
        "--pace",
        type=int,
        default=0,
        help="可选的 GPU 目标温度。DXR 仅在超出后给帧间增加间隔，不修改显卡设置",
    )
    ap.add_argument("--sound-only", action="store_true", help="仅检查时间轴与拟音，导出一条 WAV")
    ap.add_argument("--avatar", type=Path, action="append", default=[])
    ap.add_argument("--logged", action="store_true", help=argparse.SUPPRESS)
    ap.set_defaults(mute=False, exr=False, task="reel")
    a = ap.parse_args(argv)
    a.file = a.file.resolve(strict=True)
    meta = pub.load(a.file)
    if not isinstance(meta, dict) or meta.get("version") != 4 or meta.get("format") != "MiniatureReel":
        ap.error("需要 MiniatureReel 4 时间线")
    if meta.get("fps") not in (24, 30, 48, 60):
        ap.error("时间线帧率应为 24、30、48 或 60")
    a.fps = meta["fps"]
    suffix = ".wav" if a.sound_only else ".mp4"
    a.out = a.out.resolve()
    if a.out.suffix.lower() != suffix:
        ap.error("输出文件需要扩展名 " + suffix)
    if "music" in meta and a.out == (a.file.parent / meta["music"]).resolve():
        ap.error("输出路径和输入音轨相同")
    if a.pace and not 55 <= a.pace <= 85:
        ap.error("目标温度范围 55–85，0 为关")
    if a.batch < 0 or not 0 <= a.rest_ms <= 5000:
        ap.error("批次或等待时间无效")
    if a.backend == "DXR":
        a.denoise = ray.choose_mode(a.denoise)
    if a.samples is None:
        a.samples = 64 if a.backend == "DXR" else 5
    if not 1 <= a.samples <= (4096 if a.backend == "DXR" else 16):
        ap.error("采样数超出范围")
    if a.work is None:
        a.work = a.out.parent / ".studio4" / (a.file.stem + "-" + digest(str(a.file).encode("utf8"))[:12])
    # Formal movies use the same project timer as single-shot rendering.
    if not a.logged and not a.sound_only:
        return pub.timed(a, a.work.resolve(), meta, SimpleNamespace(fps=a.fps), ["reel", *argv])
    render(a, meta)
