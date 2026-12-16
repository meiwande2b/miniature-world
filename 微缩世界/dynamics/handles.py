"""Hand constraints on moving objects. All inputs and outputs in the solved stage's world space."""
from __future__ import annotations
from dataclasses import dataclass
import numpy as np
from .math3 import *
from .retarget import SIDES,bind_arms,heading

def samples(value,n,shape=()):
    try:arr=np.broadcast_to(np.asarray(value,dtype=float),(n,*shape))
    except ValueError as exc:raise ValueError(f'expected one {shape} value or {n} samples')from exc
    if not np.isfinite(arr).all():raise ValueError('nonfinite constraint')
    return arr

def palm(rig,side):
    q='_'+side
    h=rig.head['hand'+q]
    front=rig.head.get('middle_01'+q,rig.tail['hand'+q])-h
    if 'index_01'+q in rig.head and 'pinky_01'+q in rig.head:
        towards_thumb=rig.head['index_01'+q]-rig.head['pinky_01'+q]
        normal=cross(front,towards_thumb)*(1. if side=='l' else -1.)
    else:normal=-Y if side=='l'else Y
    return basis(front,normal)

def socket(rig,side,where='wrist'):
    """Offset in the character rest frame. A custom three-vector is also allowed."""
    if not isinstance(where,str):
        v=np.asarray(where,float)
        if v.shape!=(3,)or not np.isfinite(v).all():raise ValueError('invalid wrist socket')
        return v
    if where=='wrist':return np.zeros(3)
    if where not in ('palm','grip'):raise ValueError('unknown wrist socket '+where)
    q='_'+side
    d=length(rig.head.get('middle_01'+q,rig.tail['hand'+q])-rig.head['hand'+q])
    return palm(rig,side)@(d*np.array((.661,0.,.271) if where=='palm'else (.94,0.,.26)))

@dataclass
class Handle:
    side:str
    position:object
    weight:object=1.
    rotation:object=None      # Rest-relative palm rotation, e.g. palm_rotation()
    socket:object='wrist'
    pole:object=None          # World direction hint for the elbow
    curl:object=None          # Finger flex, 0-1
    name:str='grip'
    stop:float|None=None     # Optional palm-facing collision plane depth relative to position, in metres
    bar_radius:float|None=None
    approach:object=None       # Optional earlier alignment envelope for a side grip
    def __post_init__(self):
        if self.bar_radius is not None:
            if self.stop is not None or self.rotation is None:raise ValueError('specify rotation and omit stop for a round grip')
            if not .005<=self.bar_radius<=.061:raise ValueError('bar radius outside supported range')
        if self.side not in SIDES:raise ValueError('side must be l or r')
    def points(self,take,rig):
        h='hand_'+self.side
        return take.point(h)+mul(take.rotation(h),socket(rig,self.side,self.socket))
    def error(self,take,rig):
        return length(self.points(take,rig)-samples(self.position,len(take),(3,)))

def palm_rotation(rig,side,forward,inward):
    """Map the finger direction and palm-facing normal onto two world vectors."""
    return basis(forward,inward)@transpose(palm(rig,side))

def chain(loc,ori,keys,origin,R):
    for name in keys:
        if name in loc:loc[name]=origin+mul(R,loc[name]-origin)
        if name in ori:ori[name]=R@ori[name]
def rotation_limit(start,goal,max_angle,alpha):
    axis=cross(start,goal)
    theta=np.arctan2(length(axis),dot(start,goal))
    return rot(unit(axis,perpendicular(unit(start))),np.minimum(theta,max_angle)*alpha)

