"""Shophouse frontage, hinged awnings and lane arch. Z=0 corresponds to shop threshold."""
from kit import *
from market import *
from street import printmat
def ac(b,p,sz=1):
 with b.at(p,0,sz):
  steel=0x6c726d;c=0xcfcec0
  for x in [-.32,.32]:
   b.box((x,-.2,-.263),(.052,.47,.054),steel)
   b.rod((x,-.408,-.269),(x,0,-.61),.014,steel)
  b.box((0,-.213,0),(.874,.364,.495),c)
  b.rod((-.125,-.397,0),(-.125,-.406,0),.199,0x404746,20)
  for k in range(5):b.torus((-.126,-.411,0),.043+k*.035,.008,steel,'Y',22,4)
  for k in range(6):
   a=k*pi/6;b.rod((-.125-.2*cos(a),-.417,-.2*sin(a)),(-.125+.2*cos(a),-.417,.2*sin(a)),.009,c,5)
  for i in range(6):b.box((.287,-.408,-.152+i*.04),(.174,.013,.012),steel)
  b.box((.287,-.408,.142),(.139,.018,.049),0x225988)
  b.path([(.35,-.202,0),(.63,-.153,-.165),(.719,-.07,-.29),(.797,0,-.233)],.033,0xc5bea6)
def window(b,p,width,height,g,rail=False):
 with b.at(p):
  c=g.choice([0xedece0,0xa3b1ac,0x6b837a,0x495655,0xbdc0b6])
  glass=enamel(g.choice([0x273635,0x364448,0x3b565c,0x6a7878,0x384548]),.31,.158)
  b.box((0,0,0),(width+.13,.093,height+.19),0x3d433e)
  for j in [-1,1]:
   b.box((0,-.075,j*height*.5),(width+.141,.135,.075),c)
   b.box((j*width*.5,-.081,0),(.061,.124,height),c)
  n=3 if width>1.69 else 2;d=width/n
  for i in range(n):
   x=-width*.5+(i+.5)*d
   b.box((x,-.069,0),(d-.035,.036,height-.065),glass if g.random()>.18 else 0x151a1a)
   b.box((x,-.126,.273*height),(d,.048,.044),c)
   b.box((x+d/2,-.113,0),(.043,.058,height),c)
  b.box((0,-.155,-height*.5-.094),(width+.314,.357,.091),0x979082)
  if rail:
   d=.562;h=height*.58
   for z in [-.646,-.016,h]:
    b.box((0,-d,z),(width+.175,.041,.039),0x4a514f)
    for k in [-1,1]:b.box(((width/2+.078)*k,-d/2,z),(.039,d,.039),0x424942)
   for i in range(17):
    b.rod(((i/16-.5)*(width+.122),-d,-.646),((i/16-.5)*(width+.122),-d,h),.014,0x545956,5)
   if g.random()>.48:
    for i in range(3):littleplant(b,(-width*.33+i*.36,-.31,-height*.5-.02),g.randrange(213),.78)
def laundry(b,p,w,g):
 with b.at(p):
  for s in [-1,1]:
   b.rod((w*.51*s,0,.0),(w*.51*s,-1.11,0),.027,IRON)
   b.rod((w*.51*s,0,-.48),(w*.51*s,-.81,0),.021,IRON)
  b.rod((-w*.51,-1,0),(w*.51,-1,0),.021,0x98a69c)
  for i in range(int(w/.62)):
   x=i*.62-w*.41
   c=g.choice([0xf2ece3,0x355774,0x8eaaa2,0xc74e45,0xaf5857,0x46717d,0xedd996])
   with b.at((x,-1,-.115),g.uniform(-.19,.19)):
    b.path([(0,0,.145),(-.024,0,.097),(0,0,.047),(.194,0,-.033),(-.206,0,-.033),(0,0,.047)],.009,IRON,5)
    pts=[(-.26,0,-.569),(.219,-.014,-.566),(.216,-.052,-.206),(.333,-.019,-.245),(.36,0,-.094),(.12,0,.009),(-.112,0,.022),(-.344,0,-.103),(-.329,.021,-.246),(-.213,0,-.218)]
    b.plane(pts,c)
