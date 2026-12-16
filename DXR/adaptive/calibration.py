"""Procedural Z-up optical targets. No footage, image sources, old scenes or checkpoints."""
from pathlib import Path
import struct,numpy as np
F32='<f4'
VERT=np.dtype([('p',F32,(3,)),('n',F32,(3,)),('k','<u4')])
def unit(p):
    p=np.asarray(p);return p/np.maximum(1.e-12,np.linalg.norm(p,axis=-1,keepdims=True))
def save(path,vertices,materials,eye,aim,mm,*,sweep=0.,sun=(.45,-.58,.83),power=(3.2,2.9,2.42),sky=(.66,.74,.8),radius=.15):
    """Write an engine DXR scene using a masked camera block and a triangle soup."""
    triangles=np.asarray(vertices,dtype=VERT).reshape(-1,3)
    if len(triangles)<3 or len(materials)>65536:raise ValueError('invalid stage size')
    meta=np.zeros(3,dtype=VERT)
    meta['p']=[eye,sun,power]
    meta['n']=[aim,[mm,sweep,radius],sky]
    tables=np.asarray(materials,dtype=F32).reshape((-1,8))
    count=len(triangles)*3
    groups=[3,3,3,count-6,3]
    with Path(path).open('wb')as f:
        f.write(struct.pack('<9I',0x31525845,count+6,len(tables),5,*groups))
        f.write(tables.tobytes())
        f.write(meta.tobytes());f.write(triangles.tobytes());f.write(meta.tobytes())
class OpticalBench:
    def __init__(self):
        self.data=[];self.materials=[]
    def mat(self,c,rough=.5,metal=0,glow=0,kind=0):
        rgb=[((c>>k&255)/255.)**2.2 for k in (16,8,0)]
        self.materials.append([*rgb,rough,metal,glow,kind,0.])
        return len(self.materials)-1
    def surface(self,k,pts,normal=None):
        x=np.asarray(pts)
        packed=np.empty(x.shape[:-1],dtype=VERT)
        packed['p']=x
        if normal is None:normal=unit(np.cross(x[:,1]-x[:,0],x[:,2]-x[:,0]))[:,None,:]
        packed['n']=normal;packed['k']=k
        self.data.append(packed.ravel())
    def box(self,k,center,size,angle=0.):
        verts=np.array([[i,j,l]for i in (-1,1)for j in (-1,1)for l in (-1,1)])*.5*size
        c=np.cos(angle);s=np.sin(angle)
        v=verts@np.array([[c,s,0],[-s,c,0],[0,0,1.]])+center
        quads=[[0,1,3,2],[4,6,7,5],[0,4,5,1],[2,3,7,6],[0,2,6,4],[1,5,7,3]]
        self.surface(k,v[np.array(quads)[:,[0,1,2,0,2,3]].reshape(-1,3)])
    def lathe(self,k,center,radius,torus=0):
        u,v=np.meshgrid(np.linspace(0,2*np.pi,49),np.linspace(0,2*np.pi,27)if torus else np.linspace(-np.pi/2,np.pi/2,27))
        def make(a,b,c):return np.stack([a,b,c],-1).reshape(-1,3)
        n=make(np.cos(u)*np.cos(v),np.sin(u)*np.cos(v),np.sin(v))
        pts=n*radius+center+torus*make(np.cos(u),np.sin(u),u*0)
        i=np.arange(len(n)).reshape(u.shape)[:-1,:-1].reshape(-1,1)
        idx=(i+[0,1,50,0,50,49]).reshape(-1,3)
        self.surface(k,pts[idx],n[idx])
def generate(dest,index):
    b=OpticalBench()
    rng=np.random.default_rng(97318+index*31)
    matte=b.mat(0xa6b1ba,.74)
    dark=b.mat(0x263442,.568,.414)
    metal=b.mat(0xdcdee1,.12,.941,kind=1)
    copper=b.mat(0xd68752,.19,.87,kind=1)
    teal=b.mat(0x167e87,.29,.4)
    orange=b.mat(0xec8f38,.49,.15)
    strip=b.mat(0xffd795,.27,0,3.96,5)
    rubber=b.mat(0x141c23,.81)
    chart=[b.mat(int(rng.integers(0x101010,0xfdfdfd)),rng.uniform(.075,.91),rng.uniform(.17,1),kind=1) for _ in range(17)]
    b.box([dark,matte,metal,rubber][index%4],[0,0,-.05],[24,24,.1])
    b.box([teal,dark,matte][index%3],[0,3.2,1.84],[12,.19,3.95])
    kind=index%4
    if kind==0:
        for i in range(5):
            for j in range(4):
                x,y=(i-2)*.739,(j-1.5)*.727
                r=.261+.051*rng.random()
                b.box(dark,[x,y,.084],[.679,.665,.14])
                b.lathe(chart[(j*5+i)%17],[x,y,.155+r],r)
        b.box(strip,[0,3,2.55],[7.4,.022,.056])
    elif kind==1:
        # Blades over a dark metallic instrument housing with a polished bezel.
        b.box(orange,[0,0,.216],[2.35,2.02,.379],.06)
        for i in range(22):
            a=i*2*np.pi/22
            b.box([metal,teal,dark][i%3],[.52*np.cos(a),.52*np.sin(a),.482],[.816,.095,.025],a+.29)
        b.lathe(copper,[0,0,.46],.144)
        for i in range(3):b.lathe(metal,[0,0,.49],.022,torus=.941+.061*i)
        for i in range(46):
            b.box(matte if i%2 else dark,[(i-23)*.131,2.397,.7],[.036,.073,1.4])
        for i in (-1,1):b.box(strip,[i*1.03,-1.01,.216],[.19,.033,.058])
    elif kind==2:
        for i in range(54):
            x,y=rng.uniform(-2.5,2.5),rng.uniform(-1.35,2.7)
            z=rng.uniform(.226,1.486)
            b.box(rng.choice(chart),[x,y,z/2],[.31,.31,z],rng.uniform(-.12,.12))
            if i%5==0:b.box(strip,[x,y,z+.016],[.214,.187,.024])
        for j in range(16):b.box(dark,[.23*(j-8),-1.48,.078],[.119,.137,.146])
    else:
        for s in (-1,1):
            b.box(copper,[1.28*s,0,.735],[.09,.12,1.47])
            b.box(dark,[1.28*s,0,.071],[.41,.65,.14])
        b.box(metal,[0,0,1.462],[2.61,.115,.113]);b.box(strip,[0,-.066,1.462],[2.36,.024,.056])
        for i in range(11):
            x=(i-5)*.215;z=.45+.27*np.cos(i*.716)
            b.box(metal,[x,0,(1.41+z)/2],[.014,.018,1.41-z])
            b.lathe([metal,teal,copper][i%3],[x,0,z],.103)
        for j in range(4):b.lathe(chart[j],[j*.681-1.06,1.2,.36],.36)
    a=rng.uniform(-.76,.76);e=rng.uniform(.29,1.21)
    if kind==1:e=max(.73,e)
    aim=np.array([0,0,.53]);d=rng.uniform(4.48,6.73)
    eye=d*np.array([np.sin(a)*np.cos(e),-np.cos(a)*np.cos(e),np.sin(e)])+aim
    save(dest,np.concatenate(b.data),b.materials,eye,aim,49.,
         sweep=rng.choice([.145,-.22,.251]),
         sun=unit([rng.uniform(-1,1),-.45,.68]),radius=rng.uniform(.048,.273),
         power=np.array([1.,.82,.659])*rng.uniform(1.17,6.),sky=np.array([.76,.82,.98])*rng.uniform(.22,1.18))

