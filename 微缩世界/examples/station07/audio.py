"""Bay 07. Stereo mechanical and contact cues timed to the solved take and structural clock."""
from pathlib import Path
import sys,json
EX=Path(__file__).resolve().parent
sys.path.insert(0,str(EX.parents[1]))
import numpy as np
from prepare import drop_camera,PARTS,FPS
from dynamics.acoustics import Sound,Listener,layers,resonator,read_pcm
from dynamics.retarget import Take
from dynamics.math3 import step
from soundstage import SR,clock,ends,norm,filter_hz,osc,sample

def dock(s):
    t=s.mix.time
    s.atmosphere(.413,0.)
    # Distant ventilation fans are independent of the close foley.
    for i in range(2):
        v=.047*s.mix.noise(len(t),41,242)+.207*s.mix.noise(len(t),91,436)
        fan=s.mix.noise(len(t),1214,3844)*.045
        wobble=.121*np.sin(1.3*t+i*.063)
        gear=.076*osc(77.363+wobble,.37*i)+.047*osc(122.623+.1*wobble,.83*i)
        v=(v+fan+gear)*(.924-.237*np.sin(.875*t+i*.7)+.104*np.sin(4.71*t+.4*i))
        s.mix.bed('harbour')[:,i]+=v*.0267
        a=read_pcm(s.library/'loop_water_02.wav')
        wet=s.mix.bed('shore')[:,i]
        base=sample(a,speed=.694+.044*i)
        offset=round(SR*(-1.858+i*1.3))
        while offset<len(wet):
            hit=norm(ends(filter_hz(base,61,5268),.838,1.183))
            n=min(len(hit)+min(0,offset),len(wet)-max(0,offset))
            wet[max(0,offset):max(0,offset)+n]+=hit[max(0,-offset):max(0,-offset)+n]
            offset+=len(hit)-round(1.418*SR)
        wet*=.016+.014*step(8.5,9.33,t)+.108*step(10.8,11.84,t)*(1.-.687*step(11.97,14.7,t))
    # Low, distant harmonic stack. No voice or speaker UI.
    u=clock(2.77);tone=96.9+.447*np.sin(u*2.7)-3.3*step(1.08,2.6,u)
    airy=s.mix.noise(len(u),149,814)*.095
    for freq in (1.,1.502):
        horn=osc(tone*freq)+osc(tone*freq*2.001)*.359+osc(tone*freq*3.02)*.088+airy
        s.mix.add('harbour',.235,ends(norm(horn),.286,1.958),-36.4,pan=-.463,wet=.178)
    s.mix.bed('harbour')[:]*=(1.-.65*step(14.47,14.987,t))[:,None]

