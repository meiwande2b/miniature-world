"""Local hand placement. Transport the elbow plane and preserve the shoulder and limb lengths."""
from __future__ import annotations
from dataclasses import replace
import json,os,subprocess
import numpy as np
from .cache import ENGINE,canonical
from .math3 import matrix,mul,quaternion

def adjust(take,rig,keys,*,node='node'):
    """Perform a non-destructive edit after contact fitting. Offsets in world metres.
    Inputs: side l/r, second, offset XYZ, elbow/roll degrees, radius in seconds.
    """
    if not keys:return take
    if take.info.get('handles'):raise ValueError('已有握持约束，请调整把手位置或在自由动作上调姿')
    if not isinstance(keys,(list,tuple)) or len(keys)>512:raise ValueError('invalid hand correction keys')
    data=np.concatenate((take.transforms[...,3],quaternion(take.transforms[...,:3])),axis=-1)
    posed=[None]*len(take)
    for key in keys:
        center=float(key['second'])*take.fps
        radius=float(key.get('radius',.28))*take.fps
        for i in range(max(0,int(center-radius)),min(len(take),int(center+radius)+2)):posed[i]=data[i]
    raw=canonical(dict(frames=len(take),fps=take.fps,poses=posed,rig=rig.as_dict(),keys=keys))
    proc=subprocess.run([node,str(ENGINE.parent/'WebGL2'/'pose-layer.js')],input=raw,capture_output=True,
                        creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
    if proc.returncode:
        message=proc.stderr.decode('utf8',errors='replace')
        raise ValueError(next((line for line in message.splitlines() if line.startswith('Error:')),message[:580]))
    result=json.loads(proc.stdout)
    dst=take.transforms.copy()
    channels=dict(take.channels);report={}
    for s,entries in result.items():
        selected=np.array([i for i,v in enumerate(entries)if v is not None])
        if not len(selected):continue
        active=[entries[k]for k in selected]
        points=np.asarray([t['p']for t in active]);rotations=matrix(np.asarray([t['q']for t in active]))
        U,E,H=points.transpose(1,0,2);qc,qu,qe,qw,qtu,qte=rotations.transpose(1,0,2,3)
        clav,arm,fore,hand=[name+'_'+s for name in ('clavicle','upperarm','lowerarm','hand')]
        def assign(name,change,pos):
            if name not in take.index:return
            ix=take.index[name]
            dst[selected,ix,:,:3]=change@take.rotation(name)[selected]
            dst[selected,ix,:,3]=pos
        assign(clav,qc,take.point(clav)[selected])
        assign(arm,qu,U);assign(fore,qe,E)
        assign(arm+'_twist',qtu,U);assign(fore+'_twist',qte,E)
        for name in rig.names:
            parent=name
            while parent and parent!=hand:parent=rig.parents[parent]
            if not parent:continue
            assign(name,qw,H+mul(qw,take.point(name)[selected]-take.point(hand)[selected]))
        for field in ('flex','lift'):
            key=field+'_'+s
            channel=np.copy(take.channels.get(key,np.zeros(len(take),'f')))
            channel[selected]=[v[field]for v in active];channels[key]=channel
        err=np.array([v['miss']for v in active])
        report[s]={'frames':len(active),'clearance':sum(bool(q['clearance'])for q in active),'clamped':int((err>.001).sum()),'max_residual_mm':float(err.max()*1000)}
    return replace(take,transforms=dst,channels=channels,info=dict(take.info,pose_keys=list(keys),pose_fit=report))

