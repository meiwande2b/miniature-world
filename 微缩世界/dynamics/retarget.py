"""Length-preserving humanoid retargeting with an editable marker intermediate.

Inputs can use the MakeHuman game layout, a Mixamo-style BVH, Unreal names, the
existing miniature fore/arm/foot names or an explicit canonical->source map.
Only pose data are read. No script in a capture or interchange file is executed.
"""
from __future__ import annotations
from dataclasses import dataclass,field
from pathlib import Path
import json,re,math
import numpy as np
from .capture import Capture,read_clip
from .human import Rig
from .math3 import *

SIDES=('l','r')
def plain(s):
    name=s.split(':')[-1].lower().replace('mixamorig','')
    return re.sub('[^a-z0-9]','',name)
def joints(available,mapping=None):
    norm={plain(s):s for s in available}
    out=dict(mapping or {})
    for key,name in out.items():
        if name not in available:raise ValueError(f'{key} was mapped to missing joint {name}')
    def seek(key,*options):
        if key in out:return
        for value in (key,*options):
            if plain(value) in norm:
                out[key]=norm[plain(value)];return
    seek('pelvis','hips','hip','J_Bip_C_Hips')
    seek('spine_01','Spine','lowerback','J_Bip_C_Spine')
    seek('spine_02','Spine1','chest','J_Bip_C_Chest')
    seek('spine_03','Spine2','UpperChest','J_Bip_C_UpperChest')
    seek('neck_01','neck','J_Bip_C_Neck')
    seek('head','mask','J_Bip_C_Head')
    seek('head_end','head_leaf','headtop_end','headtop','head_end_site')
    for s,side in zip(SIDES,('Left','Right')):
        for key,opts in {'clavicle':['Shoulder','Collar'],'upperarm':['Arm','UpperArm','ShoulderArm'],
                'lowerarm':['ForeArm','LowerArm','Elbow'],'hand':['Hand','Wrist'],
                'hand_end':['Hand_end','HandMiddle1','MiddleProximal','Middle1'],
                'thigh':['UpLeg','Thigh','UpperLeg'],'calf':['Leg','Shin','LowerLeg','Knee'],
                'foot':['Foot','Ankle'],'ball':['ToeBase','Toe','Toes','Foot_end'],'toe_end':['ToeBase_end','Toe_end']}.items():
            aliases=[key+s,*[side+x for x in opts],*[x+s for x in opts],*[s+x for x in opts],*['J_Bip_'+s+'_'+x for x in opts]]
            aliases+=dict(upperarm=['arm'+s],lowerarm=['fore'+s],hand=['fist'+s],hand_end=['middle_01_'+s],
                           toe_end=['ball_leaf_'+s],calf=['shin'+s]).get(key,[])
            seek(key+'_'+s,*aliases)
    need=['pelvis','head']+[part+'_'+s for s in SIDES for part in ('upperarm','lowerarm','hand','thigh','calf','foot')]
    if missing:=[n for n in need if n not in out]:raise ValueError('required joints missing: '+', '.join(missing))
    return out

def heading(a):
    return np.arctan2(a[...,1],a[...,0])
def yaw_vec(v):return rot(2,heading(v))
def mean_lr(d,k):
    return .5*(d[k+'_l']+d[k+'_r'])
def relative_trunk(pos,base='pelvis'):
    hips=mean_lr(pos,'thigh')
    left=pos['thigh_l']-pos['thigh_r']
    mid=mean_lr(pos,'upperarm')
    # Three axial references: hips, lower thoracic, shoulders.
    low=pos.get('spine_01',pos.get('spine_02',lerp(hips,mid,.43)))
    high=pos.get('neck_01',mid+.078*Z)
    thorax=torso(pos['upperarm_l']-pos['upperarm_r'],high-pos.get('spine_02',low))
    hipframe=torso(left,low-hips)
    return hips,mid,hipframe,thorax

