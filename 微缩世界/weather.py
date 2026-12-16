"""Shallow puddles, finite-difference ripple propagation and 3-D contact spray.
Cached geometry uses metre-scaled coordinates just like the actors. No camera-specific effects.
"""
from kit import *
import numpy as np,json,struct
from people import apply_cache
from collections import defaultdict
def cache(path,obj,frames,count):
 with path.open('wb')as fp:
  n=len(obj.data.vertices);fp.write(struct.pack('<12siiffi',b'POINTCACHE2\0',1,n,0.,1.,count))
  for i,p in enumerate(frames):
   assert p.shape==(n,3)and np.isfinite(p).all()
   fp.write(np.ascontiguousarray(p,dtype=np.float32).tobytes())
  assert i+1==count
 apply_cache(obj,path.resolve())
def liquid():
 name='积水 / 双层菲涅耳'
 if name in MATS:return MATS[name]
 m=make(name,0x6d8277,.048);g=Nodes(m)
 tr=g.node('BsdfTransparent');g.set(tr,0,(.765,.839,.875,1))
 spec=g.node('BsdfAnisotropic');g.set(spec,'Color',(.95,.995,1,1));g.set(spec,'Roughness',.066)
 q=g.node('Fresnel');g.set(q,'IOR',1.334)
 blend=g.node('MixShader');g.set(blend,0,g.op('MULTIPLY',q.outputs[0],1.74));g.set(blend,1,tr.outputs[0]);g.set(blend,2,spec.outputs[0])
 g.set(g.n.get('Material Output'),0,blend.outputs[0]);return m
def track_impacts(folder):
 hits=defaultdict(list)
 for f,n,x,y,v,k in json.loads((folder/'steps.json').read_text('utf8')):
  if abs(x)<19 and -6.69<y<2.9:hits[f].append((x,y,min(1.,v/6),0,0))
 for q in json.loads((folder/'events.json').read_text('utf8')):
  if q['type'] in ['果实落地','木筐落地']:hits[round(q['t']*30)].append((q['x'],q['y'],.33 if q['type'][0]=='果' else .75,0,0))
 for row in json.loads((folder/'tracks.json').read_text('utf8')):
  if not row.get('vehicle'):continue
  typ=row['kind']
  axle,half=(1.304,.762) if typ in ['truck','van'] else (1.368,.806) if typ in ['auto','cab'] else (.537,0)
  last=None
  for f,x,y,z,r,p,a in row['keys']:
   if last:
    dt=(f-last[0])/30;vx=(x-last[1])/dt;vy=(y-last[2])/dt;v=hypot(vx,vy)
    if v>1.85 and abs(x)<20:
     for ax in [-axle,axle]:
      for side in ([-half,half] if half else [0]):
       xx=x+cos(a)*ax-sin(a)*side;yy=y+sin(a)*ax+cos(a)*side
       hits[f-1].append((xx,yy,min(1.2,v/8.)*(1.1 if half else .73),vx,vy))
   last=[f,x,y]
 return hits
def splashmesh(group,folder,drops,fps,count):
 if not drops:return
 g=random.Random(41);b=Batch()
 drop=make('飞溅 / 透明珠点',0xadc7c7,.123,.35,.047,.64);hi=make('飞溅 / 日照',0xe1efed,.096,.4,.49,.72)
 verts=[(0,0,-1),(1,0,0),(.0,1,0),(-1,0,0),(0,-1,0),(0,0,1)]
 faces=[(0,2,1),(0,3,2),(0,4,3),(0,1,4),(5,1,2),(5,2,3),(5,3,4),(5,4,1)]
 for i in range(len(drops)):b.add(verts,faces,hi if g.random()<.234 else drop,True)
 o=b.emit('轮下碎水 · '+str(len(drops))+' 滴',group,False);o.visible_shadow=False
 a=np.array(drops,dtype='f')
 p=a[:,1:4];v=a[:,4:7];r=a[:,7]
 offset=np.array(verts,dtype='f')[None,:,:]*np.array([.836,.835,1.31],dtype='f')
 def anim():
  life=2*v[:,2]/13.57
  for i in range(count):
   dt=(i-a[:,0])/fps;dt=np.maximum(0,np.minimum(dt,life))
   at=p+v*dt[:,None];at[:,2]-=.5*13.57*dt**2
   sz=r*np.minimum(1,np.minimum(64*dt,34*(life-dt)))
   yield (at[:,None,:]+sz[:,None,None]*offset).reshape(-1,3)
 cache(folder/'splashes.pc2',o,anim(),count)
