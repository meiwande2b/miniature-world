"""Fast behavioural checks. Run via python shoot.py test. No production files are touched."""
from pathlib import Path
import json,tempfile,gzip,hashlib,subprocess
import numpy as np
from .math3 import *
from .cache import ENGINE,canonical,digest
from .human import generate,Rig
from .retarget import read,raw,Take
from .contact import solve,inspect,support_area,Options
from .movement import sequence,warp,place,flight
from .handles import Handle
from .breakage import bake,validate,replay
from .effects import emit
from .water import simulate
from .camera import body_bounds,follow
from .ground import Terrain
from .library import ACTORS,create_action
from .acoustics import render

def check(value,message):
    if not value:raise ValueError(message)
def test_actors(folder):
    clips={name:read(name)for name in ['Male1_B3','Male1_C26','Female1_A05','Walk_forwards','Run_sprint']}
    for style,(_,spec)in ACTORS.items():
        model=generate(spec);r=model.rig
        check(r.signature()==Rig.from_dict(r.as_dict()).signature(),'unstable rig signature')
        for name,tr in clips.items():
            t=solve(r,tr);score=inspect(t,r)
            check(score['length_error_mm']<.02 and score['det_error']<.00002,name+' invalid limb transform')
            check(score['penetration_mm']<1.,name+' intersects ground')
            check(all(t.contacts[k].any() for k in ('l','r')),name+' missed a foot')
            q=quaternion(t.transforms[...,:3])
            delta=abs(dot(q[1:],q[:-1]))
            check(delta.min()>.399,name+' abrupt bone flip')
            if name=='Male1_C26':
                body=Rig.from_dict(r.as_dict())
                check(body.toe_flex==r.toe_flex>0,'toe hinge metadata')
                _,m=support_area(t,body,directions=96)
                check(np.min(m[87:])>0 and score['slip_cm_s']<.22,'unstable held crouch')
                off=solve(r,tr,options=Options(toe_roll=0.))
                check(np.allclose(off.rotation('foot_r'),off.rotation('ball_r')),'rigid sole override')
                check(np.max(abs(t.rotation('foot_r')-t.rotation('ball_r')))> .18,'forefoot is rigid')
            if name=='Male1_B3':
                old=inspect(raw(r,tr),r,masks=t.contacts)
                check(score['slip_cm_s']<.46 and old['slip_cm_s']>score['slip_cm_s'],style+' foot lock')
                def slope(x,y):return .042*np.sin(1.4*x)+.016*x
                sl=solve(r,tr,floor=slope)
                check(inspect(sl,r,slope)['penetration_mm']<1.,'ramp contact')
                path=folder/'move.npz';sl.save(path);loaded=Take.load(path)
                check(np.max(abs(loaded.transforms-sl.transforms))<1e-5,'motion round trip')
                check(set(loaded.channels)==set(sl.channels),'channel names')
                pts=body_bounds(t,r)
                lens=follow(pts,t.fps)
                check(lens.inspect(pts)['clipped_frames']==0,'camera framing')
        tk,pre,load=create_action(model,'carry')
        for h in load.handles:
            err=h.error(tk,r)[load.weight>=.999]
            check(err.max()<.004,style+' grip drift')
        far=solve(r,clips['Male1_B3'].trim(0,6),handles=[Handle('r',[100,12,0])])
        check(far.info['handle_r']['misses']==6,'unreachable hand was not reported')
        check(inspect(far,r)['length_error_mm']<.01,'unreachable target stretched an arm')
    tr=sequence(['Male1_B1','Male1_B3','Male1_B2'])
    for splice in tr.info['transitions']:
        check(splice['score']<=splice['initial']+.0001,'match score worsened')
    x=tr.points['pelvis'][-1,0]
    yaw=warp(tr,[[0,0],[x*.47,.81],[x,0]])
    test=solve(r,yaw);moved=place(test,[1,2,3],.64)
    check(np.max(abs(moved.point('pelvis')[:,2]-test.point('pelvis')[:,2]-3.))<1e-7,'placement')
    check(inspect(test,r)['slip_cm_s']<1.,'turned foot sliding')
    jump=flight(solve(r,read('Male1_B18')),r)
    check(jump.info['flight']and inspect(jump,r)['penetration_mm']<1.,'unconstrained flight')
    print('PASS 三种体型、五段运动、深蹲支撑、斜坡、双手握持、不可达目标、动作衔接、路径、落地和取景')

