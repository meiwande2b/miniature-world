"""Pack real Blender meshes, bone palettes, camera curves & PC2 water into a seekable WebGL take.
Only reads the .blend in a clean background process. The source file is never saved.
"""
from pathlib import Path
import bpy,sys,numpy as np,os,json,struct,time,math
from mathutils import Vector
here=Path(__file__).resolve().parent
sys.path.insert(0,str(here))
import people
arg=json.loads(sys.argv[sys.argv.index('--')+1])
out=Path(arg['output']);out.mkdir(parents=True,exist_ok=True)
cache=Path(arg['cache'])
scene=bpy.context.scene
fps=scene.render.fps/scene.render.fps_base
frames=scene.frame_end-scene.frame_start+1
scene.frame_set(scene.frame_start)
start=time.perf_counter()
def read(path):return json.loads(Path(path).read_text('utf8'))
def pathof(p):return Path(bpy.path.abspath(p)).resolve()
def rounded(x):return np.round(np.asarray(x,float),6).tolist()
def write(name,a):
 a=np.ascontiguousarray(a)
 with (out/(name+'.bin')).open('wb')as f:f.write(a.tobytes())
def collision_cache(p,verts):
 with p.open('rb')as f:
  tag,rev,n,beg,stride,count=struct.unpack('<12siiffi',f.read(32))
 if not tag.startswith(b'POINTCACHE2') or n!=verts or count<frames:raise ValueError('Unexpected PC2 layout '+str(p))
 return np.memmap(str(p),mode='r',dtype='<f',offset=32,shape=(count,n,3))[:frames]
def data(seq,field,shape,dtype=np.float32):
 x=np.empty((len(seq),*shape),dtype=dtype);seq.foreach_get(field,x.ravel());return x
def dynamic_object(o):return bool(o and (o.animation_data or dynamic_object(o.parent)))
def images(mat):
 return [n for n in mat.node_tree.nodes if n.type=='TEX_IMAGE'and n.image]
files=[]
def image_slot(src):
 s=str(pathof(src))
 if s not in files:files.append(s)
 return files.index(s)
materials=[];lookup={};emission_timeline=[]
def material_id(mat):
 if mat.name in lookup:return lookup[mat.name]
 base=list(mat.diffuse_color[:3]);name=mat.name
 bs=mat.node_tree.nodes.get('Principled BSDF') if mat.use_nodes else None
 tex=-1;period=1.;mode=0;kind=0;metal=.0;emit=0;rough=.69;surface=0
 if bs:
  metal=bs.inputs['Metallic'].default_value;rough=bs.inputs['Roughness'].default_value
  emission=bs.inputs['Emission Strength']
  emit=emission.default_value
  if mat.node_tree.animation_data:
   kind=10+len(emission_timeline);emission_timeline.append(emission)
  for n in images(mat):
   if n.image.name.endswith('.png'):
    tex=image_slot(n.image.filepath);mode=2;base=[1.,1.,1.]
   if '_Diffuse.' in n.image.name:
    tex=image_slot(n.image.filepath);mode=1
    if n.inputs['Vector'].links:
     node=n.inputs['Vector'].links[0].from_node
     if node.type=='VECT_MATH':period=node.inputs['Scale'].default_value
 if name.startswith('柏油'):kind=1
 if name.startswith('使用中的标线'):kind=2
 if name.startswith('积水'):kind=3
 if name.startswith('旧盲道'):kind=4
 if name.startswith('光 / '):kind=5
 if name.startswith('花岗岩道板'):kind=6
 if '叶' in name and kind==0:kind=7
 if '玻璃' in name or '车窗' in name:surface=1
 v=[*base,rough,metal,float(tex),float(emit),float(mode),float(kind),period,float(surface),0.]
 lookup[mat.name]=len(materials);materials.append(v);return len(materials)-1
