"""Parametric clothes and continuous skinned human meshes. Results use the native
Blender point cache modifier, so timeline scrubbing needs no execution privileges."""
from kit import *
import numpy as np, json,struct,time
JACKETS=[0xf0e4d0,0x637e8a,0xc18d62,0x123e55,0xb44328,0x4f6955,0x285685,0xc89428,0xcbbfa6,0x224c4d,0x595051,0x773e49,0x819a87,0xb5b5bb,0x95665e,0xc2cfde,0x277068,0x434955]
PANTS=[0x243043,0x303035,0x575a58,0x71624b,0x364c68,0x205270,0x3d3d38,0x1c2226,0x6e604a]
SICK=[0x584e46,0x973c2d,0x78403b,0x404c54,0x795758,0x594243,0x313635,0x87372f,0xb6aaa0,0x4c4644]
SKINS=[0xb67548,0xc0835a,0xdca474,0xdda483,0xda9156]
class Human(Batch):
 def __init__(self,names,rest):
  super().__init__();self.skin=[];self.ids={k:i for i,k in enumerate(names)}
  self.rest={k:V(v) for k,v in rest.items()};self.limits=[]
 def weight(self,j,k=None,t=0):
  return (self.ids[j],self.ids[k or j],t)
 def bone(self,name,name2=None,w=0):
  self.skin.extend([self.weight(name,name2,w)]*(len(self.verts)-len(self.skin)))
 def shell(self,rings,weights,mat,smooth=True):
  self.loft(rings,mat,smooth)
  for w,row in zip(weights,rings):
   self.skin.extend([w]*len(row))
 def shape(self,rows,col,n=10,p=.92):
  coords=[];w=[]
  for row in rows:
   z,x,y,u,v,*b=row;coords.append([(x+a,y+d,z) for a,d in ring2((u,v),n,p)]);w.append(self.weight(*b))
  self.shell(coords,w,col)
 def inhabit(self,a):
  seed=a.get('id',0);r=random.Random(seed*89+1945)
  bad=a.get('infected',False)
  female=a.get('female',r.random()<.42)
  fat=r.uniform(.89,1.13) if not female else r.uniform(.78,.94)
  shirt=a.get('coat',r.choice(SICK if bad else JACKETS));pants=a.get('pants',r.choice(PANTS))
  hair=r.choice([0x151414,0x28201f,0x262121,0x1e1d18,0x211816,0x46413e])
  skin=r.choice([0xbdb99d,0x9f9d89,0x96a190,0xb9aca2] if bad else SKINS)
  footwear=r.choice([0xfcf2d4,0xf0e9cf,0x342a29,0x26272e,0x473125,0x343032])
  has_hat=a.get('hat',False if bad else r.random()<.17)
  short=r.random()<.55;clothes=r.choice(['t','polo','jacket','work','dress' if female else 'shirt'])
  if 'outfit' in a:clothes=a['outfit']
  # Torso, hips, fitted collar, round shoulders. Each seam carries the spine twist.
  self.shape([(.831,-.009,0,.083,.132,'pelvis'),(.882,.0,0,.114,.165,'pelvis'),(.942,.002,0,.124,.176,'pelvis'),(1.002,.008,0,.109,.155,'pelvis')],pants)
  W=.67*fat+.39;long=.115 if clothes=='dress' else 0
  self.shape([(.905-long,-.014,0,.13*W,.187*W,'pelvis'),(.938,.0,0,.139*W,.185*W,'pelvis','spine_01',.17),
   (.999,.024,0,.126*W,.17*W,'pelvis','spine_01',.53),(1.09,.022,0,.121*W,.158*W,'spine_01','spine_02',.5),
   (1.178,.023,0,.126*W,.17*W,'spine_02'),(1.294,.044,0,.148*W,.197*W,'spine_02','spine_03',.91),
   (1.389,.051,0,.127,.238 if not female else .222,'spine_03'),(1.435,.055,0,.102,.209,'spine_03'),
   (1.478,.067,0,.079,.087,'spine_03','neck_01',.31)],shirt,12)
  if clothes in ('work','jacket','polo'):
   self.shape([(1.447,.055,0,.092,.12,'spine_03'),(1.493,.069,0,.084,.087,'neck_01')],shirt if clothes!='work' else 0xe9dfc9)
   if clothes=='work':
    self.shape([(1.158,.027,0,.136*W,.183*W,'spine_02'),(1.197,.029,0,.14*W,.185*W,'spine_02')],0xffecb3)
  self.rod((.061,0,1.432),(.11,0,1.61),.062,skin,9,.054);self.bone('neck_01')
  # Cheek, jaw, small nose, ears and hair profiles
  self.shape([(1.545,.151,0,.052,.044,'Head'),(1.58,.146,0,.081,.069,'Head'),(1.648,.128,0,.104,.084,'Head'),(1.717,.12,0,.091,.079,'Head'),(1.762,.122,0,.056,.052,'Head')],skin,10)
  self.ell((.228,0,1.631),(.015,.014,.019),skin,6,3)
  for side in [-1,1]:
   self.ell((.217,side*.039,1.659),(.012,.015,.007),0x32211a,5,3)
   self.ell((.213,side*.041,1.677),(.009,.023,.006),hair,6,3)
  self.ell((.215,0,1.595),(.013,.032,.018 if bad else .005),0x48201b if bad else 0x8a4d39,7,3)
  for side in [-1,1]:self.ell((.122,side*.082,1.636),(.02,.014,.031),skin,6,3)
  self.bone('Head')
  self.ell((.104,0,1.719),(.117,.098,.092),hair,10,6,(0,-.18,0),.88)
  self.ell((.061,0,1.64),(.06,.087,.084),hair,9,4)
  if female:
   if r.random()<.65:
    self.ell((-.016,0,1.658),(.061,.053,.089),hair,7,4)
    self.ell((-.044,0,1.545),(.046,.049,.121),hair,7,4,(0,.22,0))
   else:self.ell((.045,0,1.582),(.076,.105,.152),hair,8,5,(0,.16,0))
  if has_hat:
   cap=a.get('hatColor',r.choice([0xf2e5c2,0xc72317,0xedad28,0x1b4056]))
   self.ell((.12,0,1.729),(.126,.111,.085),cap,12,5)
   self.ell((.215,0,1.709),(.087,.097,.015),cap,9,3)
  if a.get('helmet'):
   cap=a.get('helmet')
   self.ell((.115,0,1.716),(.159,.14,.136),enamel(cap,.077,.32),14,8)
   self.ell((.132,0,1.794),(.137,.143,.014),0xfbeace,12,4,(0,.14,0))
   self.ell((.225,0,1.729),(.115,.135,.028),cap,12,5,(0,.038,0))
   for side in [-1,1]:
    self.path([(.124,side*.113,1.708),(.155,side*.105,1.604),(.209,side*.056,1.558)],.01,0x1d1d1c,5)
  self.bone('Head')
  if clothes in ('polo','jacket'):
   for j in range(4):self.ell((.184-.007*j,0,1.35-.072*j),.009,0xe8dac6,5,3)
   self.bone('spine_03')
  if bad:
   # Scuffed and mottled shirts. Avoid repeating the same printed motif on the entire crowd.
   smudge=r.choice([0x702316,0x551e15,0x62342d,0x392c29,0x8e3c22,0x582f22])
   for j in range(r.randint(2,5)):
    y=r.uniform(-.129,.118);z=r.uniform(1.252,1.413)
    dx=.041+(.132 if z>1.355 else .147)*W*sqrt(max(.01,1-y*y/.049))
    self.ell((dx,y,z),(.012,r.uniform(.017,.06),r.uniform(.024,.064)),smudge,7,3,(r.uniform(-.65,.65),0,y*3.4))
   self.bone('spine_03')
   if seed%4==0:
    self.ell((.051,.16,1.408),(.101,.072,.048),smudge,8,4)
    self.bone('spine_03')
   # Split tails below the waistband.
   for j in range(5):
    a=1.24*j+seed*.2;dy=r.uniform(.014,.17)
    self.plane([(.132*W*cos(a)-.014,.19*W*sin(a),.936),(.148*W*cos(a+.29)-.014,.201*W*sin(a+.29),.907-dy),(.131*W*cos(a+.65)-.014,.19*W*sin(a+.65),.936)],shirt)
   self.bone('pelvis')
  if not bad and a.get('bag',r.random()<.26):
   bagc=r.choice([0x733d24,0x143343,0x1a292c,0x383b3e,0xdb701b,0x9f2820])
   self.ell((-.131,0,1.265),(.105,.138,.201),bagc,10,6,(0,.15,0),.61)
   self.ell((-.214,0,1.208),(.047,.124,.074),bagc,8,4,(0,.15,0),.61)
   self.bone('spine_02','spine_03',.79)
  # Ring skins on both sides of each joint eliminate rigid gaps at knee and elbow.
  for k,sign in [('l',1),('r',-1)]:
   for is_arm in [True,False]:
    child=[x+'_'+k for x in (('upperarm','lowerarm','hand') if is_arm else ('thigh','calf','foot'))]
    A,B,C=[self.rest[q] for q in child];u=(B-A).normalized();v=(C-B).normalized()
    if is_arm:
     dims=[(-.2,.046),(0,.079),(.25,.078),(.62,.069),(.755,.066),(.91,.054),(1,.053),(1.15,.052),(1.44,.054),(1.86,.038),(2,.033)]
    else:
     dims=[(-.075,.068),(.045,.091),(.24,.096),(.56,.087),(.854,.073),(.961,.069),(1.057,.071),(1.22,.072),(1.41,.069),(1.79,.055),(1.94,.057)]
    rings=[];ws=[]
    for l,R in dims:
     p=A.lerp(B,l) if l<1 else B.lerp(C,l-1)
     f=max(0,min(1,(l-.71)/.58));axis=u.lerp(v,f).normalized()
     left=axis.cross(V((1,0,0))).normalized();front=left.cross(axis)
     if is_arm and short and l>.755:R*=.85
     if not is_arm:R*=1.07
     if is_arm and l<.255:p.y-=sign*.028*(1-l*3.6)
     if is_arm and not short:R*=1.13
     R*=max(.86,fat)
     ring=[p+front*(d*R)+left*(h*R*(.96 if is_arm else 1)) for d,h in ring2((1.,1.),8)]
     rings.append(ring);ws.append(self.weight(child[0],child[1],max(0,min(1,(l-.813)/.37))))
    if is_arm:
     end=(3+(seed+(sign>0)*3)%5 if bad and seed%4 else 5) if short else (8 if bad and sign>0 else 10)
     self.shell(rings[:end+1],ws[:end+1],shirt)
     self.ell(A-V((0,sign*.024,.022)),(.079,.075,.084),shirt,8,4);self.bone(child[0])
     self.shell(rings[end:],ws[end:],skin)
     self.ell(C+v*.054,(.041,.033,.067),skin,8,4,tuple(v.to_track_quat('Z','Y').to_euler()))
     if bad:
      for digit in range(4):
       q=C+v*.092+V(((digit-1.5)*.015,0,0));self.rod(q,q+v*.057+V(((digit-1.5)*.011,0,-.005)),.011,skin,5,.009)
     self.ell(C+v*.041+V((.027,0,0)),(.027,.026,.038),skin,6,3)
     self.bone(child[2])
    else:
     if seed%6==1:
      self.shell(rings[:6],ws[:6],pants);self.shell(rings[5:],ws[5:],skin)
     else:self.shell(rings,ws,pants)
     # Boot and sole span foot and toe joints.
     toe='ball_'+k;d=(self.rest[toe]-C);d.z=0;d.normalize()
     y=V((-d.y,d.x,0))
     for profile,mat in [([(-.092,.076,.047),(-.062,.076,.048)],0xe2d7be if seed%3 else 0x262423),
       ([(-.066,.076,.045),(-.025,.073,.044),(.012,.055,.012),(.048,.03,0)],footwear)]:
      v=[];sk=[]
      for h,wide,cx in profile:
       row=[]
       for i,j in ring2((.132 if h<-.018 else .081,wide),10,.72):
        row.append(C+d*(i+cx)+y*j+V((0,0,h)))
        sk.append(self.weight(child[2],toe,max(0,min(1,(i+.008)*6.3))))
       v.append(row)
      self.loft(v,mat);self.skin.extend(sk)