def test_structure(folder):
    config=dict(duration=1.6,fps=30,sub=4,panels=[dict(material='brick',size=[2.61,1.744],depth=.1,
                  center=[0,0,.878],block=[.297,.168],strength=1.4)],
                props=[dict(shape='ball',radius=.32,mass=82,position=[-1.33,.05,.327],velocity=[4.,0.,0.],omega=[0.,12.5,0.])])
    stable=bake(config,cache=folder)
    out={};second=bake(config,cache=folder,meta=out)
    check(out['hit']and digest(canonical(second))==digest(canonical(stable)),'cache miss')
    check(stable['stats']['released']>0,'no break on impact')
    surface=stable['panels'][0]
    check(stable['stats']['released']<len(surface['cells']),'support lost across entire panel')
    path=folder/'surfaces'/(out['key']+'.json')
    buf=path.read_bytes();path.write_bytes(b'!'+buf[1:])
    third=bake(config,cache=folder,meta=out)
    check(not out['hit']and digest(canonical(stable))==digest(canonical(third)),'non-determinism or stale data')
    weak=bake(dict(config,props=[dict(config['props'][0],mass=.7)]))
    check(weak['stats']['released']==0,'weak contact released attached material')
    times=np.array([1.2,0.,.38,.1,1.2])
    q=replay(stable,times)
    check(all(np.allclose(v[0],v[-1])for v in q.values()),'seek is history-dependent')
    soil=bake(dict(duration=2.1,fps=30,terrain={'size':[3,3]},props=[dict(shape='ball',radius=.259,mass=57,position=[0,0,1.63])]))
    land=Terrain(soil['terrain']);_,x,y,z,*_=soil['props'][0]['keys'][-1]
    check(abs(land.at(.2)(0,0))<.0001 and land.at()(0,0)<-.18,'no dent')
    check(abs(z-.259-land.at()(x,y))<.015,'dynamic ground diverged')
    p=dict(id='p',size=[2.,2.],level=.186,center=[0.,0.])
    splash=dict(second=.25,pool='p',type='splash',strength=1.,radius=.074,position=[0.,0.,.186])
    waves=simulate(p,[splash],1.6,hz=30,wind=0.,absorbing=0.)
    check(np.max(abs(waves.height[:7]))<1e-8,'premature wave')
    check(np.max(abs(waves.height))>.001,'missing ripple')
    check(np.max(abs(waves.height.mean((1,2))))<1.e-6,'water mass not conserved')
    fx=emit([*stable['events'],splash],duration=2.,pools=[p])
    check(fx.crowns and fx.ripples,'spray missing')
    for pool in fx.particles:
        for t in np.arange(0,1.6,.02):
            ids,pos,*_=pool.sample(t)
            check(np.isfinite(pos).all()and len(ids)==len(np.unique(ids)),'slot collision')
    audio=render(stable,folder/'mix.wav')
    check(audio.shape==(76800,2)and np.isfinite(audio).all()and .25<abs(audio).max()<.9,'invalid PCM')
    print('PASS 弱碰与强碰、支撑、坏缓存重建、确定性回放、形变地面、水波、粒子复用与立体声')
