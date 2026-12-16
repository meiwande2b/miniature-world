"""Pieces for a street market. Every stall uses the same vendor-facing -Y convention."""
from kit import *
from street import printmat
from flora import littleplant
IRON=0x3e4647
FRESH=[0xe84b1e,0xee7721,0x7eae3c,0xe0cd63,0xb31e12,0x93c05b,0x7b355a]
def tray(b,p,size,clr,product=-1,seed=323,r=0):
 x,y,h=size;g=random.Random(seed)
 with b.at(p,r):
  b.box((0,0,.013),(x,y,.026),clr)
  for s in [-1,1]:
   for k in [.24,.64,.94]:
    b.box((s*(x-.026)*.5,0,k*h),(.027,y,h*.208),clr)
    b.box((0,s*(y-.025)*.5,k*h),(x,.026,h*.21),clr)
   for v in [-1,1]:
    b.box((v*(x-.047)*.5,s*(y-.045)*.5,h*.53),(.047,.045,h),clr)
   for i in range(6):
    b.box(((i/5-.5)*(x-.095),s*(y-.026)*.5,h*.5),(.032,.026,h),clr)
    if i%2:b.box((s*(x-.027)*.5,(i/5-.5)*(y-.072),h*.5),(.026,.036,h),clr)
  if product<0:return
  d=[.096,.119,.185,.121,.14,.174,.103][product];nx,ny=max(1,int(x/d)),max(1,int(y/d))
  b.box((0,0,h*.525),(x-.045,y-.048,h*.69),FRESH[product])
  for i in range(nx):
   for j in range(ny):
    xx=x*((i+.5)/nx-.5);yy=y*((j+.5)/ny-.5)
    cc=FRESH[product]
    u=g.uniform(.77,1.14);l=d*.482
    with b.at((xx+g.uniform(-.01,.01),yy+g.uniform(-.013,.013),h*.967+g.uniform(-.018,.021)),g.uniform(0,TAU),u):
     if product==2 or product==5:
      b.ell((0,0,0),(l,l,l*1.23),0xb7cd66,7,4)
      for a in range(5):
       k=a*1.256;b.ell((l*.78*cos(k),l*.78*sin(k),-.003),(l*.42,l*.82,l*1.33),g.choice([cc,0x88a73d,0xc0d266,0x4c8036]),6,3,(0,.47,k))
     else:
      b.ell((0,0,0),(l,l,l*(1.33 if product in [3,6] else .94)),g.choice([cc,cc,[0xb23310,0xff9a12,0x8fc74e,0xffbf21,0xe64126,0x83ca61,0x552839][product]]),7,4)
      if (i+j)%3==0:b.ell((l*.25,.008,l*.865),(.026,.014,.008),0x4f692a,5,3)
def stool(b,p,color=0xcc2e19,ang=0):
 with b.at(p,ang):
  c=enamel(color,.015,.41)
  b.zloft([(.399,0,0,.149,.149),(.444,0,0,.148,.148),(.45,0,0,.136,.136)],c,12,.28)
  for i in [-1,1]:
   for j in [-1,1]:b.rod((i*.16,j*.16,0),(i*.116,j*.116,.428),.022,c,5,.038,False)
   b.box((i*.144,0,.186),(.031,.274,.044),c)
   b.box((0,i*.145,.21),(.269,.026,.052),c)
  b.ell((0,0,.452),(.037,.014,.002),0x361d19,8,3)
def table(b,p,w,h,d,color,leg=None):
 sub=leg or 0x685546
 with b.at(p):
  b.box((0,0,h-.05),(w,d,.102),color)
  for s in [-1,1]:
   b.box((0,s*(d/2-.085),h*.394),(w-.12,.03,.065),sub)
   for v in [-1,1]:b.box((v*(w/2-.08),s*(d/2-.08),h*.5),(.073,.071,h),sub)
