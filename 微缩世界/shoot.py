"""One-shot controller for miniature productions. Takes are isolated and camera changes
reuse the baked scene. Paths inside a shot are relative to its job directory."""
from pathlib import Path
import argparse,hashlib,json,os,subprocess,sys,shutil,re,time,runpy
from launch import render

ENGINE=Path(__file__).resolve().parent
ROOT=ENGINE.parents[1]
BASE=ROOT/'work/donghu_10'
def read(path):return json.loads(Path(path).read_text(encoding='utf-8-sig'))
def save(p,obj):
 p=Path(p)
 payload=json.dumps(obj,ensure_ascii=False,indent=1,sort_keys=True)
 if not p.is_file() or p.read_text('utf8')!=payload:
  stage=p.with_suffix('.tmp')
  stage.write_text(payload,encoding='utf8');stage.replace(p)
def fingerprint(config,sources):
 h=hashlib.blake2b(digest_size=10)
 h.update(json.dumps(config,sort_keys=True,separators=(',',':')).encode())
 for path in sorted(sources):
  h.update(path.name.encode());h.update(path.read_bytes())
 return h.hexdigest()
def project(destination,src=BASE):
 if destination.exists():raise FileExistsError('请选择新的工程目录 '+str(destination))
 files=['film.json','scene.py','director.cjs','engine.cjs','cargo.cjs','routes.cjs','district.py','parking.py','art.py','foley.py','speech.json','speech-rider.json']
 if not all((src/f).is_file() for f in files):raise FileNotFoundError('模板文件不全 '+str(src))
 destination.mkdir(parents=True)
 for f in files:shutil.copy2(src/f,destination/f)
 for f in ['print','sound']:
  if (src/f).exists():shutil.copytree(src/f,destination/f,ignore=shutil.ignore_patterns('stems','listen','__pycache__'))
 print('新工程',destination)
def decode_opts(p,a,job):
 cfg=read(job/a.config)
 if a.camera:
  lens=read(a.camera)
  cfg['lens']=lens.get('lens',lens)
  if 'exposure'in lens:cfg['exposure']=cfg.get('exposure',.25)+float(lens['exposure'])
 for key in ['seed','density','civilians','breakout']:
  if (value:=getattr(a,key))is not None:cfg[key]=value
 for item in a.set:
  k,sep,v=item.partition('=')
  if not sep or not k or k in ('cast','freeze'):p.error('请按 --set 参数=JSON值 传入')
  try:cfg[k]=json.loads(v)
  except ValueError:p.error('参数值需要使用 JSON 表达式 '+v)
 if a.draft:cfg['sketch']=True
 if not 0<=cfg.get('density',1)<=3 or not 0<=cfg.get('civilians',1)<=1:p.error('density 支持 0 到 3，civilians 支持 0 到 1')
 if 'cast' in cfg or 'freeze' in cfg:p.error('参数中无需指定缓存位置或锁帧')
 if not 0<cfg['lens'].get('scale',85) or not 0<cfg['lens'].get('mm',82):p.error('镜头比例和焦距应大于零')
 if a.voices:cfg['voiceStyle']=a.voices
 if a.speaker_marks is not None:cfg['speakerMarks']=a.speaker_marks
 if cfg.get('voiceStyle','rider')not in ('first','rider','mini','none'):p.error('语音模式错误')
 if a.width%16 or (a.movie and a.width*9%32) or not 160<=a.width<=7680 or not 1<=a.samples<=4096:p.error('静帧宽度应是 16 的倍数，视频宽度应是 32 的倍数，采样数应在 1 至 4096 之间')
 frames=round(cfg.get('duration',10)*cfg.get('fps',30))
 if not all(1<=x<=frames for x in a.frames):p.error(f'帧号范围为 1 到 {frames}')
 return cfg
