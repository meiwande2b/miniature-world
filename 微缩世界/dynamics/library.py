"""Built-in studio examples. No actors, paths, lighting or timing from a production film."""
from .human import generate
from .retarget import read,raw
from .contact import solve,Options
from .movement import flight,Payload
from .detail import expression
from .handles import carry
from .grasp import Rail
from .math3 import step
from .cache import *
from . import webpack as web
import time,io
ACTORS={
 'crew':('工装',dict(style='crew',height=1.812,definition=.57,jawline=.52,cheekbones=.4,maturity=.58,shape='square',hair='short04')),
 'track':('运动服',dict(style='track',height=1.662,arm_ratio=.971,leg_ratio=.977,shoulders=.958,shape='oval',cheekbones=.41)),
 'winter':('夹克',dict(style='winter',height=1.963,maturity=.67,shoulders=1.112,arm_ratio=1.038,leg_ratio=1.046,
             definition=.75,muscle=.81,face='caucasian',jawline=.58,shape='square',hair='short02')),
}
ACTIONS={
 'brake':dict(title='快跑急停',clip='Male1_C02',start=10),
 'jump':dict(title='助跑跨越',clip='Male1_B18',start=106),
 'carry':dict(title='双手搬箱',clip='Male1_A5',start=60),
 'haul':dict(title='扣握提箱',clip='Male1_B19',start=36),
 'walk':dict(title='自然步行',clip='Male1_B3',start=14),
 'sand':dict(title='软地脚印',clip='Male1_B3',start=57),
 'crouch':dict(title='跑动下蹲',clip='Male1_C26',start=89),
 'turn':dict(title='侧转变向',clip='Female1_B09',start=96),
 'portrait':dict(title='面部表演',clip='Male1_A1',start=41,last=5.6),
 'look':dict(title='视线与表情',clip='Male1_A4',start=31,last=5.4),
}
def create_action(model,name,fps=30):
    spec=ACTIONS[name]
    tr=read(spec['clip'],fps=fps,last=spec.get('last'))
    if name=='haul':tr=tr.trim(round(119*fps/30),min(len(tr),round(269*fps/30)))
    if name=='sand':tr=tr.trim(round(5*fps/30),round(116*fps/30))
    rig=model.rig;pre=raw(rig,tr)
    args={};load=None
    face={'lips':.193}
    if name in ('brake','jump','crouch'):
        face.update(focus=.344,nostril=.421,part=.21,jaw=.065,squint=.148)
        args['grip']={'l':.64,'r':.64}
    elif name=='carry':
        load=carry(rig,solve(rig,tr,options=Options(avoidance=0.)),round(62*fps/30),name='crate')
        args.update(payload=Payload(load.position,10.,load.weight),handles=load.handles,focus=load.position)
        face.update(focus=[(.3,.136),(1.6,.37),(2.43,.62),(3.51,.33)],strain=[(.1,0),(1.9,.087),(2.454,.389),(3.936,.042)])
    elif name=='haul':
        load=carry(rig,solve(rig,tr,options=Options(avoidance=0.)),round(37*fps/30),size=(.31,.322,.296),name='rail_case',
                   grasp_height=.503,ease=.347,rail=Rail())
        t=np.arange(len(tr))/fps;focus=load.position.copy()
        focus[:,0]+=step(1.8,2.61,t)*2.83;focus[:,2]+=step(1.8,2.61,t)*.28
        args.update(payload=Payload(load.position,13.,load.weight),handles=load.handles,focus=focus)
        face.update(focus=[(.1,.3),(1.21,.488),(2.7,.231),(4.98,.087)],
                    strain=[(0,.009),(1.044,.052),(1.56,.395),(2.322,.197),(4.152,.077)])
    elif name=='portrait':
        # Slight gaze lead, an asymmetric greeting and a controlled shift of attention.
        t=np.arange(len(tr))/fps
        look=(step(.432,1.039,t)-step(2.347,2.733,t))*.79-(step(2.832,3.279,t)-step(4.613,5.198,t))*.61
        target=np.column_stack([t*0+2.02,look-.432,rig.height-.056-.328*step(2.37,2.67,t)*step(3.29,2.93,t)])
        args['attention']=dict(target=target,weight=.474,nod=4.4*np.exp(-((t-1.718)/.21)**2))
        face.update(smile=[(0,.02),(.94,.16),(1.438,.57),(1.903,.413),(2.42,.01)],
             jaw=[(0,.025),(1.471,.091),(2.51,.027),(3.021,.216),(3.846,.013)],
             wide=[(0,.045),(2.444,.02),(2.935,.61),(3.417,.37),(3.87,0.)],
             focus=[(0,0.),(3.353,.045),(3.97,.635),(4.72,.345),(5.58,.024)],
             squint=[(.0,.05),(1.63,.158),(2.32,0.),(3.75,.061),(4.13,.235),(5.5,.01)],
             brow=[(0,.031),(1.47,.161),(2.11,0.),(2.94,.42),(3.47,.028)])
    elif name=='look':
        face.update(smile=[(0,0),(.52,.41),(1.167,.127),(1.981,.05),(2.14,0),(4.3,.39),(4.94,.035)],
              wide=[(0,0),(1.41,.12),(1.8,.477),(2.51,.02)],focus=[(0,0),(2.34,.12),(2.94,.62),(3.7,.17)],
              jaw=[(.1,.021),(1.44,.04),(1.719,.236),(2.164,.039)],brow=[(.82,.05),(1.65,.472),(2.53,0.)])
    args.setdefault('grip',{'l':.241,'r':.26})
    args['channels']=expression(len(tr),fps,keys=face)
    if name=='sand':
        from .footprints import soft
        tk=soft(rig,tr,sink=.027,**args).take
    else:tk=solve(rig,tr,**args)
    if name=='jump':tk=flight(tk,rig)
    return tk,pre,load

