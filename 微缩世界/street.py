"""Street surface layers. One continuous traffic plane with lowered crossings and wet kerbs."""
from kit import *
from pathlib import Path
def printmat(key,gain=.12):
 return decal(Path.cwd()/'print'/(key+'.png'),gain)
def paint(c):
 name='使用中的标线 / '+str(c)
 if name in MATS:return MATS[name]
 m=make(name,c,.68);n=Nodes(m);k=n.noise(7.26,5);v=n.noise(.91,5)
 co=n.ramp(n.mix(k,v,.32),0x56554b,c,.415,.509)
 n.bsdf(Base_Color=co,Normal=n.bump(k,.45,.008),Coat_Weight=.19,Coat_Roughness=.21)
 return m
def drain(b,p,wide=.32,depth=.52):
 with b.at(p):
  iron=enamel(0x474444,.72,.48)
  b.box((0,0,0),(wide+.07,depth+.05,.006),0x77726a)
  b.box((0,0,.003),(wide,depth,.004),0x171817)
  for u in [-.5,.5]:b.box((0,depth*u,.008),(wide,.034,.014),iron)
  for i in range(13):b.box((wide*(i/12-.5),0,.008),(.019,depth,.011),iron)
  b.box((0,0,.008),(wide,.024,.014),iron)
def manhole(b,p,r=.335):
 with b.at(p):
  m=enamel(0x514740,.74,.5);hi=enamel(0x766759,.67,.4)
  b.rod((0,0,0),(0,0,.009),r+.087,0x696564,32)
  b.rod((0,0,.008),(0,0,.019),r+.026,m,32)
  for d in [.96,.78,.33]:b.torus((0,0,.02),r*d,.009,hi,'Z',32,5)
  for i in range(18):
   with b.at(r=TAU*i/18):
    b.box((.55*r,0,.021),(.31*r,.018,.008),hi,.22)
    b.box((.866*r,0,.021),(.07*r,.016,.009),hi,.26)
def crossing(b,cx=4.6,y1=-6.65,y2=2.8,span=4.25):
 c=paint(0xf9f8e8);y=(y1+y2)/2
 # bars run in the direction of the carriageway
 for k in range(11):
  p=y+(k-5)*.825
  b.box((cx,p,.005),(span,.43,.006),c)
 for s in [-1,1]:
  x=cx+s*(span*.5+1.05)
  b.box((x,y+s*(y2-y1)/4,.006),(.265,(y2-y1)*.5-.34,.007),c)
  for i in range(7):b.box((x+s*(.37+i*.571),y+s*((y2-y1)*.5-.38),.006),(.354,.112,.008),c)
def straight(b,x,y,angle=0):
 with b.at((x,y,.006),angle):
  c=paint(0xf1f0dc)
  b.box((-.47,0,0),(2.75,.18,.005),c)
  b.plane([(.55,.43,.002),(.94,0,.002),(.55,-.43,.002),(2.05,0,.002)],c)
def bicycle(b,p,r):
 with b.at(p,r):
  mat=paint(0xe4e2d5)
  def seg(a,c):b.rod((*a,0),(*c,0),.04,mat,6)
  for x in [.646,-.646]:b.torus((x,0,0),.306,.035,mat,'Z',24,5)
  for a,c in [((-.65,0),(-.28,.44)),((-.27,.39),(.44,.37)),((.38,.533),(.646,0)),((.41,.5),(.66,.5)),((-.646,0),(0,0)),((0,0),(.47,.385)),((0,0),(-.28,.44)),((-.405,.445),(-.151,.445))]:seg(a,c)