@dataclass
class Track:
    points:dict[str,np.ndarray]
    fps:float
    name:str
    info:dict=field(default_factory=dict)
    def __len__(self):return len(self.points['pelvis'])
    def __getitem__(self,j):return self.points[j]
    def shift(self,heading_rad=0,position=(0,0,0)):
        R=rot(2,heading_rad)
        return Track({k:mul(R,v)+position for k,v in self.points.items()},self.fps,self.name,dict(self.info))
    def trim(self,start,stop):
        if start<0 or stop>len(self) or start>=stop:raise ValueError('invalid frame range')
        return Track({k:v[start:stop].copy()for k,v in self.points.items()},self.fps,self.name,dict(self.info))
    def append(self,other,overlap=.22,align='heading',*,support=None):
        """Join two clips, optionally preserving a shared support ankle across the blend.

        Use support='l' or 'r' only if the same ankle is planted across the overlap.
        It determines horizontal registration. Ground fitting still handles toe roll.
        """
        if self.fps!=other.fps:raise ValueError('resample clips before blending')
        n=round(overlap*self.fps)
        if n<1 or n>min(len(self),len(other)):raise ValueError('overlap must span at least one sample in each clip')
        a=relative_trunk(self.points);b=relative_trunk(other.points)
        m=n//2
        angle=heading(a[2][-n+m,:,0])-heading(b[2][m,:,0])if align=='heading'else 0.
        R=rot(2,angle);delta=a[0][-n+m]-R@b[0][m];delta[2]=0
        if support is not None:
            if support not in SIDES:raise ValueError('support must be l or r')
            foot='foot_'+support
            left=self[foot][-n:]
            right=mul(R,other[foot][:n])
            delta[:2]=np.median(left[:,:2]-right[:,:2],axis=0)
        second=other.shift(angle,delta)
        vals={}
        u=smooth(np.linspace(0.,1.,n))
        for k in self.points.keys() & second.points.keys():
            x=self[k];y=second[k]
            vals[k]=np.vstack((x[:-n],lerp(x[-n:],y[:n],u),y[n:]))
        transition=dict(frame=len(self)-n,overlap=n,support=support)
        return Track(vals,self.fps,self.name+' + '+other.name,
                     {'splice':len(self)-n,'overlap':n,'transitions':[*self.info.get('transitions',()),transition]})

