"""Public command bridge. Use shoot.py with one of these subcommands from any working directory."""
from __future__ import annotations
import argparse,json,sys,shutil
from pathlib import Path
from .cache import HERE,ENGINE,canonical,atomic
from .math3 import *

def send(path,payload):atomic(path,canonical(payload))
def read_json(path):return json.loads(Path(path).read_text('utf-8-sig'))
def result_folder(path):
    root=Path(path).expanduser().resolve()
    root.mkdir(parents=True,exist_ok=True)
    return root
def assemble(job,options,args,*,frames=None,target=None):
    from launch import render
    target=target or job/'stage.blend'
    partial=target.with_suffix('.assembling.blend')
    seq=frames if frames is not None else args.frames
    if args.width%16 or args.width<160 or args.samples<1:raise ValueError('画幅宽度应为 16 的倍数，采样数至少为 1')
    render(job,script=str(HERE/'assembly.py'),options=options,save=str(partial),references=True,
         output=str(job/'preview'),width=args.width,samples=args.samples,frames=seq,backend=args.backend,blur=False)
    partial.replace(target)
    partial.with_suffix('.blend.deps.json').replace(target.with_suffix('.blend.deps.json'))
    print('Blender',target)
    return target

def deliver(job,opt,args):
    """Only publish a job descriptor after its requested outputs have been built."""
    kind=opt['type']
    if opt.get('tempo') and kind!='external':
        from .tempo import Clock,apply_output
        from .movie import stage_info
        desc=stage_info(job,opt)
        time=Clock(desc['source_frames'],opt['fps'],opt['tempo'])
        if args.frames and (min(args.frames)<1 or max(args.frames)>time.frames):raise ValueError('慢放镜头帧号范围 1 到 '+str(time.frames))
        apply_output(job,time,opt)
    make_blend=kind in ('library','external') or args.blend or getattr(args,'glb',False) or (args.frames and not getattr(args,'web_only',False))
    web=getattr(args,'viewer',False)or getattr(args,'web_only',False)
    if make_blend:assemble(job,opt,args)
    if kind=='external' and web:
        from .avatar import compile_avatar
        packet=job/'.cache'/'bind-input.npz'
        avatar=compile_avatar(packet,job/'avatar.bin')
        packet.unlink(missing_ok=True)
        print('WebGL2 avatar',job/'avatar.bin',avatar.meta['vertices'],'vertices')
        if avatar.meta['unweighted']:print('未指定骨骼权重的顶点数',avatar.meta['unweighted'],'，预演中会随骨盆移动。')
    if web:
        from .screen import build
        file=build(job,opt)
        if args.frames and getattr(args,'web_only',False):
            from .movie import realtime
            realtime(job,file,args,frames=args.frames)
    from .movie import stage_info
    descriptor=stage_info(job,opt)
    send(job/'settings.json',opt)
    send(job/'project.json',dict(version=2,stage=bool(make_blend),viewer=bool(web),**descriptor))

