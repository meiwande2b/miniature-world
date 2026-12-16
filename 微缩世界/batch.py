"""Resumable batch for self-contained shots. A different scene, cache or quality has its own directory."""
from pathlib import Path
import time,hashlib,json,struct,os,zlib
from launch import render
def valid_frame(file,width,deep=False):
 if not file.is_file():return False
 try:
  with file.open('rb')as f:
   b=f.read(28)
   if not b.startswith(b'\x89PNG\r\n\x1a\n') or struct.unpack('>II',b[16:24])!=(width,width*9//16) or b[24]!=16:return False
   f.seek(-12,2)
   if f.read(12)!=bytes.fromhex('0000000049454e44ae426082'):return False
   if not deep:return True
   f.seek(8)
   end=file.stat().st_size
   data_seen=False
   while f.tell()<end:
    size,name=struct.unpack('>I4s',f.read(8))
    if size>end-f.tell()-4:return False
    if name==b'IDAT':data_seen=True
    crc=zlib.crc32(name)
    while size:
     n=min(1048576,size);part=f.read(n)
     if len(part)!=n:return False
     crc=zlib.crc32(part,crc);size-=n
    if crc!=struct.unpack('>I',f.read(4))[0]:return False
    if name==b'IEND':return data_seen and f.tell()==end
   return False
 except (OSError,struct.error,IndexError):return False
def stamp(p):
 p=Path(p)
 s=p.stat()
 return [p.name,s.st_size,s.st_mtime_ns]
def invalid_frames(out,frames,width):
 # CRC verification includes cached PNGs. Check independent files concurrently in the
 # original request order, with a small worker pool to avoid a saturated disk queue.
 def check(n):return valid_frame(out/('f%04d.png'%n),width,deep=True)
 if len(frames)<12:return [n for n in frames if not check(n)]
 from concurrent.futures import ThreadPoolExecutor
 with ThreadPoolExecutor(max_workers=3,thread_name_prefix='frame-crc') as pool:
  return [n for n,ok in zip(frames,pool.map(check,frames)) if not ok]
def dependencies(scene,extra=()):
 # The Blender adapter can emit its actual external file references. Keep these paths
 # relative to the saved scene so a self-contained job remains movable.
 scene=Path(scene).resolve()
 manifest=scene.with_suffix(scene.suffix+'.deps.json')
 paths={Path(p).resolve()for p in extra}
 if manifest.is_file():
  doc=json.loads(manifest.read_bytes())
  if doc['version']!=1:raise ValueError('unknown Blender dependencies format')
  paths.update((scene.parent/p).resolve()for p in doc['files'])
 return [[str(p),*stamp(p)[1:]] for p in sorted(paths)]

def plan(job,scene,cache,work='frames',width=2560,samples=64,fps=30,dependencies_extra=(),**settings):
 job=Path(job).resolve();f=(job/scene).resolve();c=(job/cache).resolve()
 files=[stamp(p) for p in sorted(c.rglob('*.pc2'))]
 extra=[job/p for p in dependencies_extra]
 references=dependencies(f,extra)
 files.extend(references)
 for folder in [job/'print',Path(__file__).parent/'assets']:
  files.extend(stamp(p)for p in sorted(folder.glob('*'))if p.is_file() and p.suffix in ('.png','.jpg','.hdr'))
 env={'scene':stamp(f),'width':width,'samples':samples,'settings':settings,'fps':fps,'caches':files}
 tag=hashlib.blake2b(json.dumps(env,sort_keys=True).encode(),digest_size=8).hexdigest()
 return job/work/tag,env,references

def sequence(job,scene,cache,work='frames',width=2560,samples=64,fps=30,count=300,selected=None,log='batch.log',priority=None,dependencies_extra=(),**settings):
 job=Path(job).resolve();f=(job/scene).resolve()
 out,env,references=plan(job,scene,cache,work,width,samples,fps,dependencies_extra,**settings)
 extra=[job/p for p in dependencies_extra]
 out.mkdir(exist_ok=True,parents=True)
 (out/'settings.json').write_text(json.dumps(env,ensure_ascii=False,indent=1),encoding='utf8')
 frameNumbers=list(dict.fromkeys(selected if selected is not None else range(1,count+1)))
 if not frameNumbers or not all(isinstance(n,int) and 1<=n<=count for n in frameNumbers):raise ValueError('invalid render range')
 if priority:frameNumbers=list(dict.fromkeys([i for i in priority if i in frameNumbers]+frameNumbers))
 missing=invalid_frames(out,frameNumbers,width)
 print('Sequence',out,'cached',len(frameNumbers)-len(missing),'render',len(missing),flush=True)
 (job/Path(log).parent/(Path(log).stem+'-frames.txt')).write_text(str(out),encoding='utf8')
 elapsed=time.perf_counter()
 if missing:
  options=dict(ranges=True,fast_png=True)
  options.update(settings)
  render(job,load=f,log=log,width=width,samples=samples,frames=missing,prefix='f',film=True,output=str(out),**options)
 if stamp(f)!=env['scene'] or dependencies(f,extra)!=references:
  raise RuntimeError('scene resources changed during render')
 bad=invalid_frames(out,missing,width)
 if bad:raise RuntimeError('Frames incomplete: '+str(bad))
 print('Sequence verified',len(frameNumbers),'frames',round(time.perf_counter()-elapsed,3),'s',flush=True)
 return out

