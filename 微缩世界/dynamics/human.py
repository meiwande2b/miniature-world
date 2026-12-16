"""Fit licensed MakeHuman HM08 data and real garments. Blender is only needed by the writer."""
from __future__ import annotations
import json,gzip,re
from pathlib import Path
from dataclasses import dataclass, field, replace
from functools import lru_cache
import numpy as np
from .capture import ASSETS
from .math3 import *
HOME=ASSETS/'human'
STYLES={
    'crew':('male_worksuit01','shoes02','short01','eyebrow001','young_asian_male'),
    'runner':('male_casualsuit06','shoes05','short04','eyebrow010','young_asian_male'),
    'winter':('male_casualsuit05','shoes04','short01','eyebrow001','young_asian_male'),
    'track':('female_sportsuit01','shoes06','ponytail01','eyebrow010','young_asian_female'),
    'casual':('female_casualsuit01','shoes05','bob01','eyebrow010','young_asian_female')
}
@dataclass(frozen=True)
class Body:
    style:str='crew'
    height:float=1.803
    width:float=1.
    muscle:float=.41
    leg_ratio:float=1.
    arm_ratio:float=1.
    shoulders:float=1.
    head:float=1.
    complexion:float=.94
    hair:str=''
    outfit:str=''
    shoes:str=''
    face:str='asian'
    maturity:float=0.
    jawline:float=0.
    cheekbones:float=0.
    shape:str='neutral'
    definition:float=.26
    waist:float=0.
    secondary:bool=True
    iris:str='brown'
    eye_light:float=0.
    # Missing anchors identify old project files, whose absolute proportions
    # have to survive opening, changing clothes and exporting again.
    reference_arm:float|None=None
    reference_leg:float|None=None
    hand_ratio:float=1.
    foot_ratio:float=1.
    def independent(self):
        if self.reference_arm is not None:return self
        return replace(self,reference_arm=self.arm_ratio,reference_leg=self.leg_ratio)
    def __post_init__(self):
        from .face import IRISES
        if self.iris not in IRISES or not 0.<=self.eye_light<=8.:raise ValueError('invalid iris or light setting')
        if self.style not in STYLES:raise ValueError('unknown model preset '+self.style)
        for key,a,b in (('height',1.46,2.25),('width',.78,1.27),('muscle',-1,1),('leg_ratio',.84,1.16),
                        ('arm_ratio',.84,1.16),('shoulders',.82,1.24),('head',.9,1.14),('complexion',.31,1.2)):
            if not a<=getattr(self,key)<=b:raise ValueError(f'{key} must be in [{a}, {b}]')
        for key in ('jawline','cheekbones','definition','waist','maturity'):
            if not -1.<=getattr(self,key)<=1.:raise ValueError('shape control must be in [-1,1]')
        if (self.reference_arm is None)!=(self.reference_leg is None):
            raise ValueError('both limb references are required')
        for v in (self.reference_arm,self.reference_leg,self.hand_ratio,self.foot_ratio):
            if v is not None and not .84<=v<=1.16:raise ValueError('limb scale must be in [.84,1.16]')
        if self.hand_ratio is None or self.foot_ratio is None:raise ValueError('missing hand or foot size')
        if self.shape not in ('neutral','square','oval','diamond','triangular','round'):raise ValueError('unknown head shape')
        if self.face not in ('asian','african','caucasian'):raise ValueError('unknown base target')
        if any(v and not re.fullmatch('[a-zA-Z0-9_-]+',v)for v in (self.hair,self.outfit,self.shoes)):
            raise ValueError('use a local component name')
@dataclass
class Mesh:
    label:str
    xyz:np.ndarray
    faces:list
    uv:np.ndarray
    weights:np.ndarray
    diffuse:Path
    normal:Path|None=None
    opacity:bool=False
    targets:dict=field(default_factory=dict)
    # Per-corner cover bits on the complete body. A garment masks the draw
    # list only. The authored skin, bind weights and topology are immutable.
    coverage:np.ndarray|None=None
    controls:dict|None=None
    def hidden_faces(self, layers=0x7f):
        if self.coverage is None:return np.zeros(len(self.faces),bool)
        return np.all((self.coverage & layers)!=0,axis=1)