def read(source,fps=30,first=0.,last=None,rate=1.,align='auto',mapping=None,**options):
    """Read a timestamp range in seconds. Rate changes time without sliding the trajectory."""
    c=source if isinstance(source,Capture)else read_clip(source,**options)
    stop=c.duration if last is None else min(last,c.duration)
    if first<0 or first>stop or rate<=0 or fps<=0:raise ValueError('invalid frame rate, range or playback speed')
    frames=1+int(np.floor((stop-first)*fps/rate+1.e-5))
    t=first+np.arange(frames)*(rate/fps)
    p,world=c.at(t)
    assigned=joints(c.names,mapping)
    pts={n:p[:,c.index[key]] for n,key in assigned.items()}
    hip,mid,h,cage=relative_trunk(pts)
    # Establish an anatomical heading. Use travel only for substantially straight, forward locomotion.
    centre=hip[0].copy();centre[2]=0
    direction=h[:max(1,round(.13*fps)),:,0].mean(0)
    net=hip[-1]-hip[0];net[2]=0
    arc=length(np.diff(hip[:,:2],axis=0)).sum()
    if align=='auto'and length(net)>1. and length(net)>.79*arc and dot(unit(net),direction)>.646:direction=net
    yaw=0. if align=='world'else -heading(direction)
    R=rot(2,yaw)
    # Stabilise missing tips; no inferred head tilt from world origin.
    if 'neck_01'not in pts:pts['neck_01']=lerp(mid,pts['head'],.59)
    if 'head_end'not in pts:pts['head_end']=pts['head']+cage[:,:,2]*.167
    headup=unit(pts['head_end']-pts['head'],Z)
    raw=world[:,c.index[assigned['head']]]
    # Head axis estimation, calibrated against the shoulder midpoint over the whole clip.
    front=np.einsum('tji,tj->ti',raw,cage[:,:,0])
    midfront=np.median(front,axis=0)
    if 'ToSpine'in c.index:
        # ACCAD's head end-site is forward of the crown. Use the measured face axis to
        # remove this bind offset; otherwise every retarget looks down by ~10 degrees.
        midfront=Z
        headup=unit(project(headup,raw[:,:,2]),headup)
        pts['head_end']=pts['head']+headup*.167
    look=unit(project(mul(raw,unit(midfront)),headup),cage[:,:,0])
    pts['gaze']=pts['head']+look*.147
    for s in SIDES:
        q='_'+s
        if 'ball'+q not in pts:pts['ball'+q]=pts['foot'+q]+h[:,:,0]*.158-.049*Z
        if 'toe_end'+q not in pts:pts['toe_end'+q]=pts['ball'+q]+h[:,:,0]*.071
        if 'hand_end'+q not in pts:pts['hand_end'+q]=pts['hand'+q]+unit(pts['hand'+q]-pts['lowerarm'+q])*.12
        # Virtual lateral markers keep the ankle and elbow frames observable even when
        # the toe points vertically down or the elbow straightens completely.
        foot=pts['foot'+q]
        F=world[:,c.index[assigned['foot'+q]]]
        v=unit(pts['ball'+q]-foot)
        base=foot[:,2]<=np.percentile(foot[:,2],29)+.018
        low=base&(v[:,2]>-.84)
        if not low.any():low=base
        lateral=unit(cross(Z,v),h[:,:,1])
        lateral=np.where((dot(lateral,h[:,:,1])<0)[:,None],-lateral,lateral)
        local=unit(np.median(mul(transpose(F),lateral)[low],axis=0))
        axis=unit(project(mul(F,local),v),lateral)
        pts['ankle_side'+q]=foot+.115*axis
        v=unit(pts['lowerarm'+q]-pts['upperarm'+q])
        u=unit(pts['hand'+q]-pts['lowerarm'+q])
        elbow=-cross(v,u)
        # Compute a robust mean hinge axis in bone space, discounting straight poses.
        a=unit(project(cage[:,:,1],v),cage[:,:,0])
        w=step(.11,.384,length(elbow))
        guide=lerp(a,unit(elbow,a),w)
        for key,which,dir0 in [('upperarm','humerus',v),('lowerarm','radius',u)]:
            arm=world[:,c.index[assigned[key+q]]]
            ref=mul(transpose(arm),unit(project(guide,dir0),a))
            axis=unit(np.average(ref,axis=0,weights=.1+w))
            pts[which+q]=pts[key+q]+.098*mul(arm,axis)
    return Track({k:mul(R,v-centre)for k,v in pts.items()},fps,c.source,
                 {'first':first,'last':stop,'source_fps':c.fps,'mapping':assigned,'align':align})