def water(group,folder,patches,fps=30,count=300,step=.044,gain=1.):
 folder=Path(folder).resolve();hits=track_impacts(folder);rng=random.Random(789);drops=[]
 material=liquid();splashlog=[]
 for key,props in enumerate(patches):
  cx,cy,rx,ry,*other=props;angle=(other or [0])[0]
  a=cos(angle);b=sin(angle)
  sx=np.arange(-1.42*rx,1.42*rx+step,step,dtype=np.float32);sy=np.arange(-1.47*ry,1.47*ry+step,step,dtype=np.float32)
  X,Y=np.meshgrid(sx,sy);H,W=X.shape
  x=cx+a*X-b*Y;y=cy+b*X+a*Y
  val=(X/rx)**2+(Y/ry)**2
  ripple=.146*np.sin(4.18*x+3.207*y)*np.cos(2.61*y)+.104*np.cos(6.402*y-2.038*x)+.069*np.cos(12.76*x+19.21*y)+.037*np.sin(27.11*x-8.267*y)
  bound=np.clip((1-val+ripple)*5.2+.12,0,1)
  region=(bound>0)
  grid=np.flatnonzero((region[1:,1:]|region[1:,:-1]|region[:-1,:-1]|region[:-1,1:]).ravel())
  idx=grid//(W-1)*W+(grid%(W-1))
  polys=np.column_stack([idx,idx+1,idx+1+W,idx+W])
  used=sorted(set(polys.ravel()));mapset=np.zeros(X.size,dtype='i');mapset[used]=np.arange(len(used))
  z=(.0056+.00032*np.sin(10*x+2*y)*np.sin(9*y+.1*x))*bound-.017*(1.-bound)
  init=np.column_stack((x.ravel()[used],y.ravel()[used],z.ravel()[used])).astype('f')
  mesh=bpy.data.meshes.new('水洼 · '+str(key+1));mesh.from_pydata(init.tolist(),[],mapset[polys].tolist());mesh.materials.append(material)
  mesh.polygons.foreach_set('use_smooth',np.ones(len(polys),dtype=bool));mesh.update()
  o=linked(mesh.name,mesh,group);o.visible_shadow=False
  o.visible_diffuse=False;o.visible_transmission=False
  forces=defaultdict(list)
  for i,values in hits.items():
   for px,py,v,vx,vy in values:
    ux=(px-cx)*a+(py-cy)*b;uy=-(px-cx)*b+(py-cy)*a
    gx=round((ux-sx[0])/step);gy=round((uy-sy[0])/step)
    if not 0<=gx<W or not 0<=gy<H or bound[gy,gx]<.376:continue
    forces[i].append((gx,gy,v));speed=hypot(vx,vy);tyre=speed>=1
    n=round((9 if tyre else 12)*v*gain)
    if n>4:splashlog.append([i,round(px,3),round(py,3),round(v,2),int(tyre)])
    for j in range(n):
     u=rng.uniform(0,TAU);f=rng.uniform(.54,2.88 if tyre else 2.174)*v
     if tyre:u=atan2(vy,vx)+rng.choice([-1,1])*rng.uniform(1.233,2.811)
     d=max(.455,v)
     drops.append((i+rng.uniform(-.764,.256),px+rng.uniform(-.065,.065),py+rng.uniform(-.056,.056),.014,cos(u)*f+vx*.043,sin(u)*f+vy*.043,rng.uniform(.442,2.378 if tyre else 1.791)*d,rng.uniform(.0045,.0177)*d))
  def anim():
   old=np.zeros_like(x);u=np.zeros_like(x);P=init.copy();cellstep=min(.426,(1.393/fps/step/2)**2)
   for i in range(count):
    for ix,iy,v in forces[i]:
     ss,tt=slice(max(0,iy-4),iy+5),slice(max(0,ix-4),ix+5)
     d=((X[ss,tt]-sx[ix])**2+(Y[ss,tt]-sy[iy])**2)*387.
     impulse=(1-d)*np.exp(-d)*v*gain*.005
     old[ss,tt]+=impulse;u[ss,tt]-=impulse*.542
    for _ in range(2):
     q=u[1:-1,1:-1]
     lap=u[2:,1:-1]+u[:-2,1:-1]+u[1:-1,2:]+u[1:-1,:-2]-4*q
     nxt=(2*u-old)*.958+.042*u
     nxt[1:-1,1:-1]+=lap*cellstep;nxt*=bound
     old,u=u,nxt
    P[:,2]=init[:,2]+np.maximum(-.00325,np.minimum(.011,u.ravel()[used]))
    yield P
  cache(folder/('ripple'+str(key)+'.pc2'),o,anim(),count)
 splashmesh(group,folder,drops,fps,count)
 (folder/'water.json').write_text(json.dumps(sorted(splashlog)),encoding='utf8')
 print('Water',len(splashlog),'impacts',len(drops),'ballistic beads',flush=True)