@dataclass
class Rig:
    names:tuple
    parents:dict
    head:dict
    tail:dict
    soles:dict
    height:float
    toe_flex:float=0.
    envelope:dict=field(default_factory=dict)
    def __post_init__(self):
        self.index={k:i for i,k in enumerate(self.names)}
        self.lengths={k:float(length(self.tail[k]-self.head[k]))for k in self.names}
        self.leg=sum(self.lengths[n+'_l']for n in ('thigh','calf'))
        self.arm=sum(self.lengths[n+'_l']for n in ('upperarm','lowerarm'))
        self.origin=self.head['pelvis']
        for n in self.names:
            if n not in self.parents or (self.parents[n] and self.parents[n] not in self.index):
                raise ValueError('unknown parent for '+n)
            if self.lengths[n]<.00001:raise ValueError('zero-length joint '+n)
    def signature(self):
        from hashlib import blake2b
        h=blake2b(digest_size=12)
        for k in self.names:
            h.update((k+'|'+str(self.parents[k])).encode('utf8'))
            h.update(np.rint(np.r_[self.head[k],self.tail[k]]*1.e5).astype('<i4').tobytes())
        return h.hexdigest()
    def as_dict(self):
        return dict(names=list(self.names),parents=self.parents,height=self.height,toe_flex=self.toe_flex,envelope=self.envelope,
                    head={k:v.tolist()for k,v in self.head.items()},tail={k:v.tolist()for k,v in self.tail.items()},
                    soles={k:v.tolist()for k,v in self.soles.items()})
    @classmethod
    def from_dict(cls,d):
        return cls(tuple(d['names']),d['parents'],*[{k:np.asarray(v,float)for k,v in d[key].items()}for key in ['head','tail','soles']],float(d['height']),float(d.get('toe_flex',0.)),dict(d.get('envelope',{})))
@dataclass
class Human:
    body:Body
    rig:Rig
    parts:list[Mesh]
    landmarks:dict
    scale:float
    @property
    def vertices(self):return sum(len(m.xyz)for m in self.parts)
    @property
    def layers(self):
        return dict(zip(LAYERS,self.parts,strict=True))
    def variant(self,**changes):
        """Preserve this actor's proportions as the basis of a new casting."""
        return HumanBase(self.body).build(**changes)
    def redress(self, outfit=None, *, shoes=None):
        """Re-fit an outfit to this body without mutating the source or its cached assets."""
        return generate(replace(self.body,outfit=self.body.outfit if outfit is None else outfit,
                                shoes=self.body.shoes if shoes is None else shoes))
    def check(self):
        bad=[]
        for m in self.parts:
            if not np.isfinite(m.xyz).all():bad.append(m.label+' bad vertex')
            if np.any(np.abs(m.weights.sum(axis=1)-1)>1.e-4):bad.append(m.label+' weights')
            if m.weights.min()<0 or m.weights.shape!=(len(m.xyz),len(self.rig.names)):bad.append(m.label+' bad skin')
            if sum(map(len,m.faces))!=len(m.uv):bad.append(m.label+' UV count')
            if any(max(f)>=len(m.xyz) or min(f)<0 for f in m.faces):bad.append(m.label+' face index')
            if not m.diffuse.is_file():bad.append(m.label+' missing '+str(m.diffuse))
            if m.coverage is not None and m.coverage.shape!=(len(m.faces),4):bad.append(m.label+' bad cover mask')
        if bad:raise ValueError('; '.join(bad))
def to_xyz(p):
    # Right-handed OBJ space (lateral X, vertical Y, forward Z, decimetres).
    return p[...,[2,0,1]]*.1
