"""The same motion recipe drives local human presets and external deformation rigs."""
from __future__ import annotations
from pathlib import Path
from types import SimpleNamespace
import io
import numpy as np
from .cache import atomic,canonical
from .contact import inspect,solve,Options
from .detail import expression
from .handles import Handle,carry
from .grasp import Rail
from .math3 import continuous,quaternion
from .movement import sequence,warp,flight,retime,Payload
from .retarget import read,raw
from .library import ACTIONS,create_action

MOCAP=('ACCAD, The Ohio State University, Open Motion Project. '
       'https://accad.osu.edu/research/motion-lab/mocap-system-and-data CC BY 3.0 '
       'https://creativecommons.org/licenses/by/3.0/ — resampled, retargeted and contact-edited.')

def request(data,*,clip=None,action=None,fps=None,folder=None):
    cfg=dict(data)
    if clip or action:
        for key in ('sequence','clip','action','attribution'):cfg.pop(key,None)
        if action:cfg['action']=action
        if clip:cfg['clip']=str(clip)
    if 'attribution'in cfg and not cfg.get('action'):
        cfg['action']=next((k for k,v in ACTIONS.items()if v['clip']==cfg.get('clip')),None)
    if not any(cfg.get(k) for k in ('clip','action','sequence')):cfg['action']='brake'
    if cfg.get('action')and cfg['action']not in ACTIONS:raise ValueError('unknown action')
    fps=cfg.get('fps',30)if fps is None else fps
    if int(fps)!=fps or not 1<=fps<=240:raise ValueError('use a whole-number frame rate from 1 to 240')
    cfg['fps']=int(fps)
    def reference(value):
        p=(Path.cwd()if clip or not folder else Path(folder))/value
        return str(p.resolve())if p.is_file()else str(value)
    if cfg.get('clip'):cfg['clip']=reference(cfg['clip'])
    if cfg.get('sequence'):
        cfg['sequence']=[dict(c,source=reference(c['source']))if isinstance(c,dict)else reference(c) for c in cfg['sequence']]
    return cfg

def evaluate(rig,cfg):
    from .face import blend
    tk,pre,load=_evaluate(rig,cfg)
    if cfg.get('pose_keys'):
        from .pose import adjust
        tk=adjust(tk,rig,cfg['pose_keys'])
    if cfg.get('face_override'):blend(tk,**cfg['face_override'])
    if cfg.get('expressions')and cfg.get('action'):
        fields=expression(len(tk),tk.fps,blink=False,keys=cfg['expressions'])
        tk.channels.update({k:np.clip(v,0.,1.).astype('f') for k,v in fields.items()})
    return tk,pre,load

def _evaluate(rig,cfg):
    fps=cfg['fps']
    if cfg.get('action'):return create_action(SimpleNamespace(rig=rig),cfg['action'],fps=fps)
    if cfg.get('sequence'):tr=sequence(cfg['sequence'],fps=fps,**cfg.get('transition',{}))
    else:tr=read(cfg['clip'],fps=fps,**cfg.get('read',{}))
    if 'trim'in cfg:tr=tr.trim(*cfg['trim'])
    if 'timing'in cfg:tr=retime(tr,cfg['timing'])
    if 'path'in cfg:tr=warp(tr,cfg['path'])
    pre=raw(rig,tr)
    channels=expression(len(tr),fps,keys=cfg.get('expressions'))
    handles=[Handle(**k)for k in cfg.get('handles',())]
    options=Options(**cfg.get('contacts',{}))
    payload=load=None;focus=cfg.get('focus')
    if 'cargo'in cfg:
        if handles:raise ValueError('choose cargo or explicit hand targets')
        args=dict(cfg['cargo']);mass=args.pop('kg',10.)
        if 'rail'in args:args['rail']=Rail(**args['rail'])
        from dataclasses import replace
        load=carry(rig,solve(rig,tr,options=replace(options,avoidance=0.)),**args)
        handles=load.handles;payload=Payload(load.position,mass,load.weight)
        if focus is None:focus=load.position
    pose=dict(options=options,channels=channels,payload=payload,focus=focus,attention=cfg.get('attention'),
              wind=cfg.get('wind',(0.,0.,0.)),grip=cfg.get('grip'),handles=handles)
    if 'soft_ground'in cfg:
        from .footprints import soft
        surface=dict(cfg['soft_ground'])
        if 'terrain'in surface:
            from .ground import Terrain
            surface['terrain']=Terrain(surface['terrain'])
        tk=soft(rig,tr,**surface,**pose).take
    else:tk=solve(rig,tr,**pose)
    if cfg.get('ballistic'):tk=flight(tk,rig)
    return tk,pre,load

def save(job,rig,cfg,take,pre,load,*,model=None,extra=None):
    from .contact import plane
    from .ground import Terrain
    floor=plane
    if take.terrain is not None:
        field=Terrain(take.terrain);floor=field.timeline(take.fps)
        params=dict(take.terrain);params['presses']=params.pop('stamps')
        atomic(job/'terrain.json',canonical(dict(terrain=params,duration=len(take)/take.fps,fps=take.fps)))
    measurements={'corrected':inspect(take,rig),'original':inspect(pre,rig,masks=take.contacts,floor=floor),'detail':take.info}
    if extra is not None:measurements['binding']=extra
    for tag,doc in [('rig',rig.as_dict()),('measurements',measurements),('events',take.events),('recipe',cfg)]:
        atomic(job/(tag+'.json'),canonical(doc))
    take.save(job/'motion.npz')
    if load is not None:
        out=io.BytesIO()
        np.savez_compressed(out,position=load.position,rotation=continuous(quaternion(load.rotation)),size=load.size,
                            rail=np.array(canonical(load.grip_shape()).decode('utf8')))
        atomic(job/'prop.npz',out.getvalue())
    source=cfg.get('action') or cfg.get('sequence') or cfg.get('clip')
    note=('Model: '+Path(model).name+' (imported, rights unchanged).' if model else
          'Model data from MakeHuman Community, CC0 1.0. https://www.makehumancommunity.org/about/license.html')
    note+='\nSource '+str(source)+'\n'
    if cfg.get('action')or any(k in str(source)for k in ('Female1_','Male1_')):note+=MOCAP+'\n'
    atomic(job/'credits.txt',note.encode('utf8'))
    return measurements