def test_shared_motion(folder):
    from .movement import time_curve,retime
    from .cooperate import paired,fit_rigid
    from .camera import from_samples
    from .face import blend as expression_blend
    from .grasp import Rail
    from .handles import carry
    from .footprints import soft
    left=generate(ACTORS['crew'][1]);right=generate(ACTORS['track'][1])
    tr=read('Male1_B3')
    timing=[[0.,0.],[.52,.71],[1.1,.71],[1.9,.199]]
    check(np.ptp(time_curve(timing,np.linspace(.53,1.1,48)))<1.e-7,'timing hold changed')
    curve=retime(tr,timing)
    check(np.max(length(curve['pelvis'][17:33]-curve['pelvis'][17]))<.00001,'marker retiming')
    r=left.rig
    joined=tr.trim(0,38).append(tr.trim(31,76),7/30,align='world',support='l')
    check(np.max(np.abs(joined['foot_l']-tr['foot_l'][:76]))<.000001,'support splice')
    clip=solve(r,joined);cut=clip.trim(12,44)
    check(np.array_equal(cut.transforms,clip.transforms[12:44]),'shot changed pose at cut')
    check(all(abs(e['second']-e['frame']/cut.fps)<.000001 for e in cut.events),'local event clock')
    now,before,load=create_action(left,'haul')
    check(load.grip_shape()and all(now.info['handle_'+s]['misses']==0 for s in 'lr'),'rail contacts')
    check(inspect(now,r)['length_error_mm']<.02,'grip changed limb lengths')
    face,_,_=create_action(right,'portrait')
    blink=face.channels['blink'].copy()
    expression_blend(face,'startled',1.)
    check((face.channels['wide']+blink<=1.00001).all()and blink.max()>.9,'blink override')
    # A rigid fit remains a rotation, including for a nearly vertical grip plate.
    k=np.array([[-1.,0.,0.],[1.,0.,0.],[.3,0.,.7],[0.,0.,-.12]])
    R=rot(1,np.linspace(-.57,.93,19));xyz=np.array([.04,2.7,1.])
    p=np.einsum('nij,kj->nki',R,k)+xyz
    center,estimated,err=fit_rigid(k,p)
    check(np.max(abs(center-xyz))<.000001 and np.max(abs(estimated-R))<.000001,'rigid registration')
    pair=paired(r,right.rig);stats=pair.stats
    check(stats['unsupported']==0 and stats['shared_support']>60,'unsupported cooperative lift')
    check(max(stats['grip_error_mm'].values())<.03 and stats['min_bottom_mm']>-.01,'cooperative grip error')
    path=from_samples(dict(version=1,fps=30,frames=[[1,-6,2,0,0,1,52],[2,-6,2,0,0,1,53]]),fps=60,count=3)
    check(np.allclose(path.mm,[52.,52.5,53.])and np.max(abs(np.linalg.det(path.axes)-1))<1.e-6,'sampled camera')
    trial=soft(r,tr.trim(5,68),spacing=.028,sink=.026)
    field=trial.terrain;live=field.timeline(tr.fps)
    metric=inspect(trial.take,r)
    check(metric['penetration_mm']<.1 and metric['slip_cm_s']<1.,'soft surface tracking')
    check(field.at().values.min()<-.011 and not field.at(-1.).values.any(),'soft imprint clock')
    sub=trial.take.trim(13,52)
    sub.save(folder/'patch.npz')
    check(np.allclose(Terrain(Take.load(folder/'patch.npz').terrain).at(.1).values,
                      field.at(.1+13/30+1.e-8).values),'ground motion cut')
    xx=trial.take.point('foot_l')[:,:2]
    sample=live(*xx.T)
    check(max(abs(sample[i]-field.at(i/tr.fps)(*p))for i,p in enumerate(xx))<.00001,'random surface queries')
    collider=bake(dict(fps=30,duration=2.1,terrain=trial.collider()))
    check(np.max(abs(Terrain(collider['terrain']).at().values-field.at().values))<.00001,'Rapier imprints')
    print('PASS 机位回读、变速和反向、跨镜头支点、表情、四手共物、软地回放及碰撞')
def test_relief():
    from .fracture_surface import Relief
    from collections import Counter
    cfg={'duration':1.53,'fps':30,'panels':[dict(id='slab',material='plaster',size=[2.,1.],depth=.045,
          center=[0.,0.,.745],u=[1,0,0],v=[0,1,0],pieces=31)],
          'props':[dict(shape='ball',radius=.14,mass=20.,position=[.07,.03,1.63])]}
    replay=bake(cfg)
    panel=replay['panels'][0];detail=Relief(panel)
    check(replay['stats']['released']>0,'no material damage')
    for cell in panel['cells']:
        section=detail.section(cell)
        sides=Counter(tuple(sorted((f[i-1],f[i])))for f in section.faces for i in range(len(f)))
        check(set(sides.values())=={2}and len(section.faces)-len(sides)+len(section.vertices)==2,'open fracture surface')
        check(np.isfinite(section.vertices).all(),'invalid chip positions')
    print('PASS 脆性材料破口与闭合断面')
