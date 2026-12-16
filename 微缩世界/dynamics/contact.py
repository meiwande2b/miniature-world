"""Batch contact fitting in metres. Heel/toe pivots and hip reach are solved together.
Entrypoint solve() returns a Take. The default terrain is an infinite plane.
"""
from __future__ import annotations
from dataclasses import dataclass,field
import numpy as np
from .math3 import *
from .fitting import bend_sole
from .retarget import SIDES,bind_legs,bind_arms,markers,pack,heading
@dataclass
class Surface:
    """Sample an evenly spaced Z map. Origin is the first cell centre, outside clamps to edges."""
    values:np.ndarray
    origin:tuple=(0.,0.)
    step:tuple=(1.,1.)
    def __post_init__(self):
        self.values=np.asarray(self.values,float)
        if self.values.ndim!=2 or min(self.values.shape)<2 or min(self.step)<=0 or not np.isfinite(self.values).all():
            raise ValueError('height map must be a finite [y,x] grid')
    def __call__(self,x,y):
        h,w=self.values.shape
        a=np.clip((x-self.origin[0])/self.step[0],0,w-1)
        b=np.clip((y-self.origin[1])/self.step[1],0,h-1)
        ix=np.minimum(np.asarray(a,int),w-2);iy=np.minimum(np.asarray(b,int),h-2)
        u=a-ix;v=b-iy;m=self.values
        return (m[iy,ix]*(1-u)+m[iy,ix+1]*u)*(1-v)+(m[iy+1,ix]*(1-u)+m[iy+1,ix+1]*u)*v
def plane(x,y):return np.zeros_like(x)
def floor_points(offsets,origin,R):
    return origin[:,None,:]+np.einsum('tij,tpj->tpi' if offsets.ndim==3 else 'tij,pj->tpi',R,offsets)
def sole_points(take,rig,side):
    """Measure the posed foot, including forefoot flex, in arbitrary world orientation."""
    ft='foot_'+side;ball='ball_'+side
    R=take.rotation(ft);offsets=rig.soles[side]
    if rig.toe_flex and ball in take.index:
        local=transpose(R)@take.rotation(ball)
        bend=np.arctan2(local[:,0,2],local[:,0,0])
        if np.any(abs(bend)>1.e-6):
            offsets=bend_sole(offsets,rig.head[ball]-rig.head[ft],bend)
    return floor_points(offsets,take.point(ft),R)
def sample_floor(floor,x,y,frames=None):
    if hasattr(floor,'at_frames'):return floor.at_frames(x,y,frames)
    return floor(x,y)
def gap(points,floor,frames=None):
    return np.min(points[...,2]-sample_floor(floor,points[...,0],points[...,1],frames),axis=-1)
def normal(xy,floor,dx=.044,frames=None):
    x=xy[:,0];y=xy[:,1]
    h=lambda x,y:sample_floor(floor,x,y,frames)
    a=(h(x+dx,y)-h(x-dx,y))/(2*dx);b=(h(x,y+dx)-h(x,y-dx))/(2*dx)
    # Never tip a shoe over a kerb: the sole clearance step handles abrupt edges.
    return unit(np.stack([-a,-b,np.ones_like(a)],axis=-1)*np.where((np.abs(a)+np.abs(b)>.61)[:,None],[0,0,1],[1,1,1]))
@dataclass
class Options:
    clearance:float=.0014
    transition:float=.117
    max_bend:float=172.5
    min_bend:float=22.
    support_speed:float=.68
    root_smooth:float=.11
    hip_balance:float=.45
    toe_roll:float=1.
    settle:float=1.
    avoidance:float=1.
    def __post_init__(self):
        if not 0<=self.avoidance<=1:raise ValueError('arm clearance gain must be in [0,1]')
        if not (0<=self.toe_roll<=1 and 0<=self.settle<=1):raise ValueError("shoe controls must be in [0,1]")
        if not 0.<self.min_bend<self.max_bend<180 or min(self.clearance,self.transition,self.root_smooth,self.support_speed)<0:
            raise ValueError('invalid foot constraint options')
def velocity(v,fps):
    return np.gradient(v,axis=0)*fps if len(v)>1 else np.zeros_like(v)
