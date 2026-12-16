"""Import Voronoi/Rapier pavement clips. One world simulation can span several local shots."""
import bmesh,json,bpy,math,random
from kit import V,Batch,make,wall,collection,keys_for,bevel
from pathlib import Path
def cutout(o,rim,z0,bounds):
 # Split mesh loops on the patch outline. BMesh interpolates UVs across bisected paint and puddles.
 from mathutils import Vector
 bm=bmesh.new();bm.from_mesh(o.data)
 x,y,rx,ry=bounds
 def near(f):
  bb=[v.co for v in f.verts]
  return max(v.x for v in bb)>=x-rx and min(v.x for v in bb)<=x+rx and max(v.y for v in bb)>=y-ry and min(v.y for v in bb)<=y+ry and max(v.z for v in bb)>=z0
 inside=lambda p:all((b[0]-a[0])*(p.y-a[1])-(b[1]-a[1])*(p.x-a[0])>=-1e-6 for a,b in zip(rim,rim[1:]+rim[:1]))
 selected=[f for f in bm.faces if near(f)]
 if not selected:bm.free();return
 edges=list(zip(rim,rim[1:]+rim[:1]))
 for a,b in edges:
  origin=V((a[0],a[1],0))
  normal=V((a[1]-b[1],b[0]-a[0],0)).normalized()
  touch=[f for f in selected if f.is_valid and min((v.co-origin).dot(normal) for v in f.verts)<-1e-6 and max((v.co-origin).dot(normal) for v in f.verts)>1e-6]
  if not touch:continue
  geom=touch+list({a for f in touch for a in f.edges})+list({v for f in touch for v in f.verts})
  bmesh.ops.bisect_plane(bm,geom=geom,dist=.000001,plane_co=origin,plane_no=normal)
  selected=[f for f in bm.faces if near(f)]
 remove=[f for f in selected if inside(f.calc_center_median())]
 bmesh.ops.delete(bm,geom=remove,context='FACES')
 bm.normal_update();bm.to_mesh(o.data);bm.free();o.data.update()
def trim(poly,axis,bound,sign):
 out=[]
 for a,b in zip(poly,poly[1:]+poly[:1]):
  h=(a[axis]-bound)*sign;k=(b[axis]-bound)*sign
  if h>=0:out.append(a)
  if h*k<0:out.append([a[i]+(b[i]-a[i])*h/(h-k)for i in [0,1]])
 return out
def vis(o,show,at):
 for v,f in [(not show,at-1),(show,at)]:
  for attr in ['hide_render','hide_viewport']:
   setattr(o,attr,not v);o.keyframe_insert(data_path=attr,frame=f)
def install(file,surfaces,material,paint=(),offset=0,hidden=()):
 """paint: list of (xmin,xmax,ymin,ymax,material). 0-based global offset and hide ranges."""
 data=json.loads(Path(file).read_text('utf8'));cfg=data['config'];rim=data['rim'];cells=data['cells']
 x,y=cfg['center'];rx,ry=cfg['extent'];bottom=-cfg['depth']
 onset=cfg['begin']-offset+1;end=cfg['end']-offset+1
 layer=collection('物理 · 路面破碎');rng=random.Random(cfg['seed'])
 def timeline(o):
  if onset>1:vis(o,True,onset)
  for a,b in hidden:
   vis(o,False,a+1);vis(o,True,b+1)
 for original in surfaces:
  o=original.copy();o.data=original.data.copy();layer.objects.link(o)
  o.animation_data_clear()
  if onset>1:vis(original,False,onset)
  else:
   for field in ('hide_render','hide_viewport'):
    setattr(original,field,True)
    for f in [1,49,131]:original.keyframe_insert(data_path=field,frame=f)
  cutout(o,rim,bottom,(x,y,rx,ry));timeline(o)
 bed=Batch();stone=wall('沥青 · 骨料',0x453936,13,.54,.012);breakedge=wall('沥青 · 断层',0x675647,13,.49,.02)
 colors=[stone,breakedge,0x433c38,0x706453,0x59504a]
 points=[(a,b,bottom)for a,b in rim];top=[(a,b,-.0004)for a,b in rim]
 bed.add(points,[tuple(range(len(points)))],stone,False)
 for i in range(len(rim)):
  bed.plane([points[i-1],top[i-1],top[i],points[i]],breakedge)
 for _ in range(641):
  a=rng.random()*math.tau;r=math.sqrt(rng.random())*.992;d=rng.uniform(.02,.098)
  bed.ell((x+rx*math.cos(a)*r,y+ry*math.sin(a)*r,bottom-.014), (d,.71*d,.65*d),rng.choice(colors),5,3,(0,0,a))
 base=bed.emit('开挖层 · 碎石与坑底',layer);timeline(base)
 for i,c in enumerate(cells):
  h=c['h'];poly=c['poly'];px,py=c['x'],c['y']
  mesh=Batch()
  outline=[(a+px,b+py,0)for a,b in poly]
  floor=[(a*.914+px,b*.914+py,-h)for a,b in poly]
  mesh.add(outline,[tuple(range(len(poly)))],material)
  mesh.add(floor,[tuple(reversed(range(len(poly))))],stone)
  for k in range(len(poly)):
   mesh.plane([floor[k-1],floor[k],outline[k],outline[k-1]],breakedge if k%3 else stone)
  for x1,x2,y1,y2,m in paint:
   bar=[(a,b)for a,b,z in outline]
   for axis,bound,sign in [(0,x1,1),(0,x2,-1),(1,y1,1),(1,y2,-1)]:bar=trim(bar,axis,bound,sign)
   if len(bar)>2:mesh.add([(a,b,.004)for a,b in bar],[tuple(range(len(bar)))],m)
  o=mesh.emit('剥离路面 %03d'%i,layer)
  from mathutils import Matrix
  o.data.transform(Matrix.Translation((-px,-py,h*.5)))
  bevel(o,.0055,1);o.rotation_mode='QUATERNION'
  keys_for(o,[(k[0]-offset+1,k[1:4])for k in c['keys']],'location')
  keys_for(o,[(k[0]-offset+1,k[4:])for k in c['keys']],'rotation_quaternion')
  timeline(o)
 return layer