@dataclass
class Take:
    name:str
    fps:float
    transforms:np.ndarray   # [sample,joint,3,4], rest-relative rotation + posed head position
    names:tuple
    channels:dict=field(default_factory=dict)
    contacts:dict=field(default_factory=dict)
    events:list=field(default_factory=list)
    info:dict=field(default_factory=dict)
    terrain:dict|None=None
    def __post_init__(self):
        self.index={k:i for i,k in enumerate(self.names)}
        if not self.fps>0 or not np.isfinite(self.fps)or len(self.index)!=len(self.names):raise ValueError('invalid take rate or bone names')
        if self.transforms.ndim!=4 or self.transforms.shape[1:]!=(len(self.names),3,4)or not np.all(np.isfinite(self.transforms)):
            raise ValueError('invalid transforms')
    def __len__(self):return len(self.transforms)
    def point(self,bone):return self.transforms[:,self.index[bone],:,3]
    def rotation(self,bone):return self.transforms[:,self.index[bone],:,:3]
    def project(self,rig,bone,rest_point):
        return self.point(bone)+mul(self.rotation(bone),np.asarray(rest_point)-rig.head[bone])
    def skin_matrices(self,rig):
        signature=self.info.get('rig_signature')
        if tuple(rig.names)!=tuple(self.names)or signature and signature!=rig.signature():raise ValueError('target skeleton mismatch, retarget the clip for this rig')
        rest=np.array([rig.head[n]for n in rig.names]);rotations=self.transforms[...,:3]
        return rigid(rotations,self.transforms[...,3]-mul(rotations,rest))
    def trim(self,start,stop):
        """Cut an already solved take on [start,stop). Preserve contacts and local event times."""
        import copy
        if not 0<=start<stop<=len(self):raise ValueError('invalid take range')
        span=slice(start,stop)
        def clip(group):return {k:v[span].copy() for k,v in group.items()}
        events=[]
        for event in self.events:
            if start<=event['frame']<stop:
                e=copy.deepcopy(event);e['frame']-=start;e['second']-=start/self.fps
                events.append(e)
        meta=copy.deepcopy(self.info)
        # Do not present aggregate measurements computed on the full parent as shot-local facts.
        for key in ('root_correction_max_m','handle_l','handle_r','flight'):
            meta.pop(key,None)
        meta['source_start']=meta.get('source_start',0)+start
        if 'transitions'in meta:
            meta['transitions']=[dict(a,frame=a['frame']-start) for a in meta['transitions']
                if a['frame']<stop and a['frame']+a['overlap']>start]
        terrain=None
        if self.terrain is not None:
            from .ground import Terrain
            t0=start/self.fps
            field=Terrain(self.terrain)
            terrain=dict(self.terrain,heights=field.at(t0-1.e-7).values.ravel().tolist(),
               stamps=[dict(e,second=max(0.,e['second']-t0))for e in self.terrain['stamps']
                       if t0-1.e-7<=e['second']<stop/self.fps-1.e-7])
        return Take(self.name,self.fps,self.transforms[span].copy(),self.names,
                    clip(self.channels),clip(self.contacts),events,meta,terrain)
    def save(self,dest):
        dst=Path(dest);dst.parent.mkdir(parents=True,exist_ok=True)
        meta={'version':1,'name':self.name,'fps':self.fps,'names':self.names,'events':self.events,'info':self.info,'terrain':self.terrain}
        arrays={'meta':np.array(json.dumps(meta,ensure_ascii=False,allow_nan=False)),'transforms':self.transforms.astype('f')}
        arrays.update({'channel.'+k:v for k,v in self.channels.items()})
        arrays.update({'foot.'+k:v for k,v in self.contacts.items()})
        with dst.open('wb')as f:np.savez_compressed(f,**arrays)
    @classmethod
    def load(cls,src):
        with np.load(src,allow_pickle=False)as f:
            data=json.loads(str(f['meta']))
            if data.pop('version')!=1:raise ValueError('unsupported motion format')
            data['names']=tuple(data['names'])
            return cls(**data,transforms=f['transforms'].astype(float),channels={k[8:]:f[k]for k in f if k.startswith('channel.')},
                       contacts={k[5:]:f[k]for k in f if k.startswith('foot.')})

def foot_pose(track,side):
    """Ankle orientation from the ankle-to-ball marker. Preserve heel rise in toe-off."""
    p=track.points;q='_'+side
    v=p['ball'+q]-p['foot'+q]
    yaw=np.unwrap(heading(v))
    tilt=np.arctan2(-v[:,2],length(v[:,:2]))
    # Estimate the neutral angle from flat-footed samples preferentially.
    footz=p['foot'+q][:,2]
    low=np.percentile(footz,25)
    if len(v)>1:
        rate=length(np.gradient(p['foot'+q],axis=0))*track.fps
        use=(rate<.7)&(footz<low+.06)
    else:use=np.ones(len(v),bool)
    neutral=np.median(tilt[use]) if use.sum()>=2 else .404
    neutral=np.clip(neutral,.17,.592)
    if 'ankle_side'+q in p:
        lateral=p['ankle_side'+q]-p['foot'+q]
        frame=basis(v,cross(v,lateral))@rot(1,-neutral)
        # Do not decompose swing into Euler angles. Heel rise past 90 degrees is common in a sprint.
        return frame
    pitch=np.clip(tilt-neutral,-.73,1.38)
    pitch=np.where((footz<low+.035)&(abs(pitch)<.164),pitch*step(.02,.16,abs(pitch)),pitch)
    return rot(2,yaw)@rot(1,pitch)

def lengths(pts):
    return .5*sum(np.median(length(pts['calf_'+s]-pts['thigh_'+s])+length(pts['foot_'+s]-pts['calf_'+s]))for s in SIDES)
