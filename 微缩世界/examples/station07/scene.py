"""Bay 07 · A motion / load / destructive-surface integration shot for the engine."""
from pathlib import Path as FilePath
import sys,json
EX=FilePath(__file__).resolve().parent
sys.path.insert(0,str(EX))
import bpy,numpy as np
import optics
from kit import collection,keys_for
import props,rig,yard
from dynamics import blender_fx
from dynamics.camera import Path
from dynamics.retarget import Take
from dynamics.math3 import step
from dynamics.assembly import label_events

def small_water(job,take,part):
    # Thin irregular wet patches on the running line. Shoe contacts carry all emitter times.
    patch={'id':'puddle','center':[-3.872,-.035],'size':[4.477,1.573],'level':.0043,'puddle':True}
    def depth(x,y):
        shape=((x+3.782)/2.156)**2+((y+.067)/.661)**2+.103*np.sin(x*7.75+y*3.14)+.144*np.cos(y*14.62-x*6.23)+.132*np.sin(x*4.39+y*9.43)
        return np.clip((1.-shape)*.142,0.,.036)
    data={'duration':len(take)/take.fps,'fps':take.fps,'events':[], 'water':[patch],'props':[]}
    stats=blender_fx.install(data,job/'cache'/part,events=take.events,spacing=.026,density=1.85,
            depth=depth,volume=False,seed=741,wind=.132,wave_gain=1.6)
    print('Stats',part,stats,flush=True)
def actor_scene(part,s,job,opts):
    yard.runway();take=Take.load(job/(part+'.npz'));s.frame_end=len(take)
    actor=props.worker(take,detail=opts.get('detail',1))
    cargo=props.cargo(collection('07 / 试验配重'))
    with np.load(job/'case.npz',allow_pickle=False)as f:
        p=f['position'];q=f['rotation']
    cargo.rotation_mode='QUATERNION'
    if part=='lift':
        from dynamics.attachments import capsule_contact
        from prepare import BOX,RAIL,HEIGHT
        capsule_contact(actor.objects['body'],cargo,[(RAIL.centre(BOX,side,HEIGHT),
                     RAIL.axis(),RAIL.half_span,RAIL.radius)for side in ('l','r')])
        keys_for(cargo,list(enumerate(p.tolist(),1)),'location')
        keys_for(cargo,list(enumerate(q.tolist(),1)),'rotation_quaternion')
    else:cargo.location=p[0];cargo.rotation_quaternion=q[0]
    if part=='run':small_water(job,take,part)
    label_events(s,take.events)
    with np.load(job/(part+'-camera.npz'))as data:
        cam=Path(data['eye'],data['aim'],data['focus'],data['mm'],take.fps)
    cam.install(s,fstop=4.6,scale=7.04 if part=='run'else 7.65)
def collapse(s,job,opts):
    data=json.loads((job/'drop.json').read_bytes());s.frame_end=180
    objects=rig.test(data)
    liquid={'tank':opts['liquid']} if opts.get('liquid') else None
    stats=blender_fx.install(data,job/'cache/drop',spacing=.022,density=1.94,wind=.415,
                             liquids=liquid,liquid_detail=1.32,crest_gain=.79 if liquid else .824,
                             seed=1103,wave_gain=2.08,wave_damping=.791,volume=opts.get('volume',True),depth=.19)
    print('Stats drop',stats,flush=True)
    for e in data['events']:e['second']*=2.
    label_events(s,data['events'])
    from prepare import drop_camera
    lens=drop_camera()
    lens.install(s,name='落箱测试 / 连续对焦',fstop=5.1,scale=6.1)
def build(args):
    job=FilePath(args['work'])
    opts=args['options'];part=opts['part']
    s=optics.blank();s.frame_start=1;s.render.fps=30
    props.LETTERS=job.resolve()/'letters'
    yard.lit(s);yard.panels();yard.clutter()
    if part=='drop':collapse(s,job,opts)
    else:actor_scene(part,s,job,opts)
    s.frame_set(1)
    return s
