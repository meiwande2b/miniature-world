"""Synchronized grips between two rigs and a single, rigid piece of scenery. Z up, metres."""
from __future__ import annotations
from dataclasses import dataclass
import numpy as np
from .math3 import *
from .movement import Payload,retime
from .contact import solve,inspect,Options
from .retarget import read,lengths,raw,SIDES
from .handles import Handle,palm_rotation
from .grasp import Rail,axis_offset
from .detail import expression

def fit_rigid(sockets,observations,weights=None):
    """Least-squares proper transform of a rigid object, batched by sample.

    sockets [anchors,3] is the object-space geometry. Observations [time,anchors,3]
    may include one or several actors. Weights can suppress a lost marker.
    """
    q=np.asarray(sockets,float);p=np.asarray(observations,float)
    if q.ndim!=2 or q.shape[1]!=3 or p.ndim!=3 or p.shape[1:]!=q.shape or len(q)<3:
        raise ValueError('expected at least three corresponding sockets and observations')
    w=np.broadcast_to(np.asarray(1. if weights is None else weights,float),p.shape[:2])
    if np.any(w<0.) or not np.isfinite(p).all()or not np.isfinite(q).all()or not np.isfinite(w).all()or ((w>0.).sum(1)<3).any():
        raise ValueError('invalid marker observations or weights')
    w=w/w.sum(1)[:,None];w=w[:,:,None]
    a=(w*q).sum(1);b=(w*p).sum(1)
    cov=np.einsum('nki,nkj->nij',(p-b[:,None])*w,q-a[:,None])
    U,d,V=np.linalg.svd(cov)
    if (d[:,1]<1.e-9).any():raise ValueError('marker triangle has collapsed')
    U[:,:,-1]*=np.sign(np.linalg.det(U@V))[:,None]
    R=U@V;origin=b-mul(R,a)
    error=length(np.einsum('nij,kj->nki',R,q)+origin[:,None]-p)
    return origin,R,error

@dataclass
class Ensemble:
    takes:list
    raw:list
    position:np.ndarray
    rotation:np.ndarray
    size:tuple
    rails:dict
    stats:dict
    def grip_shape(self):return self.rails
    def events(self):
        events=[dict(e,actor=i)for i,t in enumerate(self.takes)for e in t.events]
        return sorted(events,key=lambda e:e['second'])
    def save(self,folder):
        from pathlib import Path
        from .cache import atomic,canonical
        import io
        folder=Path(folder);folder.mkdir(parents=True,exist_ok=True)
        for i,tk in enumerate(self.takes):tk.save(folder/f'actor-{i}.npz')
        buf=io.BytesIO()
        np.savez_compressed(buf,position=self.position,rotation=continuous(quaternion(self.rotation)),size=self.size,
                            rail=np.array(canonical(self.rails).decode('utf8')))
        atomic(folder/'prop.npz',buf.getvalue())
        atomic(folder/'measurements.json',canonical(self.stats))
        atomic(folder/'events.json',canonical(self.events()))

