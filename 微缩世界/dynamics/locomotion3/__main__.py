"""Run with python -m dynamics.locomotion3 from the engine directory."""
from __future__ import annotations
import json
from pathlib import Path
import subprocess
import tempfile
import numpy as np
from . import adapt,HERE
from ..breakage import bake
from ..contact import inspect,sole_points
from ..human import generate
from ..library import ACTORS,create_action
from ..retarget import Take

def check(value,label):
    if not value:raise ValueError(label)

def deck(**options):
    script="process.stdout.write(JSON.stringify(require('./bridge.cjs').library().Environment3.deck(JSON.parse(process.argv[1]))))"
    spec=json.loads(subprocess.check_output(['node','-e',script,json.dumps(options)],cwd=HERE))
    return bake(spec)

def run():
    broken=deck()
    held=deck(load=0)
    release=next(e['second'] for e in broken['events']if e['type']=='detach' and e['id']=='deck')
    for style in ('crew','track','winter'):
        a=generate(ACTORS[style][1]);rig=a.rig
        walk=create_action(a,'walk')[0];before=walk.transforms.copy()
        flat=adapt(walk,rig,held)
        check(flat.info['locomotion']['mode']=='none' and np.array_equal(flat.transforms,before),'stationary deck')
        result=adapt(walk,rig,broken)
        check(np.array_equal(walk.transforms,before),'mutated source')
        note=result.info['locomotion'];start=round(note['start']*walk.fps)
        check(note['mode']=='fall' and abs(note['start']-release)<=1/walk.fps,'request after measured drop')
        check(np.array_equal(before[:start+1],result.transforms[:start+1]),'motion before support loss')
        contact=[e for e in result.events if e['type']=='brace']
        check(len(contact)==2 and contact[0]['side']!=contact[1]['side'],'two distinct palms')
        check(note['palmGap']<.002,'palm reach error')
        if style=='track':
            check(5.<note['tailSwing']<72.,'inertial hair chain response')
            for k in ('tail_1','tail_2','tail_3'):
                rotations=result.rotation(k)
                turn=np.einsum('fij,fij->f',rotations[1:],rotations[:-1])
                check(turn.min()>2.35,'discontinuous ponytail')
        check(not note['truncated'],'unexpected clip cutoff')
        for event in contact:
            t=event['frame']+1
            points=result.point(event['part'])[t:t+9]
            check(np.max(np.linalg.norm(points-points.mean(axis=0),axis=-1))<.001,'bracing hand drift')
        measures=inspect(result,rig)
        check(measures['length_error_mm']<.38 and measures['det_error']<1.e-5,'rig lengths and orientation')
        pelvis=result.point('pelvis')
        check(pelvis[start:,2].min()<.35 and pelvis[-1,2]>.72,'weight transfer or recovery')
        check(any(e['type']=='regain' for e in result.events),'recovery cue')
        check(np.all(np.diff([e['second'] for e in result.events])>=0),'event order')
        print('PASS',style,'support',round(note['start'],3),'s, recover',round(note['recovery'],3),'s')
    a=generate(ACTORS['crew'][1]);rig=a.rig
    walk=create_action(a,'walk')[0]
    step=bake(dict(duration=len(walk)/walk.fps,fps=walk.fps,statics=[
        dict(id='walkable',position=[2.8,0,.085],size=[1.68,1.8,.17],walkable=True)]))
    adapted=adapt(walk,rig,step,mode='step')
    for side in ('l','r'):
        pts=sole_points(adapted,rig,side)
        z=np.where(abs(pts[:,:,0]-2.8)<=.84,.17,0.)
        gap=(pts[:,:,2]-z).min(axis=1)
        check(gap.min()>-.0005,'sole crosses the step')
        check(np.max(abs(gap[adapted.contacts[side]]))<.004,'sole not planted')
    cautious=adapt(walk,rig,step,mode='step',strength=1.44)
    check(np.max(abs(cautious.point('foot_l')[:,2]-adapted.point('foot_l')[:,2]))>.009,'step gain')
    recovered=adapt(walk,rig,mode='ice',second=1.55)
    no_slip=adapt(walk,rig,mode='ice',strength=0.,second=1.55)
    check(np.array_equal(walk.transforms,no_slip.transforms),'zero gain')
    check(any(e['type']=='slip'for e in recovered.events),'slip cue')
    changed=np.linalg.norm(recovered.point('foot_l')-walk.point('foot_l'),axis=1)
    check(changed.max()>.13 and changed[-1]<.001,'transient slip response')
    check(adapt(walk,rig,deck(length=.6),mode='auto').info['locomotion']['mode']=='stumble','short obstacle')
    for action in ('brake','jump'):
        obstacle=create_action(a,action)[0]
        result=adapt(obstacle,rig,step,mode='step')
        for side in ('l','r'):
            rot=result.rotation('calf_'+side)
            check(np.einsum('fij,fij->f',rot[1:],rot[:-1]).min()>1.,'knee pole reversal')
    result=recovered
    try:adapt(create_action(a,'haul')[0],rig,mode='fall',second=1.)
    except ValueError:pass
    else:raise ValueError('hand constraint was ignored')
    with tempfile.TemporaryDirectory(prefix='performer-')as tmp:
        file=Path(tmp)/'take.npz';result.save(file)
        check(np.allclose(Take.load(file).transforms,result.transforms,atol=1.e-6),'saved take differs')
    print('PASS 足底支撑、台阶边缘、打滑与平衡、短落差、握持互斥、动作文件回读')

if __name__=='__main__':run()