def build_library(directory,*,actors=None,actions=None,detail=1,resolution=1024):
    folder=Cache(directory)
    include_pairs=actions is None and actors is None
    actors=actors or ACTORS;actions=actions or ACTIONS
    deps=[HERE/(x+'.py') for x in ['math3','capture','contact','clearance','human','retarget','movement','detail','fitting','handles','grasp','ground','footprints','attention','camera','webpack','library']]
    geometry=sources({'detail':detail,'res':resolution},[p for p in deps if p.stem in ('human','math3','detail','fitting','webpack','clearance')])
    base=sources({},deps)
    sources_dir=ENGINE/'assets'/'human'
    manifest=[[p.relative_to(sources_dir).as_posix(),p.stat().st_size,p.stat().st_mtime_ns]for p in sorted(sources_dir.rglob('*'))if p.is_file()]
    stamp=digest(canonical(manifest))
    output={'actors':[],'actions':[dict(id=k,**ACTIONS[k])for k in actions]}
    models={}
    for who in actors:
        label,spec=ACTORS[who]
        model=None;start=time.perf_counter()
        key=digest(canonical((geometry,stamp,spec)))
        mesh=folder.read('web',key,'mesh')
        if mesh is None:
            model=generate(spec);mesh=web.compressed(web.mesh(model,detail=detail,resolution=resolution)).encode('ascii')
            folder.write('web',key,'mesh',mesh)
        body={'id':who,'title':label,'height':spec['height'],'mesh':mesh.decode('ascii'),'clips':{}}
        for name in actions:
            take=sources((key,base,ACTIONS[name]),list((ENGINE/'assets'/'mocap').glob(ACTIONS[name]['clip']+'_*.bvh.gz')))
            item=folder.read('web',take,'clip')
            if item is None:
                if model is None:model=generate(spec)
                tk,pre,load=create_action(model,name)
                item=web.compressed(web.motion(model,tk,before=pre,load=load,label=name,start=ACTIONS[name]['start'])).encode('ascii')
                folder.write('web',take,'clip',item)
            body['clips'][name]=item.decode('ascii')
        output['actors'].append(body)
        if model is not None:models[who]=model
        print('WebGL2',who,len(actions),'clips',round(time.perf_counter()-start,2),'s',flush=True)
    from .face import options
    output['face']=options()
    if include_pairs:
        from .coupling import trial,framing,contact_config
        if 'crew'not in models:models['crew']=generate(ACTORS['crew'][1])
        performer=models['crew']
        tk,_,_=create_action(performer,'brake')
        stage=trial(performer.rig,tk)
        output['relay']=dict(actor='crew',action='brake',params=stage,simulation=contact_config(performer.rig,tk,stage),
                             camera=framing(tk,stage,performer.rig))
        from .cooperate import paired
        from .cache import canonical as encode
        import json
        output['actions'].append(dict(id='team',title='双人抬箱',clip='Male1_A5 + Female1_A05',start=83))
        for i,person in enumerate(output['actors']):
            who=person['id'];partner=output['actors'][(i+1)%len(actors)]['id']
            key=sources([base,stamp,ACTORS[who],ACTORS[partner]],[HERE/'cooperate.py',
                            *[p for tag in ('Male1_A5','Female1_A05')for p in (ENGINE/'assets/mocap').glob(tag+'_*.bvh.gz')]])
            item=folder.read('web',key,'duo')
            if item is None:
                for k in (who,partner):
                    if k not in models:models[k]=generate(ACTORS[k][1])
                team=paired(models[who].rig,models[partner].rig)
                bundle=dict(partner=partner,stats=team.stats,events=team.events())
                for j,k in enumerate((who,partner)):
                    bundle['secondary'if j else 'primary']=web.compressed(web.motion(models[k],team.takes[j],
                            before=team.raw[j],load=team if not j else None,label='team',start=83))
                item=encode(bundle)
                folder.write('web',key,'duo',item)
            person['team']=json.loads(item)
    return output

