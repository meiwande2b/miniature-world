"""A timed gaze target drives separate eye and cervical motion. No view-facing billboards."""
from dataclasses import dataclass
import numpy as np
from .math3 import *
from .detail import filtered

@dataclass
class Look:
    target:object
    weight:object=.646
    yaw:float=52.
    pitch:float=36.
    neck_share:float=.38
    lag_hz:float=3.68
    nod:object=0.               # additional pitch in degrees
    def apply(self,loc,ori,fps):
        p=loc['head'];H=ori['head'];n=len(p)
        aim=np.broadcast_to(np.asarray(self.target,float),(n,3))
        w=np.broadcast_to(np.asarray(self.weight,float),(n,))
        nod=np.broadcast_to(np.asarray(self.nod,float),(n,))
        if not 0<=self.neck_share<=1. or not 0<self.lag_hz or not 0<=self.yaw<=90 or not 0<=self.pitch<=70:
            raise ValueError('invalid cervical aim limits')
        if not np.isfinite(aim).all()or not np.isfinite(nod).all()or not np.all((w>=0.)&(w<=1.)):
            raise ValueError('invalid eye target or weight')
        subject=aim-p
        d=mul(transpose(H),unit(subject,H[:,:,0]))
        # Do not force a head flip when a prop leaves the field of view.
        gain=w*step(-.69,.23,d[:,0])*step(.049,.183,length(subject))
        pan=np.arctan2(d[:,1],np.maximum(.001,d[:,0]))
        tilt=np.arctan2(-d[:,2],length(d[:,:2]))
        local=np.column_stack([gain*pan,gain*tilt+np.deg2rad(nod)])
        limit=np.deg2rad([self.yaw,self.pitch])
        local=filtered(np.clip(local,-limit,limit),fps,self.lag_hz,.838)
        a,b=np.clip(local,-limit,limit).T
        # Rotate the cervical chain about the neck joint, then use the remaining
        # angle in skull space. The eyes track only the residual after finish().
        Q=H@rot(2,a*self.neck_share)@rot(1,b*self.neck_share)@transpose(H)
        loc['head']=loc['neck_01']+mul(Q,p-loc['neck_01'])
        ori['neck_01']=Q@ori['neck_01']
        ori['head']=H@rot(2,a)@rot(1,b)
        return aim