def shop(b,p,w,key,colors,seed,style=0,awning_d=1.6,panel=0,angle=0,levels=3):
 g=random.Random(seed);R=g.uniform
 facades=[mapped('老墙 / 红砖','brick_wall_003',3.48,0xffe5ce,1,.78),
 mapped('老墙 / 小瓷砖','concrete_tile_facade',3.85,0xfff2d3,1,.802,contrast=1.31),
 mapped('老墙 / 石灰','plaster_grey_04',4.28,0xe5d9bd,1,.74,contrast=1.33),
 wall('老墙 / 粉绿墙',0x788c80,1.55,.51,.01),
 mapped('老墙 / 青砖','brick_wall_003',3.14,0xacc7cb,1,.88,.71,contrast=.92)]
 H=4.3+levels*3.19;concrete=wall('横梁 / 凹痕',0xaaa18b,2.7,.37,.009)
 front=facades[style%len(facades)]
 with b.at(p,angle):
  # Recessed rooms preclude a flat billboard facade.
  b.box((0,4.61,(H+4.)*.5),(w-.02,9.24,H-4.),front)
  b.box((0,6.412,1.925),(w,6.23,4.22),0x252924)
  b.box((0,1.48,.013),(w,4.23,.141),0x8a8171)
  b.box((0,1.48,3.34),(w,4.08,.153),0xc9baa0)
  b.box((0,.044,3.774),(w,.48,1.114),front)
  metal=enamel(g.choice([0x8b9389,0x5b665c,0x465553,0xa8aa9c]),.45,.43)
  for dir in [-1,1]:
   x=dir*(w*.5-.16)
   b.box((x,1.65,1.985),(.335,3.86,4.15),front)
   b.box((x,-.282,.37),(.363,.224,.844),0x6e756b)
   b.box((x,-.282,1.653),(.363,.215,1.717),0xada88f)
   b.label((x,-.396,1.37),.265,.397,printmat(g.choice(['menu','public','prices'])))
   for k in range(2):
    x2=dir*(w*.5-.41-k*.093)
    b.box((x2,-.112,1.566),(.063,.283,3.162),metal)
   b.box((dir*(w*.5-.375),.032,1.619),(.123,.961,3.13),0x383a37)
   if dir<0:
    b.rod((x,-.338,3.471),(x,-.338,H),.057,0x96988b)
    for j in range(4):b.rod((x,-.338,3.64+2.31*j),(x,-.338,3.7+2.31*j),.073,IRON)
  # Interior stocked shelves.
  for ly in range(5):
   z=.32+ly*.443;b.box((0,2.526,z),(w-.5,.635,.059),0xad9f82)
   for i in range(int(w/.21)-3):
    h=R(.182,.391);x=-w/2+.41+i*.21
    b.box((x,2.322,z+h*.5),(.184,R(.193,.273),h),g.choice([0xcf4732,0xf89729,0xffc556,0xe8eadb,0x41698e,0x345f46,0xa6bf77]))
  for j in range(2):
   b.box((0,.221+j*1.49,3.18),(w*.693,.101,.086),glow(0xffedba,g.choice([3.,4.,5.,6.])))
  if key in ['repair','heal','tea','bakery']:
   glass=enamel(0x2f4649,.16,.17)
   for i in range(4):
    x=(i-1.5)*(w-.7)*.25
    if i==1:continue
    b.box((x,-.07,1.567),((w-.7)/4-.059,.067,2.99),glass)
    b.box((x+(w-.7)/8,-.11,1.565),(.073,.113,3.061),metal)
    b.box((x,-.123,1.051),((w-.7)/4,.071,.105),colors[0])
    if i==2:b.label((x,-.13,1.725),.53,.819,printmat('public'))
  b.box((0,-.517,3.638),(w-.048,.562,1.206),metal)
  b.label((0,-.804,3.646),w-.093,1.144,printmat(key,.26))
  b.box((0,-.607,4.286),(w+.067,.779,.14),concrete)
  b.box((0,-.765,3.019),(w-.082,.252,.042),0x42342d)
  for x in [-w*.31,0,w*.31]:
   b.rod((x,-.91,4.29),(x,-1.334,4.231),.021,IRON)
   b.box((x,-1.342,4.256),(.26,.134,.122),0x33332b,(.21,0,0))
  if awning_d:awning(b,(0,-.29,2.99),w-.144,awning_d,.528,colors,max(9,int(w/.323)))
  if panel:
   x=w*.5-.204
   for h in [3.69,5.18]:b.rod((x,-.16,h),(x,-1.64,h),.032,IRON)
   with b.at((x,-1.34,4.52),-.728):
    b.box((0,0,0),(.641,.253,2.27),0x4e504a)
    b.label((0,-.131,0),.599,2.223,printmat(panel,.29))
  for level in range(levels):
   z=5.87+3.162*level;n=max(2,int(w/2.67))
   b.box((0,-.083,z+1.391),(w+.015,.359,.155),concrete)
   for i in range(n):
    x=(i-(n-1)*.5)*w/n
    window(b,(x,-.052,z),min(2.11,w/n-.743),1.526,g,g.random()<.57)
    if g.random()<.73:ac(b,(x-.39,-.176,z-1.227),R(.81,1.04))
    if g.random()<.364 and level>0:laundry(b,(x,-.358,z+.617),min(2.11,w/n-.735),g)
  for i in range(4):b.cable((-w/2,-.459,4.795+i*.087),(w/2,-.446,4.707+i*.086),R(.06,.316),.016,0x232726)