def apply_cache(o,file):
 md=o.modifiers.new('集群骨骼缓存 · PC2','MESH_CACHE')
 md.cache_format='PC2';md.filepath=str(file);md.frame_start=1;md.frame_scale=1
 md.forward_axis='POS_Y';md.up_axis='POS_Z';md.time_mode='FRAME';md.play_mode='SCENE'
 md.interpolation='LINEAR'
 return md
def crowd(folder,group=None,freeze=None):
 folder=Path(folder).resolve();f=json.loads((folder/'cast.json').read_text('utf8'))
 names=f['keys'];actors=f['people'];N=len(actors);F=f['count'];K=len(names)
 if not N:return None
 print('Skinning',N,'actors ×',F,'frames',flush=True)
 b=Human(names,f['restPoints']);starts=[];indexes=[]
 for i,a in enumerate(actors):
  start=len(b.verts);starts.append(start)
  b.inhabit(a);indexes.extend([i]*(len(b.verts)-start))
  assert len(b.verts)==len(b.skin),(len(b.verts),len(b.skin))
 p=np.ones((len(b.verts),4),dtype=np.float32);p[:,:3]=np.array(b.verts)
 ix=np.array(indexes,dtype=np.int32);sk=np.array(b.skin,dtype=np.float32)
 j0=ix*K+sk[:,0].astype(np.int32);j1=ix*K+sk[:,1].astype(np.int32);w=sk[:,2:3];mask=np.flatnonzero((j0!=j1)&(w[:,0]>.0001))
 allposes=np.memmap(str(folder/'poses.f32'),dtype='f',mode='r',shape=(F,N*K,3,4))
 from dynamics.native import prepare
 fast=prepare(p,allposes,j0,j1,w,starts,K)
 print('Skin backend', 'native SSE2' if fast else 'NumPy',flush=True)
 p1=p[mask];j1=j1[mask];w=w[mask]
 def skin(frame):
  if fast is not None:return fast(frame)
  matrices=allposes[frame]
  raw=np.einsum('nij,nj->ni',matrices[j0],p)
  B=np.einsum('nij,nj->ni',matrices[j1],p1)
  raw[mask]+=(B-raw[mask])*w
  # Separate floor elevation from stride phase. Preserve the flight part of a run.
  low=np.minimum.reduceat(raw[:,2],starts)
  base=matrices.reshape(N,K,3,4)[:,0,2,3]
  raw[:,2]+=np.maximum(.003+base-low,0.)[ix]
  return raw
 pc=folder/'walkers.pc2'
 if freeze is None:
  with pc.open('wb')as fp:
   fp.write(struct.pack('<12siiffi',b'POINTCACHE2\0',1,len(j0),0.,1.,F))
   for i in range(F):
    P=skin(i)
    if i==0:b.verts=P.tolist()
    if fast is None and not np.isfinite(P).all():raise ValueError('bad pose at frame '+str(i))
    if i in [1,F//2,F-1]:
     print('Cache',i+1,'/',F,flush=True)
    fp.write(memoryview(np.ascontiguousarray(P)).cast('B'))
 else:b.verts=skin(max(0,min(int(freeze)-1,F-1))).tolist()
 o=b.emit('行人 · 衣物和身体连续蒙皮',group,uv=False)
 if freeze is None:apply_cache(o,pc)
 o['actor_count']=N;o['source']='cast.json · 26-bone poses'
 return o

