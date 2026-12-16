"""Sampled terrain adaptation for free biped actions.

    from dynamics.locomotion3 import adapt, articulate
    result = adapt(take, rig, replay, mode="auto", second=1.655)
    print(result.info["locomotion"])
    enriched = articulate(result, rig, strength=0.8)

Pass the solved replay (not a stage recipe). Missing replay gives a level
surface. See `WebGL2/performer3.js` for the shared browser and Node solver.
"""
from __future__ import annotations
from dataclasses import replace
from pathlib import Path
import json
import os
import subprocess
from types import SimpleNamespace
import numpy as np
from ..cache import canonical
from ..detail import CONTROLS
from ..math3 import matrix
from ..webpack import motion

HERE=Path(__file__).resolve().parent
MODES=('auto','step','gap','ice','stumble','fall','off','none')

def adapt(take,rig,replay=None,*,mode='auto',second=None,strength=1.,side=None,node='node'):
    """Return a new Take. Preserve the original pose data outside the adjustment.

    'auto' waits for a moving support to disappear. 'step' and 'gap' inspect
    step-on / step-off heights. 'ice', 'stumble' and 'fall' add a timed reaction.
    second is in source seconds. The solver never changes the number of frames.
    """
    if mode not in MODES or side not in (None,'l','r'):raise ValueError('invalid gait mode or footing')
    if not np.isfinite(strength) or not 0<=strength<=3:raise ValueError('expected strength within 0–3')
    if len(take)<2:raise ValueError('expected a free biped action with at least two frames')
    if replay is not None:
        if not isinstance(replay,dict) or 'events' not in replay or 'statics' not in replay:
            raise ValueError('pass a solved replay with events and statics')
        if second is None:
            second=next((e['second']for e in replay['events'] if e.get('type')=='detach' and e.get('id')=='deck'),0.)
    if second is None:second=0.
    if not np.isfinite(second) or second<0:raise ValueError('expected a nonnegative source time in seconds')
    if take.info.get('handles') or take.info.get('team'):raise ValueError('release hand and partner constraints before adapting the gait')
    opts=dict(mode=mode,second=second,strength=strength,side=side)
    # The contact solver does not need cloth, sound, particles or water caches.
    scene=None if replay is None else {k:replay[k]for k in ('terrain','statics','props','panels') if k in replay}
    return _run(take,rig,scene,opts,node)

def articulate(take,rig,*,strength=1.,node='node'):
    """Optional spine, shoulder, wrist and finger layer, after footing and before manual arm keys.

    Carry and paired clips are returned unchanged. Explicit palm holds retain
    their original transforms, as do the entire lower limbs and the root.
    """
    if not np.isfinite(strength) or not 0<=strength<=1:raise ValueError('expected strength within 0–1')
    if not strength or len(take)<2 or take.info.get('handles') or take.info.get('team'):
        from copy import deepcopy
        return deepcopy(take)
    return _run(take,rig,None,dict(strength=strength),node,articulation=True)

def _run(take,rig,scene,opts,node,*,articulation=False):
    doc=canonical(dict(rig=rig.as_dict(),morphs=list(CONTROLS),options=opts,replay=scene,articulation=articulation))
    payload=len(doc).to_bytes(4,'little')+doc+motion(SimpleNamespace(rig=rig),take)
    job=subprocess.run([str(node),str(HERE/'bridge.cjs')],input=payload,
                       capture_output=True,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
    if job.returncode:raise ValueError(job.stderr.decode('utf8',errors='replace')[:560])
    data=job.stdout
    end=4+int.from_bytes(data[:4],'little')
    meta=json.loads(data[4:end])
    n,b=len(take),len(rig.names)
    flags=n*b if articulation else n
    if len(data)!=end+56*n*b+flags+n*len(CONTROLS):raise ValueError('incomplete body frame stream')
    pose=np.frombuffer(data,'<f8',n*b*7,end).reshape(n,b,7)
    start=end+n*b*56
    changed=np.frombuffer(data,'u1',flags,start).astype(bool)
    if articulation:changed=changed.reshape(n,b)
    keys=np.frombuffer(data,'u1',n*len(CONTROLS),start+flags).reshape(n,-1)
    transforms=take.transforms.astype(float,copy=True)
    if changed.any():
        rows=pose[changed]
        transforms[changed]=np.concatenate((matrix(rows[...,3:]),rows[...,:3,None]),axis=-1)
    channels={k:v.copy() for k,v in take.channels.items()}
    for j,key in enumerate(CONTROLS):
        src=channels.get(key,np.zeros(n,'f'))
        different=keys[:,j]!=np.rint(np.clip(src,0,1)*255)
        if different.any():
            dst=src.astype('f',copy=True)
            dst[different]=keys[different,j]/255.
            channels[key]=dst
    masks={k:v.copy() for k,v in take.contacts.items()}
    if articulation:
        from copy import deepcopy
        return replace(take,transforms=transforms,channels=channels,contacts=masks,events=deepcopy(take.events),
                       info=dict(take.info,articulation=meta['stats']))
    for key,ranges in meta['support'].items():
        support=masks[key]=np.zeros(n,bool)
        for a,b in ranges:support[a:b]=True
    return replace(take,transforms=transforms,channels=channels,contacts=masks,events=meta['events'],
                   info=dict(take.info,locomotion=meta['stats']))

__all__=['adapt','articulate','MODES']

