"""Deterministic timed MP4 publish for shot folders from the dynamics CLI."""
from __future__ import annotations
import argparse,json,os,subprocess,sys,wave,io
from pathlib import Path
import numpy as np
from .cache import ENGINE,atomic,canonical,sources,digest

def doc(p):return json.loads(Path(p).read_text('utf-8-sig'))
def stage_info(job,opt):
    kind=opt['type'];fps=int(opt['fps']);inputs=[]
    if kind=='studio3':
        inputs=[job/'scene.mw3.json']
        n=int(doc(inputs[0])['frames'])
    elif kind=='physics':
        inputs=[job/'replay.json']
        n=round(doc(inputs[0])['duration']*fps)
    elif kind=='library':return dict(kind=kind,frames=120,fps=fps)
    else:
        names=['actor-0.npz','actor-1.npz']if kind=='team'else ['motion.npz']
        inputs=[job/k for k in names]
        with np.load(inputs[0],allow_pickle=False)as f:n=len(f['transforms'])
        if kind=='team' or opt.get('load'):inputs.append(job/'prop.npz')
    if opt.get('world'):inputs.append(job/'replay.json')
    if opt.get('avatar'):inputs.append(job/'avatar.bin')
    if opt.get('audio'):inputs.append(job/'mix.wav')
    meta=dict(kind=kind,frames=int(n),fps=fps,key=sources(opt,inputs))
    if opt.get('tempo'):
        from .tempo import Clock
        meta.update(Clock(n,fps,opt['tempo']).spec())
        meta['fps']=fps
    return meta

def realtime(job,file,args,*,frames=(),destination=None,sound=None,meta=None):
    folder=job/'preview'
    if frames:folder.mkdir(parents=True,exist_ok=True)
    if not 1<=args.samples<=8 or args.width<160 or args.width%32:raise ValueError('WebGL2 使用 1 至 8 次采样，宽度为 32 的倍数')
    plan=dict(html=file,output=destination,audio=sound,width=args.width,height=args.width*9//16,samples=args.samples,
              shutter=getattr(args,'shutter',.32),cpu=getattr(args,'software',False))
    if meta:plan.update(count=meta['frames'],fps=meta['fps'])
    if frames:plan.update(stills={int(i):folder/f'f{i:04d}.png' for i in frames})
    from launch import payload
    with payload(job,canonical(plan)) as arg:
        subprocess.run(['node',str(ENGINE/'webpress.cjs'),arg],cwd=job,check=True,
                       creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))

def soundtrack(job,opt,meta,override=None):
    if override is None and not opt.get('audio'):return None
    file=Path(override).resolve(strict=True)if override is not None else job/'mix.wav'
    with wave.open(str(file),'rb')as src:
        if (src.getsampwidth(),src.getnchannels(),src.getframerate())!=(2,2,48000):
            raise ValueError('mix.wav 必须是 48 kHz 16 位双声道 PCM')
        n=round(meta['frames']/meta['fps']*48000)
        if src.getnframes()==n:return file
        if abs(src.getnframes()-n)>48000/meta['fps']+1:raise ValueError('声音时长与画面相差一帧以上，请检查混音')
        audio=src.readframes(n).ljust(n*4,b'\0')
    # The physical duration may be fractional. Align the pad to the last displayed frame.
    data=io.BytesIO()
    with wave.open(data,'wb')as f:
        f.setparams((2,2,48000,n,'NONE','not compressed'));f.writeframes(audio)
    aligned=job/'.cache'/('mix-'+digest(data.getvalue())+'.wav')
    atomic(aligned,data.getvalue())
    return aligned

def state(job):
    opt=doc(job/'settings.json')
    meta=stage_info(job,opt)
    if meta['kind']=='library':raise ValueError('动作库用于选取资产。请用 actor、team、simulate 或 scene 生成要导出的镜头')
    saved=doc(job/'project.json')if (job/'project.json').is_file() else {}
    if any(saved.get(k)!=v for k,v in meta.items()):saved={}
    return opt,{**saved,**meta}

def stage_path(job,meta):
    if meta.get('stage') and (job/'stage.blend').is_file():return job/'stage.blend'
    return job/('stage-'+meta['key']+'.blend')

def available(stage):
    return stage.is_file()and stage.with_suffix('.blend.deps.json').is_file()

def mode(job,args,meta):
    stage=stage_path(job,meta)
    if args.backend=='WEBGL' or not available(stage):return '全量'
    import batch
    directory,*_=batch.plan(job,stage,'cache',width=args.width,samples=args.samples,fps=meta['fps'],
                            backend=args.backend,blur=bool(args.shutter),shutter=args.shutter)
    if not directory.is_dir():return '全量'
    missing=batch.invalid_frames(directory,list(range(1,meta['frames']+1)),args.width)
    return '缓存' if not missing else '全量' if len(missing)==meta['frames']else '续跑'

