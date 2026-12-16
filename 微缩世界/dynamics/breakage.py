"""Dynamics interchange. A single metre-scale replay can feed Blender, WebGL2, audio and VFX."""
from __future__ import annotations
import json,subprocess,tempfile,os,time
from pathlib import Path
import numpy as np
from .cache import HERE,ENGINE,Cache,canonical,sources,atomic
from .math3 import *
def timeline(keys,seconds,rest):
    """Sample a compact world pose track, including non-integer substep release times."""
    t=np.asarray(seconds,float)
    a=np.asarray(keys,float)
    if not len(a):return np.broadcast_to(np.asarray(rest,float),(*t.shape,7)).copy()
    if a.shape[1]!=8 or (np.diff(a[:,0])<0).any():raise ValueError('invalid replay key order')
    if len(a)==1:return np.where((t<a[0,0])[...,None],rest,a[0,1:])
    i=np.clip(np.searchsorted(a[:,0],t,side='right')-1,0,len(a)-2)
    x=a[i];y=a[i+1]
    u=np.clip((t-x[...,0])/np.maximum(1e-9,y[...,0]-x[...,0]),0.,1.)
    v=lerp(x[...,1:],y[...,1:],u)
    v[...,3:]=unit(v[...,3:])
    return np.where((t<a[0,0])[...,None],rest,v)

def cell_rest(panel,cell):
    q=panel['rotation']
    return np.r_[np.asarray(panel['center'])+matrix(np.asarray(q))@cell['center'],q]
def tracks(data):
    for p in data['panels']:
        for c in p['cells']:yield p['id']+'/'+str(c['id']),c['keys'],cell_rest(p,c)
    for p in data['props']:yield p['id'],p['keys'],np.r_[p['position'],p['rotation']]
def replay(data,seconds):
    return {k:timeline(keys,seconds,start)for k,keys,start in tracks(data)}
def validate(data):
    if data.get('version')!=2 or data.get('units')!='m':raise ValueError('expected a metre-scale v2 physics replay')
    if not data.get('duration',0)>0:raise ValueError('empty replay')
    ids=set()
    for k,keys,base in tracks(data):
        if k in ids:raise ValueError('duplicate replay node '+k)
        ids.add(k)
        if len(keys):
            a=np.asarray(keys,dtype=float)
            if a.ndim!=2 or a.shape[1]!=8 or (np.diff(a[:,0])<=0).any()or not np.isfinite(a).all()or np.max(abs(length(a[:,4:])-1))>.0001:
                raise ValueError('invalid pose keys '+k)
        if not np.isfinite(base).all():raise ValueError('invalid node '+k)
    seconds=[e['second']for e in data['events']]
    if any(b<a-1e-7 for a,b in zip(seconds,seconds[1:])):raise ValueError('events out of sequence')
    for p in data['panels']:
        if p.get('layout')=='solid':
            from .volume import validate_solid
            validate_solid(p)
        else:
            acc=sum(c['area']for c in p['cells'])
            if abs(acc-np.prod(p['size']))>max(.0001,1e-6*len(p['cells'])):raise ValueError('fracture did not preserve area')
        if any(c['release']is None and c['keys']for c in p['cells']):raise ValueError('a pinned cell moved')
    return data
def bake(config,*,cache=None,rebuild=False,meta=None,node='node'):
    """Bake through the existing Rapier backend. Repeated camera/colour changes do not rebake."""
    start=time.perf_counter()
    key=sources(config,[*sorted((HERE/'environment3').glob('*.cjs')),HERE/'impact.cjs',HERE/'volume.cjs',HERE/'powder.cjs',HERE/'structure.cjs',HERE/'terrain.cjs',HERE/'shore.cjs',ENGINE/'physics.cjs',ENGINE/'package-lock.json'])
    store=None if cache is None else Cache(cache)
    content=None if store is None or rebuild else store.read('surfaces',key,'json')
    was_hit=content is not None
    if content is None:
        with tempfile.TemporaryDirectory(prefix='miniature-')as temp:
            source=Path(temp)/'config.json';output=Path(temp)/'bake.json'
            source.write_bytes(canonical(config))
            cmd=[str(node),str(HERE/'impact.cjs'),str(source),str(output)]
            proc=subprocess.run(cmd,capture_output=True,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
            if proc.returncode:raise RuntimeError(proc.stderr.decode('utf8',errors='replace')[-2100:])
            content=output.read_bytes()
    data=validate(json.loads(content))
    if store and not was_hit:store.write('surfaces',key,'json',content)
    if meta is not None:meta.update(key=key,hit=was_hit,elapsed=time.perf_counter()-start,bytes=len(content))
    return data

def footprint(panel,cell,*,shrink=True):
    """Return centred polygon surface and side vertices in panel coordinates."""
    if 'vertices'in cell:return np.asarray(cell['vertices'])*(cell['shrink']if shrink else 1.)
    p=np.asarray(cell['poly'])*(cell['shrink']if shrink else 1.)
    z=np.full((len(p),1),panel['depth']*.5)
    return np.vstack((np.hstack((p,z)),np.hstack((p,-z))))
def crack_segments(panel,events):
    """Emergence time and rest-space coordinates of fractured seams, independent of render FPS."""
    values={}
    for e in events:
        if e['type']!='crack'or e['id']!=panel['id']:continue
        for k,v in e['damage']:
            if k not in values:values[k]=e['second']
    for k,time0 in sorted(values.items()):
        link=panel['bonds'][k]
        yield k,time0,link

def prop_track(load,fps,*,mass=8.,name='load',release=None,material='resin',**options):
    """Drive a rigid cargo path from a two-handed carry, optionally freeing it by sample index."""
    p=np.asarray(load.position)
    keys=np.column_stack((np.arange(len(p))/fps,p,continuous(quaternion(load.rotation))))
    out=dict(id=name,shape='box',size=load.size,mass=mass,material=material,track=keys.tolist(),**options)
    if release is not None:out['activate']=release/fps
    return out