def bake(job,cfg,root,dry=False):
 # Perspective and lighting never change a pedestrian path or a rigid-body collision.
 action={k:v for k,v in cfg.items()if k not in ('lens','light','exposure','sketch','green','wet','water','steam','signals','birds','voiceStyle','speakerMarks','keyCast','views','bounds','shutter')}
 sources=[*job.glob('*.cjs'),*ENGINE.glob('*.cjs'),*list((ENGINE/'dynamics').glob('*.cjs')),ENGINE/'package-lock.json',ENGINE.parent/'WebGL2/engine.js',*list((ENGINE/'assets/clips').glob('*.glb'))]
 key=fingerprint((action,dry),[s for s in sources if s.name not in ('paths.cjs','review.cjs','inspect.cjs','people-test.cjs','webpress.cjs')])
 folder=root/('plan' if dry else 'motion')/key
 folder.mkdir(exist_ok=True,parents=True)
 data=folder/'input.json'
 save(data,action)
 needs=['rehearsal.json','events.json','tracks.json']+([] if dry else ['cast.json','steps.json','poses.f32'])
 def matches():
  if not (folder/'ok.json').is_file():return False
  stats=read(folder/'ok.json')
  return all((folder/k).is_file() and stats.get(k)==(folder/k).stat().st_size for k in needs)
 if not matches():
  cmd=['node',str(job/'director.cjs'),str(data),str(folder)]+(['--dry'] if dry else [])
  subprocess.run(cmd,cwd=job,env=dict(os.environ,MINI_WORLD_HOME=str(ENGINE)),check=True)
  save(folder/'ok.json',{k:(folder/k).stat().st_size for k in needs})
 else:print('复用调度',key)
 return folder
def scene_for(job,cfg,root,cast,a):
 art=job/'art.py';sys.path.insert(0,str(job))
 if not (job/'print').is_dir() and art.exists():runpy.run_path(str(art))['run']()
 # Visual bakes are independent. They may share skeleton samples but never write
 # motion or water caches into a previous camera test.
 sources=[*job.glob('*.py'),*ENGINE.glob('*.py'),*list((ENGINE/'dynamics').glob('*.py')),*(job/'print').glob('*.png')]
 sources=[s for s in sources if s.name not in ('finish.py','foley.py','soundstage.py','voices.py','batch.py','shoot.py','export.py','scout.py','launch.py','sequence.py','joints.py','audit.py','viewer.py','snapshot.py','publish.py','slate.py','studio.py','traces.py','speakmarks.py','voicebox.py','desk.py') and not s.name.startswith('study')]
 visual={k:v for k,v in cfg.items() if k not in ('lens','exposure','voiceStyle','speakerMarks','keyCast','views','bounds','shutter')}
 key=fingerprint([cast.name,visual],sources)
 gallery=root/'scenes'/key
 cache=gallery/'cache';cache.mkdir(parents=True,exist_ok=True)
 stage=gallery/'scene.blend'
 built=stage.is_file() and (gallery/'ready.json').is_file()
 if built:
  marker=read(gallery/'ready.json')
  built=stage.stat().st_size==marker['bytes']and all((cache/f).is_file() and (cache/f).stat().st_size==n for f,n in marker['bakes'].items())
 if not built:
  for f in ['rehearsal.json','tracks.json','steps.json','events.json','poses.f32','cast.json']:
   src=cast/f;dst=cache/f
   if dst.is_file() and src.samefile(dst):continue
   if not dst.exists():
    try:os.link(src,dst);continue
    except OSError:pass
   shutil.copy2(src,dst)
  opts=dict(cfg,cast=str(cache))
  render(job,log=gallery/'set.log',options=opts,save=str(stage),frames=[],width=a.width,samples=a.samples,blur=True)
  save(gallery/'ready.json',dict(bytes=stage.stat().st_size,lens=cfg['lens'],bakes={p.name:p.stat().st_size for p in cache.glob('*.pc2')}))
 else:print('复用场景',key)
 same=read(gallery/'ready.json')['lens']==cfg['lens']
 if not same or 'exposure' in cfg:
  marker=fingerprint([cfg['lens'],cfg.get('exposure')],[])
  alt=gallery/('camera-'+marker+'.blend')
  receipt=alt.with_suffix('.ok.json')
  digest=lambda f:hashlib.blake2b(f.read_bytes(),digest_size=12).hexdigest()
  if not alt.exists() or not receipt.exists() or read(receipt).get('hash')!=digest(alt) or alt.stat().st_mtime_ns<stage.stat().st_mtime_ns:
   kw={} if same else {'camera':cfg['lens']}
   if 'exposure'in cfg:kw['exposure']=cfg['exposure']
   tmp=alt.with_suffix('.building.blend')
   render(job,load=stage,log=gallery/'lens.log',save=str(tmp),frames=[],width=a.width,samples=a.samples,**kw)
   tmp.replace(alt)
   save(receipt,dict(hash=digest(alt)))
  stage=alt
 return stage,cache