def test_linked(folder):
    from .coupling import trial,interact,framing
    from .camera import from_samples
    from .water import inside
    from .movie import state,stage_info
    from .acoustics import performance
    from .cache import atomic
    actor=generate(ACTORS['crew'][1])
    r=actor.rig;take,_,_=create_action(actor,'brake')
    frame=trial(r,take)
    direct=interact(r,take,frame,cache=folder)
    miss=interact(r,take,trial(r,take,side=-.65),cache=folder)
    check(direct['stats']['drivers']==6 and len(direct['props'])==1,'duplicate contact proxies')
    check(direct['stats']['released']>0 and not miss['stats']['released'],'ball failed to transfer momentum')
    contact=[e for e in direct['events']if e.get('driver')]
    check(contact and contact[0]['driver']=='toe_l' and not any(e.get('driver') for e in miss['events']),'foot trigger')
    from .coupling import coupled
    from .response import respond
    meta={}
    feedback,copy=coupled(r,take,dict(frame,response={'gain':1}),cache=folder,meta=meta)
    result=feedback.info['response']
    check(meta['hit'] and copy['events']==direct['events'],'response invalidated the collision solve')
    check(result['impacts']==1 and 1.<result['peak_deg']<5. and result['peak_frame']>contact[0]['frame'],'physical reaction')
    check(np.array_equal(take.transforms[:42],feedback.transforms[:42]),'reaction before the collision')
    for bone in ['Root','pelvis','thigh_l','foot_l','ball_l','foot_r','calf_r']:
        check(np.array_equal(take.transforms[:,take.index[bone]],feedback.transforms[:,take.index[bone]]),'lower body drift')
    check(inspect(feedback,r)['length_error_mm']<.002,'response stretched a limb')
    check(np.array_equal(respond(r,take,miss).transforms,take.transforms),'recoil after a miss')
    check(np.array_equal(respond(r,take,direct,gain=0).transforms,take.transforms),'zero gain moved the actor')
    strong=respond(r,take,direct,gain=2)
    check(result['head_cm']<strong.info['response']['head_cm']<result['head_cm']*2,'angular response limiter')
    try:coupled(r,take,dict(frame,parts=['feet','hands'],response={}))
    except ValueError:pass
    else:raise ValueError('conflicting hand contact')
    print('PASS 躯干响应、触球前后、脚部锁定、踢空和刚体缓存复用')
    broken=next(e for e in direct['events'] if e['type']=='crack')
    check(contact[0]['second']<broken['second'],'fracture preceded contact')
    wet=direct['water'][0]
    check(inside(wet,wet['center'])and not inside(wet,np.asarray(wet['center'])+np.asarray(wet['size'])*.47),'shoreline mask')
    waves=simulate(wet,direct['events'],direct['duration'],spacing=.059)
    check(not np.any(waves.height[:,~waves.wet]) and np.max(abs(waves.height))>.001,'dry vertices moving')
    route=framing(take,frame,r)
    lens=from_samples(route,fps=take.fps,count=len(take))
    check(lens.inspect(body_bounds(take,r))['clipped_frames']==0,'linked shot framing')
    opts=dict(fps=take.fps,type='actor',actor=vars(actor.body),world=True,audio=True,camera_path=route)
    target=folder/'linked';target.mkdir()
    take.save(target/'motion.npz')
    atomic(target/'replay.json',canonical(direct))
    atomic(target/'settings.json',canonical(opts))
    performance(target/'mix.wav',opts,[take],[r],replay=direct,stems=True)
    cues=json.loads((target/'mix.cues.json').read_bytes())
    check(len([e for e in cues if e['event']=='splash'])>=2 and (target/'mix-stems/footsteps.wav').is_file(),'foley export')
    meta=stage_info(target,opts)
    check(meta==state(target)[1]and meta['frames']==len(take),'movie sources changed')
    print('PASS 角色踏水触球、偏移对照、结构联动、干湿边界与分轨出片数据')