def supports(sole,ankle,fps,scale=1.,speed=.68):
    """Estimate flat support and rolling footfall from measured marker velocities, without any stride clock."""
    n=len(ankle)
    if n==1:return np.array([True])
    low=sole[:,:,2].min(1);av=length(velocity(ankle,fps))
    v=velocity(sole,fps)
    # Only points near the shoe's low edge can anchor. A high heel cannot plant a flying toe.
    close=sole[:,:,2]<(low+.026)[:,None]
    rolling=np.min(np.where(close,length(v),1.e5),axis=1)
    reference=np.percentile(low,13)
    # Velocity contribution of ankle when the pitch changes rapidly in a short running contact.
    v0=np.minimum(rolling,av*1.17)
    low_enough=(low<reference+.086*scale)|(ankle[:,2]<np.percentile(ankle[:,2],8)+.042*scale)
    accel=np.abs(np.gradient(av))*fps
    fast=(av<1.05*scale)&(accel>27.*scale)&(low<=reference+.019*scale)
    active=((v0<speed*scale)|fast)&low_enough
    candidate=(v0<(speed+.297)*scale)&low_enough
    for i in range(max(1,int(round(.03*fps)))):
        active|=candidate&(np.r_[active[1:],False]|np.r_[False,active[:-1]])
    extra=active.copy()
    for i,j in runs(~active):
        if i>0 and j<n and j-i<=max(1,round(.038*fps)):extra[i:j]=True
    for a,b in runs(extra):
        if b-a<max(2,round(.055*fps)) and len(ankle)>2:
            # A fast plant can occupy a single frame in 24/30 Hz footage.
            # Require a low point, slow sole and two fast adjacent travelling samples.
            k=a+np.argmin(v0[a:b])
            if (fps<=40 and 0<k<n-1 and (v0[k]<speed*scale or fast[k]) and low[k]<reference+.028*scale
                and av[max(0,k-2):min(k+3,n)].max()>2.8*scale):
                i=k-1 if low[k-1]<low[k+1]else k+1
                if low[i]<reference+.04*scale and v0[i]<2.1*scale:extra[i]=True
            else:extra[a:b]=False
    return extra
