"""Ground birds startle independently and climb into a common heading. Wing tips lag the shoulders."""
from kit import *
def ease(t):
 t=min(max(t,0),1);return t*t*(3-2*t)
def bird(group,p,launch,heading,seed=356,size=1.,speed=8.3,climb=3.4):
 g=random.Random(seed);rand=g.uniform
 coat=g.choice([0xb1aca4,0x807877,0x687078,0xc6cbc8,0x878485])
 dark=0x333c46;throat=g.choice([0x354a45,0x31474a,0x4b4846])
 body=Batch();body.ell((-.03,0,.129),(.148,.071,.081),coat,14,8,(0,-.327,0))
 body.ell((.049,0,.141),(.084,.068,.079),throat)
 for i in range(-3,4):
  body.ell((-.173,i*.012,.091),(.091,.014,.014),dark,8,4,(0,-.213,-i*.065))
 root=body.emit('灰鸽',group,False);root.scale=(size,)*3
 neck=Batch();neck.ell((.032,0,.068),(.049,.041,.092),throat,10,6,(0,.371,0))
 neck.ell((.062,0,.132),(.053,.044,.048),dark,11,6)
 neck.rod((.09,0,.127),(.164,0,.112),.02,0xd8b983,8,.004)
 for j in [-1,1]:
  neck.ell((.074,j*.042,.14),.01,0xc28831,7,4)
  neck.ell((.077,j*.047,.141),.006,0x161413,6,3)
 head=neck.emit('头颈',group,False);head.parent=root;head.location=(.053,0,.124)
 legs=Batch()
 for j in [-1,1]:
  legs.path([(0,j*.02,0),(-.032,j*.025,-.04),(.005,j*.025,-.081)],.005,0xb45440)
  for v in [-1,1]:legs.rod((.005,j*.025,-.079),(.043,j*.028+v*.012,-.081),.003,0xbe5646,6)
 feet=legs.emit('爪',group,False);feet.parent=root;feet.location=(.007,0,.083)
 wings=[]
 for j in [-1,1]:
  w=Batch()
  w.ell((-.043,j*.073,0),(.093,.113,.024),coat,12,6,(0,0,j*.298))
  for n in range(7):w.ell((-.139+.024*n,.102*j,0),(.021,.096,.013),dark if n in[1,4]else coat,7,4,(0,0,.271*j))
  inner=w.emit('覆羽',group,False);inner.parent=root;inner.location=(.032,j*.044,.149)
  w=Batch()
  for k in range(10):
   w.ell((-.126+.013*k,j*(.024+.008*k),0),(.018,.113+.003*k,.008),dark if k>4 else coat,8,4,(0,0,j*(.715-.039*k)))
  tip=w.emit('初级飞羽',group,False);tip.parent=inner;tip.location=(0,j*.142,0)
  wings.append((inner,tip,j))
 start=heading+rand(-.98,.91);v=rand(.95,1.08)*speed;hz=rand(5.7,7.13);sway=rand(-.38,.38)
 phase=rand(0,TAU);pos=[];rots=[];heads=[];feetkeys=[];W1=[];W2=[]
 for i in range(1,301):
  t=(i-1)/30;u=t-launch;k=ease((u+.134)/.255);flight=max(0,u);omega=TAU*hz*flight
  d=v*(flight-.184*(1-math.exp(-flight/.184)))
  x=p[0]+cos(heading)*d-sin(heading)*sway*(1-cos(flight*2.11));y=p[1]+sin(heading)*d+cos(heading)*sway*(1-cos(flight*2.11))
  z=p[2]+flight*climb+.145*ease(flight/.221)+k*.022*sin(omega)
  pos.append((i,(x,y,z)))
  rots.append((i,(k*.094*sin(flight*3.1),-.234*k+.03*sin(omega),lerp(start,heading,ease((u+.302)/.341))+.105*sin(3.621*t)*k)))
  peck=1.27*max(0,sin(phase+t*5.81))**3.1
  heads.append((i,(0,lerp(peck,.643,k),sin(phase+t*4.53)*.316*(1-k))))
  feetkeys.append((i,(0,1.07*k,0)))
  W1.append((i,(lerp(-.16,.217+sin(omega+1.34)*.804,k),.164*k,lerp(1.621,.063,k))))
  W2.append((i,(k*(-.221+.678*cos(omega-.846)),0,.207)))
  if u>4.91:break
 keys_for(root,pos,'location');keys_for(root,rots,'rotation_euler');keys_for(head,heads,'rotation_euler');keys_for(feet,feetkeys,'rotation_euler')
 for a,b,j in wings:
  for o,w in [(a,W1),(b,W2)]:keys_for(o,[(i,(x*j,y,z*j))for i,(x,y,z)in w],'rotation_euler')