def test_solid(folder):
    from .volume import convex
    from .staging import physics_camera
    import itertools
    n=8
    vertices=[[.15+r*np.cos(i*2*np.pi/n),r*np.sin(i*2*np.pi/n),z]
              for z,r in [(0.,.41),(1.48,.274)] for i in range(n)]
    faces=[list(range(n)),list(range(n,n*2))]+[[i,(i+1)%n,(i+1)%n+n,i+n]for i in range(n)]
    ex=convex(vertices,faces,material='plaster',pieces=27,density=474,seed=64)
    expected=.5*n*np.sin(2*np.pi/n)*1.48*(.41**2+.41*.274+.274**2)/3
    shape=bake(dict(panels=[ex],duration=.15,sub=2),cache=folder)
    check(abs(shape['panels'][0]['volume']-expected)<1.e-6,'convex volume')
    check(not shape.get('plumes') and not shape['stats']['released'],'intact support')
    panel=dict(id='pillar',layout='solid',material='plaster',pieces=46,size=[.72,1.48],depth=.72,
       center=[.15,0,.742],planes=[[np.cos(i*np.pi/4),.024,np.sin(i*np.pi/4),.329]for i in range(8)],
       seed=64,density=497,pinStrength=2.81,strength=1.5)
    case=dict(id='case',position=[.15,.0,1.676],size=[.574,.52,.386],mass=18.,round=.012)
    ball=dict(id='roller',shape='ball',radius=.388,position=[-2.46,.058,.394],mass=89.,material='rubber',
              velocity=[4.9,0.,0.],omega=[0.,4.9/.388,0.])
    data=bake(dict(fps=30,duration=2.6,sub=6,panels=[panel],props=[ball,case]),cache=folder)
    check(data['stats']['released'] and data['stats']['splits'] and data.get('plumes'),'volumetric split missing')
    check(min(p['second'] for p in data['plumes'])>=next(e['second']for e in data['events']if e['type']=='detach'),'premature dust')
    check(all(p['area']>0 and p['life']>0 for p in data['plumes']),'invalid face emitter')
    path=physics_camera({'fps':30},data)
    props=replay(data,np.arange(len(path.eye))/30)
    case_pose=props['case']
    check(case_pose[0,2]-case_pose[-1,2]>.63,'lost support did not move cargo')
    corners=np.array(list(itertools.product((-1.,1.),repeat=3)))*(.5*np.array(case['size']))
    extent=case_pose[:,None,:3]+corners@transpose(matrix(case_pose[:,3:]))
    check(path.inspect(extent,margin=.075)['clipped_frames']==0,'auto camera clipped falling load')
    print('PASS 凸体切分、封闭断面、承重转移、断口扬尘和落点构图')

def test_tools(folder):
    from .review import best_lag,intervals
    from launch import payload
    rng=np.random.default_rng(675)
    snd=rng.integers(-1000,1000,7200,dtype='i2')
    for shift in (-587,-1,0,789):
        test=np.pad(snd,(928+shift,928-shift))
        lag,score=best_lag(test,snd)
        check(lag==shift and score>.999999,'PCM correlation lag')
    check(best_lag(snd,np.zeros(720,'i2'))is None,'claimed sync on silence')
    check(intervals([True,True,False,False,True],10,2)==[[0.,.2]],'frame interval')
    content=canonical(dict(text='机位'*20000))
    with payload(folder,content)as arg:
        temp=Path(arg[1:])
        check(arg[0]=='@'and temp.read_bytes()==content,'long shot manifest')
    check(not temp.exists(),'stale manifest')
    print('PASS 采样偏移、静音误判、帧区间和长参数传递')

