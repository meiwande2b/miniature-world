"""Local, repeatable publishing from a Studio 3 project. No service or running browser required."""
from __future__ import annotations
import argparse,base64,io,json,os,sys,subprocess,shutil,uuid,wave
from pathlib import Path
import numpy as np
from . import HERE,ENGINE,bundle,major,command,title
from ..cache import canonical,digest,atomic,sources
from ..movie import verify,stage_info
from ..tempo import Clock
from ..recipe import MOCAP
from ..math3 import matrix
from ..retarget import Take
from ..human import Rig
ROOT=ENGINE.parents[1]
def load(file):
    return json.loads(Path(file).read_text('utf-8-sig'))
def checked(a):
    p=a.file.resolve(strict=True)
    if p.suffix.lower()!='.json' or p.stat().st_size>8_000_000:raise ValueError('请选择 '+title()+' 工程 JSON')
    v=load(p)
    if v.get('format')!='MiniatureStudio' or v.get('version') not in (3,major()) or v.get('fps')!=30:raise ValueError('需要'+title()+' 工程')
    v['version']=major()
    if major()==4:
        from ..studio4 import hero
        if hero.get():v['closeup']=True
    if type(v.get('frames'))is not int or not 15<=v['frames']<=1800:raise ValueError('工程长度必须在 15–1800 帧之间')
    if a.width%32 or not 160<=a.width<=3840:raise ValueError('图像宽度应为 32 的倍数，范围 160 到 3840')
    clock=Clock(v['frames'],30,v.get('tempo'))
    fps=getattr(a,'fps',30)
    if fps!=30:
        if major()!=4 or fps not in (24,48,60) or getattr(a,'backend',None)not in ('WEBGL','DXR'):
            raise ValueError('非 30 帧导出需要工作室 4 的 WEBGL 或 DXR 后端')
        from types import SimpleNamespace
        clock=SimpleNamespace(frames=(clock.frames*fps+15)//30,fps=fps,source=clock)
    if any(n<1 or n>clock.frames for n in a.frames):raise ValueError('成片帧号范围 1 到 '+str(clock.frames))
    if a.shutter is not None and not 0<=a.shutter<=2:raise ValueError('运动快门范围 0–2 帧')
    return v,clock
def drive(job,op,a,output=None,*,options=None):
    opts=dict(folder=job,op=op,html=job/'预演.html',frames=a.frames if op=='preview' else [],output=output,
              width=a.width,samples=a.samples,shutter=a.shutter,sound=not a.mute,fps=getattr(a,'fps',30))
    opts.update(options or {})
    atomic(job/'request.json',canonical(opts))
    cmd=['node',HERE/'driver.cjs',job/'request.json']
    with subprocess.Popen(cmd,cwd=job,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,encoding='utf8',errors='replace',
                      creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0)) as result:
        for line in result.stdout:print(line.rstrip(),flush=True)
    if result.returncode:raise RuntimeError('未生成完整的编辑器快照，请检查上面的浏览器报错')
    return load(job/'snapshot.json')

def decode(b,n):
    x=np.frombuffer(base64.b64decode(b,validate=True),dtype='<f4')
    if x.size!=n or not np.isfinite(x).all():raise ValueError('invalid joint packet')
    return x
def unpack_actor(entry,folder,i):
    rig=Rig.from_dict(entry['rig'])
    n=entry['frames'];j=len(rig.names)
    rows=decode(entry['pose'],n*j*7).reshape(n,j,7)
    qs=rows[...,3:]
    if np.max(abs(np.linalg.norm(qs,axis=-1)-1.))>.0004:raise ValueError('invalid joint quaternion')
    motion=np.concatenate((matrix(qs),rows[...,:3,None]),axis=-1)
    weights=decode(entry['weights'],n*len(entry['morphs'])).reshape(n,-1)
    support={}
    for key,intervals in entry.get('support',{}).items():
        mask=np.zeros(n,bool)
        for a,b in intervals:mask[a:b]=True
        support[key]=mask
    tk=Take(entry['name'],30,motion,tuple(rig.names),dict(zip(entry['morphs'],weights.T)),support,entry.get('events',[]),
            {"rig_signature":rig.signature(),"studio":major(),"solver":entry.get('metrics')})
    tk.save(folder/f'take-{i}.npz')
    return {'model':entry['model'],'bones':j,'samples':n,'solver':entry.get('metrics'),'external':entry['external']}

