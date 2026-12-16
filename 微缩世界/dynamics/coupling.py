"""Couple a solved performer to rigid props, soft ground and water without double-drawing proxies."""
from __future__ import annotations
import copy
import numpy as np
from .contact import sole_points
from .math3 import *
from .water import water_events
from .breakage import prop_track,bake
from .movement import place

def drivers(rig,take,*,parts=('feet',),name='body',load=None):
    """Pose-driven, one-way colliders. Dynamic motion is evaluated at Rapier substeps."""
    h=rig.height/1.812
    track=np.arange(len(take))/take.fps
    out=[]
    def ball(tag,center,radius,material):
        rows=np.column_stack((track,center,np.ones(len(track)),np.zeros((len(track),3))))
        out.append(dict(id=name+'.'+tag,driver=tag,material=material,shape='ball',mass=3.,
                        radius=float(radius),track=np.round(rows,7).tolist(),friction=.613,restitution=.062))
    if isinstance(parts,str):parts=[parts]
    if set(parts)-{'feet','hands','cargo','knees'}:raise ValueError('unknown contact driver')
    for s in ('l','r'):
        ft='foot_'+s;toe='ball_'+s
        if 'feet'in parts:
            off=rig.soles[s];z=off[:,2].min();side=rig.head[toe]-rig.head[ft]
            # Use the measured shoe length. Shift the contact centres with the rolling forefoot.
            for region,k,x,r in [('heel',ft,off[:,0].min()+.043*h,.042*h),
                                  ('arch',ft,side[0]*.5,.047*h),
                                  ('toe',toe,off[:,0].max()-.041*h,.042*h)]:
                p=rig.head[ft]+[x,side[1]*(x/max(.01,side[0])),z+r+.005*h]
                ball(region+'_'+s,take.project(rig,k,p),r,'sole')
        if 'hands'in parts:
            key='hand_'+s
            metacarpal=rig.head.get('middle_01_'+s,rig.tail[key])
            p=lerp(rig.head[key],metacarpal,.694)
            ball('palm_'+s,take.project(rig,key,p),.045*h,'hand')
        if 'knees'in parts:ball('knee_'+s,take.point('calf_'+s),.073*h,'fabric')
    if 'cargo'in parts:
        if load is None:raise ValueError('a cargo driver requires a carried load')
        out.append(prop_track(load,take.fps,mass=take.info.get('load_kg',12.),name=name+'.load',driver='load'))
    return out

def contact_config(rig,take,world,load=None):
    """Return serialisable configuration, also consumed by the WebGL2 worker."""
    stage=copy.deepcopy(world)
    stage.pop('response',None)  # gain does not invalidate the rigid-body cache
    parts=stage.pop('parts',['feet'])
    tag=stage.pop('performer','body')
    stage['fps']=take.fps;stage['duration']=len(take)/take.fps
    stage.setdefault('props',[]).extend(drivers(rig,take,name=tag,parts=parts,load=load))
    if take.terrain:
        if stage.get('terrain'):raise ValueError('provide a single surface via soft_ground.terrain')
        soil=copy.deepcopy(take.terrain);soil['presses']=soil.pop('stamps')
        stage['terrain']=soil
    for i,p in enumerate(stage.get('water',[])):p.setdefault('id','water'+str(i))
    contacts=water_events(take.events,stage.get('water',[]))
    # Match splash energy to the depth, and centre at the measured first point of support.
    for e in contacts:
        pool=next(p for p in stage['water'] if p['id']==e['pool'])
        h=pool.get('depth',pool['level']-float(stage.get('ground')or 0.))
        e['source']='shoe'
        e['strength']*=float(np.clip(np.sqrt(max(0.,h)/.129),.28,1.))
    if contacts:stage.setdefault('surfaceEvents',[]).extend(contacts)
    return stage

def interact(rig,take,world,*,load=None,cache=None,meta=None):
    return bake(contact_config(rig,take,world,load),cache=cache,meta=meta)

def coupled(rig,take,world,*,load=None,cache=None,meta=None):
    """Return a new performance and its matching replay. Reuse rigid motion when editing gain."""
    from .response import respond
    response=world.get('response')
    if response is not None:
        parts=world.get('parts',['feet'])
        if not isinstance(response,dict) or set(response)-{'gain','mass'}:
            raise ValueError('world.response 只接受 gain 和 mass')
        if load is not None or 'hands' in parts or 'cargo' in parts or take.info.get('handles'):
            raise ValueError('手部碰撞或握持约束优先，请移除躯干响应设置')
    replay=interact(rig,take,world,load=load,cache=cache,meta=meta)
    if response is not None:
        take=respond(rig,take,replay,performer=world.get('performer','body'),**response)
        replay['response']=take.info['response']
    return take,replay

def trial(rig,take,*,side=0.,mass=1.2,strength=1.):
    """A low test wall beyond the runner and a loose ball. No preassigned ball velocity."""
    target=take.point('pelvis')[-1]*[1.,1.,0.]
    def p(x,y,z):return (target+[x,y,z]).tolist()
    return dict(sub=7,parts=['feet'],
       props=[dict(id='ball',shape='ball',position=p(-1.176,.072+side,.132),radius=.13,
                   restitution=.36,friction=.46,mass=mass,material='rubber',color=0xffa22e)],
       panels=[dict(id='blocks',material='brick',size=[1.82,.877],depth=.084,
                    block=[.256,.125],center=p(1.421,.055,.439),strength=strength,
                    density=107.,color=0x50a69e,bond=16.5,pinStrength=1.35,seed=293,anchors=['bottom'])],
       water=[dict(id='patch',center=p(-3.28,0,0)[:2],size=[3.86,1.876],level=.011,depth=.029,puddle=True,shore='irregular')])

def framing(take,world,rig=None):
    """Keep the runner and the interaction readable. Ease off the tracking before contact."""
    from .camera import soften
    n=len(take);fps=take.fps
    hip=take.point('pelvis')
    end=hip[-1];point=soften(hip,fps,.216,.159,5.1)
    centre=np.array([end[0]-.118,end[1],.765])
    lead=point.copy();lead[:,0]+=.431;lead[:,2]=.851
    weight=step(-3.70,-1.64,point[:,0]-end[0])
    anchor=lerp(lead,centre,weight)
    anchor=soften(anchor,fps,.226,.035,6.1)
    angle=-1.835-.416*step(.063,.81,np.linspace(0.,1.,n))
    d=8.237+1.124*step(.08,.44,np.linspace(0.,1.,n))
    direction=np.stack((np.cos(angle),np.sin(angle),np.full(n,.322)),axis=1)
    if rig is not None:
        from .camera import body_bounds,aim_frame
        screen=(body_bounds(take,rig)-anchor[:,None])@aim_frame(-direction)
        required=np.max(np.abs(screen[:,:,:2])*[1.,16/9]*58./(36.*.439),axis=2)+screen[:,:,2]
        d*=max(1.,np.max(required.max(axis=1)/(d*length(direction))))
    eye=anchor+direction*d[:,None]
    values=np.column_stack((eye,anchor,np.full(n,58.)))
    return dict(version=1,fps=fps,frames=np.round(values,7).tolist(),keys=[],enabled=True)

