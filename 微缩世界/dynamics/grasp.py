"""A cylindrical handle and opposed digits in the palm frame, metres.

This is a kinematic grasp. The rail is aligned to the palm's transverse axis. A small
round pad on each phalanx is kept tangent to the cylinder. A missing digit is skipped.
"""
from __future__ import annotations
from dataclasses import dataclass
import numpy as np
from .math3 import *

@dataclass(frozen=True)
class Rail:
    radius:float=.014
    angle:float=.566             # from vertical towards the front of the object
    offset:float=-.004            # from side face to centre line, recessed if negative
    along:float=.016              # forward from payload centre
    half_span:float=.081
    def __post_init__(self):
        if not .005<=self.radius<=.061 or self.half_span<=0:raise ValueError('invalid handle profile')
        if not np.all(np.isfinite([self.radius,self.angle,self.offset,self.along,self.half_span])):raise ValueError('non-finite handle')
    def centre(self,size,side,grasp_height):
        sign=1 if side=='l' else -1
        return np.array([self.along,sign*(size[1]*.5+self.offset),size[2]*(grasp_height-.5)])
    def axis(self):return np.array([np.sin(self.angle),0.,np.cos(self.angle)])
    def directions(self,orientation,side):
        down=np.array([np.cos(self.angle),0.,-np.sin(self.angle)])
        inward=-Y if side=='l' else Y
        return mul(orientation,down),mul(orientation,inward)

def axis_offset(rig,side,radius):
    from .handles import palm
    B=palm(rig,side)
    wrist=rig.head['hand_'+side]
    origin=rig.head.get('middle_01_'+side,rig.tail['hand_'+side])
    span=length(origin-wrist)
    return B@np.array([span*.987,0.,radius+span*.251])

def tangent(p,r,sign):
    """Vector tangent to an inflated circular cross-section viewed along the rail."""
    n=unit(p,(0.,-1.))
    along=sign*np.array([-n[1],n[0]])
    cos=float(np.clip(r/max(1.e-8,length(p)),0,1))
    return along*cos-n*np.sqrt(max(0,1.-cos*cos))

def profile(rig,side,radius):
    from .handles import palm
    B=palm(rig,side)
    wrist=rig.head['hand_'+side]
    centre=axis_offset(rig,side,radius)
    directions={}
    sign=1 if side=='l'else -1
    scale=rig.height/1.81
    for digit,pad in [('thumb',.0133),('index',.0114),('middle',.0119),('ring',.0114),('pinky',.0105)]:
        thumb=digit=='thumb'
        for i in range(3):
            name=f'{digit}_0{i+1}_{side}'
            if name not in rig.head:break
            if i==0:p=B.T@(rig.head[name]-wrist-centre)
            r=radius+pad*(1.29-.069*i)*scale
            v=tangent(p[[0,2]],r,-1 if thumb else 1)
            if thumb:
                # The thenar segment opens before the distal joints wrap around the near side.
                y=sign*[.545,-.152,-.462][i]
                if i==0:v=unit(np.array([.42,1.]))
            else:
                # Limit divergence between fingers on a shared grip.
                y=sign*{'index':.025,'middle':-.013,'ring':-.062,'pinky':-.102}[digit]
            direction=np.array([v[0]*np.sqrt(1-y*y),y,v[1]*np.sqrt(1-y*y)])
            directions[name]=B@direction
            p=p+direction*rig.lengths[name]
    return directions

def curl_around(rig,loc,ori,side,radius,w):
    """Propagate parent rotations, then fold each phalanx about the appropriate side of a grip."""
    desired=profile(rig,side,radius)
    hand='hand_'+side
    target=ori[hand]
    # Close after the palm has largely aligned. Open in the reverse order on release.
    for digit in ('thumb','index','middle','ring','pinky'):
        carried=np.broadcast_to(np.eye(3),target.shape)
        for i in range(3):
            k=f'{digit}_0{i+1}_{side}'
            if k not in desired:break
            parent=rig.parents[k]
            loc[k]=loc[parent]+mul(ori[parent],rig.head[k]-rig.head[parent])
            prior=carried@ori[k]
            v=mul(prior,rig.tail[k]-rig.head[k])
            delta=swing(v,mul(target,desired[k]))
            # Oppose the thumb first, before the four fingertips approach the far side.
            factor=step(.12+i*.052,.43+i*.048,w) if digit=='thumb' else step(.43+i*.08,.961+i*.019,w)
            change=blend(np.eye(3),delta,factor)
            ori[k]=change@prior
            carried=change@carried

