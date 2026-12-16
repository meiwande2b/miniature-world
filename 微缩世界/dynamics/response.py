"""Transient torso response to contacts reported by Rapier. No edits to the lower body."""
from __future__ import annotations
from dataclasses import replace
import json, os, subprocess
import numpy as np
from .cache import ENGINE,canonical
from .contact import mass_center
from .math3 import matrix

def respond(rig,take,replay,*,gain=1.,mass=None,performer='body',node='node'):
    """Keep foot and knee trajectories intact and rotate the torso around its joint centres.
    Use only for free arms. This is an animation layer, not a full ragdoll solve.
    """
    if take.info.get('handles') or 'response' in take.info:
        raise ValueError('身体响应需要未叠加响应且双手自由的原动作')
    if replay['fps']!=take.fps or round(replay['duration']*take.fps)!=len(take):
        raise ValueError('身体响应与动作的时间轴不匹配')
    if any(e.get('driver') in ('palm_l','palm_r','load') for e in replay['events']):
        raise ValueError('手部已参与碰撞，不能单独改动上身')
    options={'gain':gain}
    if mass is not None:options['mass']=mass
    pivots=['spine_01','spine_02','spine_03','neck_01','head','upperarm_l','upperarm_r']
    if any(k not in take.index for k in pivots):raise ValueError('身体响应需要三节脊椎、颈、头和双上臂绑定')
    raw=canonical(dict(fps=take.fps,height=rig.height,names=take.names,parents=rig.parents,
                       events=[e for e in replay['events'] if e.get('driver')],performer=performer,
                       centres=mass_center(take,rig),anchors={k:take.point(k) for k in pivots},options=options))
    proc=subprocess.run([node,str(ENGINE.parent/'WebGL2'/'body-response.js')],input=raw,capture_output=True,
                        creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
    if proc.returncode:
        message=proc.stderr.decode('utf8',errors='replace')
        raise ValueError(next((line for line in message.splitlines() if line.startswith('Error:')),message[:580]))
    result=json.loads(proc.stdout)
    dst=take.transforms.copy()
    if result['rows']:
        frames=np.array([f for f,_ in result['rows']],dtype=np.intp)
        for pivot,names in result['groups'].items():
            records=[x[pivot] for _,x in result['rows']]
            q=matrix(np.asarray([r['q']for r in records]))
            v=np.asarray([r['t'] for r in records])
            indices=np.ix_(frames,[take.index[k]for k in names])
            src=take.transforms[indices]
            rot=q[:,None]
            moved=rot@src
            moved[...,3]+=v[:,None]
            dst[indices]=moved
    return replace(take,transforms=dst,info=dict(take.info,response=result['stats']))

