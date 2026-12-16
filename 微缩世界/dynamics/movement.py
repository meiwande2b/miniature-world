"""Continuous motion editing. Character-space clips are joined before constraints are solved."""
from __future__ import annotations
from dataclasses import dataclass
import copy
import numpy as np
from .math3 import *
from .retarget import Track,Take,read,relative_trunk,heading,mean_lr,SIDES,lengths
from .contact import mass_center,velocity,plane,gap,sole_points

def features(track):
    """Heading-independent pose and velocity features with a separate foot-phase term."""
    p=track.points
    hip,_,H,_=relative_trunk(p)
    yaw=rot(2,-heading(H[:,:,0]))
    scale=max(.01,lengths(p))
    features=[]
    for s in SIDES:
        for k,w in [('foot',1.36),('calf',.73),('hand',.74),('lowerarm',.49)]:
            x=p[k+'_'+s]
            features.extend([mul(yaw,x-hip)*(w/scale),mul(yaw,velocity(x-hip,track.fps))*(.087*w/scale)])
        # Normalise by leg length, preserve contact phase across bodies.
        h=p['foot_'+s]
        speed=length(velocity(h,track.fps))
        phase=1.-step(.26*scale,1.4*scale,speed)
        features.append(phase[:,None]*.312)
    features.append(mul(yaw,velocity(hip,track.fps))*(.109/scale))
    features.append(mul(yaw,p['head']-hip)*(.7/scale))
    return np.concatenate(features,axis=1)

def splice(a,b,*,overlap=.21,search=.287,align='heading'):
    """Search in the outgoing tail and incoming head. Return a track plus the measured splice cost."""
    if a.fps!=b.fps:raise ValueError('input rates must match')
    n=round(overlap*a.fps);span=round(search*a.fps)
    if n<2 or n>min(len(a),len(b))or span<0:raise ValueError('invalid transition duration')
    f,g=features(a),features(b)
    ia=np.arange(min(span+1,len(a)-n+1));ib=np.arange(min(span+1,len(b)-n+1))
    score=np.zeros((len(ia),len(ib)))
    for k in range(n):
        u=f[len(a)-n-ia+k]
        v=g[ib+k]
        score+=np.sum((u[:,None,:]-v[None,:,:])**2,axis=2)/n
    cost=score+.063*((ia[:,None]+ib[None,:])/max(1,span))**2
    i,j=map(int,np.unravel_index(np.argmin(cost),cost.shape))
    result=a.trim(0,len(a)-i).append(b.trim(j,len(b)),overlap,align)
    event=dict(frame=len(a)-i-n,overlap=n,trim_out=i,trim_in=j,score=float(score[i,j]),initial=float(score[0,0]))
    result.info['transitions']=[*a.info.get('transitions',()),event]
    return result

def sequence(clips,*,fps=30,overlap=.21,search=.287):
    """Each clip is a Track, a name, or a dict with source and read() options."""
    out=None
    for value in clips:
        settings={'overlap':overlap,'search':search}
        if isinstance(value,Track):t=value
        elif isinstance(value,dict):
            args=dict(value)
            for k in tuple(settings):
                if k in args:settings[k]=args.pop(k)
            t=read(**args,fps=fps)
        else:t=read(value,fps=fps)
        out=t if out is None else splice(out,t,**settings)
    if out is None:raise ValueError('empty sequence')
    return out

