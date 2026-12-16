"""Secondary deformation skeleton for the miniature stage.
Call refine(figure, frames, red=False) once between constructing a rig and binding
world-space animation. Metres, +X forward, +Z up. No timeline callbacks or dependencies.
"""
import bpy,math
from mathutils import Vector as V, Matrix as M, Quaternion as Q
from collections import defaultdict
from math import sin,cos,pi,atan2,sqrt
def T(v):return M.Translation(v)
def rot(q):return q.to_matrix().to_4x4()
def rx(d):return M.Rotation(math.radians(d),4,'X')
flip=M.Rotation(pi,4,'Z')
def sat(v):return min(1.,max(0.,v))
def smooth(a,b,v):
 t=sat((v-a)/(b-a));return t*t*(3.-2.*t)
def to(q):return q.to_quaternion().normalized()
def mix(a,b,v):return rot(to(a).slerp(to(b),v))
def frame(p,q):return T(p)@rot(q)
def along(d,side):
 z=-d.normalized();y=side-z*z.dot(side)
 if y.length<.00001:y=z.orthogonal()
 y.normalize();return M((y.cross(z),y,z)).transposed().to_4x4()
def definition(fig,parents):
 arm=fig.obj;bind=fig.bind;view=bpy.context.view_layer
 if bpy.context.mode!='OBJECT':bpy.ops.object.mode_set(mode='OBJECT')
 view.objects.active=arm;arm.select_set(True);bpy.ops.object.mode_set(mode='EDIT')
 edit=arm.data.edit_bones
 def new(n,h,t,parent):
  b=edit.new(n);b.head=h;b.tail=t;b.parent=edit[parent];parents[n]=parent
  b.use_deform=True;b.use_connect=False
  b.head_radius=.017;b.tail_radius=.011;bind[n]=T(h)
 def adopt(n,k):edit[n].parent=edit[k];parents[n]=k
 edit['hips'].tail=(0,0,1.111)
 new('lumbar',(0,0,1.111),(-.008,0,1.232),'hips')
 new('spine',(-.008,0,1.232),(-.017,0,1.364),'lumbar')
 edit['chest'].head=(-.017,0,1.364);edit['chest'].tail=(0,0,1.523)
 adopt('chest','spine')
 new('neck',(0,0,1.523),(0,0,1.594),'chest');adopt('mask','neck')
 for side,j in [(1,'L'),(-1,'R')]:
  r=bind['arm'+j]
  new('clavicle.'+j,(.048,.024*side,1.508),r.translation,'chest')
  new('scapula.'+j,(-.101,.077*side,1.363),(-.078,.164*side,1.503),'chest')
  adopt('arm'+j,'clavicle.'+j)
  for tag,parent,start,end in [('deltoid','arm',.009,.119),('elbow','arm',.311,.351),('radius','fore',.103,.249),('wrist','fore',.276,.314),('glute','thigh',.012,.133),('knee','thigh',.437,.493),('calf','shin',.213,.372)]:
   r=bind[parent+j];new(tag+'.'+j,r@V((.0,.0,-start)),r@V((.0,.0,-end)),parent+j)
 bpy.ops.object.mode_set(mode='OBJECT');arm.select_set(False)
 # Some retargeters stream the world matrices in parent-first order.
 order={}
 def visit(name):
  if name is None or name in order:return
  parent=parents[name];visit(parent);order[name]=parent
 for name in parents:visit(name)
 parents.clear();parents.update(order)
 arm['deformation_model']='微缩世界 / 脊柱、肩带与肢体联动 1.0'