def produce(b,p,seed=173,goods=(2,1,0,5),size=1.,angle=0):
 g=random.Random(seed)
 with b.at(p,angle,size):
  w=2.4
  table(b,(0,0,0),w,.738,1.18,0xb19764,0x494d46)
  vinyl=g.choice([0xb73616,0x285649,0x337478])
  b.box((0,-.585,.411),(w,.037,.65),vinyl)
  b.label((0,-.609,.43),1.83,.352,printmat('fresh' if goods[0] in [2,5] else 'sale'))
  for j in range(2):
   if j:b.box((0,.263,.787),(w,.58,.197),0x765b3f)
   for i in range(4):
    c=g.choice([0xeab458,0xd99749,0xffbd53,0xb4271f,0xdfac6c,0x365750,0x202a28])
    tray(b,(-.89+.594*i,-.303+j*.58,.752+j*.14),(.57,.536,.226),c,goods[(i+2*j)%len(goods)],seed+j*11+i,(.082,0,0))
  for i in range(4):
   tray(b,(-.861+.57*i,-.9,0),(.561,.552,.266),g.choice([0x267346,0xb13a21,0x3b372e,0xaf7d42]),goods[(i+1)%len(goods)],seed+i*31,.05*g.random())
  for k in [-.784,.03,.58]:
   b.rod((k,-.384,1.02),(k,-.389,1.236),.007,0x67513a,5)
   b.box((k,-.393,1.228),(.164,.012,.125),g.choice([0xffde74,0xfff7d4]),(.16,0,0))
   for j in range(3):b.box((k-.044+.044*j,-.404,1.216),(.023,.003,.046),0xb23f2e, (.16,0,0))
def steamer(b,p,count=4,r=.27):
 with b.at(p):
  for k in range(count):
   z=.126*k;c=0xcb9652 if k%2 else 0xe6b976
   b.rod((0,0,z),(0,0,z+.115),r,c,20)
   b.torus((0,0,z+.016),r,.009,0x875932,'Z',20,5)
   b.torus((0,0,z+.097),r,.013,0x9e6c32,'Z',20,5)
   for j in range(5):
    a=j*1.256;b.box((r*cos(a),r*sin(a),z+.057),(.012,.023,.078),0x8a5d31,a)
  for k in range(9):
   a=k*pi/4
   b.ell((.626*r*cos(a),.626*r*sin(a),z+.127)if k<8 else (0,0,z+.127),(r*.193,r*.193,r*.155),0xffefd8,7,4)
def kitchen(b,p,ang=0):
 steel=enamel(0xd6d9c9,.69,.38)
 with b.at(p,ang):
  b.box((0,0,.437),(2.35,.923,.768),steel)
  b.box((0,0,.855),(2.44,1.01,.088),steel)
  b.label((0,-.464,.49),2.29,.44,printmat('stall'))
  for i in [-1,1]:
   b.rod((i*1.141,.394,.832),(i*1.141,.394,2.09),.03,steel)
   b.box((i*.59,.21,.293),(1.05,.551,.41),0x655d4d)
  for x,y,h,r in [(-.812,.166,6,.315),(-.833,-.288,3,.189),(-.45,-.258,5,.17),(-.152,.187,2,.292)]:steamer(b,(x,y,.9),h,r)
  b.rod((.651,.06,.89),(.651,.06,.983),.434,0x191613,24)
  b.torus((.651,.06,.988),.432,.024,0x494b49,'Z',24)
  for i in range(22):
   a=i*2.399;r=.075*sqrt(i+.8)
   b.ell((.65+r*cos(a),.047+r*sin(a),1.008),(.073,.07,.04),0xffe0a6,7,4)
  b.box((0,.21,2.12),(2.53,.536,.137),0x993722)
  b.box((0,.196,2.038),(2.09,.112,.063),glow(0xffbd53,2.6))
def umbrella(b,p,rad=1.42,h=2.44,cols=(0xc22718,0xf6e3b2),ang=0,base=True):
 shaft=enamel(0xc2beb0,.69,.37)
 with b.at(p,ang):
  if base:b.rod((0,0,0),(0,0,.108),.243,0x6c6c61,12,.17)
  b.rod((0,0,0),(0,0,h+.05),.029,shaft)
  b.ell((0,0,h+.058),.061,cols[0],10,4)
  b.rod((0,0,h-.662),(0,0,h-.466),.056,IRON)
  for i in range(10):
   a=i*pi/5;c=cols[i%len(cols)]
   m=wall('帆布 '+str(c),c,4.,.74,.001)
   u=V((cos(a),sin(a),0));v=V((cos(a+pi/5),sin(a+pi/5),0))
   rows=[]
   for l in (0,.19,.49,.77,1.,1.002):
    row=[]
    for j in range(7):
     f=j/6;soft=sin(pi*f);z=h-rad*(.21*l+.142*l*l+.048*soft*l)
     if l>1.:z-=.095+.023*soft
     row.append(u.lerp(v,f)*l*rad+V((0,0,z)))
    if rows:
     v0=rows[-1]
     for k in range(6):b.plane([v0[k],row[k],row[k+1],v0[k+1]],m)
    rows.append(row)
   b.path([q[0]+V((0,0,-.017)) for q in rows[:-1]],.009,shaft,5)
   b.rod((0,0,h-.515),rows[2][0],.011,shaft,5)
   b.path(rows[-1],.009,cols[0],4)