def steam(group,p,rad=.366,height=1.434,strength=.755,wind=.14,seed=12):
 """Rising volume. Advected, changing noise is evaluated in object space within a bounded slab."""
 name='晨雾 · '+str(seed);m=make(name,0xf8f5e3)
 g=Nodes(m);out=g.n.get('Material Output');g.tree.links.remove(out.inputs['Surface'].links[0])
 coord=g.node('TexCoord').outputs['Generated'];p0=g.node('VectorMath');p0.operation='SUBTRACT';g.set(p0,0,coord);g.set(p0,1,(.5,.5,.476))
 z=g.node('SeparateXYZ');g.set(z,0,coord);z=z.outputs[2]
 s=g.node('VectorMath');s.operation='MULTIPLY';g.set(s,0,p0.outputs[0]);g.set(s,1,(2.04,2.08,1.98))
 dist=g.node('VectorMath');dist.operation='LENGTH';g.set(dist,0,s.outputs[0])
 amt=g.op('MAXIMUM',0,g.op('SUBTRACT',1.,dist.outputs[1]))
 shift=g.node('VectorMath');shift.operation='ADD';g.set(shift,0,coord)
 for i in [1,300]:
  shift.inputs[1].default_value=(i*(-wind/78.),seed*.17,-i/59.);shift.inputs[1].keyframe_insert(data_path='default_value',frame=i)
 if g.tree.animation_data:
  for fc in g.tree.animation_data.action.fcurves:
   for k in fc.keyframe_points:k.interpolation='LINEAR'
 n=g.noise(4.21,3.,shift.outputs[0]);n=g.op('MAXIMUM',0,g.op('SUBTRACT',n,.399))
 v=g.node('VolumeScatter');g.set(v,'Color',(.952,.991,1,1));g.set(v,'Density',g.op('MULTIPLY',g.op('MULTIPLY',amt,n),strength*14.73));g.set(v,'Anisotropy',.15)
 g.set(out,'Volume',v.outputs[0])
 b=Batch();b.box((0,0,0),(rad*2,rad*2,height),m);o=b.emit(name,group,False);o.location=(p[0]+wind,p[1],p[2]+height*.411);o.rotation_euler=(0,wind,0)
 return o