@lru_cache(maxsize=32)
def obj(path,body=False):
    pt=[];face=[];uv=[];tex=[];accept=not body
    for line in path.read_text(encoding='utf-8-sig').splitlines():
        if line.startswith('v '):pt.append([float(k)for k in line.split()[1:4]])
        elif line.startswith('vt '):uv.append([float(k)for k in line.split()[1:3]])
        elif body and line.startswith('g '):accept=line.split()[1]=='body'
        elif line.startswith('f ')and accept:
            l=[s.split('/')for s in line.split()[1:]]
            face.append(tuple(int(s[0])-1 for s in l))
            tex.extend(int(s[1])-1 for s in l)
    return np.asarray(pt),face,np.asarray(uv,dtype='f')[tex]
@lru_cache(maxsize=48)
def delta(group,name):
    v=np.zeros((19158,3))
    with gzip.open(HOME/'targets'/group/(name+'.target.gz'),'rb') as f:
        src=f.read().strip()
    if not src:return v
    a=np.loadtxt(src.splitlines(),comments='#',ndmin=2)
    if not len(a):return v
    ids=a[:,0].astype(int)
    v[ids]=a[:,1:4]
    return v
@lru_cache(maxsize=1)
def geometry():
    data=json.loads((HOME/'rigs/standard/rig.game_engine.json').read_text())
    w=json.loads((HOME/'rigs/standard/weights.game_engine.json').read_text())['weights']
    groups=json.loads((HOME/'mesh_metadata/basemesh_vertex_groups.json').read_text())
    names=[]
    def push(k):
        if k in names:return
        if data[k]['parent']:push(data[k]['parent'])
        names.append(k)
    for k in data:push(k)
    names=tuple(names);weight=np.zeros((19158,len(names)),'f')
    for i,name in enumerate(names):
        a=np.asarray(w[name]).reshape(-1,2);weight[a[:,0].astype(int),i]=a[:,1]
    weight/=weight.sum(axis=1,keepdims=True)
    joint={n:np.concatenate([np.arange(first,last+1)for first,last in members])for n,members in groups.items()if n.startswith('joint-')}
    return names,{k:data[k]['parent'] or None for k in names},data,joint,weight
@lru_cache(maxsize=32)
def binding(path):
    codes=[];numbers=[];coords={};hidden=[];part=''
    for line in path.read_text('utf-8-sig').splitlines():
        text=line.partition('#')[0].strip()
        if not text:continue
        items=text.split()
        if items[0][0].isalpha():
            if items[0]in ('verts','delete_verts','weights'):part=items[0]
            if items[0].endswith('_scale'):
                coords['xyz'.index(items[0][0])]=(int(items[1]),int(items[2]),float(items[3]))
            continue
        if part=='verts':
            if len(items)==1:items=[items[0]]*3+['1','0','0','0','0','0']
            if len(items)==6:items+=['0']*3
            if len(items)!=9:raise ValueError(f'{path}: invalid garment row {text[:84]}')
            codes.append([int(n)for n in items[:3]]);numbers.append([float(n)for n in items[3:]])
        if part=='delete_verts':hidden.extend(items)
    mask=np.zeros(19158,bool)
    i=0
    while i<len(hidden):
        a=int(hidden[i]);i+=1;b=a
        if i<len(hidden)and hidden[i]=='-':b=int(hidden[i+1]);i+=2
        mask[a:b+1]=True
    values=np.asarray(numbers)
    if not len(values):raise ValueError(str(path)+' has no bindings')
    return np.asarray(codes),values[:,:3],values[:,3:],coords,mask
def mat_maps(src):
    lines=[s.split()for s in src.read_text(encoding='utf-8-sig').splitlines()if s.strip()]
    values={s[0].lower():s[1]for s in lines if len(s)>1}
    kd=src.parent/values['diffusetexture']
    kn=src.parent/values.get('normalmaptexture','.')
    return kd,kn if kn.is_file()else None