def markers(rig,track):
    """Retarget anatomical directions before solving contacts. Rest lengths are always taken from the destination."""
    points=track.points;n=len(track)
    hip,mid,H,C=relative_trunk(points)
    rest=rig.head
    scale=rig.leg/lengths(points)
    # Anatomical body frames at bind time. The capture and the model need not share T/A poses.
    origin=mean_lr(rest,'thigh')
    lower=points.get('spine_01',lerp(hip,mid,.35))
    upper=points.get('spine_02',lerp(hip,mid,.62))
    lowF=torso(H[:,:,1],upper-lower)
    # Ignore rest-form spinal curvature; the authored curved rest chain is retained.
    locations={'pelvis':hip*scale+mul(H,rig.origin-origin)}
    matrices={'pelvis':H,'spine_01':blend(H,lowF,.52),'spine_02':blend(lowF,C,.527),'spine_03':C}
    for key,previous in [('spine_01','pelvis'),('spine_02','spine_01'),('spine_03','spine_02'),('neck_01','spine_03')]:
        locations[key]=locations[previous]+mul(matrices[previous],rest[key]-rest[previous])
    skull=basis(points['gaze']-points['head'],points['head_end']-points['head'])
    matrices['neck_01']=blend(C,skull,.596);matrices['head']=skull
    locations['head']=locations['neck_01']+mul(matrices['neck_01'],rest['head']-rest['neck_01'])
    for s,sign in zip(SIDES,(1.,-1.)):
        q='_'+s
        thigh,calf,foot,ball=['%s%s'%(a,q)for a in ('thigh','calf','foot','ball')]
        a=locations[thigh]=locations['pelvis']+mul(H,rest[thigh]-rig.origin)
        b=locations[calf]=a+unit(points[calf]-points[thigh])*rig.lengths[thigh]
        locations[foot]=b+unit(points[foot]-points[calf])*rig.lengths[calf]
        # Align a shoe's neutral horizontal axis to travel, not the A-pose's toe-out.
        f=matrices[foot]=foot_pose(track,s)@rot(2,-heading(rest[ball]-rest[foot]))
        locations[ball]=locations[foot]+mul(f,rest[ball]-rest[foot])
        matrices[ball]=f
        neck,clav,arm,fore,hand='spine_03','clavicle'+q,'upperarm'+q,'lowerarm'+q,'hand'+q
        cl=locations[clav]=locations[neck]+mul(C,rest[clav]-rest[neck])
        clav_base=mul(C,rest[arm]-rest[clav])
        raised=unit(points[arm]-points.get(clav,mid))
        # Preserve elevation of the whole shoulder girdle when the filmed clavicle is short.
        bend=unit(lerp(unit(clav_base),raised,.564))
        matrices[clav]=swing(clav_base,bend)@C
        shoulder=locations[arm]=cl+bend*rig.lengths[clav]
        elbow=locations[fore]=shoulder+unit(points[fore]-points[arm])*rig.lengths[arm]
        locations[hand]=elbow+unit(points[hand]-points[fore])*rig.lengths[fore]
        locations['tip'+q]=locations[hand]+unit(points['hand_end'+q]-points[hand])*.121
        for axis0,key in [('humerus',arm),('radius',fore)]:
            if axis0+q in points:locations[axis0+q]=locations[key]+points[axis0+q]-points[key]
    return locations,matrices,scale

def bind_legs(rig,loc,orient):
    H=orient['pelvis']
    for s in SIDES:
        q='_'+s;th,ca,ft,ba=[k+q for k in ('thigh','calf','foot','ball')]
        a,b,c=loc[th],loc[ca],loc[ft]
        # The plane follows the knee, while keeping the hip and ankle twists independent.
        leg=unit(a-c,Z);knee=project(b-a,leg)
        front=unit(cross(H[:,:,1]+.643*orient[ft][:,:,1],leg),H[:,:,0])
        bend=step(.029,.166,length(knee))*.729
        forward=unit(lerp(front,unit(knee,front),bend))
        for bone,vs,ds in [(th,rig.head[th]-rig.head[ca],a-b),(ca,rig.head[ca]-rig.head[ft],b-c)]:
            orient[bone]=torso(cross(ds,forward),ds)@transpose(torso(cross(vs,X),vs))
        loc[ba]=loc[ft]+mul(orient[ft],rig.head[ba]-rig.head[ft])

