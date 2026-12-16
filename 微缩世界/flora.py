"""Seeded limbs, clustered crown and individually folded leaf surfaces."""
from kit import *
def leafmaterial(c):
 name='叶 · '+str(c)
 if name in MATS:return MATS[name]
 mat=make(name,c,.52)
 g=Nodes(mat)
 v=g.node('BsdfTranslucent');g.set(v,0,tuple(k*1.3 for k in rgb(c)[:3])+(1,))
 q=g.node('MixShader');g.set(q,0,.27);g.set(q,1,g.bs.outputs[0]);g.set(q,2,v.outputs[0])
 g.set(g.n.get('Material Output'),0,q.outputs[0]);return mat
def leaf(b,p,d,side,mat,bend=.19):
 v=V(d);u=V(side);p=V(p);s=v.cross(u).normalized()*bend*v.length
 b.add([p,p+v*.31-u*.82,p+v*.61-u,p+v-s,p+v*.61+u,p+v*.31+u*.82,p+v*.53+s*.27],[(0,1,6),(1,2,6),(2,3,6),(3,4,6),(4,5,6),(5,0,6)],mat)
def littleplant(b,p,seed=7,size=1,planter=True):
 g=random.Random(seed);r=g.uniform
 palette=[leafmaterial(i) for i in [0x416728,0x70983b,0x2a4825,0x87a83b,0x4f7e26]]
 with b.at(p,0,size):
  z=0
  if planter:
   earth=g.choice([0x995231,0xa36849,0x625443,0xeeebd9,0x596658])
   b.zloft([(0,0,0,.142,.142),(.29,0,0,.191,.191),(.31,0,0,.184,.184)],earth,12)
   b.torus((0,0,.282),.188,.025,earth,'Z',12);b.rod((0,0,.306),(0,0,.32),.17,0x432e1d,12)
   z=.31
  for i in range(32):
   a=i*2.3993;v=V((cos(a),sin(a),0));u=V((-sin(a),cos(a),0))
   p1=V((0,0,z))+v*r(.01,.113)
   d=r(.2,.44)*(i/32);h=r(.34,.67)*(1-i/47);w=r(.038,.093)
   m=g.choice(palette)
   leaf(b,p1,v*d+V((0,0,h)),u*w,m,.3)
def tree(group,p,size=6.8,wide=3.,seed=11,n=20,autumn=0,wind=0):
 g=random.Random(seed);r=g.uniform
 wood=Batch();b=Batch()
 m=mapped('法国梧桐 / 树皮','bark_platanus',1.56,0xf1e8e1,1.,.75)
 pal=[0x6c8a2e,0x86a02b,0x3f6921,0x8ca732,0x436424,0x305221,0x708332,0x95a531,0x355321,0x98a333]
 if autumn:pal=[0xb18029,0xb29636,0x879337,0x886028,0xba7628,0x585d29,0x6d802a,0x89863d,0xd99628]
 colors=[leafmaterial(x) for x in pal]
 def limb(a,q,rad,r2,v=7):
  wood.rod(a,q,rad,m,v,r2)
  if rad>.063:wood.ell(a,(rad,rad,rad),m,8,3)
 base=V((0,0,-.2));a=V((r(-.08,.08),r(-.08,.08),size*.21));q=V((r(-.18,.18),r(-.18,.18),size*.39))
 dia=size*.039;limb(base,a,dia,dia*.75,12);limb(a,q,dia*.75,dia*.655,11)
 for i in range(6):
  phi=i*2.4
  limb((0,0,.51),(.37*cos(phi),.37*sin(phi),-.055),.126,.09,8)
 wood.rod((0,0,0),a,dia+.003,0xdfddc7,12,dia*.75+.002)
 for j in range(n):
  phase=j*2.4+r(-.38,.38);u=V((cos(phase),sin(phase),0));v=V((-sin(phase),cos(phase),0))
  ratio=j/n;d=wide*sqrt(1-ratio)*r(.73,1.05)
  end=V((0,0,size*(.595+ratio*.386+r(-.055,.044))))+u*d
  p1=q+u*(d*.23)+V((0,0,size*.135))+v*r(-.21,.21)
  p2=p1.lerp(end,.55)+v*r(-.42,.42);p2.z+=r(-.14,.24)
  limb(q,p1,dia*r(.25,.55),.06,7);limb(p1,p2,.069,.046)
  for k in range(6):
   phi=k*2.4+phase
   offset=V((cos(phi)*r(.35,.74),sin(phi)*r(.37,.8),r(-.35,.54)))
   ctr=end+offset
   mid=p2.lerp(ctr,.52)+V((r(-.15,.15),r(-.15,.15),r(-.2,.2)))
   limb(p2,mid,.035,.021,6);limb(mid,ctr,.021,.01,5)
   main=g.choice(colors)
   for branch in range(5):
    phi=r(0,TAU);a=V((cos(phi),sin(phi),r(-.58,1.17)))
    tip=ctr+a*r(.23,.54)
    limb(ctr,tip,.011,.005,4)
    for l in range(26):
     t=r(0,TAU);h=r(-.76,.99)
     c=ctr.lerp(tip,r(.02,1.18))+V((cos(t)*r(.02,.195),sin(t)*r(.03,.21),r(-.176,.135)))
     e=V((cos(t),sin(t),h)).normalized()*r(.113,.24)
     s=V((-sin(t),cos(t),r(-.88,.88))).normalized()*r(.043,.096)
     leaf(b,c,e,s,main if g.random()<.6 else g.choice(colors))
 trunk=wood.emit('梧桐 · 主干与分枝',group);trunk.location=p
 canopy=b.emit('梧桐 · 枝叶',group,uv=False);canopy.location=p
 if wind:
  keys_for(canopy,[(i,(.0027*wind*sin(i/16+seed),.0042*wind*cos(i/21+seed*.75),.0018*wind*sin(i/6)))for i in range(1,320,6)],'rotation_euler')
 return trunk,canopy