def _original_shape(spec):
    pts,_,_=obj(HOME/'3dobjs/base.obj',True)
    is_f=STYLES[spec.style][-1].endswith('female')
    kind=('female'if is_f else 'male')+'-young'
    def target(name):return delta('macrodetails',name)
    focus='universal-'+kind+'-'
    basic=target(focus+'averagemuscle-averageweight')
    other=target(focus+('max'if spec.muscle>=0 else 'min')+'muscle-averageweight')
    a=pts+target(spec.face+'-'+kind)+basic*(1-abs(spec.muscle))+other*abs(spec.muscle)
    def sculpt(group,name,value):
        if value:a[:]+=abs(value)*delta(group,name+('-incr'if value>=0 else '-decr'))
    sculpt('head','head-age',spec.maturity*.798)
    if spec.shape!='neutral':a+=.518*delta('head','head-'+spec.shape)
    sculpt('chin','chin-width',spec.jawline*.55)
    sculpt('chin','chin-prominent',spec.jawline*.31)
    sculpt('chin','chin-bones',spec.jawline*.475)
    for side in ('l','r'):
        sculpt('cheek',side+'-cheek-bones',spec.cheekbones*.625)
        sculpt('cheek',side+'-cheek-volume',spec.cheekbones*-.261)
    sculpt('torso','measure-waist-circ',spec.waist*.55)
    sculpt('torso','torso-muscle-dorsi',spec.definition*.53)
    sculpt('torso','torso-muscle-pectoral',spec.definition*(.19 if is_f else .53))
    sculpt('torso','torso-vshape',spec.definition*.39)
    # Drive logical landmarks, body and garment support vertices through the same transform.
    _,_,_,groups,_=geometry()
    def mark(n):return a[groups['joint-'+n]].mean(axis=0)
    pelvis=mark('pelvis');neck=mark('neck');shoulder=mark('l-shoulder')
    lo=mark('l-ankle')[1];high=mark('l-upper-leg')[1]
    armstart=shoulder[0]
    x,y,z=a.T.copy()
    offset=a-pelvis
    arm=step(armstart*.7,armstart*1.4,np.abs(x))*step(high-.8,high+.45,y)
    weight=np.maximum(0.,np.minimum(high-lo,high-y))
    a[:,1]-=weight*(spec.leg_ratio-1.)
    side=np.where(x>=0,1.,-1.)
    a[:,0]+=side*armstart*(spec.shoulders-1.)*step(high,neck[1]-.4,y)*step(0,armstart,np.abs(x))
    a+=(a-np.column_stack((side*armstart,np.full(len(x),shoulder[1]),np.full(len(x),shoulder[2]))))*arm[:,None]*(spec.arm_ratio-1)
    beyond=step(neck[1]-.06,neck[1]+.73,y)
    a[:,0]*=1+(spec.width-1)*(1.-arm*.72)*(1-beyond)
    a[:,2]*=1+(spec.width-1)*.65*(1-beyond)
    a+=(a-neck)*((spec.head-1)*beyond[:,None])
    return a