def take_args(args):
    from .human import generate
    from .library import ACTORS
    from . import recipe
    data=read_json(args.config)if args.config else {}
    cfg=recipe.request(data,clip=args.clip,action=args.action,fps=args.fps,
                       folder=args.config.resolve().parent if args.config else None)
    job=result_folder(args.out)
    opts=dict(fps=cfg['fps'],audio=args.audio,stems=args.stems,framing=cfg.get('framing',{}),portrait=cfg.get('action')=='portrait')
    if cfg.get('tempo'):opts['tempo']=cfg['tempo']
    if cfg.get('camera'):opts['camera']=cfg['camera']
    if cfg.get('camera_path'):opts['camera_path']=cfg['camera_path']
    if args.cmd=='bind':
        if cfg.get('world') is not None:
            opts.update(world=True,effects=cfg.get('effects',True),fx=cfg.get('fx',{}),relief=cfg.get('relief',1.))
        mapping=read_json(args.mapping)if args.mapping else cfg.get('mapping')
        params=dict(mapping=mapping,include_scene=args.include_scene,metres_per_unit=args.metres_per_unit,sole_height=args.sole_height)
        opts.update(type='external',model=str(args.model.resolve(strict=True)),bind=params,recipe=cfg,frames=args.frames,
                    avatar=args.viewer,load=bool(cfg.get('action') in ('haul','carry') or 'cargo' in cfg))
        deliver(job,opts,args)
        result=read_json(job/'measurements.json')['binding']
        print('Mapped',len(result['joints_mm']),'bones. Largest sampled joint offset',round(result['max_mm'],4),'mm')
        if result['max_mm']>4.:print('检查外部骨骼连接或映射，部分采样关节与目标相差 4 毫米以上。')
        return
    spec=dict(data.get('actor',{}))
    if args.style:
        if args.style in ACTORS:spec.update(ACTORS[args.style][1])
        else:spec['style']=args.style
    if args.height is not None:spec['height']=args.height
    if args.avatar:
        from .avatar import Avatar
        subject=Avatar.open(args.avatar)
        if cfg.get('avatar_key'):
            from .cache import digest
            if digest(subject.mesh)!=cfg['avatar_key']:raise ValueError('需选择原场景的角色包，才能恢复机位和动作')
        if args.avatar.resolve()!=(job/'avatar.bin').resolve():subject.save(job/'avatar.bin')
        opts.update(type='avatar',avatar=True,load=False)
    else:
        subject=generate(spec)
        opts.update(type='actor',actor=vars(subject.body),glb=args.glb,detail=args.detail)
    tk,pre,load=recipe.evaluate(subject.rig,cfg)
    replay=None
    if cfg.get('world') is not None:
        from .coupling import coupled
        if not isinstance(cfg['world'],dict):raise ValueError('world must contain the scene configuration')
        tk,replay=coupled(subject.rig,tk,cfg['world'],load=load,cache=job/'.cache')
        opts.update(world=True,effects=cfg.get('effects',True),fx=cfg.get('fx',{}),relief=cfg.get('relief',1.))
        send(job/'replay.json',replay)
        print('Interaction',replay['stats'])
    if not opts.get('tempo') and args.frames and (min(args.frames)<1 or max(args.frames)>len(tk)):raise ValueError('帧号范围 1 到 '+str(len(tk)))
    opts['load']=load is not None
    if args.avatar:
        cfg.pop('actor',None)
        cfg['avatar']='avatar.bin'
    else:cfg['actor']=vars(subject.body)
    recipe.save(job,subject.rig,cfg,tk,pre,load,model=subject.meta['source'] if args.avatar else None)
    if replay is not None:
        send(job/'events.json',sorted([*tk.events,*replay['events']],key=lambda e:e['second']))
    if not args.avatar:send(job/'actor.json',vars(subject.body))
    print('Action',tk.name,len(tk),'samples',len(tk.names),'bones',job)
    if args.audio:
        from .acoustics import performance
        performance(job/'mix.wav',opts,[tk],[subject.rig],load,mass=tk.info.get('load_kg',13.),stems=args.stems,replay=replay)
    deliver(job,opts,args)

def team_args(args):
    from .library import ACTORS
    from .cooperate import paired
    from .human import generate
    from .recipe import MOCAP
    from .acoustics import performance
    cfg=read_json(args.config)if args.config else {}
    cast=args.pair or cfg.get('pair') or ['crew','track']
    if len(cast)!=2 or any(k not in ACTORS for k in cast):raise ValueError('select two local actors')
    specs=[ACTORS[k][1]for k in cast]
    rigs=[generate(spec).rig for spec in specs]
    fps=args.fps or cfg.get('fps',30)
    if int(fps)!=fps or not 10<=fps<=120:raise ValueError('invalid team rate')
    kg=args.mass if args.mass is not None else cfg.get('kg',32.)
    if not 0.<=kg<=96.:raise ValueError('expected a load in the 0–96 kg animation range')
    job=result_folder(args.out)
    team=paired(*rigs,fps=fps,mass=kg)
    if not cfg.get('tempo') and args.frames and not 1<=min(args.frames)<=max(args.frames)<=len(team.position):raise ValueError('invalid frame selection')
    team.save(job)
    atomic(job/'credits.txt',('MakeHuman Community, CC0. https://www.makehumancommunity.org/about/license.html\n'+MOCAP).encode('utf8'))
    send(job/'recipe.json',dict(cfg,pair=cast,fps=fps,kg=kg))
    print('Team',cast,team.stats['frames'],'frames. Peak grip residuals in mm',team.stats['grip_error_mm'])
    opts=dict(type='team',cast=specs,fps=int(fps),audio=args.audio,stems=args.stems,detail=args.detail,
              framing=cfg.get('framing',{}),camera_path=cfg.get('camera_path'))
    if cfg.get('tempo'):opts['tempo']=cfg['tempo']
    if cfg.get('camera'):opts['camera']=cfg['camera']
    if args.audio:performance(job/'mix.wav',opts,team.takes,rigs,team,mass=kg,stems=args.stems)
    deliver(job,opts,args)