def warp(track,points):
    """Bend the horizontal route using an arc-length sampled path. Preserve cadence and limb lengths."""
    path=np.asarray(points,float)
    if path.ndim!=2 or path.shape[1]!=2 or len(path)<2 or not np.isfinite(path).all():raise ValueError('expected 2D path nodes')
    u=np.r_[0.,np.cumsum(length(np.diff(path,axis=0)))]
    if np.any(np.diff(u)<1.e-5):raise ValueError('repeated path node')
    origin=mean_lr(track.points,'thigh')
    root=moving_mean(origin[:,:2],max(1,round(track.fps*.126)))
    delta=np.diff(root,axis=0)
    along=unit(np.r_[root[-1]-root[0],0.])[:2]
    if length(along)<.1:raise ValueError('use a forward moving source')
    progress=dot(root-root[0],along)
    if progress[-1]<.15:raise ValueError('no forward travel')
    ratio=u[-1]/progress[-1]
    if not .63<ratio<1.49:raise ValueError('route length differs by too much, match duration or repeat a clip')
    # Cubic Hermite. Tangents are path derivatives per metre.
    m=np.gradient(path,u,axis=0)
    x=np.clip(progress*ratio,0,u[-1])
    i=np.clip(np.searchsorted(u,x)-1,0,len(u)-2)
    width=u[i+1]-u[i];f=(x-u[i])/width
    p=lerp(path[i],path[i+1],smooth(f))+m[i]*(width*f*(1-f)**2)[:,None]-m[i+1]*(width*f*f*(1-f))[:,None]
    tangent=(path[i+1]-path[i])*(6*f*(1-f)/width)[:,None]+m[i]*((1-f)*(1-3*f))[:,None]+m[i+1]*(f*(3*f-2))[:,None]
    yaw=rot(2,np.unwrap(heading(tangent))-heading(along))
    raw_root=origin[0,:2]+progress[:,None]*along
    delta=np.c_[p,np.zeros(len(p))]-mul(yaw,np.c_[raw_root,np.zeros(len(p))])
    return Track({k:mul(yaw,v)+delta for k,v in track.points.items()},track.fps,track.name,dict(track.info,route=path.tolist()))

def place(take,position=(0,0,0),angle=0.):
    """Move one take from a local ground frame onto a translating, yawing platform."""
    n=len(take)
    p=np.broadcast_to(np.asarray(position,float),(n,3))
    R=rot(2,np.broadcast_to(np.asarray(angle,float),(n,)))
    matrix=R[:,None,:,:]@take.transforms
    matrix[:,:,:,3]+=p[:,None,:]
    events=copy.deepcopy(take.events)
    for e in events:
        i=e['frame']
        if 'position'in e:e['position']=(p[i]+R[i]@e['position']).tolist()
        for key in ('normal','velocity'):
            if key in e:e[key]=(R[i]@e[key]).tolist()
    # Moving the actor to another set leaves the original surface behind. A pure
    # translation of an entire patch is available through Terrain.translated().
    return Take(take.name,take.fps,matrix,take.names,take.channels.copy(),take.contacts.copy(),events,
                dict(take.info,placed=True))

def flight(take,rig,*,gravity=9.81,floor=plane,cap=.164):
    """Optional parabolic COM correction in completely unsupported motion. Apply before world placement."""
    if gravity<=0 or cap<=0:raise ValueError('positive acceleration and correction budget required')
    if 'handles'in take.info:raise ValueError('fit carried objects to the airborne take after flight correction')
    if floor is plane and take.terrain is not None:
        from .ground import Terrain
        floor=Terrain(take.terrain).timeline(take.fps)
    centre=mass_center(take,rig)
    offset=np.zeros_like(centre)
    stats=[]
    mask=~(take.contacts['l']|take.contacts['r'])
    for a,b in runs(mask):
        if a==0 or b==len(take)or (b-a)/take.fps<.09:continue
        duration=(b-a+1)/take.fps
        u=np.arange(1,b-a+1)/(b-a+1)
        arc=lerp(centre[a-1],centre[b],u)+Z*(gravity*.5*duration**2*u*(1-u))[:,None]
        move=arc-centre[a:b]
        if length(move).max()>cap:
            stats.append({'range':[a,b],'skipped':'out of calibration range'});continue
        for s in SIDES:
            points=sole_points(take,rig,s)[a:b]+move[:,None,:]
            move[:,2]+=np.maximum(0.,.001-gap(points,floor,np.arange(a,b)))
        offset[a:b]=move
        stats.append({'range':[a,b],'peak_m':float(length(move).max()),'seconds':duration})
    mat=take.transforms.copy()
    mat[:,:,:,3]+=offset[:,None,:]
    mat[:,rig.index['Root'],2,3]=0.
    return Take(take.name,take.fps,mat,take.names,take.channels.copy(),take.contacts.copy(),copy.deepcopy(take.events),
                dict(take.info,flight=stats),take.terrain)

