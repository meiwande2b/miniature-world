"""Common camera planning and optics for local and GPU previews."""
import numpy as np
from .camera import Path,follow,soften,body_bounds,from_samples
from .math3 import length

def track(settings,n):
    data=settings.get('camera_path')
    if data and data.get('enabled',True):
        return from_samples(data,fps=settings['fps'],count=n)
    if cam:=settings.get('camera'):
        view={'mm':82.,**cam}
        if view.get('track') or view.get('end'):raise ValueError('Use camera_path for moving cameras')
        origin=np.broadcast_to(np.asarray(cam['eye'],float),(n,3))
        return Path(origin,cam['aim'],cam.get('focus') or cam['aim'],view['mm'],settings['fps'])

def actor_camera(settings,takes,rigs,*,load=None):
    """Fit fingers, toe tips, hair, and the carried box using a single focal length."""
    t=takes[0];fps=t.fps;n=len(t)
    if view:=track(settings,n):return view
    if settings.get('portrait') and not settings.get('framing'):
        face=t.point('head')+t.rotation('head')@np.array([.059,0.,.052])
        aim=soften(face,fps,smooth=.281,lead=.024)
        return Path(aim+[1.186,-.243,.049],aim,face+.061*t.rotation('head')[:,:,0],64.,fps)
    bounds=[body_bounds(tk,rig) for tk,rig in zip(takes,rigs)]
    if load is not None:
        from .math3 import matrix
        from itertools import product
        size=np.array(load['size'])
        corners=np.asarray(list(product((-1.,1.),repeat=3)))*(.5*size+.026)
        r=np.asarray(load['rotation'])
        if r.ndim==2:r=matrix(r)
        bounds.append(load['position'][:,None]+corners@np.swapaxes(r,1,2))
    framing=dict(direction=(.136,-1.,.28),mm=75.,margin=.096,fixed=True) if len(takes)>1 else {}
    framing.update(settings.get('framing',{}))
    return follow(np.concatenate(bounds,axis=1),fps,**framing)

def anchor(data):
    soil=data.get('terrain')
    extent=[*data['panels'],*data['water']]+([soil]if soil else [])
    if extent:
        center=np.mean([e['center'][:2]for e in extent],axis=0)
        width=max(max(p['size'])for p in extent)
    else:center=[0.,0.];width=3.6
    span=max(1.,width/3.6)
    return np.array((center[0],center[1],.632*span)),span

def physics_camera(settings,data):
    n=round(data['fps']*data['duration']);fps=data['fps']
    if view:=track(settings,n):return view
    at,span=anchor(data)
    from .math3 import matrix
    from .breakage import timeline
    from itertools import product
    points=[];corners=np.array(list(product((-1.,1.),repeat=3)))
    for panel in data['panels']:
        half=np.array([*panel['size'],panel['depth']])*.5
        bounds=np.asarray(panel['center'])+(corners*half)@matrix(np.asarray(panel['rotation'])).T
        points.extend(bounds)
    for p in data['props']:
        # The lens must cover the final landing as well as the approach. Sample full
        # rotation at frame times and at every recorded impact. Remote fragments and
        # pass-through objects with framing=false never pull this camera backwards.
        if p.get('framing',True) is False:continue
        keys=p.get('keys',[])
        times=np.unique(np.r_[np.arange(n)/fps,[k[0]for k in keys]]) if keys else np.zeros(1)
        poses=timeline(keys,times,[*p['position'],*p['rotation']])
        if p.get('shape')=='ball':
            half=np.broadcast_to(p['radius'],(len(times),3))
        elif p.get('shape')=='cylinder':
            axis=np.abs(matrix(poses[:,3:])[:,:,1])
            half=axis*p['length']*.5+p['radius']*np.sqrt(np.maximum(0,1-axis**2))
        else:
            half=np.abs(matrix(poses[:,3:]))@(np.asarray(p['size'])*.5)
        lo=np.min(poses[:,:3]-half,axis=0);hi=np.max(poses[:,:3]+half,axis=0)
        points.extend(.5*((lo+hi)+(hi-lo)*corners))
    for f in [*data['water'],*([data['terrain']] if data.get('terrain') else [])]:
        for i in (-.5,.5):
            for j in (-.5,.5):
                points.append([f['center'][0]+i*f['size'][0],f['center'][1]+j*f['size'][1],f.get('level',f.get('base',0.))])
    if not points:points=[at-[1.6,1.6,.63],at+[1.6,1.6,.63]]
    framing={'direction':(5.5,-6.4,3.04),'mm':51.,'margin':.089,'fixed':True,**settings.get('framing',{})}
    focus=follow(np.asarray(points)[None,:,:],fps,**framing)
    eye=focus.eye[0];aim=focus.aim[0]
    if length(eye-aim)<4.4*span:eye=aim+(eye-aim)*4.4*span/length(eye-aim)
    return Path(np.broadcast_to(eye,(n,3)),aim,aim,focus.mm[0],fps)

def lens(settings):
    if path:=settings.get('camera_path'):
        if path.get('enabled',True):return {'scale':1.52,'fstop':5.6,'name':'实验室 / 导入机位'}
    if camera:=settings.get('camera'):
        return {'scale':camera.get('scale',1.75),'fstop':camera.get('fstop',5.6),'name':camera.get('name','手动机位')}
    return {'scale':1.,'fstop':{'team':7.1,'physics':4.}.get(settings['type'],5.6)}