def prepare(job,a,data,cache):
    job.mkdir(parents=True,exist_ok=True)
    bundle(job/'预演.html',cache,data,a.avatar,full=False)
    target=job/'scene.mw3.json'
    if a.backend in ('DXR','WEBGL') and target.resolve()!=a.file.resolve():
        atomic(target,canonical(data))
def assemble(job,a,clock,data):
    from launch import render
    from . import resume
    stamp=resume.bake_key(job,a)
    if resume.matches(job,stamp):
        if a.frames:
            shutter=a.shutter if a.shutter is not None else data['effects']['shutter']
            render(job,load=job/'stage.blend',frames=a.frames,backend=a.backend,width=a.width,
                   samples=a.samples,output=str(job/'preview'),shutter=shutter,blur=bool(shutter))
        print('复用已核对的 Blender 场景',job/'stage.blend',flush=True)
        return
    summary=drive(job,'bake',a)
    if (summary['frames'],summary['fps'])!=(clock.frames,30):raise ValueError('浏览器与本地时间轴不一致')
    shot=load(job/'shot.json')
    info=[unpack_actor(load(job/f'actor-{i}.json'),job,i) for i in range(shot['actors'])]
    atomic(job/'measurements.json',canonical(dict(performers=info,scene=summary['stats'])))
    atomic(job/'mix.cues.json',canonical(shot.get('cues',[])))
    if not a.mute:
        with wave.open(str(job/'mix.wav'),'rb') as f:
            if (f.getnchannels(),f.getframerate(),f.getnframes(),f.getsampwidth())!=(2,48000,clock.frames*1600,2):
                raise ValueError('混音长度或格式有误')
    notes=['Miniature World 3.0. Stage coordinates in metres. Original frame rate 30 fps.',
           MOCAP,'Human assets adapted from MakeHuman Community, CC0 1.0. https://www.makehumancommunity.org/about/license.html',
           'Embedded third-party characters retain their original licences.',
           'Rapier 3D, Apache 2.0. Additional credits are listed in the bundled editor.']
    atomic(job/'credits.txt',('\n'.join(notes)+'\n').encode('utf8'))
    settings={'type':'studio3','fps':30,'audio':not a.mute,'detail':a.detail,'name':data['name']}
    if data.get('tempo'):
        settings['tempo']=data['tempo']
        atomic(job/'tempo.json',canonical(clock.spec()))
    atomic(job/'presentation-events.json',canonical([{**e,'second':float(clock.second(e['second']))} for e in load(job/'events.json')]))
    partial=job/'stage.partial.blend';target=job/'stage.blend'
    render(job,script=str(HERE/'blender_scene.py'),options=settings,save=str(partial),references=True,
         frames=a.frames,backend=a.backend,width=a.width,samples=a.samples,output=str(job/'preview'),
         shutter=a.shutter if a.shutter is not None else data['effects']['shutter'],
         blur=bool(a.shutter if a.shutter is not None else data['effects']['shutter']))
    partial.replace(target)
    partial.with_suffix('.blend.deps.json').replace(target.with_suffix('.blend.deps.json'))
    atomic(job/'settings.json',canonical(settings))
    desc=stage_info(job,settings)
    atomic(job/'project.json',canonical(dict(version=3,stage=True,viewer=True,**desc)))
    resume.remember(job,stamp)
    print('Blender',target,flush=True)

