"""Metre-scale mesh construction and optical materials shared by offline miniature shots.
All geometry is in world space after the current construction transform; +Z up.
"""
import bpy,math,random,contextlib
from pathlib import Path
from math import pi,sin,cos,sqrt,copysign,atan2,hypot
from mathutils import Vector,Matrix,Euler
HERE=Path(__file__).resolve().parent
ASSETS=HERE/'assets'
TAU=pi*2
def V(p):return Vector(p)
def rgb(c):
 if isinstance(c,str):
  c=int(c.strip('#'),16)
 if isinstance(c,int):
  return tuple(((k/255+.055)/1.055)**2.4 if k>10 else k/(255*12.92) for k in (c>>16,(c>>8)&255,c&255))+(1.,)
 return tuple(c[:3])+(1.,)
def lerp(a,b,t):return a+(b-a)*t
def mixrgb(a,b,t):return tuple(lerp(x,y,t) for x,y in zip(rgb(a),rgb(b)))
def trans(p=(0,0,0),r=(0,0,0),s=1):
 if isinstance(r,(float,int)):r=(0,0,r)
 if isinstance(s,(float,int)):s=(s,s,s)
 return Matrix.LocRotScale(V(p),Euler(r,'XYZ'),V(s))
def dst(v,k):return v.outputs[k] if isinstance(k,str) else v.outputs[k]
class Nodes:
 def __init__(self,mat):
  self.tree=mat.node_tree;self.n=mat.node_tree.nodes
  self.bs=self.n.get('Principled BSDF')
  self.seq=0
 def node(self,t):
  a=self.n.new('ShaderNode'+t);self.seq+=1
  a.location=(-290*((self.seq-1)%5+1),225-290*((self.seq-1)//5));return a
 def set(self,n,k,x):
  a=n.inputs[k]
  if isinstance(x,bpy.types.NodeSocket):self.tree.links.new(x,a)
  else:a.default_value=x
 def bsdf(self,**kwargs):
  for k,x in kwargs.items():self.set(self.bs,k.replace('_',' '),x)
 def noise(self,s,det=3.,pos=None):
  a=self.node('TexNoise');self.set(a,'Scale',s);self.set(a,'Detail',float(det));self.set(a,'Roughness',.64)
  if pos is None:pos=self.node('TexCoord').outputs['Object']
  self.set(a,'Vector',pos);return a.outputs[0]
 def ramp(self,x,a,b,at=.23,bt=.78):
  n=self.node('ValToRGB');self.set(n,0,x)
  n.color_ramp.elements[0].position=at;n.color_ramp.elements[0].color=rgb(a)
  n.color_ramp.elements[1].position=bt;n.color_ramp.elements[1].color=rgb(b)
  return n.outputs[0]
 def op(self,kind,x,y):
  n=self.node('Math');n.operation=kind;self.set(n,0,x);self.set(n,1,y);return n.outputs[0]
 def mix(self,a,b,f=.5,kind='MIX'):
  n=self.node('MixRGB');n.blend_type=kind;self.set(n,0,f);self.set(n,1,a);self.set(n,2,b);return n.outputs[0]
 def bump(self,v,strength,dist,prev=None):
  n=self.node('Bump'); self.set(n,'Height',v);self.set(n,'Strength',strength);self.set(n,'Distance',dist)
  if prev is not None:self.set(n,'Normal',prev)
  return n.outputs[0]
 def uvimg(self,source,scale=1,raw=False):
  n=self.node('TexImage');n.image=bpy.data.images.load(str(source),check_existing=True)
  if raw:n.image.colorspace_settings.name='Non-Color'
  if scale!=1:
   m=self.node('VectorMath');m.operation='SCALE'
   self.set(m,0,self.node('TexCoord').outputs['UV']);self.set(m,'Scale',float(scale));self.set(n,0,m.outputs[0])
  return n.outputs[0]
MATS={}
def make(name,c=0xffffff,rough=.55,metal=0,shine=0,coat=0):
 if name in MATS:return MATS[name]
 m=bpy.data.materials.new(name);m.use_nodes=True;m.diffuse_color=rgb(c)
 tree=Nodes(m);tree.bsdf(Base_Color=rgb(c),Roughness=rough,Metallic=metal,Coat_Weight=coat,Coat_Roughness=.22)
 if shine:tree.bsdf(Emission_Color=rgb(c),Emission_Strength=shine)
 MATS[name]=m;return m
def flat(c):
 if isinstance(c,bpy.types.Material):return c
 if isinstance(c,str) and c in MATS:return MATS[c]
 return make('漆 / '+str(c),c)
def enamel(c,metal=.12,rough=.26):
 return make('釉 / '+str(c)+str(metal)+str(rough),c,rough,metal,coat=.52)
def glow(c,k=2.5):return make('光 / '+str(c)+str(k),c,.27,0,k)
def wall(name,c,detail=2.1,dark=.56,relief=.006,rough=.68):
 if name in MATS:return MATS[name]
 m=make(name,c,rough);g=Nodes(m);n=g.noise(detail,6)
 base=g.ramp(n,[v*dark for v in rgb(c)[:3]],[v*1.16 for v in rgb(c)[:3]],.26,.73)
 g.bsdf(Base_Color=base,Normal=g.bump(g.noise(48,3),.35,relief));return m
def mapped(name,asset,period,c=0xffffff,power=1.,normal=.65,rough=.78,wet=0,contrast=1.):
 if name in MATS:return MATS[name]
 m=make(name,c,rough);g=Nodes(m)
 def get(k,raw=False):return g.uvimg(ASSETS/(asset+'_'+k+'.jpg'),1/period,raw)
 diff=get('Diffuse')
 if contrast!=1.:diff=g.mix(diff,(contrast,)*3+(1.,),1.,'MULTIPLY')
 diff=g.mix(diff,rgb(c),power,'MULTIPLY')
 col=g.mix(diff,g.ramp(g.noise(.52,6),(.47,)*3,(1.15,)*3),.54,'MULTIPLY')
 n=g.node('NormalMap');g.set(n,'Color',get('nor_gl',True));g.set(n,'Strength',normal)
 r=g.mix(get('Rough',True),(rough,)*3+(1.,),.59)
 if wet:
  q=g.noise(.34,4)
  water=g.ramp(q,(0,)*3,(1,)*3,.486,.54)
  water=g.op('MULTIPLY',water,wet)
  r=g.mix(r,(.095,)*3+(1.,),water)
  col=g.mix(col,(.43,.48,.53,1),water,'MULTIPLY')
  g.set(n,'Strength',g.op('MULTIPLY',normal,g.op('SUBTRACT',1.,water)))
  g.bsdf(Coat_Weight=water,Coat_Roughness=.084)
 g.bsdf(Base_Color=col,Roughness=r,Normal=n.outputs[0]);return m
def decal(path,gain=.15):
 name=Path(path).stem+str(gain)
 if name in MATS:return MATS[name]
 m=make(name,0xede7da,.64);g=Nodes(m);base=g.uvimg(path)
 g.bsdf(Base_Color=base,Emission_Color=base,Emission_Strength=gain)
 return m
def linked(name,data,col=None):
 o=bpy.data.objects.new(name,data);(col if col is not None else bpy.context.collection).objects.link(o);return o
def collection(name):
 c=bpy.data.collections.new(name);bpy.context.scene.collection.children.link(c);return c
def bevel(o,w=.018,seg=2,angle=.61):
 m=o.modifiers.new('倒角','BEVEL');m.width=w;m.segments=seg;m.limit_method='ANGLE';m.angle_limit=angle;m.harden_normals=True;m.use_clamp_overlap=False
 return o
def ring2(rad,n=12,p=1,phase=0):
 rx,ry=rad
 return [(rx*copysign(abs(cos(a))**p,cos(a)),ry*copysign(abs(sin(a))**p,sin(a))) for a in (phase+TAU*j/n for j in range(n))]
class Batch:
 def __init__(self):
  self.verts=[];self.faces=[];self.smooth=[];self.mids=[];self.materials=[];self.slots={};self.here=Matrix.Identity(4);self.tex={};self.tag=None
 @contextlib.contextmanager
 def at(self,p=(0,0,0),r=0,s=1,mat=None):
  old=self.here;self.here=old@(trans(p,r,s) if mat is None else mat)
  try:yield self
  finally:self.here=old
 def slot(self,c):
  if c not in self.slots:
   self.slots[c]=len(self.materials);self.materials.append(flat(c))
  return self.slots[c]
 def add(self,verts,faces,c,smooth=False,uv=None):
  k=len(self.verts);mat=self.slot(c)
  here=self.here
  if here.determinant()<0:
   faces=[f[::-1] for f in faces]
   if uv is not None:uv=[v[::-1] for v in uv]
  self.verts.extend([tuple(here@V(p)) for p in verts])
  if uv is not None:
   for j,uvs in enumerate(uv):self.tex[len(self.faces)+j]=uvs
  self.faces.extend([tuple(k+i for i in f) for f in faces]);self.mids.extend([mat]*len(faces));self.smooth.extend([smooth]*len(faces))
 def box(self,p,size,c,r=None):
  x,y,z=p;a,b,d=[v*.5 for v in size]
  vs=[(-a,-b,-d),(a,-b,-d),(a,b,-d),(-a,b,-d),(-a,-b,d),(a,-b,d),(a,b,d),(-a,b,d)]
  if r is not None:
   m=trans(p,r);vs=[m@V(v) for v in vs]
  else:vs=[(x+i,y+j,z+k) for i,j,k in vs]
  self.add(vs,[(3,2,1,0),(4,5,6,7),(0,1,5,4),(1,2,6,5),(2,3,7,6),(3,0,4,7)],c)
 def plane(self,pts,c,uv=None):
  self.add(pts,[tuple(range(len(pts)))],c,False,[uv] if uv is not None else None)
 def label(self,p,w,h,c,rot=0,slant=0):
  with self.at(p,(slant,0,rot)):
   self.plane([(-w/2,0,-h/2),(w/2,0,-h/2),(w/2,0,h/2),(-w/2,0,h/2)],c,[(0,0),(1,0),(1,1),(0,1)])
 def loft(self,rings,c,smooth=True,closed=True):
  n=len(rings[0]);v=[q for ring in rings for q in ring];faces=[]
  for k in range(len(rings)-1):
   for j in range(n):
    a=k*n+j;b=k*n+(j+1)%n
    faces.append((a,b,b+n,a+n))
  if closed:faces+=[tuple(reversed(range(n))),tuple(range(len(v)-n,len(v)))]
  self.add(v,faces,c,smooth)
 def zloft(self,profile,c,n=12,power=1,smooth=True):
  self.loft([[(x+dx,y+dy,z) for dx,dy in ring2((a,b),n,power)] for z,x,y,a,b in profile],c,smooth)
 def ell(self,p,r,c,n=10,bands=6,rot=None,power=1.):
  if isinstance(r,(int,float)):r=(r,r,r)
  x,y,z=p;a,b,h=r;ring=ring2((a,b),n,power);rings=[]
  for k in range(bands+1):
   ang=-1.55+k*3.10/bands;f=cos(ang)**power;v=h*copysign(abs(sin(ang))**power,ang)
   rings.append([(f*i,f*j,v) for i,j in ring])
  if rot is not None:
   with self.at(p,rot):self.loft(rings,c)
  else:self.loft([[(x+i,y+j,z+k) for i,j,k in ring]for ring in rings],c)
 def rod(self,p,q,r,c,n=8,r2=None,smooth=True):
  u=V(q)-V(p)
  if u.length<1e-6:return
  a=u.normalized();b=a.orthogonal().normalized();d=a.cross(b);s=r if r2 is None else r2
  circle=[b*x+d*y for x,y in ring2((1,1),n)]
  self.loft([[V(p)+v*r for v in circle],[V(q)+v*s for v in circle]],c,smooth)
 def path(self,path,r,c,n=7):
  if len(path)<2:return
  rings=[];b=None
  for i,p in enumerate(path):
   u=(V(path[min(i+1,len(path)-1)])-V(path[max(i-1,0)])).normalized()
   if b is None:b=u.orthogonal().normalized()
   d=u.cross(b).normalized();b=d.cross(u).normalized()
   rings.append([V(p)+(b*x+d*y)*r for x,y in ring2((1,1),n)])
  self.loft(rings,c)
 def torus(self,p,r,d,c,axis='Y',n=22,m=6):
  x,y,z=p
  def pt(a,b):
   i=(r+d*cos(b))*cos(a);j=(r+d*cos(b))*sin(a);k=d*sin(b)
   return (x+i,y-k,z+j) if axis=='Y' else (x+k,y+i,z+j) if axis=='X' else (x+i,y+j,z+k)
  v=[pt(TAU*i/n,TAU*j/m)for i in range(n)for j in range(m)]
  fs=[(i*m+j,(i+1)%n*m+j,(i+1)%n*m+(j+1)%m,i*m+(j+1)%m)for i in range(n)for j in range(m)]
  self.add(v,fs,c,True)
 def cable(self,p,q,sag,d,c,steps=14):
  self.path([V(p).lerp(V(q),i/steps)-V((0,0,4*sag*i/steps*(1-i/steps)))for i in range(steps+1)],d,c,6)
 def emit(self,name,group=None,uv=True,bevel_w=0):
  if not self.verts:return None
  m=bpy.data.meshes.new(name);m.from_pydata(self.verts,[],self.faces)
  for c in self.materials:m.materials.append(c)
  m.polygons.foreach_set('material_index',self.mids);m.polygons.foreach_set('use_smooth',self.smooth)
  if uv or self.tex:
   import numpy as np
   faces=np.empty((len(self.faces),3),np.float32);m.polygons.foreach_get('normal',faces.ravel())
   v=np.array(self.verts,np.float32);ids=np.empty(len(m.loops),np.int32);m.loops.foreach_get('vertex_index',ids)
   loc=v[ids];sz=np.fromiter(map(len,self.faces),np.int32,len(self.faces));axis=np.repeat(np.argmax(abs(faces),axis=1),sz)
   coords=np.column_stack((np.where(axis==0,loc[:,1],loc[:,0]),np.where(axis==2,loc[:,1],loc[:,2]))).astype('f')
   if self.tex:
    end=np.cumsum(sz)
    for i,values in self.tex.items():coords[end[i]-sz[i]:end[i]]=values
   m.uv_layers.new(name='米制投影').data.foreach_set('uv',coords.ravel())
  m.update();o=linked(name,m,group)
  if bevel_w:bevel(o,bevel_w)
  return o
def duplicate(o,name,group=None,p=(0,0,0),r=0,s=1):
 d=linked(name,o.data,group);d.matrix_world=trans(p,r,s);return d
def keys_for(o,data,field,group=None,method='LINEAR'):
 """Insert dense samples into a single fcurve without per-key operator overhead."""
 if o.animation_data is None:o.animation_data_create()
 if not o.animation_data.action:o.animation_data.action=bpy.data.actions.new(o.name+' / 动作')
 act=o.animation_data.action
 for i,col in enumerate(zip(*[row[1] for row in data])):
  fc=act.fcurves.new(data_path=field,index=i,action_group=group or '舞台')
  fc.keyframe_points.add(len(data))
  fc.keyframe_points.foreach_set('co',[v for (f,_),x in zip(data,col) for v in (float(f),float(x))])
  for k in fc.keyframe_points:k.interpolation=method
  fc.update()
 # Blender 4.4+ creates the legacy FCurve slot on the first curve, after action assignment.
 if hasattr(act,'slots') and len(act.slots) and o.animation_data.action_slot is None:o.animation_data.action_slot=act.slots[0]

