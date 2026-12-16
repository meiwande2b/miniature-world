"""Render a camera move and a one-frame correction using the same MWRT scene.

Supply the previous StudioRay.exe to measure both versions. Includes process
startup, scene transfer, DXR, PNG writes and cache I/O, excludes packet authoring.
"""

import argparse
import hashlib
import json
import os
from pathlib import Path
import struct
import subprocess
import tempfile
import time

FULL, DELTA = 0x3352574D, 0x3344574D
CINEMA, CLEAN, FILM = 16, 2, 4


def sequence(packet, count, correction=False, full=False):
    """Use actual changing camera positions. All geometry stays in the shot."""
    header = bytearray(packet[:512])
    magic, version, vertices, indices = struct.unpack_from("<4I", header)
    if (magic, version) != (FULL, 1) or len(packet) != 512 + vertices * 24 + indices * 4:
        raise ValueError("Expected a single, untextured, revision 1 .mwrt packet")
    x = struct.unpack_from("<f", header, 32)[0]
    frames = []
    for i in range(count):
        send = not i or full
        struct.pack_into("<I", header, 0, FULL if send else DELTA)
        offset = (i / (count - 1) - 0.5) * 1.5
        if correction and i == count // 2:
            offset += 0.12
        struct.pack_into("<f", header, 32, x + offset)
        struct.pack_into("<f", header, 240, i + 1)
        frames.extend((bytes(header), packet[512:] if send else bytes(8)))
    return b"".join(frames)


def render(exe, data, out, count, cache=None):
    env = os.environ.copy()
    env.pop("MINI_RAY_CACHE", None)
    if cache:
        env["MINI_RAY_CACHE"] = str(cache.resolve())
    start = time.perf_counter()
    result = subprocess.run([exe, "--stream", out], input=data, capture_output=True, env=env, timeout=900)
    elapsed = time.perf_counter() - start
    logs = result.stderr.decode(errors="replace")
    expected = [f"OK {i}" for i in range(1, count + 1)]
    if result.returncode or result.stdout.decode().splitlines() != expected:
        raise RuntimeError(logs[-1400:])
    images = [hashlib.sha256((out / f"f{i:04}.png").read_bytes()).digest() for i in range(1, count + 1)]
    hits = [int(line.split()[-1]) for line in logs.splitlines() if line.startswith("MW REUSE ")]
    stats = [json.loads(line[7:]) for line in logs.splitlines() if line.startswith("CINEMA ")]
    if stats and [r["frame"] for r in stats if r.get("reused")] != hits:
        raise ValueError("Mismatch between cached PNGs and cinema statistics")
    print(out.name, f"{elapsed:.3f}s", len(hits), "reused", len(set(images)), "distinct", flush=True)
    return elapsed, images, hits


def check(args, folder):
    packet = bytearray(args.packet.read_bytes())
    flags = struct.unpack_from("<I", packet, 28)[0] & 8
    flags |= CINEMA if args.cinema else 0
    flags |= CLEAN | FILM if args.film else 0
    struct.pack_into("<4I", packet, 16, args.width, args.width * 9 // 16, args.spp, flags)
    count = args.count
    original = sequence(packet, count)
    revised = sequence(packet, count, correction=True)
    cache = folder / "cache"
    base, ref, _ = render(args.reference or args.exe, revised, folder / "reference", count)
    cold, candidate, _ = render(args.exe, revised, folder / "fresh", count)
    assert candidate == ref and len(set(ref)) == count
    print(f"fresh {base / cold:.2f}x", flush=True)
    if args.fresh_only:
        return
    fill, first, hits = render(args.exe, original, folder / "populate", count, cache)
    assert not hits and [i for i in range(count) if first[i] != ref[i]] == [count // 2]
    t, images, hits = render(args.exe, revised, folder / "edit", count, cache)
    assert images == ref and hits == [i + 1 for i in range(count) if i != count // 2]
    print(f"one-frame edit {base / t:.2f}x, first cache fill {fill:.3f}s", flush=True)
    (cache / "1.mwf").write_bytes(b"truncated")
    _, images, hits = render(args.exe, revised, folder / "repair", count, cache)
    assert images == ref and hits == list(range(2, count + 1))
    print("PASS byte-identical PNGs, exact invalidation and recovery")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("packet", type=Path)
    parser.add_argument("--exe", type=Path, default=Path(__file__).parent / "bin/StudioRay.exe")
    parser.add_argument("--reference", type=Path)
    parser.add_argument("--count", type=int, default=16)
    parser.add_argument("--width", type=int, default=640)
    parser.add_argument("--spp", type=int, default=4)
    parser.add_argument("--cinema", action="store_true")
    parser.add_argument("--film", action="store_true")
    parser.add_argument("--fresh-only", action="store_true")
    options = parser.parse_args()
    if not 2 <= options.count <= 16000:
        parser.error("--count must be in 2..16000")
    with tempfile.TemporaryDirectory(prefix="mw-stream-") as tmp:
        check(options, Path(tmp))
