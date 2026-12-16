"""Check two local MP4 timelines and make a frame-indexed A/B viewer. No transcode."""
from __future__ import annotations
from fractions import Fraction
import argparse,json,os,subprocess
from pathlib import Path
from urllib.parse import quote
import numpy as np
from .cache import HERE,canonical,atomic

def probe(file):
    info=json.loads(subprocess.check_output(['ffprobe','-v','error','-select_streams','v:0','-show_streams','-show_frames',
       '-show_entries','stream=width,height,avg_frame_rate:frame=best_effort_timestamp_time','-of','json',str(file)]))
    data=info['streams'][0]
    hz=float(Fraction(data['avg_frame_rate']))
    stamps=np.array([float(v['best_effort_timestamp_time'])for v in info['frames']])
    if not len(stamps) or np.max(abs(stamps-np.arange(len(stamps))/hz))>.002:raise ValueError('比较需要从零开始的恒定帧率视频')
    return dict(fps=hz,frames=len(stamps),width=data['width'],height=data['height'])

def compare(left,right,dest,*,title='镜头对比',labels=('实时预演','光追'),timings=None,marks=None,poster=0,links=()):
    dest=Path(dest).resolve()
    if dest.suffix.lower()!='.html':raise ValueError('expected HTML output')
    left,right=Path(left).resolve(strict=True),Path(right).resolve(strict=True)
    spec=probe(left)
    if probe(right)!=spec:raise ValueError('请使用帧率、帧数与画幅完全相同的两段视频')
    if not 0<=poster<spec['frames']:raise ValueError('选择的预览帧超出片段')
    def link(f):
        p=Path(f).resolve()
        try:return quote(Path(os.path.relpath(p,dest.parent)).as_posix())
        except ValueError:return p.as_uri()
    points=[]
    if marks is not None:
        seen=set()
        names={'grasp':'握紧','lift':'离地','settle':'落稳','release':'松手','splash':'入水','crack':'破裂'}
        for event in json.loads(Path(marks).read_bytes()):
            k=event.get('event',event.get('type'))
            if k not in names or k in seen:continue
            index=round(event['second']*spec['fps'])
            if 0<=index<spec['frames']:points.append([index,names[k]]);seen.add(k)
    if timings is not None and (len(timings)!=2 or min(timings)<=0.):raise ValueError('invalid time labels')
    spec.update(title=title,labels=list(labels),files=[link(left),link(right)],marks=sorted(points),poster=poster,
                timings=timings,links=[[name,link(url)]for name,url in links])
    html=(HERE/'studio'/'compare.html').read_text('utf8')
    payload=canonical(spec).decode('utf8').replace('<','\\u003c')
    atomic(dest,html.replace('@@SETTINGS@@',payload).encode('utf8'))
    return dest

def main(argv):
    p=argparse.ArgumentParser(prog='shoot.py compare',description='生成本地同帧对比页，保留两段原视频')
    p.add_argument('left',type=Path);p.add_argument('right',type=Path);p.add_argument('--out',required=True,type=Path)
    p.add_argument('--title',default='镜头对比')
    p.add_argument('--labels',nargs=2,default=['实时预演','光追'])
    p.add_argument('--times',nargs=2,type=float,help='可选的两次实际导出秒数')
    p.add_argument('--marks',type=Path,help='可选的事件或拟音文件')
    p.add_argument('--poster',type=int,default=1,help='打开页面时显示的帧，首帧为 1')
    a=p.parse_args(argv)
    print(compare(a.left,a.right,a.out,title=a.title,labels=a.labels,timings=a.times,marks=a.marks,poster=a.poster-1))