def test_tempo(folder):
    from .tempo import Clock,pcm,apply_output
    from .movie import stage_info
    from .cache import atomic
    import wave
    spec=dict(center=.843,width=.423,fade=.141,rate=.25)
    clock=Clock(84,30,spec);n=clock.frames
    check(n>84 and clock.samples[0]==0. and abs(clock.samples[-1]-83.)<1.e-8,'tempo truncated the clip')
    check(np.min(np.diff(clock.samples))>.233 and np.max(np.diff(clock.samples))<1.0001,'non-monotone clock')
    t=np.linspace(-1,85,613)
    check(np.max(abs(clock.physical(clock.present(t))-t))<1.e-7,'tempo is not invertible')
    js=ENGINE.parent/'WebGL2'/'shot-clock.js'
    script="const C=require(process.argv[1]),v=new C(84,30,JSON.parse(process.argv[2]));console.log(JSON.stringify(Array.from({length:v.frames},(_,i)=>v.physical(i/30)*30)))"
    values=json.loads(subprocess.check_output(['node','-e',script,str(js),json.dumps(spec)]))
    check(len(values)==n and np.max(abs(np.array(values)-clock.samples))<1.e-6,'browser tempo differs')
    original=np.zeros((84*1600,2),'<i2')
    original[int(.856*48000),0]=24000;original[int(2.301*48000),1]=24000
    new=pcm(original,clock)
    check(np.max(abs(np.argmax(new,axis=0)-np.array([clock.second(t)*48000 for t in (.856,2.301)])))<1.3,'tempo PCM marker')
    check(np.array_equal(original,pcm(original,Clock(84,30))),'identity clock altered audio')
    q=folder/'linked'
    if (q/'replay.json').is_file():
        from .acoustics import render
        src=json.loads((q/'replay.json').read_bytes())
        for mode in ('events','tape'):
            opts=dict(type='physics',tempo=dict(spec,audio=mode),fps=30,audio=True,stems=True)
            shot=folder/mode;shot.mkdir();atomic(shot/'replay.json',canonical(src));atomic(shot/'events.json',canonical(src['events']))
            render(src,shot/'mix.wav',tempo=opts['tempo'],stems=True)
            c=Clock(round(src['duration']*30),30,opts['tempo'])
            apply_output(shot,c,opts)
            meta=stage_info(shot,opts)
            for path in [shot/'mix.wav',*(shot/'mix-stems').glob('*.wav')]:
                with wave.open(str(path),'rb')as wav:check(wav.getnframes()==1600*meta['frames'],'unequal mix and stems')
            cues=json.loads((shot/'mix.cues.json').read_bytes())
            check(all(abs(v['sample']-48000*v['start'])<.501 for v in cues),'sample cue mismatch')
    print('PASS 局部慢放、浏览器与 Python 时间互转、拟音瞬态和整轨变速')

def test_pose_layer():
    from .pose import adjust
    rigged=generate(ACTORS['crew'][1])
    rig=rigged.rig;source=create_action(rigged,'brake')[0]
    original=source.transforms.copy()
    edits=[dict(side='r',second=34/30,offset=[.092,.083,.18],elbow=32.,roll=-25.,radius=.38)]
    posed=adjust(source,rig,edits)
    check(np.array_equal(source.transforms,original),'source was mutated')
    for k in ['pelvis','head','hand_l','foot_l','foot_r','spine_02']:
        check(np.array_equal(source.transforms[:,source.index[k]],posed.transforms[:,posed.index[k]]),'unrelated bone changed')
    row=posed.point('hand_r')[34]-source.point('hand_r')[34]
    check(.13<row[2]<.235 and row[1]<.05 and posed.info['pose_fit']['r']['clearance']>0,'hip avoidance or vertical intent lost')
    check(inspect(posed,rig)['length_error_mm']<.002,'arm adjustment changed segment lengths')
    check(np.array_equal(posed.transforms[:22],original[:22])and np.array_equal(posed.transforms[47:],original[47:]),'edit escaped radius')
    carry=create_action(rigged,'haul')[0]
    try:adjust(carry,rig,[dict(side='l',second=.5,elbow=-10.)])
    except ValueError:pass
    else:raise ValueError('conflicting grip constraint was lost')
    print('PASS 手腕与肘向、衣物避让、过渡范围、独立侧和握持保护')

def run():
    with tempfile.TemporaryDirectory(prefix='miniature-check-')as t:
        folder=Path(t)
        test_actors(folder);test_structure(folder)
        test_shared_motion(folder);test_relief();test_linked(folder)
        test_solid(folder);test_tools(folder);test_tempo(folder);test_pose_layer()
    print('PASS 微缩世界动力学检查完成')

