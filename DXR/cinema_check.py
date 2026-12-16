"""Small standalone regression for StudioRay. No prior movie or Internet access. All units in metres."""
from math import *
from pathlib import Path
import subprocess, tempfile, json, argparse
import struct as st, numpy as np
v=[];tri=[]
def vn(N):
    x,y,z=N
    f=abs(x)+abs(y)+abs(z)
    x,y=x/f,y/f
    if z<0:x,y=(1-abs(y))*copysign(1,x),(1-abs(x))*copysign(1,y)
    return round((1+x)*32767.5)|(round((1+y)*32767.5)<<16)
def rgb(col):return sum(round(sqrt(c)*511.5)<<(10*i)for i,c in enumerate(col))
def mat(col,r=.76,m=0.,e=.0,k=0):return rgb(col),(k<<28)|(round(sqrt(e)*511.875)<<16)|(round(255*m)<<8)|round(r*255)
def vertex(P,N,s):
    v.append(st.pack('<3f3I',*P,vn(N),*s))
    return len(v)-1
def quad(a,b,c,d,s,n=None):
    if n is None:n=np.cross(np.subtract(b,a),np.subtract(d,a))
    i,j,k,l=[vertex(q,n,s)for q in (a,b,c,d)]
    tri.extend([i,j,k,i,k,l])
def box(lo,hi,s):
    for i in range(3):
        j,k=(i+1)%3,(i+2)%3
        for side in [0,1]:
            n=[0]*3;n[i]=2*side-1
            def at(x,y):
                q=list(lo);q[i]=(lo,hi)[side][i];q[j]=(lo,hi)[x][j];q[k]=(lo,hi)[y][k]
                return q
            quad(at(0,0),at(1,0),at(1,1),at(0,1),s,n)
def surface(xn,yn,func,s):
    for y in range(yn+1):
        for x in range(xn+1):
            i=vertex(*func(x/xn,y/yn),s)
            if x and y:tri.extend([i-xn-2,i-xn-1,i,i-xn-2,i,i-1])
def ball(P,r,s):
    def sph(u,t):
        a=2*pi*u;b=pi*(t-.5)
        n=(cos(a)*cos(b),sin(a)*cos(b),sin(b))
        return [x+r*z for x,z in zip(P,n)],n
    surface(96,48,sph,s)
def cylinder(P,r,H,s):
    def loop(u,t):
        a=2*pi*u;nx,ny=cos(a),sin(a)
        return (P[0]+r*nx,P[1]+r*ny,P[2]+t*H),(nx,ny,0)
    surface(80,1,loop,s)
    for h in (0,H):
        def cap(u,t):
            a=2*pi*u
            return (P[0]+r*t*cos(a),P[1]+r*t*sin(a),P[2]+h),(0,0,1 if h>0 else -1)
        surface(80,1,cap,s)
def save(name,id,eye,aim,mm=50,key=(0,0,0),fill=(0,0,0),sun=(.6,.2,.75),fog=0.,expo=1.0,lens=0.,profile=1,sky=(0,0,0),bloom=0.):
    h=np.zeros(128,dtype='<f4')
    h.view('<u4')[:8]=[0x3352574d,1,len(v),len(tri),960,540,128,6]
    h[8:16]=[*eye,mm,*aim,dist(eye,aim)]
    h[16:24]=[*np.divide(sun,hypot(*sun)),.023,*key,expo]
    h[24:32]=[*fill,lens,*sky,fog]
    h[32:40]=[*sky,0,*fill,.16]
    h[40:44]=[-.6,.48,.64,0]
    h[48:56]=[.16,.18,.23,.63,1.,1.,1.,1.]
    h[56:64]=[1.,bloom,0.,0.,id,0.,profile,1.]
    (folder/(name+'.mwrt')).write_bytes(h.tobytes()+b''.join(v)+np.array(tri,dtype='<u4').tobytes())
    v.clear();tri.clear()
