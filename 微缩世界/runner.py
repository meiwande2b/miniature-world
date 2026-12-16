"""Headless Blender entry. All command-line paths are absolute."""
import bpy,sys,json,runpy,time,os
from pathlib import Path
here=Path(__file__).resolve().parent
sys.path.insert(0,str(here))
import optics
arg=sys.argv[sys.argv.index('--')+1]
args=json.loads(Path(arg[1:]).read_bytes() if arg.startswith('@') else arg)
job=Path(args['work']);sys.path.insert(0,str(job));os.chdir(job)
st=time.perf_counter()
if args.get('build'):
 project=runpy.run_path(str(job/args.get('script','scene.py')))
 scene=project['build'](args)
else:scene=bpy.context.scene
if args.get('camera'):optics.lens(scene,**args['camera'])
if 'exposure' in args:scene.view_settings.exposure=args['exposure']
if args.get('save'):
 optics.quality(scene,args.get('width',1920),args.get('samples',32),args.get('blur',True))
 optics.save(scene,Path(args['save']))
 if args.get('references'):
  from dynamics.cache import atomic,canonical
  file=Path(args['save']).resolve()
  paths=set()
  for name in bpy.utils.blend_paths(absolute=True,packed=False):
   if not name:continue
   p=Path(name).resolve()
   if not p.is_file():raise FileNotFoundError(f'External reference missing: {p}')
   try:ref=os.path.relpath(p,file.parent)
   except ValueError:ref=str(p)
   paths.add(ref)
  atomic(file.with_suffix(file.suffix+'.deps.json'),canonical(dict(version=1,files=sorted(paths))))
print('Assembly',round(time.perf_counter()-st,2),'s',len(scene.objects),'objects',flush=True)
if args.get('frames'):
 optics.device(scene,args.get('backend','AUTO'));optics.quality(scene,args['width'],args['samples'],args.get('blur',True))
 if 'shutter'in args:scene.render.motion_blur_shutter=float(args['shutter'])
 if args.get('film'):scene.render.image_settings.color_depth='16'
 out=Path(args['output']).resolve();out.mkdir(exist_ok=True,parents=True)
 frames=args['frames']
 prefix=args.get('prefix','f')
 if args.get('fast_png',False) and scene.render.image_settings.file_format=='PNG':
  # Compression effort only. Retain the full colour transform, samples, dimensions and bit depth.
  scene.render.image_settings.compression=0
 ranges=[]
 for frame in frames:
  if ranges and args.get('ranges',False) and frame==ranges[-1][1]+1:
   ranges[-1][1]=frame
  else:ranges.append([frame,frame])
 start,end,stride=scene.frame_start,scene.frame_end,scene.frame_step
 for first,last in ranges:
  t=time.perf_counter()
  if first==last:
   scene.frame_set(first)
   scene.render.filepath=str(out/(prefix+'%04d.png'%first))
   bpy.ops.render.render(write_still=True)
  else:
   # Blender can retain the render graph over an uninterrupted range. Never fill in a
   # missing middle frame by re-rendering surrounding verified output.
   scene.frame_end=max(last,scene.frame_start)
   scene.frame_start=first;scene.frame_end=last;scene.frame_step=1
   scene.render.filepath=str(out/(prefix+'####.png'))
   scene.render.use_overwrite=True
   bpy.ops.render.render(animation=True)
   scene.frame_start=start;scene.frame_end=end;scene.frame_step=stride
  print('Frame',first if first==last else str(first)+'-'+str(last),'/ seconds',round(time.perf_counter()-t,3),flush=True)
print('DONE',round(time.perf_counter()-st,2),'s',flush=True)