def _anchor(raw,rotation,sole,contact,fps,floor,options,pivot,flex,shin):
    """Reconstruct a static sole origin, with continuous roll around heel or toe during entry/exit."""
    n=len(raw);angles=np.unwrap(heading(rotation[:,:,0]))
    pitch=np.arcsin(np.clip(-rotation[:,2,0],-1,1))
    fade=max(1,round(options.transition*fps))
    R=rotation.copy();delta=np.zeros_like(raw);feet=raw.copy()
    bend=np.zeros(n);weights=np.zeros(n)
    toe=np.mean(sole[-min(4,len(sole)):],axis=0)
    heel=np.mean(sole[:min(3,len(sole))],axis=0)
    times=np.arange(n)
    if pivot is not None:
        # The toe box may be curved. Put pressure just beyond the ball, not on its tip.
        toe=lerp(toe,np.array([pivot[0]*1.102,pivot[1],sole[:,2].min()]),flex)
        sustained=moving_mean(step(.174,.39,pitch)*contact,max(1,round(.295*fps)))
    for a,b in runs(contact):
        t=slice(a,b);angle=pitch[t]
        # Central, flatter frames dominate the estimate of the fixed ankle.
        costs=(angle/.164)**2+(length(velocity(raw[t],fps))/.38)**2
        mid=np.argmin(costs)
        weights0=np.exp(-np.minimum(38.,costs-costs[mid]))
        weights0/=max(1.e-9,weights0.sum())
        yaw=weights0@angles[t]
        fit=raw[t].copy()
        point=lerp(heel,toe,step(-.079,.113,angle))
        fit+=mul(rotation[t]-rot(2,yaw),point)
        anchor=np.average(fit,axis=0,weights=weights0)
        # For turns allow the shoe to rotate around its support patch.
        gapangle=angles[t]-yaw
        gamma=yaw+gapangle*step(.16,.68,abs(gapangle))
        flat=rot(2,gamma)
        axis=normal(anchor[None,:2],floor,frames=a)[0]
        ground=swing(Z,axis)
        flat=ground@flat
        rolling=angle*step(.022,.211,abs(angle))
        patch=sole
        if pivot is not None:
            # In a sustained squat keep the ankle in range without standing on the toe tip.
            shin_local=mul(transpose(flat),shin[t])
            lower=np.maximum(.115,np.arctan2(shin_local[:,0],shin_local[:,2])-.493)
            hold=step(.465,.87,sustained[t])*step(.392,.672,(b-a)/fps)*options.settle
            rolling-=np.maximum(0,rolling-lower)*hold*.924
            bend[t]=-np.clip(rolling-.094,0.,.936)*step(.092,.342,rolling)*flex
            patch=bend_sole(sole,pivot,bend[t])
        Rtarget=flat@rot(1,rolling)
        target=anchor+mul(ground@rot(2,yaw)-Rtarget,point)
        target[:,2]=0
        if b-a>1 and pivot is not None and np.any(bend[t]):
            # Rolling contact constraint. A deforming sole has no single rigid toe pivot.
            # Integrate the displacement of points bearing weight on BOTH adjacent frames.
            swept=floor_points(patch,target,Rtarget)
            h=swept[:,:,2]-sample_floor(floor,swept[:,:,0],swept[:,:,1],np.arange(a,b))
            h-=h.min(axis=1,keepdims=True)
            h=np.maximum(h[1:],h[:-1]);h-=h.min(axis=1,keepdims=True)
            q=np.exp(-h/.00168);q/=q.sum(axis=1,keepdims=True)
            path=np.zeros((len(target),2))
            path[1:]=np.cumsum(np.sum(q[...,None]*np.diff(swept[:,:,:2],axis=0),axis=1),axis=0)
            target[:,:2]-=path-weights0@path
        target[:,2]+=options.clearance-gap(floor_points(patch,target,Rtarget),floor,np.arange(a,b))
        delta[t]=target-raw[t];R[t]=Rtarget
        weights[t]=1.
    # Fade pose residuals in flight instead of dragging free feet toward the previous support.
    active=np.flatnonzero(contact)
    if len(active):
        ix=np.searchsorted(active,times)
        left=active[np.clip(ix-1,0,len(active)-1)]
        right=active[np.clip(ix,0,len(active)-1)]
        nearest=np.where(np.abs(times-left)<np.abs(times-right),left,right)
        w=1.-step(0,fade,np.abs(times-nearest))
        weights=np.maximum(weights,w)
        bend=bend[nearest]*w
        correction=R@transpose(rotation)
        R=blend(np.eye(3),correction[nearest],w)@rotation
        residual=delta[nearest].copy()
        residual[~contact,2]=0
        feet+=residual*w[:,None]
    return feet,R,weights,bend,bend_sole(sole,pivot,bend)

def mass_center(take,rig):
    return _estimate_center(rig,take.point,take.rotation)

def _estimate_center(rig,point,rotation):
    # Coarse segment-mass proxy for balance diagnostics. Not a medical or anatomical measurement.
    data=[('pelvis',.142,.35),('spine_01',.107,.5),('spine_02',.108,.58),
          ('spine_03',.188,.818),('neck_01',.019,.64),('head',.074,.536)]
    for s in SIDES:
        for name,mass,at in [('thigh',.102,.428),('calf',.048,.446),('foot',.016,.47),('upperarm',.028,.49),('lowerarm',.017,.43),('hand',.008,.8)]:
            data.append((name+'_'+s,mass,at))
    pos=np.zeros_like(point('pelvis'),dtype=float);total=0.
    for key,w,u in data:
        if key not in rig.index:continue
        pos+=w*(point(key)+mul(rotation(key),rig.tail[key]-rig.head[key])*u);total+=w
    return pos/max(.001,total)

