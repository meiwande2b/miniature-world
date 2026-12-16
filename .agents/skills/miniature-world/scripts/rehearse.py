"""Start a fresh two-person Studio 4 rehearsal. No video export or custom solver."""
import argparse
import json
import math
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[4]
sys.path.insert(0, str(ROOT / "微缩世界"))

from dynamics.cache import atomic
from dynamics.studio4 import act
from dynamics.studio4.costume import CAST, FITTED


def prepare(text, miniature):
    shot = act.direct({"text": text})
    people = [u for u in shot["units"] if u["kind"] == "human"]
    if len(people) != 2:
        raise ValueError("此入口只处理新建双人排演")
    for unit, key in zip(people, ("chalk_base4", "lacquer_base4")):
        if key not in FITTED:
            raise ValueError(f"缺少共用底模角色 {key}，请核对引擎版本")
        unit.update(model=key, name=CAST[key][0])
    if miniature:
        # Start wide. Reframe against the actual set and blocking before export.
        shot["studioSet"] = "plain"  # The close-up pavilion has exposed edges at this distance.
        shot["camera"].update(anchor="world", keys=[], tracking=0,
                              pitch=math.radians(24), yaw=math.radians(-78),
                              pan=[0, 0, 0.9], dist=40, mm=30)
        shot["effects"]["dof"] = 0
        shot["closeup"] = False
    return shot


def main():
    parser = argparse.ArgumentParser(description="用共用底模排演双人动作，输出工程和 CPU 接触检查")
    parser.add_argument("text", help="studio4 act 支持的双人动作描述")
    parser.add_argument("--out", type=Path, required=True, help="新的排演目录")
    parser.add_argument("--cache", type=Path, help="可复用的引擎资源缓存")
    parser.add_argument("--miniature", action="store_true", help="固定远景起稿，关闭景深虚化")
    args = parser.parse_args()
    if args.out.exists():
        parser.error("排演目录已存在，请换一个新目录以保留原工程")
    try:
        shot = prepare(args.text, args.miniature)
        args.out.mkdir(parents=True)
        report = act.report(shot, cache=args.cache or args.out / "cache")
        for name, data in (("take.mw4.json", shot), ("contact.json", report)):
            atomic(args.out / name, json.dumps(data, ensure_ascii=False, indent=2,
                                               allow_nan=False).encode("utf-8"))
    except (OSError, ValueError) as exc:
        parser.error(str(exc))
    print(args.out / "take.mw4.json", "|", shot["frames"], "帧")
    for u in shot["units"]:
        if u["kind"] == "human":
            print(u["id"], u["name"], u["model"], u["performance"]["mode"])
    print("相机关键帧", len(shot["camera"]["keys"]), "| 接触待查", report["issues"])


if __name__ == "__main__":
    main()