def letters(text,p,w,h,material,group,font='STXINWEI.TTF',extrude=.044,rotate=0):
 face=bpy.data.fonts.load('C:/Windows/Fonts/'+font)
 cw=w/len(text);q=trans(p,rotate)
 for k,ch in enumerate(text):
  m=bpy.data.curves.new(ch,'FONT');m.font=face;m.body=ch;m.dimensions='2D';m.align_x='CENTER';m.align_y='CENTER';m.fill_mode='BOTH'
  m.extrude=extrude;m.bevel_depth=.009;m.bevel_resolution=2;m.resolution_u=6
  m.materials.append(flat(material));o=linked('立体字 / '+ch,m,group)
  bpy.context.view_layer.update()
  vs=[V(v) for v in o.bound_box];sx=max(v.x for v in vs)-min(v.x for v in vs);sy=max(v.y for v in vs)-min(v.y for v in vs)
  sx=cw*.873/max(.01,sx);sy=h/max(.01,sy);c=sum(vs,V((0,0,0)))/len(vs)
  off=(k+.5)*cw-w/2
  o.matrix_world=q@trans((off-c.x*sx,0,-c.y*sy),(pi/2,0,0),(sx,sy,1))
def gate(b,group,p,width=6.38):
 x,y,z=p;w=width;red=wall('门脸 / 朱砂红',0xb62c15,2.3,.48,.008)
 tile=mapped('门柱 / 小砖','concrete_tile_facade',2.65,0xe2e5c6,1.,.57,.73,contrast=1.421)
 with b.at(p):
  for s in [-1,1]:
   xx=s*(w*.5-.27)
   b.box((xx,.5,2.29),(.54,1.35,4.64),tile)
   b.box((xx,.369,.368),(.714,1.414,.737),0x515450)
   for h in [3.04,3.16,3.33]:b.box((xx,.351,h),(.666,1.47,.065),red)
   b.label((xx,-.184,1.809),.41,.685,printmat('public'))
   lantern(b,(s*(w*.5-.962),-.415,3.38),.281)
   b.rod((s*(w*.5-.962),-.415,3.43),(s*(w*.5-.962),-.415,3.89),.018,IRON)
  b.box((0,.415,4.064),(w+.562,1.655,1.184),red)
  b.label((0,-.422,4.046),w+.463,1.067,printmat('market'))
  b.box((0,.39,3.449),(w+.566,1.961,.118),0x743326)
  b.box((0,.341,4.732),(w+.947,2.06,.19),red)
  for j in range(5):
   v=(j-2)*1.402;b.rod((v,-.534,4.694),(v,-1.14,4.884),.023,IRON,6)
   b.box((v,-1.137,4.879),(.274,.143,.096),0x3c3a30,(.21,0,0))
  for i in range(4):b.box(((i-1.5)*1.31,-.479,3.376),(.875,.071,.047),glow(0xffde97,3.11))
  roof=enamel(0x29524f,.26,.446)
  for s in [-1,1]:
   b.box((0,.417+.65*s,4.932),(w+1.25,1.414,.101),roof,(-.27*s,0,0))
   for i in range(64):
    xx=(i/63-.5)*(w+1.16)
    b.rod((xx,.417,5.16),(xx,.417+s*1.35,4.794),.066,roof,8)
   b.box((0,.415+s*1.345,4.721),(w+1.36,.108,.155),0x2b4944)
  b.rod((-(w+1.4)*.5,.408,5.161),((w+1.4)*.5,.408,5.161),.127,roof,10)
 letters('东湖农贸市场',(x,y-.51,z+4.124),w-.34,.714,enamel(0xbb1c0e,.11,.345),group,'msyhbd.ttc',.047)

