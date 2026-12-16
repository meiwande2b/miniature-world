"""Produce a single offline WebGL2 shot with actual meshes and motion.
The optional reference MP4 is linked next to it. Free camera mode is self-contained.
"""
from pathlib import Path
import argparse,base64,os,json,gzip,hashlib,time,io,sys,subprocess,shutil,html
from PIL import Image
from urllib.parse import quote
from launch import here
def read(p):return json.loads(Path(p).read_text('utf-8-sig'))
def pack_json(d):
 return json.dumps(d,ensure_ascii=False,separators=(',',':')).replace('<',r'\u003c')
def b64(d):return base64.b64encode(d).decode('ascii')
def snapshot(job,scene,cache):
 inputs=[scene,here/'snapshot.py',here/'people.py',here/'kit.py',cache/'poses.f32',cache/'cast.json',*cache.glob('*.pc2')]
 signature=[(f.name,f.stat().st_size,f.stat().st_mtime_ns) for f in inputs if f.is_file()]
 tag=hashlib.blake2b(pack_json(signature).encode(),digest_size=8).hexdigest()
 dest=job/'takes'/'WebGL'/tag
 if (dest/'model.json').is_file():return dest
 dest.mkdir(parents=True,exist_ok=True)
 exe=os.environ.get('MINI_BLENDER')or here.parents[1]/'work/render_tools/blender-4.5.3-windows-x64/blender.exe'
 if not Path(exe).is_file():exe=shutil.which('blender')
 if not exe:raise FileNotFoundError('Please set MINI_BLENDER')
 cmd=[str(exe),'-b','--factory-startup','-noaudio','-t','3',str(scene),'--python-exit-code','11','-P',str(here/'snapshot.py'),'--',pack_json(dict(output=str(dest),cache=str(cache)))]
 subprocess.run(cmd,cwd=job,check=True)
 return dest
def compress(file):
 result=file.with_suffix('.gz')
 if result.exists()and result.stat().st_mtime_ns>=file.stat().st_mtime_ns:
  return b64(result.read_bytes())
 data=gzip.compress(file.read_bytes(),compresslevel=4,mtime=0)
 tmp=result.with_suffix('.part');tmp.write_bytes(data);tmp.replace(result)
 return b64(data)
def atlas(paths,cap):
 # Keep the original print design. The array texture sampler restores each panel's aspect.
 textures=[];extra={}
 def src(file,photo=True):
  with Image.open(file)as im:
   mode=im.convert('RGB')
   mode=mode.resize((cap,cap),Image.Resampling.LANCZOS)
   buf=io.BytesIO()
   if photo:mode.save(buf,'JPEG',quality=88,subsampling=0)
   else:mode.save(buf,'PNG',compress_level=4)
   return 'data:image/'+('jpeg' if photo else 'png')+';base64,'+b64(buf.getvalue())
 for f in paths:textures.append(src(f,not f.endswith('.png')))
 for i,path in enumerate(paths):
  if '_Diffuse.'not in path:continue
  normal=Path(path.replace('_Diffuse.', '_nor_gl.'))
  if normal.exists():
   extra[i]=len(textures)
   textures.append(src(normal))
 return textures,extra
def build(job,scene,cache,dest,video=None,title='微缩世界',config=None,source=None,poster=None,sound=None):
 start=time.perf_counter()
 job,scene,cache,dest=[Path(p).resolve()for p in (job,scene,cache,dest)]
 source=Path(source).resolve()if source else snapshot(job,scene,cache)
 params=read(source/'model.json')
 params['title']=title
 params['config']={k:v for k,v in (config or {}).items() if k in ('wet','light','breakout','seed','density','civilians','exposure','bounds','keyCast','views','speakerMarks','voiceStyle')}
 params['events']=read(cache/'events.json') if (cache/'events.json').is_file()else []
 params['video']=quote(os.path.relpath(video,dest.parent).replace(os.sep,'/'),safe='/')if video else ''
 params['textureSize']=640
 textures,more=atlas(params.pop('files'),params['textureSize'])
 for m in params['materials']:m[11]=more.get(int(m[5]),-1) if m[7]==1 else -1
 if sound:
  speech=Path(sound).with_suffix('.voice.json')
  if speech.is_file()and params['config'].get('voiceStyle') in ('rider','mini'):
   params['voices']=read(speech)
  pcm=subprocess.check_output(['ffmpeg','-v','error','-i',str(sound),'-ac','2','-ar','48000','-b:a','160k','-f','mp3','pipe:1'])
  params['sound']='data:audio/mpeg;base64,'+b64(pcm)
 if poster:
  params['poster']='data:image/'+('png'if str(poster).lower().endswith('png')else'jpeg')+';base64,'+b64(Path(poster).read_bytes())
 def js(p):return Path(p).read_text('utf8')
 page=js(here/'monitor.html')
 payload={}
 for lyr in params['layers']:
  name=lyr['name']
  for suffix in ['V','I']:payload[name+suffix]=compress(source/(name+suffix+'.bin'))
 for name in ('joints','height','spray'):
  file=source/(name+'.bin')
  if file.exists():payload[name]=compress(file)
 page=page.replace('<!--NAME-->',html.escape(title))
 scripts=[js(here.parent/'WebGL2'/'engine.js'),js(here.parent/'WebGL2'/'miniature.js'),js(here/'monitor.js')]
 page=page.replace('/*CONTROLLER*/','\n'.join(scripts)).replace('/*MANIFEST*/',pack_json(params)).replace('/*TEXTURES*/',pack_json(textures)).replace('/*BINARY*/',pack_json(payload))
 dest.parent.mkdir(exist_ok=True,parents=True)
 partial=dest.with_suffix('.part')
 partial.write_text(page,encoding='utf8')
 partial.replace(dest)
 print('Offline take',dest,round(dest.stat().st_size/1048576,2),'MB',round(time.perf_counter()-start,1),'s')
if __name__=='__main__':
 p=argparse.ArgumentParser()
 p.add_argument('--scene',type=Path,required=True);p.add_argument('--cache',type=Path,required=True)
 p.add_argument('--config',type=Path);p.add_argument('--dest',type=Path,required=True);p.add_argument('--video',type=Path)
 p.add_argument('--job',type=Path,default=Path.cwd());p.add_argument('--source',type=Path);p.add_argument('--title',default='微缩世界')
 p.add_argument('--poster',type=Path);p.add_argument('--sound',type=Path)
 args=vars(p.parse_args())
 args['config']=read(args['config']) if args['config']else {}
 build(**args)