def apply(rig,track,loc,ori,handles,grip):
    """Propagate reach residuals through a coupled spine, clavicles and elbow hinges."""
    n=len(track)
    bind_arms(rig,loc,ori,grip)
    data={}
    for h in handles:
        s=h.side;q='_'+s
        if s in data:raise ValueError('supply one continuous handle per side')
        a,b,c,cl=[k+q for k in ('upperarm','lowerarm','hand','clavicle')]
        w=samples(h.weight,n)
        if w.min()<0 or w.max()>1:raise ValueError('constraint weights must be between 0 and 1')
        R=ori[c]if h.rotation is None else samples(h.rotation,n,(3,3))
        if np.max(abs(transpose(R)@R-np.eye(3)))>.001 or np.min(np.linalg.det(R))<.999:
            raise ValueError('hand rotation must be a proper orthogonal matrix')
        goal=samples(h.position,n,(3,))-mul(R,socket(rig,s,h.socket))
        if h.approach is not None:
            # Stage a parallel approach outside the case before bringing the fingers in.
            # Separating the alignment envelope keeps the true grip time unchanged.
            if h.rotation is None:raise ValueError('approach requires a palm orientation')
            lead=samples(h.approach,n)
            if np.any((lead<0)|(lead>1)):raise ValueError('invalid alignment envelope')
            outward=-mul(R,palm(rig,s)[:,2])
            goal+=outward*(.116*(1.-w))[:,None]+Z*(.136*(1.-step(.0,.736,w)))[:,None]
            w=np.maximum(w,lead)
        span=rig.lengths[a]+rig.lengths[b]
        data[s]=(a,b,c,cl,w,goal,span,R,h)
        if h.curl is not None:
            base=samples(grip.get(s,.19),n)
            grip[s]=base+(samples(h.curl,n)-base)*w
    # Retain the planted pelvis. Share the leaning demand so two hands cannot pull the chest apart.
    arms={s:[k+'_'+s for k in ('clavicle','upperarm','lowerarm','hand','tip','humerus','radius')]for s in SIDES}
    trunk=['spine_01','spine_02','spine_03','neck_01','head']
    for j,part in enumerate(trunk[:3]):
        center=loc[part];need=np.zeros_like(center);total=np.zeros(n)
        for s,(a,b,c,cl,w,goal,span,_,h)in data.items():
            delta=goal-loc[a];r=loc[a]-center
            impulse=unit(delta)*np.maximum(0,length(delta)-span+.007)[:,None]
            demand=cross(r,impulse)/np.maximum(.027,dot(r,r))[:,None]
            need+=demand*w[:,None]
            total+=w
        need=moving_mean(need/np.maximum(1.,total[:,None]),round(.042*track.fps))
        R=rot(unit(need),np.minimum(.091,length(need)*.64)*np.minimum(1.,total))
        chain(loc,ori,trunk[j:]+arms['l']+arms['r'],center,R)
    overrides={}
    for s,(a,b,c,cl,w,goal,span,R,h)in data.items():
        q='_'+s
        # Protraction around the clavicle base. Respect a short shoulder's actual length.
        base=loc[cl]
        direction=goal-loc[a]
        over=np.maximum(0,length(direction)-span+.006)
        desired=loc[a]+unit(direction)*over[:,None]
        delta=rotation_limit(loc[a]-base,desired-base,.345,w)
        chain(loc,ori,arms[s],base,delta)
        # Infer a continuous anatomical pole near fully extended arms.
        start=loc[a]
        target=lerp(loc[c],goal,w)
        pole=project(loc[b]-start,unit(loc[c]-start))
        if h.pole is None:
            sign=1 if s=='l'else -1
            C=ori['spine_03']
            natural=sign*.51*C[:,:,1]-.8*Z-.47*C[:,:,0]
            direction=unit(target-start)
            natural=unit(project(natural,direction),perpendicular(direction))
            pole=unit(lerp(natural,unit(pole,natural),step(.012,.063,length(pole))))
        else:
            hint=samples(h.pole,n,(3,))
            pole=unit(lerp(unit(pole,hint),unit(hint),w))
        elbow,wrist=solve_limb(start,target,pole,rig.lengths[a],rig.lengths[b],np.deg2rad(176.),np.deg2rad(24.))
        # Preserve captured twist relative to the driven arms.
        actual=w>0.
        elbow=np.where(actual[:,None],elbow,loc[b]);wrist=np.where(actual[:,None],wrist,loc[c])
        for key,parent,new,old_dir,new_dir in [
                ('humerus'+q,a,start,loc[b]-start,elbow-start),
                ('radius'+q,b,elbow,loc[c]-loc[b],wrist-elbow),
                ('tip'+q,c,wrist,loc[c]-loc[b],wrist-elbow)]:
            if key in loc:loc[key]=new+mul(swing(old_dir,new_dir),loc[key]-loc[parent])
        loc[b]=elbow;loc[c]=wrist
        if h.rotation is not None or np.any(socket(rig,s,h.socket)):overrides[s]=(w,R,h)
    return overrides