def lantern(b,p,size=.29):
 with b.at(p,0,size):
  c=glow(0xdd2308,.36)
  b.ell((0,0,-.99),(1.,1.,.97),c,18,10)
  for i in range(14):
   a=i*TAU/14
   b.path([(sin(t)*cos(a),sin(t)*sin(a),-.99+.96*cos(t)) for t in [.36,.75,1.17,1.57,1.97,2.39,2.78]],.023,0xb42209,5)
  for z in [-.15,-2.023]:b.rod((0,0,z),(0,0,z+.17),.4,0xf9ac26,12)
  b.rod((0,0,-1.95),(0,0,-2.77),.036,0xffb921,6,.146)
  b.rod((0,0,-2.75),(0,0,-3.13),.123,0xbe200e,6,.153)
  b.rod((0,0,-.02),(0,0,.399),.028,IRON,6)
def awning(b,p,w,d,h,colors,slats=15,label=None,scallop=True):
 with b.at(p):
  n=slats;dx=w/n
  for i in range(n):
   a=-w/2+i*dx;c=colors[i%len(colors)];m=wall('蓬布 '+str(c),c,2.6,.62,.001)
   with b.at((a,0,0)):
    pts=[(0,0),(-d*.24,-h*.37),(-d*.6,-h*.704),(-d,-h)]
    for u,v in zip(pts,pts[1:]):
     b.plane([(0,*v),(dx,*v),(dx,*u),(0,*u)],m)
    edge=[(dx*j/6,-d,-h-.158-(.068*sin(pi*j/6)if scallop else 0)) for j in range(7)]
    b.plane(edge+[(dx,-d,-h),(0,-d,-h)],m)
    b.rod((0,0,-.017),(0,-d,-h-.014),.014,0x7d6c56,5)
    b.path(edge,.008,0xf3dfbb,4)
  for s in [-1,1]:
   x=s*(w*.5-.065)
   b.rod((x,0,-h-.39),(x,-d,-h-.021),.034,IRON)
   b.rod((x,0,0),(x,-d,-h),.029,IRON)
  if label:b.label((0,-d-.008,-h-.081),w*.9,.147,printmat(label))
def canopy(b,p,w,d,h,c,angle=0):
 with b.at(p,angle):
  for s in [-1,1]:
   for q in [-1,1]:b.rod((s*w*.488,q*d*.485,0),(s*w*.488,q*d*.485,h),.028,0xbfc4b7)
   with b.at((0,0,h+.48),pi if s>0 else 0):
    awning(b,(0,0,0),w,d/2,.48,c,11,scallop=False)
def signboard(b,p,key,a=.1):
 with b.at(p,a):
  for i in [-1,1]:
   b.box((0,.132*i,.506),(.506,.043,1.022),0x6d4528,(i*.26,0,0))
  b.label((0,-.164,.54),.452,.809,printmat(key),0,-.26)
def pennant(b,p,key,w=.45,h=1.67,angle=0):
 with b.at(p,angle):
  b.rod((0,0,0),(0,0,h+.67),.019,IRON,7)
  b.rod((0,0,h+.636),(w+.071,0,h+.636),.017,IRON,6)
  b.rod((0,0,0),(0,0,.07),.181,IRON,10)
  for i in range(6):
   def trace(l):return (.022+w*l,.067*sin(6*l),-.028*sin(3*l))
   x,y,z=trace(i/6);x1,y1,z1=trace((i+1)/6)
   b.plane([(x,y,z+.606),(x1,y1,z1+.606),(x1,y1,z1+h+.606),(x,y,z+h+.606)],printmat(key),[(i/6,0),((i+1)/6,0),((i+1)/6,1),(i/6,1)])

