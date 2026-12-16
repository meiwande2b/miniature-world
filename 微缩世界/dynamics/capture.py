"""Data-only loaders for BVH (including BVH.GZ) and embedded GLB skeletal motion."""
from dataclasses import dataclass
from functools import lru_cache
import gzip,json,re,struct
from pathlib import Path
import numpy as np
from .math3 import rot,continuous,quaternion,matrix,slerp,mul,length
ASSETS=Path(__file__).resolve().parents[1]/'assets'
Y_TO_Z=np.array([[0.,0.,1.],[1.,0.,0.],[0.,1.,0.]])
@dataclass
class Capture:
    names: tuple
    parents: np.ndarray
    positions: np.ndarray
    rotations: np.ndarray
    fps: float
    axis: np.ndarray
    source: str
    def __post_init__(self):
        self.index={name:i for i,name in enumerate(self.names)}
        if self.positions.shape!=(*self.rotations.shape[:2],3) or self.rotations.shape[2:]!=(4,):
            raise ValueError('motion arrays must have shape [frames,joints,channels]')
        if not len(self.rotations) or self.positions.shape[1]!=len(self.names) or len(self.names)!=len(self.parents):
            raise ValueError('empty or inconsistent motion')
        if len(self.index)!=len(self.names):raise ValueError('duplicate joint names')
        if not np.all(np.isfinite(self.positions))or not np.all(np.isfinite(self.rotations)):raise ValueError('nonfinite input')
        if not np.isfinite(self.fps)or self.fps<=0:raise ValueError('invalid fps')
        self.rotations=continuous(self.rotations)
        self.duration=(len(self.rotations)-1)/self.fps
    def at(self,seconds=None):
        if seconds is not None:
            s=np.atleast_1d(seconds)
            f=np.clip(s*self.fps,0,len(self.positions)-1)
            ia=f.astype(int);ib=np.minimum(ia+1,len(self.positions)-1);w=(f-ia)[:,None,None]
            p=self.positions[ia]*(1-w)+self.positions[ib]*w
            r=matrix(slerp(self.rotations[ia],self.rotations[ib],w[...,0]))
        else:
            p=self.positions.copy();r=matrix(self.rotations)
        for i,parent in enumerate(self.parents):
            if parent>=i or parent< -1:raise ValueError('invalid parent order at '+self.names[i])
            if parent<0:
                p[:,i]=mul(self.axis,p[:,i]);r[:,i]=self.axis@r[:,i]
            else:
                p[:,i]=p[:,parent]+mul(r[:,parent],p[:,i])
                r[:,i]=r[:,parent]@r[:,i]
        return p,r

