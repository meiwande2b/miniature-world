"""Small checkout gate. The default run does not require a GPU or local projects."""
import argparse
import ast
from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
import re
import subprocess
import sys
import tempfile
from urllib.parse import unquote

ROOT = Path(__file__).resolve().parents[1]
ENGINE = ROOT / "微缩世界"
DXR = ROOT / "DXR"


def run(*args, **kw):
    return subprocess.run(args, cwd=ROOT, check=True, **kw)


def check_source(path):
    if path.suffix == ".py":
        ast.parse(path.read_text("utf-8-sig"), filename=str(path))
    elif path.suffix in {".js", ".cjs"}:
        run("node", "--check", path)
    elif path.suffix == ".json":
        json.loads(path.read_text("utf-8-sig"))
    elif path.suffix == ".md":
        for link in re.findall(r"\]\(([^)]+)\)", path.read_text("utf-8-sig")):
            if "://" not in link and not link.startswith("#"):
                dest = (path.parent / unquote(link.split("#")[0])).resolve()
                if not dest.is_relative_to(ROOT) or not dest.exists():
                    raise ValueError(f"Unresolved link in {path.name}: {link}")


def check_tree():
    tracked = run("git", "ls-files", "-z", stdout=subprocess.PIPE).stdout.decode("utf8").split("\0")
    files = [ROOT / name for name in tracked if name]
    if not files:
        raise RuntimeError("Check a Git checkout with indexed sources")
    local = {"node_modules", "runtime", "__pycache__", ".env", "oidn", "work", "outputs", "引擎迭代交接.md"}
    blocked = {".exe", ".dll", ".dxil", ".onnx", ".pem", ".key", ".pyc", ".mwrt", ".mwf", ".mp4", ".exr"}
    for path in files:
        rel = path.relative_to(ROOT)
        if local.intersection(rel.parts) or path.suffix.lower() in blocked or path.is_symlink():
            raise ValueError(f"Local-only file in index: {rel}")
        if not path.is_file() or path.stat().st_size > 50 * 1024**2:
            raise ValueError(f"Missing or oversized file: {rel}")
    with ThreadPoolExecutor(max_workers=4) as pool:
        list(pool.map(check_source, files))
    run(sys.executable, ROOT / ".agents/skills/miniature-world/scripts/sync_guide.py")
    run("node", "-e", "const b=require('./微缩世界/browser.cjs'); b.driver(); b.resolve('ws');"
        "b.resolve('@dimforge/rapier3d-compat')")
    out = run(sys.executable, ENGINE / "shoot.py", "studio4", "act", "--list", stdout=subprocess.PIPE)
    if not json.loads(out.stdout):
        raise ValueError("No built-in actions")
    print("PASS checkout, scripts, links, dependencies and motion catalog", len(files), "files", flush=True)


def check_dxr():
    with tempfile.TemporaryDirectory(prefix="mw-optics-") as folder:
        scene = Path(folder) / "reference"
        run(sys.executable, DXR / "cinema_check.py", "--out", scene)
        run(sys.executable, DXR / "check_stream.py", scene / "room.mwrt",
            "--count", "6", "--width", "320", "--cinema")
        run(sys.executable, ROOT / "tests" / "shutter.py", scene / "room.mwrt")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--dxr", action="store_true", help="Also exercise the local StudioRay binary")
    parser.add_argument("--studio", action="store_true", help="Also run the editor's offline scenarios")
    args = parser.parse_args()
    check_tree()
    if args.dxr:
        check_dxr()
    if args.studio:
        run(sys.executable, ENGINE / "shoot.py", "studio4", "test", *(["--dxr"] if args.dxr else []))