def timed(a,job,data,clock,argv):
    mode='全量'
    name=title()+' / '+('WebGL2 · WebCodecs'if a.backend=='WEBGL'else 'Cycles '+a.backend)
    if a.backend=='DXR':
        name=title()+' / StudioRay DXR'+(' · 电影级' if a.tier=='cinema' else ' · 标准')
        name+=(' · 方差自适应' if a.tier=='cinema' else ' · 小模型') if a.adaptive else ' · 固定'
        if a.exr:name+=' · 线性 EXR'
    if a.backend=='DXR':name+=' · '+{'native':'内置降噪','oidn':'OIDN','film':'OIDN 辅助通道'}[a.denoise]
    if getattr(a,'task',None)=='reel':name=title()+' / WebGL2 · FFmpeg 合片' if a.backend=='WEBGL' else name+' · 多镜头合片'
    quality=f'{a.width}×{a.width*9//16} {int(clock.fps)} fps {a.samples} 采样'
    if a.backend=='DXR' and a.shutter:quality+=f' · 快门 {a.shutter:g} 帧'
    record=job/('.render-mode-'+uuid.uuid4().hex+'.txt')
    cmd=[sys.executable,str(ENGINE.parent/'渲染计时.py'),'--name',a.out.stem,'--engine',name,'--output',str(a.out.resolve()),
        '--quality',quality,'--mode',mode,'--mode-record',str(record),'--',sys.executable,'-u',str(ENGINE/'shoot.py'),command(),*argv,'--logged']
    if major()==4 and data.get('closeup') is True:cmd.append('--hero')
    try:
        subprocess.run(cmd,check=True,env=dict(os.environ,MINI_RENDER_MODE=str(record)))
    finally:record.unlink(missing_ok=True)