def scene(job,stems=False):
    job=Path(job)
    locations=[];targets=[]
    for part in ('run','lift'):
        with np.load(job/(part+'-camera.npz'))as d:
            locations.append(d['eye']);targets.append(d['aim'])
    camera=drop_camera()
    listener=Listener(np.vstack(locations+[camera.eye]),np.vstack(targets+[camera.aim]),FPS)
    s=Sound(sum(PARTS.values())/FPS,seed=671,listener=listener,room=.208)
    dock(s)
    t0=0.
    for name in ('run','lift'):
        take=Take.load(job/(name+'.npz'))
        for e in take.events:
            a={**e,'second':e['second']+t0}
            sec=a['second'];p=a['position']
            if e['type']=='footstep':
                s.emit(a)
                if name=='run'and -6.01<p[0]<-1.67:
                    v=s.hit('splash_',s.rng.uniform(1.05,1.257))
                    s.source('wetSteps',sec+.014,ends(v[:int(.253*SR)],.001,.083),-23.6,p,'puddle',e['side'])
                if name=='lift'and sec>6.2:
                    sound=layers([(s.hit('impactGeneric_light',.63),0,.47),(s.textile(.174),.031,.33)])
                    s.source('foley',sec+.056,sound,-34.7,p,'case',e['side'])
            elif e['type']=='grasp':
                # The latch meets the thumb 3 frames before full palm contact.
                hit=layers([(s.hit('impactGeneric_light',.71),0.,.795),(s.hit('bfh1_wood_hit',.91),.021,.57),
                            (resonator(133.,.113),.005,.73)])
                s.source('foley',sec-.092+(.028 if e['side']=='l'else 0),hit,-20.3,p,'grasp',e['side'])
        if name=='lift':
            path=np.load(job/'case.npz')['position']
            z1=int(np.argmax(path[:,2]>.154))
            raised=int(np.argmax(path[:,2]>.863))
            s.source('foley',t0+z1/FPS,s.impact('resin',6.,13.,.42),-16.43,path[z1],'lift')
            s.source('foley',t0+raised/FPS,s.hit('bfh1_wood_hit',.743),-24.16,path[raised],'settle')
            for i in [16,25,42,57]:
                s.source('clothing',t0+i/FPS,s.textile(.367),-27.8 if i!=42 else -23.4,take.point('spine_02')[i],'bend')
        t0+=len(take)/FPS
    replay=json.loads((job/'drop.json').read_bytes())
    stretch=replay['fps']/FPS
    events=[{**e,'second':e['second']*stretch+t0}for e in replay['events']]
    release=next(x for x in events if x['type']=='free')
    impact=next(x for x in events if x['type']=='crack')
    wet=next(x for x in events if x['type']=='splash'and x['id']=='case07')
    p=release['position'];at=release['second'];strike=impact['second']
    s.source('hoist',t0+.012,s.slide(.738),-16.8,(-.35,.07,1.55),'slide')
    clamp=layers([(s.hit('impactGeneric_light',.54),.0,.91),(s.hit('bfh1_wood_hit',.511),.012,.46),
                  (resonator(135.,.237),0.,.54),(s.hit('impactMetal_medium',.39),.018,.123)])
    s.source('hoist',t0+.732,clamp,-18.1,p,'clamp')
    s.source('hoist',at,clamp,-15.6,p,'release')
    s.source('hoist',at+.012,ends(s.mix.noise(round(.28*SR),807,7281),.021,.237),-22.54,p,'air_release')
    s.source('hoist',at+.21,s.slide(.247),-26.63,p,'open')
    s.source('hoist',t0+52./FPS,s.slide(1.591,rate=.678),-31.58,p,'withdraw')
    u=clock(strike-at)
    s.source('air',at,ends(s.mix.noise(len(u),74,478)*step(.063,.81,u)**1.2,.1,.013),-15.43,p,'fall')
    # Merge only secondary chatter. Preserve the first fracture and the case's own water entry.
    choices=[e for e in events if e['type']in ('impact','crack','detach','splash') and e.get('id')!='case07'
             and (e['type']!='impact'or e.get('impulse',0.)>.784)]
    s.add_replay(choices,max_voices=2)
    where=impact['position']
    s.source('thud',strike,resonator(61.,.364,seed=73),-11.87,where,'low')
    foam=layers([(s.hit('splash1_',.581),.0,.847),(s.hit('splash2_',.673),.064,.688),
                 (s.hit('splash_',.724),.175,.385)])
    s.source('water',wet['second'],foam,-12.54,wet['position'],'splash','case07')
    for i,u in enumerate([.569,.827,1.134,1.365,1.834,2.428,2.963]):
        where=s.rng.uniform([-.46,-.39,.175],[.39,.37,.215])
        t=wet['second']+u
        v=s.hit('splash_0' if i<3 else 'splash_1',s.rng.uniform(1.,1.721))
        drop=ends(v[:int(SR*.233)],.0017,.071)
        s.source('drips',t,drop,-24.-u*2.34,where,'drip')
    s.mix.duck('impact',{'water':2.46,'debris':1.7,'shore':3.6},anticipation=.024,hold=.042)
    return s.complete(job/'mix.wav',stems=stems,gains={'water':.81,'clothing':.686,'footsteps':.836,'debris':.83,'breakage':.957,'air':.88})
if __name__=='__main__':scene(Path(sys.argv[1]),'--stems'in sys.argv)