packed=np.dtype([('p','<i2',(3,)),('n','i1',(3,)),('w','u1'),('b','<u2',(2,)),('m','<u2'),('uv','<i2',(2,))])
assert packed.itemsize==20
class Layer:
 def __init__(self,name):
  self.label=name;self.v=[];self.i=[];self.n=0;self.triangles=0;self.batch=[]
 def push(self,o,m,bind=None,index=0):
  m.calc_loop_triangles()
  v=data(m.vertices,'co',(3,));normal=data(m.vertices,'normal',(3,))
  if self.label not in ('moving','leaves'):
   mat=np.array(o.matrix_world,dtype='f');v=v@mat[:3,:3].T+mat[:3,3]
   normal=normal @ np.linalg.inv(mat[:3,:3])
   normal/=np.maximum(np.linalg.norm(normal,axis=-1,keepdims=True),.0001)
  tri=data(m.loop_triangles,'vertices',(3,),np.int32)
  ids=data(m.polygons,'material_index',(),np.int32)
  table=np.array([material_id(q) for q in m.materials],dtype=np.int32)
  smooth=data(m.polygons,'use_smooth',(),bool)
  polygon=data(m.loop_triangles,'polygon_index',(),np.int32)
  mids=table[ids[polygon]];fmt=np.asarray(materials,np.float32)
  # Split UV seams only on printed panels and PBR faces. Constant materials need no UVs.
  textured=fmt[mids,7]>0
  remap=np.arange(len(v),dtype=np.int32)
  uv=np.zeros((len(v),2),np.float32)
  if np.any(textured) and m.uv_layers.active is not None:
   tri=tri.copy()
   ln=data(m.loop_triangles,'loops',(3,),np.int32)[textured].ravel()
   vtx=tri[textured].ravel()
   newUV=data(m.uv_layers.active.data,'uv',(2,))[ln]
   tri[textured]=np.arange(len(ln),dtype=np.int32).reshape(-1,3)+len(v)
   remap=np.concatenate((remap,vtx));uv=np.vstack((uv,newUV))
  space=np.array([4096.,4096.,2048.]if self.label in ('moving','leaves') else [512.,512.,1024.],np.float32)
  result=np.zeros(len(remap),dtype=packed)
  result['p']=np.rint(v[remap]*space).clip(-32767,32767).astype('<i2')
  result['n']=np.rint(normal[remap]*127).clip(-127,127).astype('i1')
  result['m'][tri]=mids[:,None]
  result['uv']=np.rint(uv*512).clip(-32767,32767).astype('<i2')
  flat=~smooth[polygon]
  result['n'][tri[flat]]=0
  if bind is not None:
   result['b']=bind[remap,:2].astype('u2')
   result['w']=np.rint(bind[remap,2]*255).astype('u1')
  else:result['b'][:]=index
  self.batch.append([self.triangles*3,tri.size,*rounded(v.min(axis=0)),*rounded(v.max(axis=0))])
  self.v.append(result)
  self.i.append((tri.ravel()+self.n).astype('<u4'))
  self.triangles+=len(tri);self.n+=len(result)
 def save(self):
  if not self.n:return None
  write(self.label+'V',np.concatenate(self.v));indices=np.concatenate(self.i)
  # Delta-coded element indices make the 2 million triangle scene compact without lossy geometry.
  indices[1:]-=indices[:-1].copy()
  write(self.label+'I',indices)
  self.v.clear();self.i.clear()
  print('Layer',self.label,self.n,'vertices',self.triangles,'triangles',flush=True)
  return {'name':self.label,'nv':self.n,'ni':self.triangles*3,'chunks':self.batch}

fixed=Layer('fixed');moving=Layer('moving');water=Layer('water');leaves=Layer('leaves')
heights=[];bodies=[];body=None;drops=None;actors=[];bones=0;volumes=[]
graph=bpy.context.evaluated_depsgraph_get()
for o in scene.objects:
 if o.hide_render:continue
 if o.type in ('CURVE','FONT'):
  evaluated=o.evaluated_get(graph);m=evaluated.to_mesh()
  try:
   if m and len(m.materials) and len(m.polygons):fixed.push(o,m)
  finally:evaluated.to_mesh_clear()
  continue
 if o.type!='MESH':continue
 if o.get('actor_count'):body=o;continue
 if o.name.startswith('晨雾'):
  volumes.append(rounded([*o.location,o.dimensions.x*.5,o.dimensions.z,o.rotation_euler.y]))
  continue
 pc=next((pathof(md.filepath)for md in o.modifiers if md.type=='MESH_CACHE'),None)
 if pc:
  poses=collision_cache(pc,len(o.data.vertices))
  if pc.name.startswith('ripple'):
   v=data(o.data.vertices,'co',(3,))
   heights.append(np.rint((poses[:,:,2]-v[None,:,2])*21000.).clip(-127,127).astype('i1'))
   water.push(o,o.data)
  elif pc.name.startswith('splashes'):
   ripple=[]
   for vi in poses:
    vv=vi.reshape(-1,6,3);sz=(vv[:,5,2]-vv[:,0,2])*.5;mask=sz>.001
    ripple.append(np.column_stack(((vv[mask,5]+vv[mask,0])*.5,sz[mask])))
   n=max(len(q)for q in ripple)
   drops=np.zeros((frames,n,4),np.float32)
   for i,q in enumerate(ripple):drops[i,:len(q)]=q
  continue
 if dynamic_object(o):bodies.append(o)
 else:fixed.push(o,o.data)