def avatar_library(directory,avatar):
    """Prepare a local lab around a user's own fitted actor, preserving the original proportions."""
    from .avatar import Avatar
    from .face import options,MORPHS
    from .coupling import trial,framing,contact_config
    from pathlib import Path
    model=Avatar.open(avatar)
    key=digest(model.mesh)
    ident='model-'+key[:12]
    label=Path(model.meta['source']).stem[:36]
    body=dict(id=ident,title=label,height=model.rig.height,mesh=web.compressed(model.mesh),clips={})
    result={'actors':[body],'actions':[],'face':options(),'avatar':Path(avatar).name,'avatar_key':key}
    found=model.meta.get('animated')
    if found is None:
        size=int.from_bytes(model.mesh[:4],'little')
        start,count=model.meta['delta']
        active=np.frombuffer(model.mesh,dtype='<f2',offset=4+size+start,count=count).reshape(-1,4)[:,3]
        found=[key for i,key in enumerate(web.CONTROLS)if np.any(active==i)]
    result['morphs']=[n for n in found if n in MORPHS]
    cache=Cache(directory)
    start=time.perf_counter()
    # The take is a function of the rest rig, support footprint and limb
    # envelope. A name change, texture edit or alternate short haircut can
    # share it; new hair bones or a different shoe patch must invalidate it.
    # Keep the visible actor id keyed to the *whole* mesh.
    base=sources(dict(take=2,rig=model.rig.as_dict()),[HERE/(x+'.py')for x in ['library','face','avatar','capture','retarget','movement','contact',
                               'handles','grasp','clearance','detail','math3','human','fitting','ground','footprints','attention','webpack','camera']])
    for name,spec in ACTIONS.items():
        if name=='haul' and any(k+'_01_'+s not in model.rig.index for k in ('thumb','index','middle','ring','pinky')for s in 'lr'):continue
        tag=sources((base,spec),list((ENGINE/'assets'/'mocap').glob(spec['clip']+'_*.bvh.gz')))
        stored=cache.read('web',tag,'avatar')
        if stored is None or name=='brake':
            tk,pre,load=create_action(model,name)
            if name=='brake':
                stage=trial(model.rig,tk)
                result['relay']=dict(actor=ident,action=name,params=stage,simulation=contact_config(model.rig,tk,stage),
                                     camera=framing(tk,stage,model.rig))
            if stored is None:
                stored=web.compressed(web.motion(model,tk,before=pre,load=load,label=name,start=spec['start'])).encode('ascii')
                cache.write('web',tag,'avatar',stored)
        body['clips'][name]=stored.decode('ascii')
        result['actions'].append(dict(id=name,**spec))
    print('External rig',label,len(body['clips']),'actions',round(time.perf_counter()-start,2),'s',flush=True)
    return result