def orient_hands(rig,loc,ori,overrides):
    for s,(w,R,h)in overrides.items():
        hand='hand_'+s
        old=ori[hand];new=blend(old,R,w)
        bones=[hand]
        for k in rig.names:
            if rig.parents[k]in bones:bones.append(k)
        chain(loc,ori,bones,loc[hand],new@transpose(old))
        if h.bar_radius is not None:
            from .grasp import curl_around
            curl_around(rig,loc,ori,s,h.bar_radius,samples(h.weight,len(w)))
        if h.stop is not None:
            inward=mul(R,palm(rig,s)[:,2])
            # Project the distal endpoint of each phalanx onto the reachable half-space.
            # Work from the knuckles out. Children inherit the corrected parent's rotation.
            plane=samples(h.position,len(R),(3,))+inward*float(h.stop)
            for digit,radius in [('thumb',.0127),('index',.0103),('middle',.0106),('ring',.0104),('pinky',.0091)]:
                parent=hand
                correction=np.broadcast_to(np.eye(3),R.shape)
                for idx in range(1,4):
                    name=f'{digit}_0{idx}_'+s
                    if name not in rig.head:break
                    start=loc[name]=loc[parent]+mul(ori[parent],rig.head[name]-rig.head[parent])
                    direction=mul(correction@ori[name],rig.tail[name]-rig.head[name])
                    d=rig.lengths[name]
                    margin=radius*rig.height/1.803*(1.02-.026*idx)
                    depth=dot(plane-start,inward)-margin
                    z=np.clip(np.minimum(dot(direction,inward),depth)/d,-.98,.98)
                    along=unit(project(direction,inward),perpendicular(inward))
                    if idx==1 and digit!='thumb':
                        along=unit(lerp(along,mul(R,palm(rig,s)[:,0]),.73))
                    target=along*np.sqrt(1-z*z)[:,None]+inward*z[:,None]
                    delta=swing(direction,target)
                    correction=blend(np.eye(3),delta,w)@correction
                    ori[name]=correction@ori[name]
                    parent=name

def annotate(take,rig,handles):
    for h in handles:
        s=h.side
        mask=samples(h.weight,len(take))>=.999
        err=h.error(take,rig)[mask]
        take.info['handle_'+s]={'name':h.name,'frames':int(mask.sum()),
            'max_error_mm':float(1000*max(err,default=0.)),
            'misses':int(np.sum(err>.005))}
        for a,b in runs(mask):
            for i,kind in [(a,'grasp'),(b,'release')]:
                if i>=len(take):continue
                take.events.append(dict(type=kind,frame=i,second=i/take.fps,side=s,
                       prop=h.name,position=h.points(take,rig)[i].tolist(),strength=.57))
    take.events.sort(key=lambda e:e['frame'])


@dataclass
class Load:
    position:np.ndarray
    rotation:np.ndarray
    size:tuple
    handles:list
    weight:np.ndarray
    rail:object=None
    grasp_height:float=.64
    def grip_shape(self):
        bar=self.rail
        if bar is None:return None
        return dict(radius=bar.radius,half=bar.half_span,axis=bar.axis().tolist(),
                    centres=[bar.centre(self.size,s,self.grasp_height).tolist()for s in SIDES])