def road(y1=-6.65,y2=2.8,cx=4.6,span=4.25,wet=.85,seed=3):
 rng=random.Random(seed);R=rng.uniform
 layer=collection('01 · 路面与排水');y0=(y1+y2)*.5
 m=mapped('柏油 / 朝湿','worn_asphalt',5.6,0xb8ccde,1.,.52,.72,wet,1.014)
 tile=mapped('花岗岩道板','concrete_pavement_03',3.65,0xdde8ed,1.,.66,.67,.38,1.42)
 lip=wall('老路沿',0xb5ad9f,2,.46)
 tactile=wall('旧盲道',0xc59442,8,.59,.002)
 b=Batch();b.box((0,y0,-.103),(82,y2-y1+1.8,.206),m)
 b.box((0,0,-.55),(100,90,.39),tile)
 mark=paint(0xfcb526)
 for edge,x0 in [(-28,cx-span/2-1),(cx+span*.5+1,28)]:
  b.box(((edge+x0)/2,y0,.004),(x0-edge,.113,.006),mark)
 crossing(b,cx,y1,y2,span)
 for x,sw in [(-8.8,-1),(14.85,1),(-21,1),(22,-1)]:
  straight(b,x,y0+sw*2.17,pi if sw>0 else 0.)
 for x in [-12.5,12.8]:
  for side,edge in [(1,y2),(-1,y1)]:
   bicycle(b,(x,edge-side*.88,.008),-side*.12+(pi if side>0 else 0))
 manhole(b,(-3.37,-.42,.001));manhole(b,(9.85,-4.91,.001),.38);manhole(b,(-15.,1,.001))
 for side,edge in [(1,y2),(-1,y1)]:
  with b.at((0,edge,0),0,(1,side,1)):
   # Perimeter and separate trapezoids for the dropped kerb.
   b.box((0,13.62,-.067),(80,24.84,.374),tile)
   lo=cx-span*.5-.14;hi=cx+span*.5+.14
   for a,c in [(-40,lo-.8),(hi+.8,40)]:
    b.box(((a+c)/2,.6,-.065),(c-a,1.2,.37),tile)
    n=math.ceil((c-a)/.815)
    for k in range(n):
     x=a+(c-a)*(k+.5)/n
     b.box((x,.013,.034),((c-a)/n-.013,.236,.198+R(-.008,.008)),lip)
     if k%8==3:drain(b,(x,-.289,.002),.63,.284)
   for a,c,za,zc in [(lo-.8,lo,.12,.014),(lo,hi,.014,.014),(hi,hi+.8,.014,.12)]:
    for pts in [[(a,0,za),(c,0,zc),(a,1.2,.12)],[(c,0,zc),(c,1.2,.12),(a,1.2,.12)]]:
     b.plane(pts,tile)
    b.plane([(a,0,-.14),(c,0,-.14),(c,0,zc),(a,0,za)],lip)
   # A strip of tactile paving, broken at shop driveways.
   for i in range(-55,56):
    x=.402*i
    if side==1 and -6.32<x<.65:continue
    b.box((x,1.48,.122),(.392,.38,.009),tactile)
    for j in range(6):b.box((x,1.33+.06*j,.129),(.34,.022,.009),0xd9af5d)
   for x in [lo+.27,hi-.27]:
    for i in range(4):b.box((x,.213+.28*i,.033+i*.024),(.24,.26,.012),tactile, (.088,0,0))
   for i in range(230):
    x=R(-22,22);y=-.13-rng.expovariate(6)
    if lo<x<hi or i%7==2:y=R(-2.69,-.20)
    with b.at((x,y,.016),R(-pi,pi)):
     # Fallen leaves collect in the gutter.
     l=R(.027,.078);w=l*R(.36,.58)
     b.add([(-l,0,0),(l,0,.009),(0,-w,.004),(0,w,-.002),(0,0,.012)],[(0,2,4),(2,1,4),(1,3,4),(3,0,4)],rng.choice([0xac7535,0x6e5521,0xcf8324,0x7a8037,0xbf9938]))
   for i in range(30):
    x=R(-23.,23.)
    if lo-.88<x<hi+.88:continue
    b.box((x,.4,.124),(R(.026,.112),R(.036,.17),.003),rng.choice([0xe3d9c3,0x82684e,0x8b7d53,0xfcf4d0]),R(0,3))
 return b.emit('石板 · 车道 · 排水篦 · 标线',layer)