def team_lift(rigs,tracks,*,pickup,land,start,stop,size=(1.238,.308,.371),mass=32.,floor=0.,
              stand_off=.247,grip_inset=.161,grasp_height=.627,rail=Rail(offset=.036),name='shared'):
    """Two opposed performers lower, lift, hold and replace a rigid case.

    Tracks are local, timed in seconds, facing +X, centred around the starting pelvis.
    Only horizontal grip forces are used to estimate anticipatory shifts. Four actual
    hand targets follow one orientation and translation. Unreachable targets are reported.
    """
    if len(rigs)!=2 or len(tracks)!=2:raise ValueError('two actors required')
    fps=tracks[0].fps;n=len(tracks[0]);t=np.arange(n)/fps
    if len(tracks[1])!=n or tracks[1].fps!=fps:raise ValueError('match motion clocks before solving')
    if not (0<=pickup<=start<stop<=land<t[-1])or min(size)<=0 or mass<0:raise ValueError('invalid staging')
    positions=[];rests=[];observed=[];flips=[];axes=[];sockets=[]
    for i,(rig,tr)in enumerate(zip(rigs,tracks)):
        angle=i*np.pi;face=rot(2,angle)
        scale=rig.leg/lengths(tr.points)
        base=face@np.array([-.5*size[0]-stand_off,0.,0.])
        staged=tr.shift(angle,base/scale)
        positions.append(staged);flips.append(face)
        tk=solve(rig,staged,options=Options(avoidance=0.));rests.append(tk)
        for s in SIDES:
            point=rail.centre(size,s,grasp_height)
            point[0]=-.5*size[0]+grip_inset
            point=face@point
            sockets.append(point);axes.append(face@rail.axis())
            R=palm_rotation(rig,s,*rail.directions(face,s))
            centre=tk.point('hand_'+s)+R@axis_offset(rig,s,rail.radius)
            observed.append(centre)
    observed=np.stack(observed,axis=1);sockets=np.array(sockets)
    pos0,R0,err=fit_rigid(sockets,observed)
    # Preserve the natural stagger and small roll of the two lifts. Limit added
    # tilt near the supports and blend to a level surface at either end.
    t0=float(start);t1=float(stop);h=size[2]*.5+floor
    free=step(t0,t0+.416,t)*step(t1,t1-.51,t)
    yaw=np.clip(np.arctan2(R0[:,1,0],R0[:,0,0]),-.046,.046)
    pitch=np.clip(.512*np.arcsin(np.clip(-R0[:,2,0],-1.,1.)),-.074,.074)
    roll=np.clip(np.arctan2(R0[:,2,1],R0[:,2,2]),-.043,.043)
    tilt=moving_mean(np.column_stack([yaw,pitch,roll]),max(1,round(fps*.178)))*free[:,None]
    R=rot(2,tilt[:,0])@rot(1,tilt[:,1])@rot(0,tilt[:,2])
    preferred=moving_mean(pos0,max(1,round(.076*fps)))
    p=np.clip(preferred,[-.038,-.024,h],[.038,.024,2.1])
    p[:,2]-=.006
    low=(np.abs(R[:,2,:])@np.asarray(size))*.5+floor
    p[:,2]=np.maximum(p[:,2],low)
    p=lerp(np.array([0.,0.,h]),p,free)
    p[:,2]=np.maximum(p[:,2],low)
    # Compute a shared feasible vertical interval from the four reach spheres.
    lo=low.copy();hi=np.full(n,np.inf)
    for i,(rig,take,face)in enumerate(zip(rigs,rests,flips)):
        for j,s in enumerate(SIDES):
            B=palm_rotation(rig,s,*rail.directions(R@face,s))
            d=p+mul(R,sockets[2*i+j])-mul(B,axis_offset(rig,s,rail.radius))-take.point('upperarm_'+s)
            radius=rig.lengths['upperarm_'+s]+rig.lengths['lowerarm_'+s]-.007
            vertical=np.sqrt(np.maximum(.0,radius*radius-dot(d[:,:2],d[:,:2])))
            lo=np.maximum(lo,p[:,2]-d[:,2]-vertical);hi=np.minimum(hi,p[:,2]-d[:,2]+vertical)
    p[:,2]=np.maximum(p[:,2],h+free*(lo-h))
    p[:,2]=np.maximum(low,np.minimum(p[:,2],hi))
    p[:,2]=np.maximum(low,moving_mean(p[:,2],max(1,round(.084*fps))))
    p=lerp(np.array([0.,0.,h]),p,step(start-.01,start+.151,t)*step(stop+.01,stop-.151,t))
    p[:,2]=np.maximum(low,p[:,2])
    results=[];error={};masks=[]
    for i,(rig,tr,face)in enumerate(zip(rigs,positions,flips)):
        u=t+.076*(.5-i)
        w=step(pickup-.346,pickup,u)*(1.-step(land,land+.349,u))
        align=step(pickup-1.11,pickup-.706,u)*(1.-step(land+.72,land+1.14,u))
        B=R@face
        handles=[]
        for j,(s,sign)in enumerate(zip(SIDES,(1.,-1.))):
            palm=palm_rotation(rig,s,*rail.directions(B,s))
            target=p+mul(R,sockets[2*i+j])
            pole=unit(.731*sign*B[:,:,1]-.75*B[:,:,0]-.48*Z)
            handles.append(Handle(s,target,w,palm,axis_offset(rig,s,rail.radius),pole=pole,
                    name=name,bar_radius=rail.radius,approach=align,curl=.032))
        grip_center=.5*(handles[0].position+handles[1].position)
        facekeys=expression(n,fps,seed=i+95,keys={'squint':.143,'focus':.426,'jaw':.059,
              'strain':[(0.,.01),(start-.2,.091),(start+.264,.593),((start+stop)*.5,.199),(stop-.146,.349),(land+.314,.032)]})
        # Check in with the partner once the load has cleared both knees.
        middle=(start+stop)*.5
        look=step(middle-.648,middle-.261,u)*(1.-step(middle+.166,middle+.524,u))
        aim=lerp(grip_center,rests[1-i].point('head'),look)
        nod=5.89*np.exp(-((t-middle+.097-.172*i)/.124)**2)
        result=solve(rig,tr,handles=handles,payload=Payload(grip_center,mass*.5,
                  step(start-.12,start+.184,t)*(1.-step(stop-.26,stop+.01,t))),attention=dict(target=aim,weight=.377+.47*look,nod=nod,pitch=23.),channels=facekeys)
        results.append(result);masks.append(w>=.999)
        for handle in handles:
            gap=handle.error(result,rig)[w>=.999]
            error[str(i)+handle.side]=float(np.max(gap)*1000)
    both=masks[0]&masks[1]
    airborne=(p[:,2]>low+.0003)
    report=dict(grip_error_mm=error,frames=n,shared_support=int(both.sum()),unsupported=int(np.sum(airborne&~both)),
                rig_poses=[inspect(v,r)for v,r in zip(results,rigs)],kg=mass,max_height=float(p[:,2].max()),
                input_socket_residual_mm=float(1000*np.mean(err[both])),min_bottom_mm=1000*float(np.min(p[:,2]-low)))
    rails=dict(centres=sockets.tolist(),axes=np.asarray(axes).tolist(),axis=axes[0].tolist(),radius=rail.radius,half=rail.half_span)
    return Ensemble(results,[raw(r,j)for r,j in zip(rigs,positions)],p,R,size,rails,report)

def paired(first,second,fps=30,mass=32.):
    # Different sources share semantic moments, not corresponding source frame numbers.
    a=read('Male1_A5');b=read('Female1_A05')
    times=[0.,.52,1.28,1.77,1.96,2.17,2.546,2.963,3.26,3.88,4.41,4.87,5.21,5.54,5.84,6.17,6.52,7.12,7.4]
    take_a=[15,28,49,59,62,65,73,83,95,127,94,81,72,65,60,51,42,22,12]
    take_b=[34,47,61,73,87,97,107,116,131,163,126,114,106,97,86,70,59,46,37]
    def clock(tr,frame):
        return retime(tr,[(t,f/30)for t,f in zip(times,frame)],fps=fps)
    return team_lift([first,second],[clock(a,take_a),clock(b,take_b)],
                     pickup=1.88,start=2.008,stop=5.637,land=5.831,mass=mass)

