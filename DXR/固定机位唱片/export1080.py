"""Export a fixed-camera Astrarium scene using its original spatial and shutter samples."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import struct
import subprocess
import tempfile
import time
import uuid

ENGINE = Path(__file__).resolve().parent
FPS = 30
FRAMES = 6240
SAMPLES = 36
SEGMENT = 240
ENCODE = [
    "-vf", "scale=in_range=pc:out_range=tv:out_color_matrix=bt709,format=yuv420p",
    "-c:v","libx264","-threads","7","-preset","fast","-crf","13","-g","120",
    "-colorspace","bt709","-color_primaries","bt709","-color_trc","iec61966-2-1",
]


def valid_segment(file, frames):
    if not file.is_file():
        return False
    try:
        command = ["ffprobe","-v","error","-select_streams","v:0","-show_entries",
                   "stream=width,height,nb_frames,avg_frame_rate","-of","json",str(file)]
        video = json.loads(subprocess.check_output(command, stderr=subprocess.DEVNULL))["streams"][0]
        return (video["width"],video["height"],video["avg_frame_rate"],int(video["nb_frames"])) == (1920,1080,"30/1",frames)
    except (subprocess.CalledProcessError,KeyError,ValueError,IndexError):
        return False


def encode(scene, start, count, target):
    cmd = [ENGINE/"film.exe",scene,1920,1080,start,count,1,SAMPLES]
    rgb = subprocess.Popen(list(map(str,cmd)),stdout=subprocess.PIPE)
    try:
        command = ["ffmpeg","-nostdin","-v","error","-y","-f","rawvideo","-pixel_format","rgba",
                   "-video_size","1920x1080","-framerate",str(FPS),"-i","pipe:0","-an",*ENCODE,str(target)]
        with subprocess.Popen(command,stdin=rgb.stdout) as encoder:
            rgb.stdout.close()
            if encoder.wait() or rgb.wait():
                raise RuntimeError("1080p 渲染或编码失败")
    finally:
        if rgb.poll() is None:
            rgb.kill()
            rgb.wait()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("project",type=Path)
    parser.add_argument("--start",type=int,default=0,help="首帧，从零起算")
    parser.add_argument("--frames",type=int,help="导出帧数，默认到片尾")
    parser.add_argument("--output",type=Path)
    args = parser.parse_args()
    scene = args.project.resolve()
    count = FRAMES-args.start if args.frames is None else args.frames
    if args.start<0 or count<=0 or args.start+count>FRAMES:
        parser.error("帧范围超出本片")
    if args.output:
        target = args.output.resolve()
    elif args.start==0 and count==FRAMES:
        target = scene.parent/"星图编译器 · 1080p.mp4"
    else:
        target = scene.parent/f"星图编译器 · 1080p · {args.start}-{args.start+count-1}.mp4"
    target.parent.mkdir(parents=True,exist_ok=True)
    cache = scene/"1080p分段缓存"
    cache.mkdir(exist_ok=True)
    started = time.perf_counter()
    digest = hashlib.sha256()
    for file in (ENGINE/"film.exe",ENGINE/"light.dxil",ENGINE/"discover.dxil",scene/"counts.bin",scene/"model.bin",scene/"atlas.rgba"):
        with file.open("rb") as fp:
            digest.update(hashlib.file_digest(fp,"sha256").digest())
    version = subprocess.check_output(["ffmpeg","-version"]).splitlines()[0]
    digest.update(version)
    digest.update(json.dumps([1920,1080,FPS,SAMPLES,ENCODE]).encode())
    groups = struct.unpack("<I",(scene/"counts.bin").read_bytes()[:4])[0]
    pose_bytes = groups*48
    animation = memoryview((scene/"animation.bin").read_bytes())
    if not groups or len(animation)<(6245+2*FRAMES)*pose_bytes:
        raise ValueError("动作文件缺少快门姿态")
    rendered=0
    segments=[]
    run_id=uuid.uuid4().hex
    for start in range(args.start,args.start+count,SEGMENT):
        length=min(SEGMENT,args.start+count-start)
        key=digest.copy()
        key.update(struct.pack("<II",start,length))
        key.update(animation[start*pose_bytes:(start+length)*pose_bytes])
        shutter=6245+2*start
        key.update(animation[shutter*pose_bytes:(shutter+2*length)*pose_bytes])
        segment=cache/(key.hexdigest()+".mp4")
        if not valid_segment(segment,length):
            partial=cache/f"{run_id}-{start}.tmp.mp4"
            try:
                encode(scene,start,length,partial)
                if not valid_segment(partial,length):
                    raise RuntimeError("分段不完整")
                os.replace(partial,segment)
            finally:
                partial.unlink(missing_ok=True)
            rendered+=length
        segments.append(segment)
        print(f"{start+length-args.start}/{count}，已重算 {rendered} 帧",flush=True)
    partial=target.with_name(target.stem+"."+run_id+".tmp.mp4")
    try:
        with tempfile.NamedTemporaryFile(mode="w",encoding="ascii",dir=cache,delete=False,suffix=".txt") as fp:
            listing=Path(fp.name)
            for segment in segments:
                fp.write("file '"+segment.name+"'\n")
        try:
            command=["ffmpeg","-nostdin","-v","error","-y","-f","concat","-safe","0","-i",str(listing),
                     "-ss",str(args.start/FPS),"-i",str(scene/"原声.mp3"),"-map","0:v","-map","1:a",
                     "-c:v","copy","-c:a","aac","-b:a","320k","-t",str(count/FPS),"-movflags","+faststart",str(partial)]
            subprocess.run(command,check=True)
            if not valid_segment(partial,count):
                raise RuntimeError("合片未能通过帧数检查")
            os.replace(partial,target)
        finally:
            listing.unlink(missing_ok=True)
    finally:
        partial.unlink(missing_ok=True)
    duration=time.perf_counter()-started
    row=dict(file=str(target),start=args.start,frames=count,rendered=rendered,reused=count-rendered,
             resolution="1920×1080",samples=SAMPLES,seconds=round(duration,3),finished=time.strftime("%Y-%m-%d %H:%M:%S"))
    with (cache/"时间记录.jsonl").open("a",encoding="utf8") as fp:
        fp.write(json.dumps(row,ensure_ascii=False)+"\n")
    print(f"{target}　{duration:.2f} 秒，重算 {rendered} 帧，复用 {count-rendered} 帧。")


if __name__=="__main__":
    main()