def _settle_low_pose(rig,loc,ori,fps,feet,support,floor,patches,poles,options,root):
    """Gently centre slow, deep crouches inside their support polygon, preserving foot locks."""
    both=support['l']&support['r']
    ground_z=.5*(feet['l'][:,2]+feet['r'][:,2])
    depth=(loc['pelvis'][:,2]-ground_z)/rig.leg
    weight=step(.565,.392,depth)*both
    if not np.any(weight):return
    # Limb orientations aren't bound yet. Estimate segment centres from posed markers.
    def approximate(k):
        if k in ori:return ori[k]
        child={'upperarm':'lowerarm','lowerarm':'hand','hand':'tip','thigh':'calf','calf':'foot'}[k[:-2]]+k[-2:]
        return swing(rig.tail[k]-rig.head[k],loc[child]-loc[k])
    com=_estimate_center(rig,loc.__getitem__,approximate)
    weight*=step(.323,.111,length(velocity(com,fps)))
    selected=np.flatnonzero(weight>.002)
    if not len(selected):return
    points=[]
    for s in SIDES:
        surface=floor_points(patches[s],feet[s],ori['foot_'+s])[selected]
        points.append(surface)
    patch=np.concatenate(points,axis=1)
    distance=patch[:,:,2]-sample_floor(floor,patch[:,:,0],patch[:,:,1],selected)
    active=distance<options.clearance+.0036
    # Half-plane support function. Limit correction near the knee's reach boundaries.
    t=np.arange(56)*(2.*np.pi/56)
    axes=np.column_stack([np.cos(t),np.sin(t)])
    delta=patch[:,:,:2]-com[selected,None,:2]
    projected=np.where(active[:,:,None],delta@axes.T,-1.e5).max(axis=1)
    picked=np.argmin(projected,axis=1)
    margin=np.min(projected,axis=1)
    push=np.zeros_like(com)
    push[selected,:2]=-axes[picked]*np.clip((.0125-margin)*1.19,0.,.042)[:,None]
    push*=weight[:,None]*options.settle
    push=moving_mean(push,max(1,round(.143*fps)))*both[:,None]
    # In a deep crouch, moving the hip sideways can shorten an already folded leg.
    # Lift it just enough to respect the flexion limit of both knees.
    admissible=np.ones(len(push),bool)
    limits=[]
    for s in SIDES:
        a,b=rig.lengths['thigh_'+s],rig.lengths['calf_'+s]
        lo,hi=np.sqrt(a*a+b*b-2*a*b*np.cos(np.deg2rad([options.min_bend,options.max_bend])))
        d=loc['thigh_'+s]-loc['foot_'+s]
        v=d+push
        z=np.sqrt(np.maximum(0.,(lo+.00002)**2-np.sum(v[:,:2]**2,axis=1)))
        push[:,2]=np.where(length(push[:,:2])>0.,np.maximum(push[:,2],z-d[:,2]),0.)
        limits.append((d,hi))
    for d,hi in limits:admissible&=(length(d+push)<hi)&(push[:,2]<.018)
    push[~admissible]=0.
    if not np.any(push):return
    root+=push
    for k in loc:
        if not k.startswith(('ball_','calf_','foot_')):loc[k]+=push
    for s in SIDES:
        th,ca,ft=['%s_%s'%(k,s)for k in ('thigh','calf','foot')]
        knee,_=solve_limb(loc[th],loc[ft],poles[s],rig.lengths[th],rig.lengths[ca],
                          np.deg2rad(options.max_bend),np.deg2rad(options.min_bend))
        loc[ca]=np.where((length(push)>0.)[:,None],knee,loc[ca])