def simulate_args(args):
    from .breakage import bake,validate
    data=read_json(args.config)
    job=result_folder(args.out)
    info={}
    if 'stats'in data and 'version'in data and not args.rebuild:
        replay=validate(data);info['source']='replay'
    else:
        replay=bake(data.get('config',data),cache=job/'.cache',rebuild=args.rebuild,meta=info)
    if not data.get('tempo') and args.frames and (min(args.frames)<1 or max(args.frames)>round(replay['duration']*replay['fps'])):
        raise ValueError('frame outside replay duration')
    if int(replay['fps'])!=replay['fps']:raise ValueError('Blender export expects integer frame rates')
    send(job/'replay.json',replay)
    send(job/'events.json',replay['events'])
    print('Physics',info,replay['stats'],job)
    fx=dict(data.get('fx',{}))
    if args.apic:
        from .liquid3d import bake as liquid
        if args.no_fx or not replay.get('water'):raise ValueError('三维水面需要启用特效且回放中有水池')
        path=liquid(job/'replay.json',job/'fluid',resolution=args.apic,start=args.water_start)
        fx['liquids']={replay['water'][0]['id']:str(path)}
        fx.setdefault('liquid_detail',1.)
        fx.setdefault('crest_gain',.676)
        print('3D surface',path)
    options=dict(type='physics',fps=replay['fps'],effects=not args.no_fx,fx=fx,audio=args.audio,stems=args.stems,framing=data.get('framing',{}),
                 relief=args.relief if args.relief is not None else data.get('relief',1.))
    if data.get('tempo'):options['tempo']=data['tempo']
    if data.get('camera'):options['camera']=data['camera']
    if data.get('camera_path'):options['camera_path']=data['camera_path']
    if args.audio:
        from .acoustics import render,Listener
        from .staging import physics_camera
        cam=physics_camera(options,replay)
        render(replay,job/'mix.wav',listener=Listener(cam.eye,cam.aim,cam.fps),stems=args.stems,tempo=options.get('tempo'))
    deliver(job,options,args)

def character_library(args):
    from .library import ACTORS,ACTIONS,create_action
    from .human import generate
    from .retarget import read
    from .contact import solve
    from .detail import expression
    job=result_folder(args.out)
    for name,(_,spec) in ACTORS.items():
        m=generate(spec);folder=job/name
        tr=read('Female1_A01'if name=='track'else 'Male1_A1')
        tk=solve(m.rig,tr,grip={'l':.264,'r':.264},channels=expression(len(tr),tr.fps))
        tk.save(folder/'neutral.npz')
        for key in ACTIONS:
            take,_,load=create_action(m,key)
            take.save(folder/(key+'.npz'))
            if load:
                send(folder/(key+'-load.json'),dict(size=load.size,position=load.position,rotation=continuous(quaternion(load.rotation)),rail=load.grip_shape()))
    options={'type':'library','styles':list(ACTORS),'motions':list(ACTIONS),'fps':30,'audio':False,
             'detail':args.detail,'thumbnails':args.thumbnails,'backend':args.backend}
    deliver(job,options,args)