def _rescale_limbs(a,spec):
    """Rest-frame edits to the shared HM08 surface, joint cubes and garment
    helpers. Limb deltas are axial, so lengthening an arm does not inflate it
    or silently scale all the fingers. The neutral foot/head are height anchors.
    """
    names,parents,joints,groups,weights=geometry()
    hand,shoe=spec.hand_ratio-1.,spec.foot_ratio-1.
    arm=spec.arm_ratio/(spec.reference_arm or spec.arm_ratio)-1.
    leg=spec.leg_ratio/(spec.reference_leg or spec.leg_ratio)-1.
    if not any((arm,leg,hand,shoe)):return a
    rest=a.copy()
    def mark(n):return rest[groups['joint-'+n]].mean(axis=0)
    def group(key):return weights[:,names.index(key)]
    def influence(bone):
        below={bone}
        for n in names:
            if parents[n] in below:below.add(n)
        return weights[:,[j for j,n in enumerate(names) if n in below]].sum(1).clip(0.,1.)
    def axial(v,w):
        d=w-v
        return (((rest-v)@d)/(d@d))[:,None]*d
    def move_joint(key,d):
        ids=groups['joint-'+key]
        a[ids]=rest[ids]+d
    # Preserve both thigh and calf lengths in 3-D. Keep lateral spacing and
    # ankle support identical; take the height difference out of the trunk.
    if leg:
        side=rest[:,0]>=0
        protect=np.clip(influence('clavicle_l')+influence('clavicle_r')+influence('neck_01'),0,1)
        y=rest[:,1]
        for s in ('l','r'):
            hip,knee,heel,shoulder=[mark(s+'-'+k) for k in ('upper-leg','knee','ankle','shoulder')]
            def rise(d):
                return np.sqrt(max(0.,(1+leg)**2*(d@d)-d[0]**2-d[2]**2))-d[1]
            lo=rise(knee-heel)
            hi=lo+rise(hip-knee)
            # Keep a small smooth transition on the abdomen, with strictly
            # positive slopes even at the ends of the allowed slider range.
            limit=shoulder[1]-.12
            if hi>.56*(limit-hip[1]):raise ValueError('腿长超出这副底模的躯干空间，请调高身高或缩短腿长')
            delta0=np.interp(y,[heel[1],knee[1],hip[1],limit],[0.,lo,hi,0.])
            a[:,1]+=np.where(side if s=='l' else ~side,delta0*(1.-protect),0.)
            for key,d in (('ankle',0.),('knee',lo),('upper-leg',hi)):
                move_joint(s+'-'+key,[0.,d,0.])
    for s in ('l','r'):
        top,elbow,wrist,ankle=[mark(s+'-'+k) for k in ('shoulder','elbow','hand','ankle')]
        if arm or hand:
            a+=arm*(group('upperarm_'+s)[:,None]*axial(top,elbow)
                 +group('lowerarm_'+s)[:,None]*(elbow-top+axial(elbow,wrist)))
            a+=influence('hand_'+s)[:,None]*(arm*(wrist-top)+hand*(rest-wrist))
            for key,point in (('shoulder',top),('elbow',elbow),('hand',wrist)):
                move_joint(s+'-'+key,arm*(point-top))
            # Finger origins and tips have to follow the same affine map,
            # including helper cubes that carry a proximal skin weight.
            for name,ix in groups.items():
                if name.startswith(('joint-'+s+'-finger-','joint-'+s+'-hand-')):
                    a[ix]=rest[ix]+arm*(wrist-top)+hand*(rest[ix]-wrist)
        if shoe:
            mask=influence('foot_'+s)[:,None]
            a+=mask*(rest-ankle)*[.32*shoe,0.,shoe]
            for name,ix in groups.items():
                if name.startswith(('joint-'+s+'-foot-','joint-'+s+'-toe-')):
                    a[ix]=rest[ix]+(rest[ix]-ankle)*[.32*shoe,0.,shoe]
    return a

@lru_cache(maxsize=12)
def _rest_surface(spec):
    ref=replace(spec,arm_ratio=spec.reference_arm or spec.arm_ratio,
                leg_ratio=spec.reference_leg or spec.leg_ratio)
    a=_rescale_limbs(_original_shape(ref),spec)
    a.setflags(write=False)
    return a

def shape(spec):
    # Dress, hair, footwear, iris, and scale do not require building another
    # source body. Always give the caller its own writable working copy.
    return _rest_surface(replace(spec,hair='',outfit='',shoes='',height=1.803,
                            complexion=.94,iris='brown',eye_light=0.,secondary=True)).copy()

@dataclass(frozen=True)
class HumanBase:
    """Stable casting recipe. All variations start from the same rest surface."""
    body:Body=Body()
    def __post_init__(self):
        spec=self.body
        if isinstance(spec,dict):spec=Body(**spec)
        if not isinstance(spec,Body):raise TypeError('底模需要有效的身体参数')
        object.__setattr__(self,'body',spec.independent())
    def derive(self,**changes):
        if {'reference_arm','reference_leg'}.intersection(changes):raise ValueError('底模锚点不能作为角色尺寸修改')
        return HumanBase(replace(self.body,**changes))
    @classmethod
    def studio(cls):
        """Canonical 180.3 cm cast. Lock the reference lengths before casting or dressing."""
        return cls(Body(style='crew',height=1.803,muscle=.46,definition=.41,
                        maturity=.12,jawline=.31,cheekbones=.17,shape='oval',hair='short02'))
    def build(self,**changes):
        return generate(self.derive(**changes).body)