def bollard(b,p):
 with b.at(p):
  m=enamel(0x878a81,.69,.39)
  b.rod((0,0,.0),(0,0,.051),.13,m,12)
  b.rod((0,0,.04),(0,0,.632),.074,m,12,.067)
  for h in [.39,.526]:b.rod((0,0,h),(0,0,h+.065),.075,0xb6351f,12)
  b.ell((0,0,.638),(.067,.067,.038),m)
def railing(b,a,end,y,z=.12):
 with b.at((a,y,z)):
  steel=enamel(0xc3c9bf,.31,.47);cap=enamel(0x285766,.48,.27)
  n=math.ceil((end-a)/2.35);w=(end-a)/n
  for k in range(n+1):
   x=w*k;b.box((x,0,.482),(.085,.093,.95),steel)
   b.ell((x,0,.97),.063,cap);b.box((x,0,.065),(.26,.34,.13),cap)
   b.box((x,-.048,.765),(.075,.018,.095),0xffb334)
   if k==n:break
   for z1 in [.23,.728]:b.box((x+.5*w,0,z1),(w,.048,.058),steel)
   for i in range(12):
    xi=x+w*(i+.5)/12;b.rod((xi,0,.23),(xi,0,.87),.017,steel,6)
   b.rod((x,0,.87),(x+w,0,.87),.034,steel,8)
def streetname(b,p):
 with b.at(p):
  steel=enamel(0x67787a,.54,.35)
  b.rod((0,0,0),(0,0,2.98),.054,steel,10)
  b.box((.48,0,2.74),(1.63,.085,.485),steel)
  b.label((.48,-.044,2.74),1.63,.485,printmat('road'))
  b.box((0,0,.115),(.21,.21,.23),steel)
def pole(b,p,h,anchor=1):
 with b.at(p):
  m=wall('旧电线杆',0x9a9081,3.2,.4);s=enamel(0x384344,.3,.57)
  b.rod((0,0,-.1),(0,0,h),.169,m,12,.112)
  for j in range(4):b.rod((0,0,.32+j*.221),(0,0,.43+j*.221),.172,0x26262a,12)
  if anchor:
   for j in range(4):b.rod((0,0,.43+j*.221),(0,0,.535+j*.221),.175,0xedac21,12)
  for z in [2.0,2.5,h-2.15,h-1.53,h-.67,h-.53,h-.2]:b.rod((0,0,z),(0,0,z+.059),.151,s,12)
  b.box((.166,0,2.43),(.28,.418,.54),0x6e7373)
  b.label((.156,-.213,2.43),.248,.34,printmat('public'))
  for z in [h-.32,h-1.3]:
   b.box((0,0,z),(.124,1.69,.088),s)
   for i in [-.71,-.41,.41,.71]:
    b.rod((0,i,z),(0,i,z+.21),.029,s,8)
    for j in range(3):b.rod((0,i,z+.07+j*.05),(0,i,z+.103+j*.05),.057,enamel(0x695845),9)
def lampstand(b,p,h=6.5,ang=0):
 steel=enamel(0x789392,.48,.34)
 with b.at(p,ang):
  b.rod((0,0,0),(0,0,h),.105,steel,12,.052)
  b.rod((0,0,0),(0,0,1.1),.141,steel,12,.126)
  b.path([(0,0,h-.6),(0,-.04,h-.21),(0,-.18,h),(0,-.41,h+.16),(0,-1.21,h+.4),(0,-1.77,h+.45)],.051,steel)
  b.ell((0,-1.91,h+.466),(.198,.445,.115),steel)
  b.ell((0,-1.96,h+.412),(.148,.322,.072),0xfdf7da)