fixedInfo=fixed.save();waterInfo=water.save()
if heights:
 h=np.concatenate(heights,axis=1);assert h.shape[1]==water.n
 write('height',h)
if drops is not None:write('spray',drops)
if body:
 cast=read(cache/'cast.json');actors=cast['people'];K=len(cast['keys']);N=len(actors);bones=len(actors)*K
 skin=people.Human(cast['keys'],cast['restPoints']);starts=[]
 for i,a in enumerate(actors):
  starts.append(len(skin.verts));skin.inhabit(a)
 assert len(skin.verts)==len(body.data.vertices),'Actor generator and geometry are from different revisions'
 binding=np.asarray(skin.skin,dtype=np.float32)
 owners=np.repeat(np.arange(N),np.diff([*starts,len(skin.verts)]))
 binding[:,:2]+=owners[:,None]*K
 rest=np.array(skin.verts,dtype='f')
 m=body.data.copy();m.vertices.foreach_set('co',rest.ravel());m.update()
 moving.push(body,m,binding)
 p=np.memmap(str(cache/'poses.f32'),mode='r',dtype='f',shape=(frames,bones,3,4))
 correction=collision_cache(cache/'walkers.pc2',len(rest))[:,starts,2]
 expected=np.einsum('tnk,nk->tn',p[:,binding[starts,0].astype(np.int32),2,:],np.column_stack((rest[starts],np.ones(N))))
 correction=correction-expected
 print('Joint palette',K,N,'vertical correction',round(float(np.max(abs(correction))),4),flush=True)
for i,o in enumerate(bodies):
 layer=leaves if '枝叶'in o.name else moving
 layer.push(o,o.data,index=i+bones)
movingInfo=moving.save();leafInfo=leaves.save()
total=bones+len(bodies)
if total>=65535:raise ValueError('Scene exceeds the 16-bit bone table')
M=np.zeros((frames,total,3,4),dtype='f')
if body:
 M[:,:bones]=p;M[:,:bones,2,3]+=np.repeat(correction,K,axis=1)
# The rig data are already read. Disable modifiers in this temporary process while evaluating transforms.
for o in scene.objects:
 for md in o.modifiers:
  if md.type=='MESH_CACHE':md.show_viewport=False
cam=scene.camera;camera=[];lamps=[]
scale=cam.get('model_scale',85.)
for k in range(frames):
 scene.frame_set(scene.frame_start+k)
 if bodies:
  M[k,bones:,:,:]=np.asarray([tuple(o.matrix_world)[:3] for o in bodies],np.float32)
 eye=cam.matrix_world.translation;forward=cam.matrix_world.to_3x3()@Vector((0,0,-1))
 dof=cam.data.dof
 focus=dof.focus_object.matrix_world.translation if dof.focus_object else eye+forward*dof.focus_distance
 target=eye+forward*max(1,forward.dot(focus-eye))
 camera.append(rounded([*eye,*target,*focus,cam.data.lens,scale*dof.aperture_fstop if dof.use_dof else 0.,cam.data.shift_x,cam.data.shift_y]))
 lamps.append(rounded([item.default_value for item in emission_timeline]))
qScale=np.full((3,4),16384.,np.float32)
if total:
 extremes=np.maximum(1,np.max(abs(M),axis=(0,1)))
 qScale=2.**np.floor(np.log2(32765./extremes))
 encoded=np.rint(M*qScale[None,None,:,:]).clip(-32767,32767).astype('<i2')
 for k in range(frames-1,0,-1):encoded[k]-=encoded[k-1]
 # Separate low and high bytes to improve compression of slowly moving limbs.
 write('joints',encoded.view('u1').reshape(-1,2).T)
sun=next((o for o in scene.objects if o.type=='LIGHT' and o.data.type=='SUN'),None)
info={'version':1,'volumes':volumes,'fps':fps,'frames':frames,'actors':[a['name']for a in actors],'keys':cast['keys'] if body else [],'joints':total,'paletteScale':qScale.ravel().tolist(),'layers':[i for i in [fixedInfo,movingInfo,waterInfo,leafInfo]if i],'bodies':[o.name for o in bodies],'spray':int(drops.shape[1])if drops is not None else 0,'camera':camera,'scale':scale,'solar':rounded(sun.matrix_world.to_3x3()@Vector((0,0,1)))if sun else [-.6,.1,.8],'sun':sun.data.energy if sun else 5.,'lamps':lamps,'materials':rounded(materials),'files':files}
(out/'model.json').write_text(json.dumps(info,ensure_ascii=False,separators=(',',':')),encoding='utf8')
print('SNAPSHOT',frames,'frames',total,'matrices',len(materials),'materials',len(files),'images',round(time.perf_counter()-start,2),'s',flush=True)