def redistribute(fig):
 """Preserve every vertex's total weight, including painted seams and attached detail."""
 arm=fig.obj;axis=math.radians(35);co,si=cos(axis),sin(axis)
 for o in arm.children:
  if o.type!='MESH':continue
  groups={g.index:g.name for g in o.vertex_groups}
  if not set(groups.values()).intersection({'armL','armR','foreL','foreR','thighR','thighL','shinL','shinR','chest','hips'}):continue
  index=defaultdict(lambda:defaultdict(list))
  for v in o.data.vertices:
   x,y,z=v.co;d=abs(y);j='L' if y>=0 else 'R'
   l=1.028-z;h=(1.508-z)*co+(d-.212)*si
   mass={}
   def give(name,w):
    if w>0:mass[name]=mass.get(name,0)+w
   for pair in v.groups:
    name=groups[pair.group];w=pair.weight
    if w<.0001:continue
    if name in ('hips','chest'):
     neck=smooth(1.501,1.593,z)*smooth(.122,.065,d)
     back=smooth(.025,-.094,x)*smooth(.047,.157,d)*smooth(1.302,1.45,z)*smooth(1.59,1.508,z)
     collar=smooth(.038,.196,d)*smooth(1.384,1.525,z)*.771
     sc=back*.49;clav=collar*(1-sc)
     give('clavicle.'+j,w*clav);give('scapula.'+j,w*sc)
     mid=w*(1-sc-clav)
     q1=smooth(1.055,1.195,z);q2=smooth(1.165,1.328,z);q3=smooth(1.274,1.441,z)
     give('hips',mid*(1-q1));give('lumbar',mid*(q1-q2));give('spine',mid*(q2-q3));give('chest',mid*q3*(1-neck));give('neck',mid*q3*neck)
    elif name[:-1] in ['arm','fore','fist']:
     j1=name[-1]
     cap=.743*smooth(.174,-.017,h)
     el=.522*smooth(.078,.0,abs(h-.333))
     wrist=.636*smooth(.063,0,abs(h-.632))
     twist=.897*smooth(.361,.55,h)*smooth(.65,.571,h)
     twist*=1-wrist-el
     give(name,w*(1-cap-el-wrist-twist));give('deltoid.'+j1,w*cap);give('elbow.'+j1,w*el)
     give('radius.'+j1,w*twist);give('wrist.'+j1,w*wrist)
    elif name[:-1] in ['thigh','shin']:
     j1=name[-1];hip=.75*smooth(.231,.008,l);knee=.651*smooth(.134,0,abs(l-.472));calf=.574*smooth(.552,.718,l)*smooth(.922,.833,l)
     calf*=1-knee
     give(name,w*(1-hip-knee-calf));give('glute.'+j1,w*hip)
     give('knee.'+j1,w*knee);give('calf.'+j1,w*calf)
    else:give(name,w)
   total=sum(mass.values())
   if not total:continue
   for name,wt in mass.items():
    k=round(wt/total,4)
    if k:index[name][k].append(v.index)
  for g in list(o.vertex_groups):
   if g.name in arm.data.bones:o.vertex_groups.remove(g)
  for name,buckets in index.items():
   g=o.vertex_groups.new(name=name)
   for wt,ids in buckets.items():g.add(ids,wt,'REPLACE')