def run(argv):
    if argv[0]=='test':
        from .checks import run as test
        return test(argv[1:])
    if argv[0]=='dxr':
        from ..dxr3 import main as dxr
        return dxr(argv[1:])
    op=argv[0]
    ap=argparse.ArgumentParser(prog='shoot.py '+command()+' '+op,description='从工程恢复机位、动作、物理、环境、拟音并输出')
    ap.add_argument('file',type=Path)
    ap.add_argument('--out',type=Path,required=True,help='bake 和 preview 指定目录，render 指定 MP4')
    ap.add_argument('--width',type=int,default=1920 if op=='render'else 1280)
    if major()==4:ap.add_argument('--fps',type=int,choices=(24,30,48,60),default=30,help='WEBGL / DXR 成片帧率。动作编辑及物理仍按 30 fps 计算')
    ap.add_argument('--samples',type=int)
    ap.add_argument('--backend',choices=(['WEBGL','DXR'] if op=='preview' else ([] if op=='bake' else ['WEBGL','DXR'])+['AUTO','OPTIX','CUDA','CPU','HIP','METAL','ONEAPI']),
                    default='AUTO'if op=='bake'else'WEBGL')
    ap.add_argument('--denoise',choices=['auto','native','oidn','film'],default='auto',help='原生光追降噪。auto 在本机优先使用 film，native 仅用内置滤镜')
    ap.add_argument('--tier',choices=['standard','cinema'],default=None,help='原生 DXR 积分器，标准档最多 5 层，电影档最多 12 层')
    ap.add_argument('--exr',action='store_true',help='电影级光追同时输出线性 RGB 和相机 Z 深度，32 位浮点 EXR')
    ap.add_argument('--adaptive',action='store_true',help='标准档用小模型，电影档按方差分配采样，至少 12 采样')
    ap.add_argument('--packets',action='store_true',help='DXR 静帧另存为可独立渲染的 .mwrt 文件')
    ap.add_argument('--shutter',type=float,help='快门时间，单位帧')
    ap.add_argument('--avatar',action='append',type=Path,default=[])
    ap.add_argument('--cache',type=Path)
    ap.add_argument('--detail',type=int,default=1,choices=[0,1,2])
    ap.add_argument('--mute',action='store_true')
    ap.add_argument('--frames',type=int,nargs='+',default=[])
    ap.add_argument('--work',type=Path,help='render 命令的中间工程目录')
    ap.add_argument('--logged',action='store_true',help=argparse.SUPPRESS)
    a=ap.parse_args(argv[1:])
    web=a.backend=='WEBGL'
    native=a.backend=='DXR'
    if not native and (a.tier or a.exr):ap.error('--tier 和 --exr 仅适用于 --backend DXR')
    a.tier=a.tier or 'standard'
    if a.exr and a.tier!='cinema':ap.error('保存 EXR 需要 --tier cinema')
    if a.samples is None:a.samples=2 if web else 192 if a.tier=='cinema' else 24
    if native:
        from .ray_export import choose_mode
        a.denoise=choose_mode(a.denoise)
    elif a.denoise!='auto':ap.error('指定 --denoise 仅适用于原生 DXR')
    if not native and (a.adaptive or a.packets):ap.error('--adaptive 和 --packets 需要 --backend DXR')
    if a.packets and op!='preview':ap.error('光追帧数据可通过 preview --packets 保存')
    if native and a.shutter and a.samples<3:ap.error('运动快门至少需要 3 个采样')
    if a.samples<1 or a.samples>(8 if web else 1024 if native else 4096):ap.error('WebGL 支持 1–8 采样，DXR 支持 1–1024 采样，Cycles 支持 1–4096 采样')
    if a.adaptive and a.samples<12:ap.error('自适应需要至少 12 采样')

    if a.frames and op=='render':ap.error('静帧可用 preview 或 bake，render 用于全片')
    data,clock=checked(a)
    if op=='render' and a.tier=='cinema' and a.shutter is None:
        a.shutter=float(data.get('effects',{}).get('shutter') or 0)
        if not 0<=a.shutter<=2:ap.error('工程快门范围 0–2 帧')
        if a.shutter and a.samples<3:ap.error('运动快门至少需要 3 个采样')
    cache=(a.cache or ROOT/'work'/'微缩世界缓存'/'3').resolve()
    if op=='render':
        if a.out.suffix.lower()!='.mp4':ap.error('视频文件需要 .mp4 扩展名')
        # The editable file retains its playhead, the complete movie does not
        # depend on it. In particular, a click after cancel should still resume.
        data=dict(data,frame=0)
        a.out=a.out.resolve()
        fingerprint=dict(data)
        if native:fingerprint.pop('sound',None)
        job=(a.work or a.out.parent/f'.studio{major()}'/(a.out.stem+'-'+digest(canonical(fingerprint))[:12])).resolve()
        if not a.logged:return timed(a,job,data,clock,argv)
    else:job=a.out.resolve()
    if op=='preview'and not a.frames:a.frames=[1]
    prepare(job,a,data,cache)
    if native:
        from . import ray_export
        folder=ray_export.render(job,a,clock,drive,preview=op=='preview')
        print('DXR',folder,flush=True)
        if a.exr:print('线性 RGBZ',ray_export.exr_path(folder,a,op=='preview'),flush=True)
    if op=='preview':
        if web:print('Preview',drive(job,'preview',a)['title'],job)
        return
    if not web and not native:assemble(job,a,clock,data)
    if op!='render':return
    a.out.parent.mkdir(exist_ok=True,parents=True)
    tmp=a.out.with_name('.'+a.out.stem+'-'+uuid.uuid4().hex+'.pending.mp4')
    try:
        if native:ray_export.mux(folder,tmp,clock,a)
        elif web:
            info=drive(job,'mp4',a,tmp)
            print('WebCodecs',info.get('media'),flush=True)
        else:
            from ..movie import export,state,mode as cycles_mode
            from .resume import mode as note_mode
            opt,meta=state(job)
            a.sound=None;a.software=False
            if a.shutter is None:a.shutter=data['effects']['shutter']
            from copy import copy
            cfg=copy(a);cfg.out=tmp
            current=cycles_mode(job,cfg,meta)
            note_mode(job,current!='全量',current!='缓存')
            export(job,opt,meta,cfg)
        desc=verify(tmp,{'fps':int(clock.fps),'frames':clock.frames},not a.mute,a.width)
        tmp.replace(a.out)
        atomic(job/'render.json',canonical(dict(**desc,backend=a.backend,width=a.width,samples=a.samples,adaptive=a.adaptive,denoise=a.denoise,shutter=a.shutter,
            tier=a.tier if native else None,exr=ray_export.exr_path(folder,a) if a.exr else None)))
    finally:tmp.unlink(missing_ok=True)
    print('MP4',a.out,clock.frames,'frames')