def verify(path,meta,has_audio,width):
    data=json.loads(subprocess.check_output(['ffprobe','-v','error','-show_entries',
      'stream=codec_type,nb_frames,start_time,width,height,duration,avg_frame_rate,channels,sample_rate','-of','json',str(path)]))
    streams=data['streams'];v=next(s for s in streams if s['codec_type']=='video')
    expected=meta['frames']/meta['fps']
    if int(v['nb_frames'])!=meta['frames'] or (v['width'],v['height'])!=(width,width*9//16):raise ValueError('帧数或画幅不符')
    from fractions import Fraction
    if Fraction(v['avg_frame_rate'])!=meta['fps']:raise ValueError('输出帧率不符')
    if any(abs(float(s['start_time']))>.002 or abs(float(s['duration'])-expected)>.002 for s in streams):
        raise ValueError('检查音画边界 '+str(streams))
    if has_audio!=any(s['codec_type']=='audio'and s['channels']==2 and int(s['sample_rate'])==48000 for s in streams):
        raise ValueError('音轨规格不符')
    return data

def export(job,opt,meta,args):
    from .cli import assemble
    output=args.out.resolve();output.parent.mkdir(exist_ok=True,parents=True)
    from uuid import uuid4
    temp=output.with_name('.'+output.stem+'-'+uuid4().hex[:10]+'.pending.mp4')
    audio=soundtrack(job,opt,meta,args.sound)
    try:
        if args.backend=='WEBGL':
            page=job/'预演.html'
            if not meta.get('viewer')or not page.is_file():
                from .screen import build
                page=job/'.cache'/('screen-'+meta['key']+'.html')
                marker=page.with_suffix('.html.check')
                if not (page.is_file() and marker.is_file() and marker.read_bytes()==digest(page.read_bytes()).encode()):
                    build(job,opt,page)
                    atomic(marker,digest(page.read_bytes()).encode())
            realtime(job,page,args,destination=temp,sound=audio,meta=meta)
        else:
            import batch,finish
            stage=stage_path(job,meta)
            if not available(stage):
                if opt['type']=='external':raise ValueError('外部绑定工程请先用 bind 重新保存')
                stage=assemble(job,opt,args,frames=[],target=stage)
            series=batch.sequence(job,stage,'cache',width=args.width,samples=args.samples,fps=meta['fps'],count=meta['frames'],
                                  log='movie.log',backend=args.backend,blur=bool(args.shutter),shutter=args.shutter)
            # finish stores its local LUT in the current directory. Confine it to this job.
            here=Path.cwd()
            try:
                os.chdir(series)
                finish.encode(series,audio,temp,width=args.width,fps=meta['fps'],count=meta['frames'],sharp=.168)
            finally:os.chdir(here)
        result=verify(temp,meta,audio is not None,args.width)
        temp.replace(output)
        atomic(job/'last-export.json',canonical(dict(file=output,backend=args.backend,samples=args.samples,**result)))
        print('MP4',output,meta['frames'],'frames',flush=True)
    finally:temp.unlink(missing_ok=True)

def main(argv):
    p=argparse.ArgumentParser(prog='shoot.py movie',description='导出已求解的动力学工程，自动计时并核对音画边界')
    p.add_argument('job',type=Path,help='scene、actor、team、bind 或 simulate 的输出目录')
    p.add_argument('--out',required=True,type=Path,help='MP4 文件')
    p.add_argument('--backend',choices=['WEBGL','AUTO','OPTIX','CUDA','HIP','ONEAPI','METAL','CPU'],default='WEBGL')
    p.add_argument('--width',type=int,default=1920)
    p.add_argument('--samples',type=int,help='WebGL2 默认 2，最多 8。Cycles 默认 32')
    p.add_argument('--shutter',type=float,help='快门时间，单位帧。默认 0.32。离线物理场景默认关闭')
    p.add_argument('--sound',type=Path,help='只在本次出片时替换混音。使用等长的双声道 48 kHz 16 位 WAV')
    p.add_argument('--software',action='store_true',help='WebGL2 通过 FFmpeg 软件编码')
    p.add_argument('--logged',action='store_true',help=argparse.SUPPRESS)
    args=p.parse_args(argv);job=args.job.resolve()
    if not (job/'settings.json').is_file():p.error('需要带 settings.json 的工程目录')
    if args.out.suffix.lower()!='.mp4' or args.width<160 or args.width%32:p.error('请选择 .mp4，画面宽度为 32 的倍数')
    opt,meta=state(job);fast=args.backend=='WEBGL'
    if args.samples is None:args.samples=2 if fast else 32
    if args.shutter is None:args.shutter=0. if not fast and (opt['type']=='physics' or opt.get('world'))else .32
    if args.samples<1 or fast and args.samples>8 or not 0<=args.shutter<=2:p.error('采样数或快门范围不符')
    if fast and opt['type']=='external' and not opt.get('avatar'):p.error('请用 bind --viewer 构建实时角色包，或用 --backend AUTO 调用 Blender')
    if not fast and opt['type']=='avatar':p.error('角色包用于实时预演。光追需用原始模型重新执行 bind')
    if not args.logged:
        engine='WebGL2' if fast else 'Cycles '+args.backend
        cmd=[sys.executable,str(ENGINE.parent/'渲染计时.py'),'--name',args.out.stem,'--engine','微缩世界 / '+engine,
          '--output',str(args.out.resolve()),'--quality',f'{args.width}×{args.width*9//16} {meta["fps"]} fps {args.samples} 采样',
          '--mode',mode(job,args,meta),'--',sys.executable,'-u',str(ENGINE/'shoot.py'),'movie',*argv,'--logged']
        subprocess.run(cmd,check=True)
    else:export(job,opt,meta,args)