@dataclass
class Payload:
    position:object
    mass:float
    weight:object=1.
    actor_mass:float=72.
    def correction(self,loc,ori,rig,feet,support,fps):
        """Anticipatory counterbalance in the horizontal plane while feet are supporting."""
        if self.actor_mass<=0 or self.mass<0:raise ValueError('invalid payload mass')
        hip=loc['pelvis']
        centre=hip+.11*rig.height*ori['spine_03'][:,:,2]
        influence=np.broadcast_to(np.asarray(self.weight,float),(len(hip),))
        if not np.all((influence>=0)&(influence<=1)):raise ValueError('invalid payload weight')
        fraction=self.mass*influence/(self.actor_mass+self.mass*influence)
        shift=(centre-np.asarray(self.position,float))*fraction[:,None]
        shift[:,2]=0.
        # Anticipate the grip a fraction of a second. Limit travel to the current supporting stance.
        shift=moving_mean(shift,round(.123*fps))
        led=np.minimum(np.arange(len(hip))+int(.05*fps),len(hip)-1)
        shift=lerp(shift,shift[led],.612)
        shift*=np.minimum(1.,.092*rig.leg/np.maximum(length(shift),1.e-6))[:,None]
        shift*=moving_mean((support['l']|support['r']).astype(float),max(1,round(.1*fps)))[:,None]
        return shift


def time_curve(keys,times):
    """Local monotone cubic timing. Accept holds and reversals, with zero slope at reversals."""
    p=np.asarray(keys,float)
    if p.ndim!=2 or p.shape[1]!=2 or len(p)<2 or not np.isfinite(p).all()or (np.diff(p[:,0])<=0.).any():
        raise ValueError('expected increasing time and source-time pairs')
    t,y=p.T;h=np.diff(t);d=np.diff(y)/h
    m=np.zeros_like(t)
    m[0]=d[0];m[-1]=d[-1]
    for j in range(1,len(t)-1):
        if d[j-1]*d[j]<=0.:continue
        u=2*h[j]+h[j-1];v=2*h[j-1]+h[j]
        m[j]=(u+v)/(u/d[j-1]+v/d[j])
    sec=np.clip(np.asarray(times,float),t[0],t[-1])
    i=np.clip(np.searchsorted(t,sec)-1,0,len(t)-2)
    a=(sec-t[i])/h[i]
    return y[i]+(y[i+1]-y[i])*smooth(a)+h[i]*(a*(1.-a)**2*m[i]-a*a*(1.-a)*m[i+1])

def retime(track,keys,*,fps=None,frames=None):
    """Markers in, markers out. Each key pairs output seconds with source seconds."""
    rate=track.fps if fps is None else float(fps)
    count=1+int(round(float(keys[-1][0])*rate)) if frames is None else int(frames)
    if rate<=0 or count<1:raise ValueError('invalid retiming rate or length')
    x=time_curve(keys,np.arange(count)/rate)*track.fps
    if np.min(x)<-.0001 or np.max(x)>len(track)-1+.0001:raise ValueError('retimed keys outside the clip')
    x=np.clip(x,0,len(track)-1)
    i=np.floor(x).astype(int);j=np.minimum(i+1,len(track)-1)
    # Cubic interpolation of source markers, not of already-solved contacts. Leg and
    # arm lengths are restored in retarget.markers once the clocks agree.
    output={}
    for k,value in track.points.items():
        v=np.asarray(value)
        a=(x-i)[:,None]
        v0=v[np.maximum(i-1,0)];v1=v[i];v2=v[j];v3=v[np.minimum(j+1,len(track)-1)]
        output[k]=v1+(.5*a)*((v2-v0)+a*((2*v0-5*v1+4*v2-v3)+a*(-v0+3*v1-3*v2+v3)))
    return Track(output,rate,track.name,dict(track.info,time_curve=np.asarray(keys).tolist()))