def bvh(data,source='BVH',unit='auto',up='Y',root_offset=False):
    if isinstance(data,bytes):data=data.decode('utf-8-sig')
    if up not in ('Y','Z'):raise ValueError('BVH up must be Y or Z')
    sections=re.split(r'\bMOTION\b',data,maxsplit=1,flags=re.I)
    if len(sections)!=2:raise ValueError('BVH is missing MOTION')
    tokens=iter(re.findall(r'[{}]|[^\s{}]+',sections[0]))
    names=[];parents=[];offsets=[];channels=[]
    def parse(parent=-1):
        id=next(tokens)
        if id.lower()=='site':id=names[parent]+'_end'
        # Some exporters permit spaces in names. Read tokens up to the opening brace.
        while True:
            word=next(tokens)
            if word=='{':break
            id+=' '+word
        index=len(names)
        if index>=1024:raise ValueError('BVH joint limit exceeded')
        names.append(id);parents.append(parent);offsets.append(None);channels.append([])
        while True:
            command=next(tokens).lower()
            if command=='}':
                if offsets[index]is None:raise ValueError('missing offset on '+id)
                return
            if command=='offset':offsets[index]=[float(next(tokens))for _ in range(3)]
            elif command=='channels':
                n=int(next(tokens))
                if n<0 or n>6:raise ValueError('invalid number of BVH channels on '+id)
                channels[index]=[next(tokens).lower()for _ in range(n)]
            elif command in ('joint','end'):parse(index)
            else:raise ValueError('unrecognised BVH hierarchy keyword '+command)
    try:
        if next(tokens).upper()!='HIERARCHY' or next(tokens).upper()!='ROOT':raise ValueError('BVH hierarchy required')
        parse()
        if next(tokens,None)is not None:raise ValueError('multiple roots in BVH')
    except (StopIteration,RecursionError)as exc:raise ValueError('incomplete or invalid hierarchy')from exc
    header=re.match(r'\s*Frames\s*:\s*(\d+)\s*Frame\s+Time\s*:\s*([0-9+.Ee-]+)\s+',sections[1],re.I)
    if not header:raise ValueError('missing BVH time or frame count')
    frames=int(header[1]);dt=float(header[2])
    if dt<=0 or frames<=0:raise ValueError('invalid BVH frame count or time')
    total=sum(map(len,channels))
    if frames*total>60_000_000:raise ValueError('split the BVH into shorter clips')
    samples=np.fromstring(sections[1][header.end():],sep=' ')
    if len(samples)!=total*frames:raise ValueError(f'expected {frames} × {total} BVH numbers, got {len(samples)}')
    samples=samples.reshape(frames,total)
    p=np.broadcast_to(np.array(offsets),(frames,len(names),3)).copy()
    r=np.broadcast_to(np.eye(3),(frames,len(names),3,3)).copy()
    i=0
    for j,order in enumerate(channels):
        for channel in order:
            ix='xyz'.index(channel[0])
            if channel[1:]=='position':
                if j==0 and root_offset:p[:,j,ix]+=samples[:,i]
                else:p[:,j,ix]=samples[:,i]
            elif channel[1:]=='rotation':r[:,j]=r[:,j]@rot(ix,np.deg2rad(samples[:,i]))
            else:raise ValueError('unknown BVH channel '+channel)
            i+=1
    if unit=='auto':
        # Choose among cm, m, mm and inches using the longest segment excluding the global offset.
        size=max(length(np.array(offsets[1:])),default=0)
        if size<1.e-8:raise ValueError('zero bone lengths')
        unit=min([1.,.01,.0254,.001],key=lambda k:abs(np.log(size*k/.415)))
    elif isinstance(unit,str):unit={'cm':.01,'m':1.,'mm':.001,'in':.0254}.get(unit,unit)
    if not (float(unit)>0):raise ValueError('unit must be positive')
    fps=1/dt
    if abs(fps-round(fps))<.0005:fps=round(fps)
    return Capture(tuple(names),np.array(parents),p*float(unit),quaternion(r),fps,Y_TO_Z if up=='Y' else np.eye(3),source)

