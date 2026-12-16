"""运行一次导出，沿用其工作目录、终端输出和退出码，并将结果追加到项目记录。"""
import argparse
import datetime as dt
from fractions import Fraction
import json
from pathlib import Path
import subprocess
import sys
import time


LEDGER = Path(__file__).resolve().parents[1] / "渲染时间记录.md"


def file_stamp(path):
    if path.is_file():
        stat = path.stat()
        return stat.st_size, stat.st_mtime_ns
    return None


def movie_info(path):
    command = ["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries",
               "stream=width,height,avg_frame_rate,nb_frames", "-of", "json", str(path)]
    stream = json.loads(subprocess.check_output(command))["streams"][0]
    fps = float(Fraction(stream["avg_frame_rate"]))
    frames = stream.get("nb_frames", "")
    return f'{stream["width"]}×{stream["height"]} · {fps:g}', int(frames) if frames.isdigit() else 0


def main():
    parser = argparse.ArgumentParser(description=__doc__, usage="%(prog)s --name 作品 --engine 引擎 --output 成片 --mode 全量 --quality 画质 -- 原导出命令及其参数")
    for key in ("name", "engine", "output", "quality"):
        parser.add_argument("--" + key, required=True)
    parser.add_argument("--mode", required=True, choices=["全量", "续跑", "缓存"])
    parser.add_argument("--mode-record", type=Path, help="本次导出实际检查缓存后写入的运行方式")
    parser.add_argument("command", nargs=argparse.REMAINDER)
    args = parser.parse_args()
    command = args.command[1:] if args.command[:1] == ["--"] else args.command
    if not command:
        parser.error("请在 -- 后提供导出命令")
    out = Path(args.output)
    initial_mode = file_stamp(args.mode_record) if args.mode_record else None
    before = file_stamp(out)
    started = dt.datetime.now().astimezone().isoformat(timespec="seconds")
    begin = time.perf_counter()
    try:
        status = subprocess.run(command).returncode
    except KeyboardInterrupt:
        status = 130
    except OSError as error:
        print(error, file=sys.stderr)
        status = 127
    elapsed = time.perf_counter() - begin
    dimensions, frames = "—", 0
    after = file_stamp(out)
    if status:
        result = f"退出码 {status}"
    elif after is None:
        result = "命令结束，未找到成片"
    elif before == after:
        result = "命令结束，成片未更新"
    else:
        result = "完成"
        try:
            dimensions, frames = movie_info(out)
        except (OSError, subprocess.CalledProcessError, KeyError, IndexError, ValueError, ZeroDivisionError):
            result = "已写文件，未能读回视频参数"
    if args.mode_record and file_stamp(args.mode_record) not in (initial_mode, None):
        try:
            reported = args.mode_record.read_text("utf8").strip()
            if reported in ("全量", "续跑", "缓存"):
                args.mode = reported
        except (OSError, UnicodeError):
            pass
    per_frame = f"{elapsed / frames:.3f} 秒" if frames and args.mode == "全量" else "—"
    fields = [started, f"{args.name} · {args.engine}", f"{args.mode} · {args.quality}",
              dimensions, frames or "—", f"{elapsed:.2f} 秒", per_frame, result]
    row = " | ".join(str(field).replace("|", "｜").replace("\n", " ").replace("\r", " ") for field in fields)
    with LEDGER.open("a", encoding="utf-8") as ledger:
        ledger.write(f"| {row} |\n")
    print(f"{args.name}：{elapsed:.2f} 秒，{result}。记录见 {LEDGER}", file=sys.stderr)
    return status


if __name__ == "__main__":
    sys.exit(main())