plaster=mat((.71,.697,.67))
stone=mat((.415,.408,.405),.58)
slate=mat((.074,.085,.117),.38)
gold=mat((.947,.596,.261),.203,.992)
glass=mat((.63,.945,.925),.08,0,0,3)
red=mat((.68,.037,.016))
teal=mat((.036,.448,.365))
def gallery(name,id,bright):
    # All analytic light and sky channels zero. One real mesh source.
    box((-2.6,-4,-.22),(2.6,2.,0),stone)
    box((-2.53,-4,0),(-2.5,2,3.2),red)
    box((2.5,-4,0),(2.53,2,3.2),teal)
    box((-2.5,1.96,0),(2.5,2,3.2),plaster)
    box((-2.55,-4,3.16),(2.55,2,3.19),plaster)
    box((-2.5,-4,0),(2.5,-3.95,3.16),stone)
    # Open shelf, under which light can arrive only after bouncing.
    box((-2.498,.5,1.27),(-.28,1.961,1.38),plaster)
    box((-.39,.5,0.),(-.28,1.961,1.38),plaster)
    box((-2.5,.5,.0),(-.28,1.96,.121),plaster)
    ball((-1.28,1.07,.566),.445,plaster)
    ball((-1.25,.927,1.81),.43,gold)
    cylinder((1.12,.53,0),.91,.125,slate)
    cylinder((1.12,.53,.125),.904,.033,gold)
    cylinder((1.12,.53,.158),.91,.076,slate)
    ball((1.12,.53,1.024),.79,plaster)
    ball((.022,-.343,.309),.309,glass)
    for ix in range(8):
        box((1.+.185*ix,1.88,0),(1.042+.185*ix,1.93,3.16),stone)
    box((-.96,-.96,3.08),(1.13,.325,3.16),slate)
    quad((-.94,-.94,3.078),(1.11,-.94,3.078),(1.11,.305,3.078),(-.94,.305,3.078),mat((1,.926,.831),.78,0,bright))
    save(name,id,(.024,-3.86,1.32),(0,.61,1.245),27.5,expo=1.05,bloom=.139)
def pool(flat=False,phase=0):
    # Glazed tiles, square immersed plinth, real refracted sunlight.
    box((-2.55,-1.98,-.16),(2.55,1.98,0.),mat((.125,.193,.224)))
    for i in range(-8,8):
        for j in range(-6,6):
            d=.004;t=.32
            m=.68-.08*sin(i*j*123.05)
            quad((i*t+d,j*t+d,.002),((i+1)*t-d,j*t+d,.002),((i+1)*t-d,(j+1)*t-d,.002),(i*t+d,(j+1)*t-d,.002),mat((m*.753,m*.91,m),.344))
    for k in [-1,1]:
        x=k*2.49;y=k*1.83
        box((-2.55,y-.055,0),(2.55,y+.055,.766),slate)
        box((x-.055,-1.84,0),(x+.055,1.84,.766),slate)
    cylinder((1.1,.53,.002),.405,.96,stone)
    cylinder((1.1,.53,.962),.389,.054,gold)
    ball((1.1,.53,1.33),.314,gold)
    def wave(u,v):
        x=4.93*(u-.5);y=3.59*(v-.5)
        z=.674;a=0.;b=0.
        if not flat:
            for f,g,h,w in [(8.1,5.2,.021,1.),(-3.44,18.66,.0068,.77),(13.7,-6.54,.012,-.53),(2.01,6.32,.0167,.33),(24.09,13.2,.0043,-1.78)]:
                p=x*f+y*g+w*phase
                z+=h*sin(p);a-=h*f*cos(p);b-=h*g*cos(p)
        return (x,y,z),(a,b,1)
    surface(246,180,wave,mat((.36,.73,.84),.072,0,0.,2))
    save('still' if flat else 'pool2' if phase else 'pool',4 if flat else 5 if phase else 3,(1.415,-4.35,4.816),(0.,-.012,.427),47,
         key=(5.79,5.23,4.48),fill=(.126,.201,.282),sun=(-.313,.538,.978),sky=(.41,.63,.831),expo=1.,profile=2,bloom=.18)