def doctor():
    import os,subprocess
    from .native import library
    import launch
    snapshot={'python':sys.version.split()[0],'numpy':np.__version__,'blender':None,
              'node':shutil.which('node'),'ffmpeg':shutil.which('ffmpeg'),'ffprobe':shutil.which('ffprobe'),
              'pil_webp':False,'chrome':None,
              'puppeteer':None,'rapier':(ENGINE/'node_modules/@dimforge/rapier3d-compat/dist/rapier.cjs').is_file(),
              'native':bool(library()) and os.getenv('MINI_NATIVE','1').lower()not in ('0','false','off'),
              'bvh':len(list((ENGINE/'assets/mocap').glob('*.bvh.gz'))),
              'effects':len(list((ENGINE/'assets/acoustics').glob('*.wav')))}
    try:snapshot['blender']=str(launch.executable())
    except RuntimeError:pass
    try:
        from PIL import features
        snapshot['pil_webp']=features.check('webp')
    except ImportError:pass
    if snapshot['node']:
        result=subprocess.run([snapshot['node'],'-e',
              "const b=require('./browser.cjs');console.log(JSON.stringify({chrome:b.executable(),puppeteer:b.driver()}))"],
              cwd=ENGINE,capture_output=True,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
        if result.returncode==0:snapshot.update(json.loads(result.stdout))
    print(json.dumps(snapshot,ensure_ascii=False,indent=1))
    missing=[k for k,v in snapshot.items() if not v and k!='native']
    if missing:raise SystemExit('以下功能的依赖未就绪，请按需补齐 '+', '.join(missing))
    return snapshot

def main(argv=None):
    argv=list(sys.argv[1:] if argv is None else argv)
    if argv[:1]==['pack']:
        from .portable import main as pack
        return pack(argv[1:])
    if argv[:1]==['review']:
        from .review import main as review
        return review(argv[1:])
    if argv[:1]==['compare']:
        from .compare import main as compare
        return compare(argv[1:])
    if argv[:1]==['movie']:
        from .movie import main as movie
        return movie(argv[1:])
    if argv[:1]==['scene']:
        gate=argparse.ArgumentParser(prog='shoot.py scene',description='从实验室导出的 JSON 恢复角色、双人协作或物理场景，并生成 Blender 工程')
        gate.add_argument('file',type=Path)
        gate.add_argument('--out',type=Path)
        gate.add_argument('--avatar',type=Path,help='后续复用的外部角色包。默认按 JSON 记录的同目录文件名查找')
        gate.add_argument('--audio',action='store_true',help='生成拟音')
        gate.add_argument('--stems',action='store_true',help='生成拟音，同时保存分轨')
        gate.add_argument('--viewer',action='store_true',help='同时生成独立 HTML 预演页')
        gate.add_argument('--web-only',action='store_true',help='只生成独立 HTML 预演和数据，不启动 Blender')
        gate.add_argument('--frames',type=int,nargs='+',default=[])
        gate.add_argument('--width',type=int,default=1280)
        gate.add_argument('--samples',type=int,default=12)
        gate.add_argument('--backend',choices=['AUTO','OPTIX','CUDA','CPU','HIP','ONEAPI','METAL'],default='AUTO')
        job=gate.parse_args(argv[1:])
        data=read_json(job.file)
        if data.get('avatar') or job.avatar:
            if data.get('pair') or not any(k in data for k in ('clip','action','sequence')):
                gate.error('仅单人动作工程可指定角色包')
            if not job.web_only:print('外部角色包使用实时预演。需要原材质的 Blender 场景时，使用 bind 原始模型 --config 场景.json')
            file=job.avatar or job.file.resolve().parent/Path(data['avatar']).name
            if not file.is_file():gate.error('未找到角色包。用 --avatar 选择生成这个实验室的 bin 文件')
            cmd=['actor','--avatar',str(file),'--config',str(job.file)]
            job.web_only=True
        elif data.get('pair')or data.get('action')=='team':cmd=['team','--config',str(job.file)]
        elif data.get('actor')or data.get('clip')or data.get('sequence')or data.get('action'):cmd=['actor','--config',str(job.file)]
        elif data.get('version')==2 or any(k in data for k in ('panels','props','terrain','config')):cmd=['simulate',str(job.file)]
        else:gate.error('未识别实验室场景')
        out=job.out or job.file.with_name(job.file.stem+'-工程')
        cmd+=['--web-only' if job.web_only else '--blend','--out',str(out),'--width',str(job.width),'--samples',str(job.samples),'--backend',job.backend]
        if job.audio:cmd.append('--audio')
        if job.stems:cmd.append('--stems')
        if job.viewer:cmd.append('--viewer')
        if job.frames:cmd+=['--frames',*map(str,job.frames)]
        return main(cmd)
    from .library import ACTORS,ACTIONS
    from .human import STYLES
    from . import __version__
    p=argparse.ArgumentParser(description=f'微缩世界 {__version__} · 动力学与角色资产')
    sub=p.add_subparsers(dest='cmd',required=True)
    sub.add_parser('pack',help='打包可移动的镜头工程')
    sub.add_parser('review',help='解码核对画面与混音')
    sub.add_parser('compare',help='并排比较相同时间轴的两个 MP4')
    sub.add_parser('movie',help='从已求解的动力学工程导出 MP4')
    sub.add_parser('scene',help='自动识别实验室 JSON，并恢复为可编辑工程')
    sub.add_parser('doctor',help='检查本地运行环境')
    sub.add_parser('test',help='执行动作、结构、地面和浅水回归')
    sub.add_parser('catalog',help='列出本机离线动捕')
    q=sub.add_parser('lab',help='生成离线交互测试台')
    q.add_argument('--out',type=Path,required=True,help='输出 HTML')
    q.add_argument('--cache',type=Path)
    q.add_argument('--avatar',type=Path,help='为外部角色单独生成离线动作与互动测试页，输入 bind --viewer 生成的 avatar.bin')
    a=sub.add_parser('actor',help='动作迁移或导入测试台角色数据')
    d=sub.add_parser('bind',help='将动作迁移到带有变形骨架的 GLB、glTF 或 FBX 并保存新 Blender 工程')
    d.add_argument('model',type=Path)
    d.add_argument('--mapping',type=Path,help='从标准骨骼名到模型骨骼名的 JSON 对照表')
    d.add_argument('--include-scene',action='store_true',help='一并显示文件中未绑定的独立物体')
    d.add_argument('--metres-per-unit',type=float)
    d.add_argument('--sole-height',type=float,help='可选的脚踝距离地面高度，单位为米')
    d.add_argument('--viewer',action='store_true',help='同时生成独立预演和可换动作的 avatar.bin')
    a.add_argument('--avatar',type=Path,help='使用 bind --viewer 编译好的 avatar.bin。直接进行 WebGL2 预演')
    a.add_argument('--style',choices=STYLES)
    a.add_argument('--height',type=float)

    a.add_argument('--detail',type=int,choices=[0,1,2],default=1)
    for q in (a,d):
        q.add_argument('--config',type=Path)
        q.add_argument('--fps',type=int)
        mode=q.add_mutually_exclusive_group()
        mode.add_argument('--clip',help='BVH、GLB 文件或本地片段名')
        mode.add_argument('--action',choices=ACTIONS)
    a.add_argument('--glb',action='store_true',help='同时导出便携角色')
    t=sub.add_parser('team',help='双人共用载荷与四点握持')
    t.add_argument('--config',type=Path)
    t.add_argument('--pair',choices=ACTORS,nargs=2,metavar=('LEFT','RIGHT'))
    t.add_argument('--mass',type=float)
    t.add_argument('--fps',type=int)
    t.add_argument('--detail',type=int,choices=[0,1,2],default=1)
    b=sub.add_parser('simulate',help='计算结构回放或加载测试台导出的物理数据')
    b.add_argument('config',type=Path)
    b.add_argument('--no-fx',action='store_true')
    b.add_argument('--relief',type=float,help='脆性断面的凹凸程度。范围 0 至 1.5')
    b.add_argument('--apic',type=int,help='第一个矩形水池的体积网格精度，建议先试 76')
    b.add_argument('--water-start',type=int,default=1,help='三维液体开始预计算的帧，之前保持初始水面')
    b.add_argument('--rebuild',action='store_true',help='重新求解，忽略已导出的回放')
    c=sub.add_parser('library',help='生成三套角色和多组动作的 Blender 资产库')
    c.add_argument('--detail',type=int,choices=[0,1,2],default=1)
    c.add_argument('--thumbnails',action='store_true',help='给每个 Blender 角色和动作资产烘焙缩略图')
    for q in [a,b,c,d,t]:
        q.add_argument('--out',type=Path,required=True,help='工程输出目录')
        q.add_argument('--frames',nargs='+',type=int,default=[])
        q.add_argument('--width',type=int,default=1280)
        q.add_argument('--samples',type=int,default=12)
        q.add_argument('--backend',choices=['AUTO','OPTIX','CUDA','CPU','HIP','ONEAPI','METAL'],default='AUTO')
        if q!=c:
            if q!=d:q.add_argument('--blend',action='store_true')
            q.add_argument('--audio',action='store_true')
            q.add_argument('--stems',action='store_true',help='生成拟音，同时保存分轨')
    for q in [a,t,b]:
        q.add_argument('--viewer',action='store_true',help='输出可离线播放的三维预演页')
        q.add_argument('--web-only',action='store_true',help='用 WebGL2 输出预演页和指定帧')
    args=p.parse_args(argv)
    if getattr(args,'stems',False):args.audio=True
    if args.cmd=='actor' and args.avatar:
        if args.style or args.height is not None:p.error('外部角色包使用原有的体型与骨架')
        args.web_only=True
    if getattr(args,'web_only',False):
        if args.blend or getattr(args,'glb',False) or getattr(args,'apic',None):p.error('只预演时请去掉 --blend、--glb 或 --apic')
        if args.frames and args.samples==12:args.samples=2
    if args.cmd=='lab':
        from .studio import build
        if args.out.suffix.lower()!='.html':p.error('lab 输出文件须为 .html')
        print(build(args.out,args.cache or args.out.parent/'.dynamics-cache',avatar=args.avatar))
    elif args.cmd in ('actor','bind'):take_args(args)
    elif args.cmd=='team':team_args(args)
    elif args.cmd=='simulate':simulate_args(args)
    elif args.cmd=='library':character_library(args)
    elif args.cmd=='doctor':doctor()
    elif args.cmd=='test':
        from .checks import run
        run()
    elif args.cmd=='catalog':
        for n in read_json(ENGINE/'assets/mocap/catalog.json'):print(n)
        print('动作预设',' '.join(ACTIONS))
        print('体型预设',' '.join(STYLES))
if __name__=='__main__':main()
