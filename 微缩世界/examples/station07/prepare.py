"""Prepare the single actor take and a 60 Hz structural replay for the test bay."""
from pathlib import Path
import sys
EX=Path(__file__).resolve().parent
sys.path.insert(0,str(EX.parents[1]))
import json,numpy as np
from dynamics.library import ACTORS
from dynamics.human import generate
from dynamics.retarget import read
from dynamics.contact import solve,inspect,Options
from dynamics.detail import expression
from dynamics.movement import place,Payload
from dynamics.handles import carry
from dynamics.math3 import continuous,quaternion,step,length
from dynamics.breakage import bake
from dynamics.cache import atomic,canonical
from dynamics.camera import body_bounds,follow
SPEC=ACTORS['crew'][1]
from dynamics.grasp import Rail
BOX=(.31,.322,.296)
RAIL=Rail()
HEIGHT=.503
PARTS={'run':120,'lift':150,'drop':180}
FPS=30
def drop_camera():
    from dynamics.camera import Path
    f=np.arange(PARTS['drop'])
    eye=np.tile([1.498,-4.916,2.263],(len(f),1)).astype(float)
    follow=step(33,119,f)
    rise=step(41,178,f)
    eye+=np.column_stack((-.497*follow-.443*rise,.805*follow+2.184*rise,1.191*rise+.492*follow))
    aim=np.tile([0.,0.,.889],(len(f),1))
    aim[:,2]-=.513*step(25,88,f)
    aim[:,0]-=.077*step(84,180,f)
    aim[:,1]+=.071*step(63,177,f)
    focus=aim.copy();focus[:,2]+=.52*(1.-step(27,62,f))
    return Path(eye,aim,focus,55.+step(55,185,f)*22.,FPS)
def performance(r,overlap=11):
    # Mix markers around a planted left ankle. Solve once. The cut changes only the camera.
    n=PARTS['run']
    tr=read('Male1_C02',rate=98./125,fps=FPS)
    tr=tr.append(read('Male1_B19').trim(125-overlap,269),overlap/FPS,align='world',support='l')
    assert n==PARTS['run']and len(tr)==n+PARTS['lift']
    raw=solve(r,tr,options=Options(avoidance=0.))
    load=carry(r,raw,n+37,size=BOX,name='case07',rail=RAIL,grasp_height=HEIGHT,ease=.347)
    t=np.arange(len(tr));p=load.position.copy()
    p[:,0]+=step(n+54,n+78,t)*2.832
    p[:,2]+=step(n+54,n+78,t)*.279
    p[:,2]+=(1.-step(69,112,t))*1.18
    face=expression(len(tr),FPS,keys={
        'focus':[(0,.41),(1.98,.326),(3.06,.137),(4.1,.318),(5.21,.488),(6.7,.231),(8.98,.087)],
        'squint':[(0,.163),(4.1,.098)],'nostril':[(0,.372),(5.3,.262),(6.7,.198)],
        'jaw':[(0,.115),(2.,.182),(3.97,.072),(4.2,.036)],
        'strain':[(0,.009),(5.044,.052),(5.56,.395),(6.322,.197),(8.152,.077)],'lips':.233})
    soft=step(88,116,t)
    body=solve(r,tr,handles=load.handles,payload=Payload(load.position,13.,load.weight),focus=p,
         grip={'l':.673-soft*.406,'r':.632-soft*.392},channels=face)
    shift=np.array([.664-load.position[0,0],.05-load.position[0,1],0.])
    body=place(body,shift);load.position+=shift
    for s in 'lr':print('hand',s,body.info['handle_'+s])
    return body,load
def prepare(job):
    import typeplates
    job=Path(job);job.mkdir(exist_ok=True,parents=True)
    typeplates.draw(job/'letters')
    body=generate(SPEC);r=body.rig
    track,load=performance(r)
    n=PARTS['run']
    np.savez(job/'case.npz',position=load.position[n:],rotation=continuous(quaternion(load.rotation[n:])),size=load.size)
    for k,take in [('run',track.trim(0,n)),('lift',track.trim(n,len(track)))]:
        take.save(job/(k+'.npz'))
        bounds=body_bounds(take,r);score=inspect(take,r)
        if k=='run':lens=follow(bounds,FPS,direction=(.311,-1.,.282),mm=67.,margin=.121,smooth=.334,lead=.098)
        else:lens=follow(bounds,FPS,direction=(.786,-1.,.276),mm=73.,margin=.112,smooth=.388,lead=.055,lock_height=.731)
        print(k,len(take),round(score['slip_cm_s'],3),score['penetration_mm'],lens.inspect(bounds))
        np.savez(job/(k+'-camera.npz'),eye=lens.eye,aim=lens.aim,focus=lens.focus,mm=lens.mm)
        atomic(job/(k+'-events.json'),canonical(take.events))
    config=json.loads((EX/'platform.json').read_bytes())
    item=config['props'][0]
    item['track']=[]
    for frame in range(32):
        u=step(2.,22.,float(frame))
        item['track'].append([frame/60.,item['position'][0]-.352*(1.-u),*item['position'][1:],*item['rotation']])
    replay=bake(config,cache=job/'cache')
    atomic(job/'drop.json',canonical(replay));atomic(job/'config.json',canonical(config))
    print('drop',replay['stats'])
if __name__=='__main__':prepare(sys.argv[1])