def main():
 from dynamics import __version__
 if sys.argv[1:2]==['studio4']:
  from dynamics.studio4 import main as studio4_main
  return studio4_main(sys.argv[2:])
 if sys.argv[1:2]==['studio']:
  from dynamics.studio3 import main as studio_main
  return studio_main(sys.argv[2:])
 if sys.argv[1:2] and sys.argv[1] in ('lab','scene','movie','compare','review','pack','actor','bind','team','simulate','library','doctor','test','catalog'):
  from dynamics.cli import main as run_dynamics
  return run_dynamics(sys.argv[1:])
 p=argparse.ArgumentParser(description=f'微缩世界 {__version__} · 新建工程、排演、换机位与出片',epilog='用 python shoot.py studio4 desktop 启动 4.0 工作室，studio desktop 启动 3.0，用 python shoot.py studio4 act --help 查看双人中文编排，studio4 --help 查看建模、轨迹、动作检查、合片和渲染路径。动力学子命令有 lab、scene、movie、compare、review、pack、actor、bind、team、simulate、library、doctor、test、catalog。用 python shoot.py actor --help 查看角色参数。')
 p.add_argument('--version',action='version',version=__version__)
 p.add_argument('--job',type=Path,default=Path.cwd(),help='包含 scene.py 和 director.cjs 的工程目录')
 p.add_argument('--new',type=Path,help='将早市模板复制到新目录，保留原工程')
 p.add_argument('--take',default='试镜',help='在 takes 下的版本名')
 p.add_argument('--config',default='film.json')
 p.add_argument('--camera',type=Path,help='替换镜头，支持预演器导出的 JSON')
 p.add_argument('--frames',nargs='+',type=int,default=[])
 p.add_argument('--width',type=int,default=1280);p.add_argument('--samples',type=int)
 p.add_argument('--voices',choices=['rider','first','mini','none'],help='骑手单句、原配音、机械短声或关闭单独对白')
 p.add_argument('--speaker-marks',action=argparse.BooleanOptionalAction,default=None,help='仅在需要时给单句或机械短声开启头部标记')
 p.add_argument('--backend',default='AUTO',choices=['AUTO','CPU','OPTIX','CUDA','HIP','METAL','ONEAPI','WEBGL'])
 p.add_argument('--draft',action='store_true');p.add_argument('--plan',action='store_true',help='只算走位和事件')
 p.add_argument('--seed',type=int);p.add_argument('--density',type=float);p.add_argument('--civilians',type=float);p.add_argument('--breakout',type=float)
 p.add_argument('--set',action='append',default=[],metavar='NAME=JSON')
 p.add_argument('--viewer',action='store_true',help='输出可转动机位的离线网页')
 p.add_argument('--movie',type=Path,help='正式导出 MP4，自动写入项目计时表')
 a=p.parse_args()
 if a.new:
  project(a.new.resolve())
  a.job=a.new
  if not(a.frames or a.movie or a.viewer or a.plan):return
 job=a.job.resolve()
 if not re.fullmatch(r'[\w\-\u4e00-\u9fff]+',a.take):p.error('版本名可用中文、英文、数字、连字符或下划线')
 if a.plan and (a.movie or a.frames or a.viewer):p.error('--plan 单独使用')
 if not(job/'director.cjs').is_file() or not(job/'scene.py').is_file():p.error('通过 --job 指定本地工程，或用 --new 建立工程')
 if a.samples is None:a.samples=2 if a.backend=='WEBGL' else 12
 if a.backend=='WEBGL' and a.samples>8:p.error('WebGL2 预演支持 1 至 8 次时空采样')
 start=time.perf_counter();cfg=decode_opts(p,a,job)
 if a.movie:
  a.movie=a.movie.resolve()
  if a.movie.suffix.lower()!='.mp4':p.error('导出路径须以 .mp4 结尾')
 os.chdir(job)
 root=job/'takes'/a.take
 root.mkdir(parents=True,exist_ok=True)
 cast=bake(job,cfg,root,a.plan)
 print('调度目录',cast,flush=True)
 if a.plan:return
 scene,cache=scene_for(job,cfg,root,cast,a)
 viewSources=[ENGINE/'monitor.js',ENGINE/'snapshot.py',ENGINE/'../WebGL2/miniature.js',ENGINE/'webpress.cjs',ENGINE/'voicebox.py',job/'foley.py',job/'speech.json',job/'speech-rider.json']if a.backend=='WEBGL'else []
 preview=root/'view'/fingerprint([cfg,a.width,a.samples,a.backend,scene.stat().st_mtime_ns],[p for p in viewSources if p.is_file()])
 preview.mkdir(exist_ok=True,parents=True)
 save(preview/'settings.json',cfg)
 state=dict(scene=str(scene),cache=str(cache),preview=str(preview),settings=str(preview/'settings.json'),width=a.width,samples=a.samples,backend=a.backend)
 save(preview/'take.json',state);save(root/'latest.json',state)
 print('三维工程',scene)
 if a.frames:
  def ready(p):
   if not p.is_file() or p.stat().st_size<=1024:return False
   with p.open('rb') as f:
    f.seek(-12,2)
    return f.read(12)==bytes.fromhex('0000000049454e44ae426082')
  pending=[n for n in dict.fromkeys(a.frames)if not ready(preview/('f%04d.png'%n))]
  if pending and a.backend=='WEBGL':
   from publish import webpress
   webpress(state,cfg,stills={str(i):str(preview/('f%04d.png'%i)) for i in pending})
  elif pending:render(job,load=scene,log=preview/'scout.log',width=a.width,samples=a.samples,frames=pending,backend=a.backend,output=str(preview))
  for n in a.frames:print('静帧',preview/('f%04d.png'%n))
 if a.movie:
  mode='续跑' if (preview/'movie-frames.txt').is_file() else '全量'
  backend='WebGL2' if a.backend=='WEBGL' else 'Cycles '+a.backend
  quality='时空采样' if a.backend=='WEBGL' else 'spp 16位'
  cmd=[sys.executable,'-u',str(ENGINE.parent/'渲染计时.py'),'--name',a.movie.stem,'--engine','微缩世界 / '+backend,'--output',str(a.movie),'--mode',mode,'--quality',f'{a.width}×{a.width*9//16} {cfg.get("fps",30)}fps，{a.samples} {quality}','--',sys.executable,'-u',str(ENGINE/'publish.py'),str(preview/'take.json'),str(a.movie)]
  subprocess.run(cmd,check=True)
 if a.viewer:
  from publish import interactive
  interactive(state,cfg,a.movie)
 print('已用 %.2f 秒。版本索引 %s'%(time.perf_counter()-start,root/'latest.json'))
if __name__=='__main__': main()