def follow(fig,frames,red):
 bind=fig.bind;restore=V((0,0,1.028))
 def new(p,name,deform):p[name]=deform@bind[name]
 def turn(a,b,t,pivot):
  return T((a@pivot).lerp(b@pivot,t))@mix(a,b,t)@T(-pivot)
 for p in frames:
  pelvis=p['hips'];upper=p['chest']
  h=pelvis.translation.copy()
  q0,q1=to(pelvis),to(upper)
  # An S-curve with the lower back leading the ribcage. Keep the centre of mass over the hip.
  a,b=q0.slerp(q1,.424),q0.slerp(q1,.848)
  lo=h+q0@V((0,0,.05));mid=lo+a@V((0,0,.118));high=mid+b@V((0,0,.13))
  offset=high-q1@V((0,0,.298))-h
  drift=offset*.57
  upper.translation=h+drift
  p['mask'].translation+=drift
  lowdef=frame(lo,a)@T((0,0,-1.078))
  middle=frame(mid,b)@T((0,0,-1.196))
  chest=upper@bind['chest'].inverted()
  new(p,'lumbar',lowdef);new(p,'spine',middle)
  new(p,'neck',turn(chest,p['mask']@bind['mask'].inverted(),.46,V((0,0,1.565))))
  for side,j in [(1,'L'),(-1,'R')]:
   arm,fore,hand='arm'+j,'fore'+j,'fist'+j
   roll=p.get('wristRoll'+j,None)
   shoulder0=p[arm].translation;elbow=p[fore].translation;wrist=p[hand].translation
   # The clavicle protracts on reach, retracts on wind-up and elevates as the elbow rises.
   rel=q1.inverted()@(wrist-shoulder0);humerus=q1.inverted()@(elbow-shoulder0)
   reach=max(-1.,min(1.,(rel.x-.17)*1.97))
   lift=smooth(-.293,.23,humerus.z)
   scl=.82 if roll is None else .39
   moved=scl*V((.047*reach+.013*lift,side*(-.008*abs(reach)+.012*lift),.043*lift+.009*reach))
   shoulder=shoulder0+drift+q1@moved
   v=wrist-shoulder
   if v.length>.6317:shoulder+=v.normalized()*(v.length-.6317)
   v=wrist-shoulder;d=max(.036,v.length);u=v.normalized()
   am=.333;fm=.299
   x=(am**2-fm**2+d*d)/(2*d)
   pole=elbow-shoulder;pole-=u*pole.dot(u)
   if pole.length<.0001:pole=u.orthogonal()
   joint=shoulder+u*x+pole.normalized()*sqrt(max(.00001,am*am-x*x))
   normal=(joint-shoulder).cross(wrist-joint).normalized()
   shoulderM=T(shoulder)@along(joint-shoulder,-normal)
   foreM=T(joint)@along(wrist-joint,-normal)
   oldFore=p[fore]@flip
   old=to(p[hand])
   z=V((0,0,-1))
   eq=to(foreM)
   aligned=(eq@z).rotation_difference(old@z)@eq
   if red:
    p[arm]=shoulderM@flip;p[fore]=foreM@flip
    if roll is not None:
     wanted=(to(oldFore)@z).rotation_difference(old@z)@to(oldFore)@Q((0,0,1),math.radians(roll))
     diff=aligned.inverted()@wanted
     p['wristRoll'+j]=(math.degrees(2*atan2(diff.z,diff.w))+180)%360-180
     target=wanted
    else:target=aligned
   else:
    p[arm]=shoulderM;p[fore]=foreM
    # Preserve the two-finger gesture when the palm faces the lens.
    manual=p.get('orient.'+j,1. if len(frames)==1 else 0.)
    target=aligned.slerp(old,manual) if manual else aligned
    p[hand]=frame(wrist,target)
   armD=shoulderM@bind[arm].inverted();foreD=foreM@bind[fore].inverted()
   handD=frame(wrist,target)@bind[hand].inverted()
   origin=bind['clavicle.'+j].translation
   base=chest@origin
   delta=(q1@(bind[arm].translation-origin)).rotation_difference(shoulder-base)
   clavD=T(base)@rot(delta@q1)@T(-origin)
   new(p,'clavicle.'+j,clavD)
   new(p,'scapula.'+j,turn(chest,clavD,.697,bind['scapula.'+j].translation))
   # Remove axial spin at the sleeve attachment, then distribute the roll to the lower arm.
   dr=to(clavD);az=bind[arm].to_quaternion()@z
   swing=(dr@az).rotation_difference(to(armD)@az)@dr
   q=swing.slerp(to(armD),.242)
   new(p,'deltoid.'+j,frame(shoulder,q)@T(-bind[arm].translation))
   new(p,'elbow.'+j,turn(armD,foreD,.48,bind[fore].translation))
   twist=aligned.inverted()@target
   spin=2*atan2(twist.z,twist.w)
   if spin>pi:spin-=2*pi
   if spin<-pi:spin+=2*pi
   new(p,'radius.'+j,foreM@M.Rotation(spin*.658,4,'Z')@bind[fore].inverted())
   new(p,'wrist.'+j,turn(foreD,handD,.52,bind[hand].translation))
   leg,shin,foot='thigh'+j,'shin'+j,'foot'+j
   lg=p[leg]@bind[leg].inverted();sh=p[shin]@bind[shin].inverted();ft=p[foot]@bind[foot].inverted()
   new(p,'glute.'+j,turn(pelvis@bind['hips'].inverted(),lg,.593,bind[leg].translation))
   new(p,'knee.'+j,turn(lg,sh,.517,bind[shin].translation))
   twist=to(sh).inverted()@to(ft);twist=2*atan2(twist.z,twist.w)
   twist=(twist+pi)%(2*pi)-pi
   new(p,'calf.'+j,p[shin]@M.Rotation(.49*twist,4,'Z')@bind[shin].inverted())
def refine(fig,frames,red=False):
 if 'lumbar' in fig.obj.data.bones:raise ValueError('Secondary skeleton already present')
 parents=fig.parents if red else fig.keys
 definition(fig,parents);redistribute(fig);follow(fig,frames,red)
 return fig.obj