def carry(rig,take,at,*,release=None,ground=0.,size=(.31,.32,.29),grasp_height=.64,
          ease=.282,centre=None,offset=0.,name='load',toe_clearance=.014,rail=None):
    """Recover a single rigid cargo path from two approximate palms and constrain both contacts.

    at/release are sample indices. A load stays at rest until lift and after release. An explicit
    centre fixes the pickup in stage coordinates and fades to the captured track after lift.
    """
    n=len(take)
    if not (0<=at<n and (release is None or at<release<n)):raise ValueError('invalid grasp interval')
    if min(size)<=0:raise ValueError('positive prop size required')
    t=np.arange(n);sec=take.fps
    span=max(1.,sec*ease)
    w=step(at-span,at,t)
    if release is not None:w*=1.-step(release,release+span,t)
    hip=take.point('pelvis')
    left=take.point('hand_l');right=take.point('hand_r')
    # Stabilise yaw relative to the torso. Wrist separation is noisy when hands are open.
    front=take.rotation('spine_03')[:,:,0]
    lateral=unit(project(take.rotation('spine_03')[:,:,1],Z),Y)
    armspan=unit(project(left-right,Z),lateral)
    lateral=unit(lerp(lateral,armspan,.211))
    yaw=moving_mean(np.unwrap(heading(cross(lateral,Z))),round(sec*.093))
    yaw[:at]=yaw[at]
    if release is not None:yaw[release:]=yaw[release]
    orientation=rot(2,yaw)
    socket_height=size[2]*(grasp_height-.5)
    # Keep clearance at the chest and the thighs. Angle down slightly while picking up.
    raw=moving_mean(.5*(left+right),max(1,round(sec*.054)))
    delta=dot(raw-hip,orientation[:,:,0])
    reach=np.maximum(delta+.066+offset,.111+.5*size[0])
    raw+=orientation[:,:,0]*(reach-delta)[:,None]
    raw[:,2]-=socket_height
    anchor=raw[at].copy();anchor[2]=ground+.5*size[2]
    if centre is not None:anchor=np.asarray(centre,float).copy()
    elif toe_clearance is not None:
        # Fit a floor prop to the *entire approach*, not just the lift frame. The new
        # body may have longer shoes, and captured wrists do not encode box depth.
        if toe_clearance<0:raise ValueError('negative toe clearance')
        adjust=0.
        from .contact import sole_points
        for side in SIDES:
            p=sole_points(take,rig,side)[:at+1]
            local=(p-anchor)@orientation[at]
            near=(abs(local[:,:,1])<size[1]*.5+toe_clearance)&(abs(local[:,:,2])<size[2]*.5+toe_clearance)
            relevant=near&(local[:,:,0]<size[0]*.5)&(local[:,:,0]>-size[0]*.5-toe_clearance)
            if relevant.any():adjust=max(adjust,float(local[:,:,0][relevant].max()+size[0]*.5+toe_clearance))
        anchor+=orientation[at,:,0]*adjust
    # Soft pickup. Translate the initial bias out over the first half second.
    bias=anchor-raw[at]
    raw+=bias*(1-step(at,at+.533*sec,t))[:,None]
    p=lerp(anchor,raw,step(at,at+.113*sec,t))
    p[:,2]=np.maximum(p[:,2],ground+.5*size[2])
    if release is not None:p[release:]=p[release]
    grips=[]
    for s,sign in zip(SIDES,(1.,-1.)):
        inward=-sign*orientation[:,:,1]
        tilt=np.clip((.98*rig.leg-p[:,2])/(.875*rig.leg),0,1)
        finger=orientation[:,:,0]*(1-.47*tilt[:,None])-(.061+.764*tilt[:,None])*Z
        R=palm_rotation(rig,s,finger,inward)
        target=p-inward*(size[1]*.5+.014)+socket_height*Z
        pole=orientation[:,:,1]*sign*.72-orientation[:,:,0]*.86-.63*Z
        if rail is not None:
            from .grasp import axis_offset
            target=p+mul(orientation,rail.centre(size,s,grasp_height))
            R=palm_rotation(rig,s,*rail.directions(orientation,s))
            lead=step(at-span-.343*sec,at-span+.024*sec,t)
            if release is not None:lead*=1.-step(release+span-.024*sec,release+span+.343*sec,t)
            grips.append(Handle(s,target,w,R,axis_offset(rig,s,rail.radius),pole=unit(pole),
                                curl=.05,name=name,bar_radius=rail.radius,approach=lead))
        else:grips.append(Handle(s,target,w,R,'palm',pole=unit(pole),curl=.31,name=name,stop=-.002))
    return Load(p,orientation,size,grips,w,rail,grasp_height)