def bind_arms(rig,loc,orient,grip=None):
    C=orient['spine_03']
    for s,sign in zip(SIDES,(1.,-1.)):
        q='_'+s;arm,fore,hand,tip=[k+q for k in ('upperarm','lowerarm','hand','tip')]
        a,b,c=loc[arm],loc[fore],loc[hand]
        v0=rig.head[fore]-rig.head[arm];u0=rig.head[hand]-rig.head[fore]
        v=unit(b-a);u=unit(c-b)
        joint=unit(-cross(v,u))
        # The biceps rotates with the bend plane. Near extension, smoothly use the torso reference.
        ref=unit(-cross(v0,u0),unit(-cross(v0,X),Y))
        if length(cross(unit(v0),unit(u0)))<.075:ref=unit(-cross(v0,X),Y)
        side=unit(project(C[:,:,1],v),C[:,:,0])
        alpha=step(.073,.491,length(cross(v,u)))
        axis=unit(lerp(side,joint,alpha))
        if 'humerus'+q in loc:
            measured=unit(project(loc['humerus'+q]-a,v),side)
            # Apply a bounded residual; the measured frame is reliable close to extension.
            axis=unit(lerp(measured,joint,.296*alpha))
        orient[arm]=basis(v,cross(v,axis))@transpose(basis(v0,cross(v0,ref)))
        # Follow the captured wrist without folding it backward when an end-site is noisy.
        forward=unit(loc[tip]-c,u)
        angle=np.arccos(np.clip(dot(u,forward),-1,1))
        turn=swing(u,forward)
        relax=np.minimum(.87,.656/np.maximum(angle,.001))
        handDir=mul(blend(np.eye(3),turn,relax),u)
        ref_axis=unit(project(axis,u),side)
        if 'radius'+q in loc:
            radius=unit(project(loc['radius'+q]-b,u),ref_axis)
            ref_axis=unit(lerp(radius,ref_axis,.378))
        orient[fore]=basis(u,cross(u,ref_axis))@transpose(basis(u0,cross(u0,ref)))
        middle=rig.head.get('middle_01'+q,rig.tail[hand])-rig.head[hand]
        orient[hand]=swing(mul(orient[fore],middle),handDir)@orient[fore]
        strength=0. if grip is None else grip.get(s,0.)
        for digit in ('thumb','index','middle','ring','pinky'):
            for i in range(1,4):
                name=f'{digit}_0{i}{q}'
                if name not in rig.head:continue
                par=rig.parents[name];parent=orient[par]
                loc[name]=loc[par]+mul(parent,rig.head[name]-rig.head[par])
                d=rig.tail[name]-rig.head[name]
                # Finger flexion is defined in the palm plane, not by an arbitrary bone roll.
                down=unit(project(-sign*ref,middle),-Z)
                axis0=unit(cross(d,down))
                mag=(.49 if digit=='thumb'else 1.)*([.476,.951,.328][i-1])
                orient[name]=parent@rot(axis0,mag*np.asarray(strength))
def pack(rig,track,loc,orient,channels=None,contacts=None,events=None,info=None,focus=None,wind=(0.,0.,0.)):
    from .detail import finish
    channels=finish(rig,loc,orient,track.fps,channels,focus,wind)
    n=len(track)
    loc['Root']=loc['pelvis'].copy();loc['Root'][:,2]=0
    orient['Root']=yaw_vec(orient['pelvis'][:,:,0])
    values=np.empty((n,len(rig.names),3,4))
    for i,key in enumerate(rig.names):
        if key not in loc:
            par=rig.parents[key];loc[key]=loc[par]+mul(orient[par],rig.head[key]-rig.head[par])
        values[:,i,:3,3]=loc[key]
        values[:,i,:,:3]=orient.get(key,orient[rig.parents[key]] if rig.parents[key] else orient['Root'])
    meta=dict(info or {},rig_signature=rig.signature())
    if track.info.get('transitions'):meta['transitions']=track.info['transitions']
    return Take(track.name,track.fps,values,rig.names,channels or {},contacts or {},events or [],meta)
def raw(rig,track):
    loc,ori,scale=markers(rig,track);bind_legs(rig,loc,ori);bind_arms(rig,loc,ori)
    return pack(rig,track,loc,ori,info={'scale':float(scale),'mode':'raw'})