def glb(data,source='GLB',animation=0,fps=60,space='auto'):
    """Read a single skeletal clip. Bake constant node scales into child offsets."""
    if len(data)<28 or data[:4]!=b'glTF' or struct.unpack_from('<II',data,4)!=(2,len(data)):
        raise ValueError('invalid glTF 2 binary container')
    blocks={};cursor=12
    while cursor<len(data):
        size,key=struct.unpack_from('<I4s',data,cursor);cursor+=8
        if cursor+size>len(data):raise ValueError('truncated GLB chunk')
        blocks[key]=data[cursor:cursor+size];cursor+=size
    spec=json.loads(blocks[b'JSON']);blob=blocks.get(b'BIN\0',b'')
    if any('uri'in a for a in spec.get('buffers',[])):raise ValueError('only embedded GLB clips are accepted')
    def read(idx):
        a=spec['accessors'][idx]
        if 'sparse'in a or a['componentType']!=5126:raise ValueError('expected a dense float sampler')
        v=spec['bufferViews'][a['bufferView']]
        n={'SCALAR':1,'VEC3':3,'VEC4':4}[a['type']]
        start=a.get('byteOffset',0);stride=v.get('byteStride',n*4)
        if stride<n*4 or start<0 or start+(a['count']-1)*stride+4*n>v['byteLength']:raise ValueError('invalid accessor bounds')
        return np.ndarray((a['count'],n),'<f4',blob,v.get('byteOffset',0)+start,(stride,4)).astype(float)
    if not spec.get('animations'):raise ValueError('GLB contains no action')
    clip=spec['animations'][animation]
    nodes=spec['nodes'];links={};tracks={};end=0.
    for i,n in enumerate(nodes):
        for child in n.get('children',[]):
            if child in links:raise ValueError('node has two parents')
            links[child]=i
    for ch in clip['channels']:
        ty=ch['target']['path']
        if ty not in ('rotation','translation','scale'):continue
        sp=clip['samplers'][ch['sampler']]
        t=read(sp['input'])[:,0];v=read(sp['output'])
        if not len(t) or not np.all(np.diff(t)>0):raise ValueError('unordered key times')
        mode=sp.get('interpolation','LINEAR')
        if mode not in ('LINEAR','STEP','CUBICSPLINE'):raise ValueError('unsupported interpolation '+mode)
        if len(v)!=len(t)*(3 if mode=='CUBICSPLINE' else 1):raise ValueError('malformed GLB sampler')
        tracks[ch['target']['node'],ty]=(t,v,mode);end=max(end,t[-1])
    if end*fps*len(nodes)>6_000_000:raise ValueError('split long GLB clips or select a lower sample rate')
    count=max(1,round(end*fps)+1);times=np.linspace(0,end,count)
    def value(i,ty,initial):
        if (i,ty) not in tracks:return np.broadcast_to(np.asarray(initial,float),(count,len(initial)))
        t,v,mode=tracks[i,ty]
        if ty=='rotation':v=v[:,[3,0,1,2]]
        ia=np.clip(np.searchsorted(t,times,side='right')-1,0,len(t)-1);ib=np.minimum(ia+1,len(t)-1)
        dt=t[ib]-t[ia]
        x=np.clip((times-t[ia])/np.maximum(dt,1e-10),0,1)
        if mode=='STEP':return v[ia]
        if mode=='CUBICSPLINE':
            a=x[:,None];d=dt[:,None]
            return (1-a)**2*((1+2*a)*v[ia*3+1]+a*d*v[ia*3+2])+a*a*((3-2*a)*v[ib*3+1]+(a-1)*d*v[ib*3])
        if ty=='rotation':return slerp(v[ia],v[ib],x)
        return (1-x[:,None])*v[ia]+x[:,None]*v[ib]
    order=[];idx={};new_names=[];parents=[];scales={};loc=[];rotations=[]
    def visit(i,parent=-1):
        if i in idx:raise ValueError('cyclic node graph')
        idx[i]=len(order);order.append(i);parents.append(parent)
        n=nodes[i];name=n.get('name','node_'+str(i));new_names.append(name if name not in new_names else name+'#'+str(i))
        if 'matrix'in n:
            m=np.array(n['matrix']).reshape(4,4).T
            l=m[:3,3];s=np.linalg.norm(m[:3,:3],axis=0);q=quaternion(m[:3,:3]/s)
        else:
            l=n.get('translation',[0,0,0]);q=np.roll(n.get('rotation',[0,0,0,1]),1)
            s=n.get('scale',[1,1,1])
        S=value(i,'scale',s)
        if np.max(np.abs(S-S[0]))>2.e-5 or np.ptp(S[0])>1.e-4 or S[0,0]<=0:
            raise ValueError('non-uniform, negative or animated scale on '+name+' must be baked')
        parent_scale=scales.get(parent,1.)
        loc.append(value(i,'translation',l)*parent_scale);rotations.append(value(i,'rotation',q))
        scales[idx[i]]=parent_scale*S[0,0]
        for child in n.get('children',[]):visit(child,idx[i])
    for i in range(len(nodes)):
        if i not in links:visit(i)
    if len(order)!=len(nodes):raise ValueError('cyclic node graph')
    if space not in ('auto','blender','forward_z'):raise ValueError('invalid source space')
    own=spec.get('asset',{}).get('extras',{}).get('miniatureSpace')=='BLENDER_Z_UP'
    axis=rot(0,np.pi/2) if space=='blender' or space=='auto' and own else Y_TO_Z
    return Capture(tuple(new_names),np.array(parents),np.stack(loc,axis=1),np.stack(rotations,axis=1),
                   (count-1)/end if end>0 and count>1 else fps,axis,source)

def read_clip(name,**options):
    name=str(name);p=Path(name)
    if not p.is_file():
        if p.name!=str(name):raise FileNotFoundError(name)
        p=ASSETS/'mocap'/(str(name)+'.bvh.gz')
        if not p.is_file():
            items=list((ASSETS/'mocap').glob(str(name)+'_*.bvh.gz'))if ('*'not in name and '?'not in name) else []
            if len(items)==1:p=items[0]
            else:p=ASSETS/'clips'/(str(name)+'.glb')
    return _load(str(p.resolve()),p.stat().st_mtime_ns,tuple(sorted(options.items())))
@lru_cache(maxsize=8)
def _load(path,mtime,options):
    data=Path(path).read_bytes()
    if path.lower().endswith('.gz'):
        import io
        with gzip.GzipFile(fileobj=io.BytesIO(data)) as f:data=f.read(200_000_001)
        if len(data)>200_000_000:raise ValueError('capture exceeds the import limit')
    return (glb if path.lower().endswith('.glb')else bvh)(data,Path(path).name,**dict(options))