def markers(raw):
    return {k:to_xyz(raw[ids].mean(axis=0))for k,ids in geometry()[3].items()}
def dress(home,category,name,raw,hidden,face_deltas,level=1):
    path=home/category/name
    ix,gain,delta_xyz,scales,mask=binding(path/(name+'.mhclo'))
    hidden|=mask
    scale=np.ones(3)
    for i,(a,b,factor)in scales.items():scale[i]=abs(raw[a,i]-raw[b,i])/factor
    coords=np.einsum('ijk,ij->ik',raw[ix],gain)+delta_xyz*scale[None,:]
    names,_,_,_,wt=geometry()
    weights=np.einsum('ijk,ij->ik',wt[ix],gain).astype('f')
    weights=np.clip(weights,0,1)
    weights/=np.maximum(weights.sum(axis=1,keepdims=True),1.e-7)
    model,faces,uv=obj(path/(name+'.obj'))
    if len(coords)!=len(model):raise ValueError('proxy topology mismatch '+name)
    if category=='eyes':mat=home/'eyes/materials/brown.mhmat'
    else:mat=next(path.glob('*.mhmat'))
    diffuse,normal=mat_maps(mat)
    # obj() caches the source. Never let fitting or retexturing one cast
    # member mutate the topology/UVs used to build the next one.
    fit=Mesh(name,to_xyz(coords),list(faces),uv.copy(),weights,diffuse,normal,category in ('hair','eyebrows','eyelashes'))
    if category in ('eyes','hair','eyebrows','eyelashes','teeth'):
        fit.weights[:]=0;fit.weights[:,names.index('head')]=1.
    if category in ('eyebrows','eyelashes'):
        for n,d in face_deltas.items():
            out=to_xyz(np.einsum('ijk,ij->ik',d[ix],gain))
            if np.max(abs(out))>.0001:fit.targets[n]=out
    return fit
LAYERS=('fabric','shoes','eyes','hair','brow','lashes','teeth','skin')

def body_surface(coords,faces,coverage):
    # Exclude MakeHuman rig helpers only. Never delete a body vertex based
    # on what the character happens to be wearing.
    full=np.asarray(faces,dtype=np.int32)
    used,table=np.unique(full.ravel(),return_inverse=True)
    if used.size==0 or used[-1]>=len(coords):raise ValueError('invalid body topology')
    return used,table.reshape(full.shape).tolist(),coverage[full]
