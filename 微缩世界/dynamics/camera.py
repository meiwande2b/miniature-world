"""Framing and rate-limited camera paths. Outputs match the Blender sensor convention."""
from __future__ import annotations
from dataclasses import dataclass
import numpy as np
from .math3 import *

def body_bounds(take,rig):
    """World-space composition points, including feet and the crown of the head."""
    from .contact import sole_points
    allpts=[]
    for k in ('pelvis','neck_01','head','hand_l','hand_r','lowerarm_l','lowerarm_r','calf_l','calf_r'):
        allpts.append(take.point(k))
    crown=take.point('head')+take.rotation('head')[:,:,2]*(rig.height-rig.head['head'][2]+.056)
    allpts.append(crown)
    for side in ('l','r'):
        offsets=rig.soles[side]
        patch=sole_points(take,rig,side)
        for i in np.unique([0,len(offsets)-1,np.argmin(offsets[:,2])]):
            allpts.append(patch[:,i])
        finger='middle_03_'+side
        if finger in take.index:allpts.append(take.project(rig,finger,rig.tail[finger]))
    return np.stack(allpts,axis=1)

def limit_motion(values,fps,max_speed):
    if not max_speed:return values.copy()
    if max_speed<0:raise ValueError('speed must be positive')
    out=values.copy()
    cap=max_speed/fps
    for i in range(1,len(out)):
        d=out[i]-out[i-1]
        out[i]=out[i-1]+d*min(1.,cap/max(.000001,length(d)))
    return out
def soften(points,fps,smooth=.267,lead=.09,max_speed=None):
    p=np.asarray(points,dtype=float)
    n=len(p)
    ids=np.clip(np.arange(n)+int(round(fps*lead)),0,n-1)
    values=moving_mean(moving_mean(p[ids],round(fps*smooth)),round(fps*smooth*.531))
    limited=limit_motion(values,fps,max_speed)
    return moving_mean(limited,int(fps*.075))
def aim_frame(forward):
    f=unit(forward)
    right=unit(cross(f,Z),Y)
    return np.stack((right,cross(right,f),-f),axis=-1)

@dataclass
class Path:
    eye:np.ndarray
    aim:np.ndarray
    focus:np.ndarray
    mm:np.ndarray
    fps:float
    aspect:float=16/9
    def __post_init__(self):
        n=len(self.eye)
        if not n or self.fps<=0 or self.aspect<=0:raise ValueError('invalid camera dimensions')
        for k in ('eye','aim','focus','mm'):
            arr=np.broadcast_to(np.asarray(getattr(self,k),float),(n,)if k=='mm'else (n,3))
            if not np.isfinite(arr).all():raise ValueError('invalid camera '+k)
            setattr(self,k,arr)
        if np.any(self.mm<=0)or np.min(length(self.aim-self.eye))<.03:raise ValueError('invalid camera aim or lens')
        self.axes=aim_frame(self.aim-self.eye)
    def projection(self,points):
        relative=np.asarray(points)-self.eye[:,None]
        camera=relative@self.axes
        depth=-camera[...,2:3]
        screen=camera[...,:2]*self.mm[:,None,None]/np.maximum(.001,depth)/36.*[1.,self.aspect]
        return screen+[.5,.5],depth[...,0]
    def inspect(self,points,margin=.034):
        screen,depth=self.projection(points)
        ok=np.all((screen>=margin)&(screen<=1-margin),axis=2)&(depth>0)
        box=screen.max(1)-screen.min(1)
        speed=length(np.diff(self.eye,axis=0))*self.fps
        q=continuous(quaternion(self.axes))
        spin=2*np.arccos(np.clip(dot(q[1:],q[:-1]),-1,1))*self.fps
        return dict(frames=len(self.eye),clipped_frames=int((~ok.all(1)).sum()),max_travel_m_s=float(max(speed,default=0.)),
            max_angular_speed=float(np.rad2deg(max(spin,default=0.))),min_subject_height=float(box[:,1].min()),
            screen_min=screen.min((0,1)).tolist(),screen_max=screen.max((0,1)).tolist())
    def install(self,scene,*,name='稳定跟拍',fstop=4.5,scale=1.,start=1):
        from optics import lens
        from kit import keys_for
        cam=lens(scene,self.eye[0].tolist(),self.aim[0].tolist(),self.focus[0].tolist(),float(self.mm[0]),scale,fstop,name=name)
        cam.rotation_mode='QUATERNION'
        ts=range(start,start+len(self.eye))
        keys_for(cam,list(zip(ts,self.eye)),'location','稳定轨迹')
        keys_for(cam,list(zip(ts,continuous(quaternion(self.axes)))),'rotation_quaternion','稳定轨迹')
        keys_for(cam.data.dof.focus_object,list(zip(ts,self.focus)),'location','对焦')
        if np.ptp(self.mm)>1.e-6:keys_for(cam.data,list(zip(ts,self.mm[:,None])),'lens','焦距')
        return cam

def follow(points,fps=30,*,direction=(.47,-1.,.244),mm=65.,aspect=16/9,margin=.095,
           smooth=.284,lead=.106,max_speed=5.,lock_height=.716,fixed=False,focus=None):
    """Fixed focal length, constant viewing direction. Fit the entire shot without a zoom pump."""
    p=np.asarray(points,float)
    if p.ndim!=3 or p.shape[-1]!=3 or not len(p) or not np.isfinite(p).all():raise ValueError('points must be [frames,subjects,3]')
    if not .001<=margin<.49 or not 0<=lock_height<=1:raise ValueError('invalid framing margin')
    if length(np.asarray(direction)[:2])<.001:raise ValueError('choose a non-vertical view direction')
    mid=.5*(p.min(1)+p.max(1))
    mid[:,2]+=lock_height*(np.median(mid[:,2])-mid[:,2])
    if fixed:target=np.broadcast_to(.5*(p.min((0,1))+p.max((0,1))),mid.shape).copy()
    else:target=soften(mid,fps,smooth,lead,max_speed)
    frame=aim_frame(-unit(direction))
    cam=(p-target[:,None])@frame
    extent=np.abs(cam[...,:2])*np.array([1.,aspect])*mm/(36.*(.5-margin))
    distance=max(.1,float((extent.max(-1)+cam[...,2]).max()))
    eye=target+distance*unit(direction)
    focus=target if focus is None else soften(focus,fps,.167,0.)
    return Path(eye,target,focus,mm,fps,aspect)


def from_samples(data,*,fps=None,count=None):
    """Import sampled WebGL2 camera poses. The first sample is t=0 on both timelines."""
    if data.get('version')!=1:raise ValueError('unknown sampled camera format')
    values=np.asarray(data['frames'],float)
    hz=float(data['fps'])
    if values.ndim!=2 or values.shape[1]!=7 or not len(values)or not np.isfinite(values).all():
        raise ValueError('camera samples require eye XYZ, aim XYZ and focal length')
    if not np.isfinite(hz)or hz<=0:raise ValueError('invalid camera sample rate')
    rate=float(fps or hz)
    if not np.isfinite(rate) or rate<=0:raise ValueError('invalid scene frame rate')
    n=count if count is not None else 1+round((len(values)-1)/hz*rate)
    if abs((len(values)-1)/hz-(n-1)/rate)>max(1./hz,1./rate)+.0001:
        raise ValueError('camera duration differs from the shot by more than one frame')
    if hz!=rate or len(values)!=n:
        times=np.arange(n)/rate;src=np.arange(len(values))/hz
        values=np.stack([np.interp(times,src,v)for v in values.T],axis=1)
    return Path(values[:,:3],values[:,3:6],values[:,3:6],values[:,6],rate)

