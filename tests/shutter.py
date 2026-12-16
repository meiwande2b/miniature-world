"""Exercise the cache with real slice transitions, deltas and a resident texture."""
import os
from pathlib import Path
import struct
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "DXR"))
from check_stream import CINEMA, DELTA, FULL, render

EXE = ROOT / "DXR" / "bin" / "StudioRay.exe"


def shot(packet, count=3, change=None):
    data = []
    for frame in (1, 2):
        for part in range(count):
            start = frame == 1 and part == 0
            head = bytearray(packet[:512])
            struct.pack_into("<II", head, 0, FULL if start else DELTA, 3)
            opts = CINEMA | count << 8 | part << 12
            struct.pack_into("<4I", head, 16, 320, 180, 15, opts)
            struct.pack_into("<f", head, 43 * 4, 1)
            struct.pack_into("<f", head, 47 * 4, int(start))
            struct.pack_into("<f", head, 240, frame)
            offset = 0.2 if frame == 2 and change == part else 0
            struct.pack_into("<f", head, 32, 0.1 * (frame + part) + offset)
            data.append(head)
            if start:
                data.extend([packet[512:], struct.pack("<5I", 4, 1, 0, 0, 0x123456)])
            else:
                data.append(bytes(8))
    return b"".join(data)


def check(packet, work):
    cache = work / "reuse"

    def trial(name, stream, cached=True):
        _, images, hits = render(EXE, stream, work / name, 2, cache if cached else None)
        return images, hits

    for n in (3, 5):
        raw = shot(packet, n)
        baseline, hits = trial(f"first-{n}", raw)
        assert not hits
        assert trial(f"all-{n}", raw) == (baseline, [1, 2])
        revised = shot(packet, n, n - 1)
        ref, _ = trial(f"reference-{n}", revised, False)
        assert ref[1] != baseline[1]
        assert trial(f"last-slice-{n}", revised) == (ref, [1])
    # A changed resident texture must invalidate even a later delta frame.
    changed = bytearray(revised)
    changed[len(packet)+16] ^= 1
    assert trial("atlas-change", changed)[1] == []
    # Reusing the first frame must not hide a truncated final exposure.
    result = subprocess.run([EXE, "--stream", work / "short"], input=changed[:-8], capture_output=True,
                            env=dict(os.environ, MINI_RAY_CACHE=str(cache)), timeout=90)
    assert result.returncode and not (work / "short/f0002.png").exists()
    print("PASS shutter, texture invalidation, delta after a hit and truncated stream")


if __name__ == "__main__":
    with tempfile.TemporaryDirectory(prefix="mw-multislice-") as tmp:
        check(Path(sys.argv[1]).read_bytes(), Path(tmp))