def generate(spec=None):
    if spec is None:spec=Body()
    if isinstance(spec,dict):spec=Body(**spec)
    names,parents,joints,groups,weight=geometry()
    out=shape(spec)
    marks=markers(out)
    def point(n):
        if 'cube_name'in n:return marks[n['cube_name']]
        return to_xyz(out[n['vertex_indices']].mean(axis=0))
    heads={k:point(joints[k]['head'])for k in names}
    ends={k:point(joints[k]['tail'])for k in names}
    suit,boots,hair,brow,skin=STYLES[spec.style]
    skin=('middleage' if spec.maturity>=.49 else 'young')+'_'+spec.face+'_'+skin.split('_')[-1]
    def face(n):return delta('expression/units/'+spec.face,n)
    def side(n,mod):return face(n+'-left-'+mod)+face(n+'-right-'+mod)
    expr={'blink':side('eye','closure'),'squint':side('eye','slit'),'brow':side('eyebrows','up'),
          'focus':side('eyebrows','down'),'smile':face('mouth-corner-puller'),
          'jaw':face('mouth-open'),'lips':face('mouth-compression'),'strain':face('mouth-retraction')}
    expr.update(wide=side('eye','opened-up'),worried=side('eyebrows','inner-up'),frown=face('mouth-depression'),
                purse=face('mouth-pursing'),part=face('mouth-parling'),sneer=face('nose-compression'),
                nostril=side('nose','dilatation'),wink_l=face('eye-left-closure'),wink_r=face('eye-right-closure'))
    # Shoe proxy scale markers may lie on the shin. Build the sole on the
    # unedited foot, then resize it horizontally without changing thickness.
    last=out
    if spec.reference_leg is not None or spec.foot_ratio!=1. or spec.hand_ratio!=1.:
        last=shape(replace(spec,arm_ratio=spec.reference_arm or spec.arm_ratio,
                         leg_ratio=spec.reference_leg or spec.leg_ratio,foot_ratio=1.,hand_ratio=1.))
    parts=[];coverage=np.zeros(len(out),'u1')
    for cat,n in [('clothes',spec.outfit or suit),('clothes',spec.shoes or boots),
                  ('eyes','high-poly'),('hair',spec.hair or hair),('eyebrows',brow),('eyelashes','eyelashes01'),('teeth','teeth_shape01')]:
        mask=np.zeros(len(out),bool)
        parts.append(dress(HOME,cat,n,last if len(parts)==1 else out,mask,expr))
        coverage[mask]|=1<<(len(parts)-1)
    _,faces,uv=obj(HOME/'3dobjs/base.obj',True)
    coords=to_xyz(out)
    used,faces,covered=body_surface(coords,faces,coverage)
    skin_map,_=mat_maps(HOME/'skins'/skin/(skin+'.mhmat'))
    skin_mesh=Mesh('body',coords[used],faces,uv.copy(),weight[used],skin_map,coverage=covered)
    for name,d in expr.items():skin_mesh.targets[name]=to_xyz(d[used])
    parts.append(skin_mesh)
    from .fitting import shoe_fit,contact_patch
    neutral=dict(heads)
    if spec.foot_ratio!=1.:
        for s in ('l','r'):
            neutral['ball_'+s]=to_xyz(last[groups['joint-'+s+'-foot-1']].mean(0))
    shoe_fit(parts[1],parts[0],neutral,names)
    foot=parts[1].xyz
    if spec.foot_ratio!=1.:
        for s,sign in [('l',1),('r',-1)]:
            ix=foot[:,1]*sign>0
            origin=heads['foot_'+s]
            foot[ix]=origin+(foot[ix]-origin)*[spec.foot_ratio,1.+.32*(spec.foot_ratio-1.),1.]
    origin=marks['joint-pelvis']*np.array([1,1,0.])
    origin[2]=foot[:,2].min()
    # Preserve the baseline height convention for existing actors. Footwear
    # changes ground clearance, not leg length or the scale of the skeleton.
    reference_ground=origin[2]
    if spec.shoes and spec.shoes!=boots:
        standard=dress(HOME,'clothes',boots,last,np.zeros(len(last),bool),{})
        shoe_fit(standard,parts[0],neutral,names)
        reference_ground=standard.xyz[:,2].min()
    h=coords[:13380,2].max()-reference_ground
    scale=spec.height/h
    def adjust(p):return (p-origin)*scale
    for dic in [heads,ends,marks]:
        for k,p in dic.items():dic[k]=adjust(p)
    heads['Root']=np.zeros(3);ends['Root']=np.array([0,0,.117])
    for obj0 in parts:
        obj0.xyz=adjust(obj0.xyz)
        for k in obj0.targets:obj0.targets[k]*=scale
    shoe=parts[1]
    sole={}
    for j,sign in [('l',1),('r',-1)]:
        origin0=heads['foot_'+j]
        points=shoe.xyz[(shoe.xyz[:,1]*sign>0)&(shoe.xyz[:,2]<origin0[2]+.028)]
        if len(points)<12:raise ValueError('shoe is not fitted to the ankle '+j)
        sole[j]=contact_patch(points-origin0,heads['ball_'+j]-origin0)
    rig=Rig(names,parents,heads,ends,sole,spec.height,.95 if spec.style in ('crew','winter')else 1.)
    model=Human(spec,rig,parts,marks,scale)
    from .detail import fit_details
    fit_details(model)
    from .clearance import profile
    model.rig.envelope=profile(model)
    model.check()
    return model