def rgbz(path):
 b=Path(path).read_bytes()
 assert st.unpack_from('<II',b,0)==(20000630,2)
 a=8;hdr={}
 while b[a]:
  end=b.index(b'\0',a);k=b[a:end];a=b.index(b'\0',end+1)+1
  n=st.unpack_from('<I',b,a)[0];hdr[k.decode()]=b[a+4:a+4+n];a+=4+n
 a+=1
 w,h=[x+1 for x in st.unpack('<4I',hdr['dataWindow'])[2:]]
 off=np.frombuffer(b,'<u8',h,a);assert np.array_equal(off,off[0]+np.arange(h)*(8+w*16))
 rgbz=np.frombuffer(b,'<f4',offset=int(off[0])).reshape(h,-1)[:,2:].reshape(h,4,w)
 assert np.isfinite(rgbz).all() and np.all(rgbz[:,3]>0)
 assert hdr['channels'][::18]==b'BGRZ\0'
 return rgbz[:,[2,1,0,3]].transpose(0,2,1),hdr

def render(scene, variant, *extra):
    inp=folder/(scene+'.mwrt');out=folder/(variant+'.png')
    run=subprocess.run([str(exe),str(inp),str(out),'--cinema','--width','384','--uniform','--raw','--spp','64','--exr',*extra],
                        capture_output=True,encoding='utf8',errors='replace',
                        creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
    if run.returncode:raise RuntimeError(run.stderr)
    stats=json.loads(next(s[7:] for s in run.stderr.splitlines() if s.startswith('CINEMA ')))
    assert stats['paths']==384*216*64 and stats['depthProbes']==384*216
    assert stats['totalRays']==sum(stats[k]for k in ['segments','shadow','skin','photonRays','volumeProbes','depthProbes'])
    assert out.is_file() and out.stat().st_size>100
    linear,hdr=rgbz(out.with_suffix('.exr'))
    assert linear.shape==(216,384,4) and st.unpack('<i',hdr['mwFrame'])[0]==stats['frame']
    return linear,stats

def check():
    gallery('room',1,12.);gallery('dark',2,0.)
    pool();pool(True);pool(False,1.2)
    room,a=render('room','bounce')
    direct,b=render('room','direct','--depth','1')
    dark,c=render('dark','black')
    assert b['segments']==b['paths'] and a['secondaryShadow']>0 and a['emissiveTriangles']==2
    assert np.array_equal(room[:,:,3],direct[:,:,3])
    assert room[:,:,:3].max()>1.0 and dark[:,:,:3].max()<.0001
    shelf=lambda x:x[116:129,74:90,:3].mean(axis=(0,1))
    r,g,blue=shelf(room)
    assert np.max(shelf(direct))<.0001 and r>1.35*g and r>.01
    print('PASS room, reflected colour, depth, light off', shelf(room).round(4))
    focus,a=render('pool','focused')
    straight,b=render('pool','straight','--no-caustics')
    flat,c=render('still','flat')
    moved,d=render('pool2','wave')
    assert a['focusedPhotons']>100 and b['photonRays']==0 and c['water']>0
    assert np.array_equal(focus[:,:,3],straight[:,:,3])
    def patch(x):return x[70:143,86:231,:3]@np.array([.2126,.7152,.0722])
    def contrast(x):
        z=patch(x)
        return np.std(z)/max(.001,np.mean(z))
    assert contrast(focus)>1.4*contrast(straight) and contrast(focus)>1.4*contrast(flat)
    assert np.mean(np.abs(patch(focus)-patch(moved)))>.05
    print('PASS optical focus, flat pool, moving water, RGBZ')

if __name__=='__main__':
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--exe',type=Path,default=Path(__file__).resolve().parent/'bin'/'StudioRay.exe')
    ap.add_argument('--out',type=Path,help='Optional new directory to retain the calibration packets and renders')
    args=ap.parse_args();exe=args.exe.resolve(strict=True)
    if args.out:
        folder=args.out.resolve();folder.mkdir(parents=True,exist_ok=False);check()
    else:
        with tempfile.TemporaryDirectory(prefix='StudioRay-optical-') as tmp:
            folder=Path(tmp);check()
