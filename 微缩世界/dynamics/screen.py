"""Standalone, offline director's preview of an evaluated scene, with the same actor and camera tracks."""
from __future__ import annotations
import base64,json
from pathlib import Path
from types import SimpleNamespace
import numpy as np
from . import staging,webpack
from .cache import atomic,canonical,digest,HERE,ENGINE,Cache,sources
from .studio import UI,WEB,engine
from .math3 import matrix,length,dot,unit
from .retarget import Take
from .human import generate
from .face import options as face_options

def load_prop(job):
    with np.load(job/'prop.npz',allow_pickle=False)as f:
        return dict(size=f['size'],rotation=f['rotation'],position=f['position'],
                    rail=json.loads(str(f['rail'])) if 'rail'in f else None)

def lens_data(view,settings):
    frames=np.column_stack([view.eye,view.aim,view.mm,dot(view.focus-view.eye,unit(view.aim-view.eye))])
    span=float(np.clip(np.median(length(view.aim-view.eye)*36/view.mm)*1.19,1.15,37.))
    return dict(frames=np.round(frames,7),span=span,**staging.lens(settings))

def package_mesh(model,folder,detail=1):
    settings=dict(spec=vars(model.body),detail=detail)
    paths=[HERE/(name+'.py') for name in ('clearance','webpack','fitting','human','detail','face','math3')]
    maps=[p.diffuse for p in model.parts]
    # Include actual component data. Old assets cannot alias a re-fitted mesh.
    key=sources((settings,model.rig.as_dict(),[digest(p.xyz.tobytes()+p.weights.tobytes())for p in model.parts]),paths+maps)
    cache=Cache(folder)
    item=cache.read('screen',key,'body')
    if item is None:
        item=webpack.compressed(webpack.mesh(model,detail=detail)).encode('ascii')
        cache.write('screen',key,'body',item)
    return item.decode('ascii')

def actors(job,settings):
    imported=settings['type'] in ('external','avatar')
    solo=settings['type']!='team'
    specs=[None] if imported else [settings['actor']] if solo else settings['cast']
    prop=load_prop(job)if settings.get('load')or not solo else None
    load=SimpleNamespace(size=prop['size'],position=prop['position'],rotation=matrix(prop['rotation']),
                         grip_shape=lambda:prop['rail'])if prop else None
    cast=[];takes=[];rigs=[]
    for i,spec in enumerate(specs):
        if imported:
            from .avatar import Avatar
            model=Avatar.open(job/'avatar.bin')
            mesh=webpack.compressed(model.mesh)
            iris,light=[.408,.286,.212],0.
        else:
            model=generate(spec)
            mesh=package_mesh(model,job/'.cache',int(settings.get('detail',1)>0))
            iris=face_options()['irises'][model.body.iris][1]
            light=model.body.eye_light
        rigs.append(model.rig)
        tk=Take.load(job/('motion.npz'if solo else f'actor-{i}.npz'));takes.append(tk)
        if tk.fps!=settings['fps'] or len(tk)!=len(takes[0]):raise ValueError('inconsistent playback timeline')
        clip=webpack.compressed(webpack.motion(model,tk,load=load if not i else None))
        cast.append(dict(mesh=mesh,clip=clip,iris=iris,light=light))
    view=staging.actor_camera(settings,takes,rigs,load=prop)
    return dict(cast=cast,lens=lens_data(view,settings),frames=len(takes[0]),fps=int(takes[0].fps),
                note=(job/'credits.txt').read_text('utf8'))

def wave_fields(data,config):
    """Bake secondary ripples to RGB bytes once. The display reads the same water solver as Cycles."""
    from .water import simulate
    from .environment3 import waves as solved_field
    from .effects import emit
    fps=data['fps'];duration=data['duration']
    if not data.get('water'):return []
    opts=config.get('fx',{})
    seed=opts.get('seed',43)
    fx=emit([*data['events'],*opts.get('events',[])],duration=duration,fps=fps,pools=data['water'],
            seed=seed,density=opts.get('density',1.),wind=opts.get('flow',(.232,.09,0.)),ground=opts.get('ground',0.))
    fields=[]
    for i,pool in enumerate(data['water']):
        wave=solved_field(data,pool) or simulate(pool,fx.ripples,duration,fps,spacing=opts.get('spacing',.043),
              depth=opts.get('depth'),wind=opts.get('wind',.68),gain=opts.get('wave_gain',1.),
              damping=opts.get('wave_damping',1.27),props=data['props'],obstacles=opts.get('obstacles',()),
              seed=seed+i,limit=24_000_000)
        nx,ny=wave.size;w,h=pool['size'];extent=max(.01,float(np.max(abs(wave.height))))
        packed=wave.packed(extent)
        if not opts.get('foam',True):packed[...,2]=0
        fields.append(dict(pool=pool,nx=nx,ny=ny,dx=w/(nx-1),dy=h/(ny-1),frames=len(wave.height),
                           data=webpack.compressed(packed.tobytes()),scale=extent))
    return fields

def physics(job,settings):
    from .breakage import validate
    data=validate(json.loads((job/'replay.json').read_bytes()))
    fields=wave_fields(data,settings)if settings.get('effects',True)else []
    view=staging.physics_camera(settings,data)
    return dict(scene=data,fields=fields,lens=lens_data(view,settings),frames=round(data['fps']*data['duration']),
                note='结构与刚体轨迹使用 Rapier 离线求解。https://rapier.rs/',fps=data['fps'])

def build(job,settings,dest=None,*,title=None):
    job=Path(job).resolve()
    kind=settings['type']
    dest=Path(dest or job/'预演.html').resolve()
    if kind in ('actor','team','avatar','external'):
        shot=actors(job,settings)
        if settings.get('world'):
            from .breakage import validate
            data=validate(json.loads((job/'replay.json').read_bytes()))
            shot['scene']=data
            shot['fields']=wave_fields(data,settings)if settings.get('effects',True)else []
            shot['note']+='\n道具与地面使用 Rapier 离线求解。https://rapier.rs/'
    elif kind=='physics':shot=physics(job,settings)
    else:raise ValueError('实时预演支持角色、协作和物理场景')
    if shot.get('scene'):
        shot['scene'].pop('fields',None)
    if settings.get('tempo'):
        from .tempo import Clock
        clock=Clock(shot['frames'],shot['fps'],settings['tempo'])
        shot.update(frames=clock.frames,clock=np.round(clock.samples,8),source=clock.n)
    shot['effects']=settings.get('effects',True)
    shot['title']=title or settings.get('name')or job.name
    if settings.get('audio'):shot['audio']=base64.b64encode((job/'mix.wav').read_bytes()).decode('ascii')
    document=(UI/'screen.html').read_text('utf8')
    document=document.replace('@@RUNTIME@@',engine())
    document=document.replace('@@PLAYER@@',(UI/'screen.js').read_text('utf8'))
    document=document.replace('@@DATA@@',canonical(shot).decode('utf8').replace('<','\\u003c'))
    atomic(dest,document.encode('utf8'))
    print('WebGL2',dest,shot['frames'],'frames at',shot['fps'],'fps',flush=True)
    return dest