def inspect(take,rig,floor=plane,masks=None):
    """Re-measure actual solved heel, toe, and independently planted sole samples."""
    if floor is plane and take.terrain is not None:
        from .ground import Terrain
        floor=Terrain(take.terrain).timeline(take.fps)
    out={};distance=[];allgap=[];travel=[];reach=[]
    fps=take.fps
    for s in SIDES:
        ft='foot_'+s
        p=take.point(ft)
        points=sole_points(take,rig,s)
        shoe_gap=points[...,2]-sample_floor(floor,points[...,0],points[...,1])
        clear=shoe_gap.min(axis=1)
        if masks is None:
            contact=take.contacts[s] if s in take.contacts else supports(points,p,fps)
        else:contact=masks[s]
        stay=np.asarray(contact,bool)
        slips=[];counts=0
        for a,b in runs(stay):
            if b-a<2:continue
            delta=points[a+1:b]-points[a:b-1]
            # At least one ground point must stay fixed when a heel rolls off.
            before=shoe_gap[a:b-1]-clear[a:b-1,None]
            after=shoe_gap[a+1:b]-clear[a+1:b,None]
            h=np.maximum(before,after)
            nearest=np.min(h,axis=1,keepdims=True)
            step_length=np.min(np.where(h<nearest+.021,length(delta[...,:2]),np.inf),axis=1)
            slips.extend(step_length*fps)
            counts+=1
        out[s]={'contacts':counts,'support_samples':int(stay.sum()),'slip_cm_s':float(100*np.mean(slips))if slips else 0.,
            'min_clearance_mm':float(1000*clear.min()),'max_support_gap_mm':float(1000*max(0,clear[stay].max()))if stay.any()else 0.}
        distance.extend(slips);allgap.extend(clear.tolist());travel.extend(abs(clear[stay]).tolist())
        for j,k in [('thigh','calf'),('calf','foot'),('upperarm','lowerarm'),('lowerarm','hand')]:
            d=length(take.point(j+'_'+s)-take.point(k+'_'+s))
            reach.append(np.max(abs(d-rig.lengths[j+'_'+s])))
    out['slip_cm_s']=float(np.mean(distance)*100)if distance else 0.
    out['slip_p95_cm_s']=float(np.percentile(distance,95)*100)if distance else 0.
    out['support_pairs']=len(distance)
    out['penetration_mm']=float(-1000*min(0,min(allgap)))
    out['support_error_mm']=float(1000*np.mean(travel))if travel else 0.
    out['length_error_mm']=float(max(reach)*1000)
    out['det_error']=float(np.max(np.abs(np.linalg.det(take.transforms[...,:3])-1.)))
    com=mass_center(take,rig)
    out['com_height_m']=[float(com[:,2].min()),float(com[:,2].max())]
    out['frames']=len(take)
    return out
