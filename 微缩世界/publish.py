"""Encode a locked take. shoot.py invokes this entry under the project timer."""
from pathlib import Path
import sys,os,json,runpy,subprocess,hashlib
import batch,finish
ENGINE=Path(__file__).resolve().parent
def soundtrack(take,cfg,source=None):
 from viewer import read,snapshot
 job=Path.cwd()
 sys.path.insert(0,str(job))
 where=Path(take['preview'])
 cache=Path(take['cache'])
 style=cfg.get('voiceStyle','rider')
 audio=where/'mix.wav'
 meta=None;ac=None
 if style in ('mini','rider'):
  source=source or snapshot(job,Path(take['scene']),cache)
  meta=source/'model.json'
  if cfg.get('speakerMarks',False):ac=where/'speaker.ass'
 src=[job/'foley.py',job/'speech.json',job/'speech-rider.json',ENGINE/'soundstage.py',ENGINE/'voicebox.py',ENGINE/'speakmarks.py',
  *[p for p in (job/'sound').rglob('*') if p.is_file()and p.suffix in ('.mp3','.wav')and 'stems'not in p.parts],
  *cache.glob('*.json')]
 if meta:src.append(meta)
 stamp=json.dumps([style,bool(ac),[(p.name,p.stat().st_size,p.stat().st_mtime_ns)for p in sorted(src)if p.is_file()]],ensure_ascii=False)
 digest=hashlib.blake2b(stamp.encode(),digest_size=10).hexdigest()
 record=where/'sound.key'
 if not(audio.is_file()and audio.stat().st_size>44 and record.is_file()and record.read_text('utf8')==digest and (not ac or ac.is_file())):
  mix=runpy.run_path('foley.py')['mix']
  if style=='first':mix(take['cache'],str(audio),style=style)
  else:mix(take['cache'],str(audio),style=style,camera=read(meta)['camera'] if meta else None)
  if ac:
   from speakmarks import prepare
   prepare(cache,meta,audio.with_suffix('.voice.json'),ac)
  record.write_text(digest,encoding='utf8')
 return audio,ac
def interactive(take,cfg,video=None):
 from viewer import build,snapshot
 stage=Path(take['scene']);c=Path(take['cache']);where=Path(take['preview'])
 dest=where/'三维预演.html'
 source=snapshot(Path.cwd(),stage,c)
 sound,_=soundtrack(take,cfg,source)
 build(Path.cwd(),stage,c,dest,title=Path.cwd().name,config=cfg,source=source,sound=sound,video=video)
 return dest
def webpress(take,cfg,stills=None,output=None,audio=None):
 from viewer import build
 where=Path(take['preview'])
 page=where/'三维预演.html'
 if not take.get('html'):
  page=interactive(take,cfg)
 else:page=Path(take['html'])
 if not page.is_file():raise FileNotFoundError(page)
 options=dict(html=str(page.resolve()),width=take['width'],height=take['width']*9//16,
  samples=take['samples'],shutter=cfg.get('shutter',.32),stills=stills)
 if output:
  output.parent.mkdir(parents=True,exist_ok=True)
  tmp=output.with_suffix('.building.mp4')
  options.update(output=str(tmp),audio=str(audio.resolve()))
 subprocess.run(['node',str(ENGINE/'webpress.cjs'),json.dumps(options,ensure_ascii=False)],check=True)
 if output:
  lib=['ffprobe','-v','error','-show_entries','stream=width,height,duration,nb_frames,codec_type,start_time,avg_frame_rate','-of','json',str(tmp)]
  streams=json.loads(subprocess.check_output(lib))['streams']
  video=next(s for s in streams if s['codec_type']=='video')
  audio=next(s for s in streams if s['codec_type']=='audio')
  fps=cfg.get('fps',30);count=round(fps*cfg.get('duration',10))
  numer,denom=map(int,video['avg_frame_rate'].split('/'))
  if abs(numer/denom-fps)>1e-6 or int(video.get('nb_frames',0))!=count or int(video.get('width',0))!=take['width'] or any(abs(float(s['start_time']))>.001 or abs(float(s['duration'])-count/fps)>.015 for s in (video,audio)):
   raise RuntimeError('帧数或时间戳不符 '+str(streams))
  tmp.replace(output)
def publish(index,output):
 take=json.loads(index.read_text('utf8'));cfg=json.loads(Path(take['settings']).read_text('utf8'))
 where=Path(take['preview'])
 fps=cfg.get('fps',30);count=round(fps*cfg.get('duration',10))
 width=take['width'];backend=take.get('backend','AUTO')
 audio,accents=soundtrack(take,cfg)
 if backend=='WEBGL':
  return webpress(take,cfg,output=output,audio=audio)
 directory=batch.sequence(Path.cwd(),take['scene'],take['cache'],work=where/'sequence',width=width,
  samples=take['samples'],fps=fps,count=count,log=where/'movie.log',backend=backend)
 os.chdir(where)
 finish.encode(directory,audio,output,width=width,fps=fps,count=count,sharp=.182,accents=accents)
if __name__=='__main__':publish(Path(sys.argv[1]).resolve(),Path(sys.argv[2]).resolve())