def ground_fit(rig,track,loc,ori,floor,options,masks,payload=None):
    n=len(track);fps=track.fps
    anchors={};fade={};support={};base={};base_R={};unconstrained={}
    poles={};legspan={};fold={};bend={};patches={}
    for s in SIDES:
        ft='foot_'+s;th='thigh_'+s;ca='calf_'+s
        A=loc[ft];R=ori[ft];sole=rig.soles[s]
        raw=floor_points(sole,A,R)
        active=np.asarray(masks[s],bool)if masks and s in masks else supports(raw,A,fps,rig.leg/.89,options.support_speed)
        if active.shape!=(n,):raise ValueError(f'mask {s} must have {n} values')
        support[s]=active
        flex=options.toe_roll*rig.toe_flex
        pivot=(rig.head['ball_'+s]-rig.head[ft]) if flex else None
        anchors[s],base_R[s],fade[s],bend[s],patches[s]=_anchor(A,R,sole,active,fps,floor,options,pivot,flex,loc[ca]-A)
        orient=base_R[s]
        base[s]=A.copy();unconstrained[s]=R
        a=rig.lengths[th];b=rig.lengths[ca]
        legspan[s]=np.sqrt(a*a+b*b-2*a*b*np.cos(np.deg2rad(options.max_bend)))
        fold[s]=np.sqrt(a*a+b*b-2*a*b*np.cos(np.deg2rad(options.min_bend)))
        axis=unit(A-loc[th],-Z);el=project(loc[ca]-loc[th],axis)
        preferred=unit(project(ori['pelvis'][:,:,0]+orient[:,:,0]*.62,axis))
        poles[s]=unit(lerp(preferred,unit(el,preferred),step(.017,.116,length(el))))
    # Interpolate terrain and mocap floor calibration across steps without flattening flight.
    root=np.zeros((n,3));a0=np.zeros(n);b0=np.zeros(n)
    for s in SIDES:
        mask=support[s];d=anchors[s]-base[s]
        q=(.66+.34*np.maximum(0,base_R[s][:,2,2]))*mask
        a0+=d[:,2]*q;b0+=q
        root[:,:2]+=d[:,:2]*q[:,None]
    ix=np.flatnonzero(b0)
    if len(ix):
        root[:,2]=np.interp(np.arange(n),ix,a0[ix]/b0[ix])
        root[:,:2]=options.hip_balance*root[:,:2]/np.maximum(1.,b0[:,None])
    else:root[:,2]=np.broadcast_to(floor(*loc['pelvis'][:,:2].T),(n,))
    root=moving_mean(root,round(fps*options.root_smooth))
    # A pivot at the toe can keep the heel high during toe-off; don't lower the whole
    # character just to correct a free foot. Lift swing arcs clear of raised edges.
    feet={};events=[]
    for s in SIDES:
        ft='foot_'+s;sole=patches[s]
        active=support[s];A=base[s]+root;R=base_R[s]
        original=unconstrained[s];angles=heading(original[:,:,0])
        w=fade[s]
        fg=gap(floor_points(sole,A,R),floor)
        extra=np.zeros(n)
        for lo,hi in runs(~active):
            if lo==0 or hi==n:continue
            count=hi-lo;u=np.arange(1,count+1)/(count+1)
            left=anchors[s][lo-1];right=anchors[s][hi]
            dist=length(right[:2]-left[:2])
            arc=np.sin(u*np.pi)**1.53
            extra[lo:hi]=arc*min(.062,.026*dist+.37*abs(right[2]-left[2]))
        z0=A[:,2]+np.maximum(extra+options.clearance-fg,0.)
        z0=np.maximum(z0,moving_mean(z0,1))
        p=anchors[s].copy()
        support_z=A[:,2]-fg+options.clearance
        # Retain flight over the ground. The lock fades rapidly on high-velocity toe-off.
        blend_height=w*(1.-step(.014,.08,fg))
        p[~active,2]=np.maximum(support_z[~active],z0[~active]-(z0-support_z)[~active]*blend_height[~active])
        p[~active,:2]+=root[~active,:2]*(1-w[~active,None])
        feet[s]=p
        for lo,hi in runs(active):
            if lo:
                vel=velocity(base[s],fps)[max(0,lo-1)]
                k=int(lo)
                patch=p[k]+mul(R[k],sole[k] if sole.ndim==3 else sole)
                low=patch[:,2]-sample_floor(floor,patch[:,0],patch[:,1],k)
                center=np.mean(patch[low<low.min()+.0037],axis=0)
                events.append(dict(type='footstep',frame=k,second=k/fps,side=s,
                    position=[float(center[0]),float(center[1]),float(sample_floor(floor,center[0],center[1],k))],
                    velocity=vel.tolist(),
                    speed=float(length(vel)),strength=float(np.clip(.32+max(0,-vel[2])*.66,.19,2.57))))
    if payload is not None:
        root+=payload.correction(loc,ori,rig,feet,support,fps)
    # Solve both planted feet against a single pelvis. Project only the infeasible component.
    for iteration in range(8):
        factors=[]
        for s in SIDES:
            delta=feet[s]-(loc['thigh_'+s]+root);d=length(delta)
            need=np.maximum(0,d-legspan[s])
            valid=support[s]
            too_close=np.maximum(0,fold[s]-d)
            factors.append((need+too_close)*valid)
            # The inverse constraint matters when crouching. A short, over-folded leg otherwise
            # pushes a planted ankle through the floor when its angle is clamped below.
            root-=unit(delta,-Z)*((too_close+.00004)*(valid & (too_close>0)))[:,None]
            # In flight we prefer to flex the knee or shorten the swing. Support feet have priority.
            root+=unit(delta)*((need+.00004)*(valid & (need>0)))[:,None]
        if iteration<3:
            root=lerp(root,moving_mean(root,max(1,round(.061*fps))),.498)
        elif np.max(factors)<.00005:break
    for k in loc:loc[k]=loc[k]+root
    for s in SIDES:
        th,ca,ft,ba=[k+'_'+s for k in ('thigh','calf','foot','ball')]
        A=loc[th];goal=feet[s];R=base_R[s]
        # When a free foot cannot reach its unconstrained target, shorten only the horizontal stride.
        dz=goal[:,2]-A[:,2];horizontal=goal[:,:2]-A[:,:2]
        cap=np.sqrt(np.maximum(.00001,legspan[s]**2-dz**2))
        ratio=np.minimum(1.,cap/np.maximum(length(horizontal),.00001))
        goal[:,:2]=A[:,:2]+horizontal*ratio[:,None]
        for _ in range(2):
            goal[:,2]+=np.maximum(0.,options.clearance-gap(floor_points(patches[s],goal,R),floor))
            # If a free leg has folded up against a high step, move it forward to make room.
            d=goal-A
            extra=np.sqrt(np.maximum(0,fold[s]**2-d[:,2]**2))
            goal[:,:2]+=unit(d[:,:2],(1.,0.))*np.maximum(0,extra-length(d[:,:2]))[:,None]
            knee,foot=solve_limb(A,goal,poles[s],rig.lengths[th],rig.lengths[ca],
                        np.deg2rad(options.max_bend),np.deg2rad(options.min_bend))
            goal=foot.copy()
        loc[ca]=knee;loc[ft]=foot
        ori[ft]=R;ori[ba]=R@rot(1,bend[s])
    if payload is None and options.settle and rig.toe_flex and options.toe_roll:
        _settle_low_pose(rig,loc,ori,fps,feet,support,floor,patches,poles,options,root)
    return support,sorted(events,key=lambda x:x['frame']),root

def solve(rig,track,*,floor=plane,options=None,contacts=None,grip=None,channels=None,handles=None,focus=None,wind=(0.,0.,0.),payload=None,attention=None):
    if len(track)<1:raise ValueError('empty track')
    loc,ori,scale=markers(rig,track)
    options=options or Options()
    masks,events,correction=ground_fit(rig,track,loc,ori,floor,options,contacts,payload)
    bind_legs(rig,loc,ori)
    modes={'scale':float(scale),'mode':'contacts','root_correction_max_m':float(np.max(length(correction)))}
    if payload is not None:modes['load_kg']=float(payload.mass)
    if handles:
        from .handles import apply,orient_hands,annotate
        handles=list(handles);grip=dict(grip or {})
        overrides=apply(rig,track,loc,ori,handles,grip)
        modes['handles']=[x.side for x in handles]
    bind_arms(rig,loc,ori,grip)
    if handles:orient_hands(rig,loc,ori,overrides)
    elif options.avoidance and rig.envelope:
        from .clearance import fit
        modes['clearance']=fit(rig,loc,ori,track.fps,gain=options.avoidance)
    if attention is not None:
        from .attention import Look
        target=attention if isinstance(attention,Look)else Look(**attention)
        focus=target.apply(loc,ori,track.fps)
    take=pack(rig,track,loc,ori,channels,masks,events,modes,focus,wind)
    if handles:annotate(take,rig,handles)
    return take


def support_area(take,rig,*,floor=plane,masks=None,tolerance=.005,directions=32):
    """Convex footprint under an estimated body centre. Negative margin is normal in motion.

    Each shape is stored as world XYZ points in winding order. Projected margin uses
    sampled half-planes so very narrow support can have small discretisation error.
    """
    if floor is plane and take.terrain is not None:
        from .ground import Terrain
        floor=Terrain(take.terrain).timeline(take.fps)
    if not 8<=directions<=256 or tolerance<=0:raise ValueError('invalid support envelope')
    masks=take.contacts if masks is None else masks
    positions=[];kept=[]
    for s in SIDES:
        p=sole_points(take,rig,s)
        h=sample_floor(floor,p[:,:,0],p[:,:,1])
        keep=(p[:,:,2]-h<=tolerance)&(p[:,:,2]-h>=-tolerance)
        if s in masks:keep&=np.asarray(masks[s])[:,None]
        p[:,:,2]=h+.002
        positions.append(p);kept.append(keep)
    positions=np.concatenate(positions,axis=1)
    kept=np.concatenate(kept,axis=1)
    com=mass_center(take,rig)
    theta=np.arange(directions)*(2.*np.pi/directions)
    axes=np.stack([np.cos(theta),np.sin(theta)])
    limits=np.full(len(take),np.nan)
    shapes=[]
    for i in range(len(take)):
        p=positions[i,kept[i]]
        if len(p):
            projection=(p[:,:2]-com[i,:2])@axes
            limits[i]=projection.max(axis=0).min()
            edge=np.argmax(projection,axis=0)
            ids=edge[np.r_[True,np.diff(edge)!=0]]
            if len(ids)>1 and ids[-1]==ids[0]:ids=ids[:-1]
            p=p[ids]
        shapes.append(p)
    return shapes,limits

