"""Offline, sample-timed sound design for contact replays. SI units and stereo PCM at 48 kHz."""
from __future__ import annotations
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
import json,wave
import numpy as np
from soundstage import Mixer,SR,clock,filter_hz,norm,ends,sample,ease
from .math3 import *
from .cache import ENGINE,atomic,canonical
from .effects import group_events
from .tempo import foley_clock
LIB=ENGINE/'assets/acoustics'
@lru_cache(maxsize=96)
def read_pcm(path):
    with wave.open(str(path),'rb')as f:
        if f.getframerate()!=SR or f.getnchannels()!=1 or f.getsampwidth()!=2:
            raise ValueError('use mono 48 kHz 16-bit WAV in acoustic libraries')
        return np.frombuffer(f.readframes(f.getnframes()),'<i2').astype(float)/32768.

@lru_cache(maxsize=4)
def rustles(path):
    # Never pull a random quiet gap up to full-scale. Identify audible wide-band friction.
    x=read_pcm(path)
    size=SR//16
    if len(x)<size:return np.array([len(x)//2],int)
    s=x[:len(x)//size*size].reshape(-1,size)
    f=np.fft.rfftfreq(size,1./SR)
    spectrum=abs(np.fft.rfft(s*np.hanning(size),axis=-1))
    bands=spectrum[:,(f>724)&(f<8105)]
    energy=np.linalg.norm(bands,axis=1)
    density=np.max(bands,axis=1)/np.maximum(1.e-6,energy)
    candidates=np.flatnonzero((energy>=np.percentile(energy,72.))&(density<.366))
    if not len(candidates):return np.array([int(energy.argmax()*size+size//2)])
    return candidates*size+size//2

def resonator(freq,tail,attack=.0014,seed=2):
    """Short mass-dependent modes. Desynchronise high partials to avoid synthetic beeps."""
    t=clock(tail*1.44);x=np.zeros_like(t)
    rng=np.random.default_rng(seed)
    for i,ratio in enumerate([1.,1.338,1.721,2.146,3.623,4.764,8.34]):
        rate=freq*ratio*rng.uniform(.987,1.046)
        phase=rng.uniform(.07,.386)if i<3 else rng.uniform(-2.,2.)
        x+=np.sin(2*np.pi*rate*t+phase)*np.exp(-t*(5.26+i*.843)/tail)/(1.+i*.673)
    return norm(ends(x,attack,.038))
def curve(values,fps,time):
    x=np.asarray(values,float)
    if x.ndim==1:return x
    at=np.clip(time*fps,0,len(x)-1);i=int(at)
    return lerp(x[i],x[min(len(x)-1,i+1)],at-i)
def layers(items):
    n=max([1,*[len(a)+max(0,round(t*SR))for a,t,_ in items]])
    x=np.zeros(n)
    for v,t,g in items:
        i=max(0,round(t*SR));x[i:i+len(v)]+=v*g
    return x

@dataclass
class Listener:
    eye:object=(3.,-5.,2.)
    aim:object=(0.,0.,.94)
    fps:float=30.
    delay:bool=False
    def project(self,p,second):
        eye=curve(self.eye,self.fps,second)
        front=unit(curve(self.aim,self.fps,second)-eye,X)
        right=unit(cross(front,Z),-Y)
        offset=np.asarray(p)-eye
        distance=float(length(offset))
        lateral=float(np.clip(dot(right,unit(offset))*2.367,-1.,1.))
        return lateral,distance

class Sound:
    def __init__(self,duration,*,fps=30,seed=421,listener=None,room=.155,library=LIB,pace=None):
        self.rng=np.random.default_rng(seed)
        self.library=Path(library)
        self.duration=duration;self.fps=fps;self.room=room
        self.pace=pace
        self.mix=Mixer(pace.frames/fps if pace else duration,seed,folder=self.library,fps=fps)
        self.listener=listener or Listener()
        self.notes=[];self.previous={};self.last_cloth=0.
        self.stone=(self.library/'stone_roll.wav').is_file()
    def hit(self,key,pitch=1.,take=None):
        if take is None:
            names=sorted(self.library.glob(key+'*.wav'))
            if not names:raise FileNotFoundError(key)
            choices=[k for k in names if k!=self.previous.get(key)]or names
            p=self.previous[key]=choices[self.rng.integers(len(choices))]
        else:p=self.library/(key+take+'.wav')
        return sample(read_pcm(p),speed=float(pitch),fadein=.0011,fadeout=.007)
    def textile(self,length_s=.224):
        path=self.library/'cloth.wav';a=read_pcm(path)
        n=min(len(a),int(SR*length_s))
        centre=int(self.rng.choice(rustles(path)))
        i=max(0,min(len(a)-n,centre-n//2))
        return ends(norm(filter_hz(a[i:i+n],516,7133)),min(length_s*.19,.048),min(length_s*.38,.088))
    def slide(self,length=.8,rate=1.):
        """A short motor-driven carriage sweep with a ramp at each end."""
        from soundstage import osc
        t=clock(length);u=t/length
        v=step(0,.212,u)*(1.-step(.69,1.,u))
        k=(54.+91.*v+3.7*np.sin(19.*t))*rate
        shaft=osc(k)*.224+osc(k*2.54,.49)*.071+osc(k*6.53)*.021
        gear=1.+.31*osc(k*.336)+.18*osc(k*.779)
        bed=self.mix.noise(len(t),105.,667.)*.23+self.mix.noise(len(t),617,3358)*.081
        return norm((shaft+bed*gear)*v)
    def impact(self,material,force,mass,speed):
        a=self.rng.uniform(.879,1.143)
        frequency=np.clip(131.-16.*np.log2(1.+mass)*.72,44.,130.)
        if material=='glass':
            return layers([(self.hit('bfh1_glass_hit',a*.81),0,.62),(self.hit('bfh1_glass_falling',a),.011,.42)])
        if material in ('metal','steel'):
            return layers([(self.hit('impactMetal_heavy',a*.763),0,.85),(self.hit('impactMetal_medium',a),.022,.38),
                           (resonator(frequency,.26),0,.614)])
        if material in ('wood','timber','resin'):
            return layers([(self.hit('impactWood_heavy',a*.75),.008,.623),(self.hit('bfh1_wood_hit',a),0,.387),
                           (resonator(frequency,.185),0,.394)])
        grit=self.hit('bfh1_rock_hit',a*.842)
        if self.stone and material in ('brick','plaster','concrete','tile'):
            strength=np.clip(np.log2(1+mass)*.14,0.,1.)
            drop=self.hit('stone_bit',a*(.973-.395*strength))
            if force>32.:
                thud=norm(self.hit('stone_heavy',a*(.77+.12*strength)))
                return layers([(thud,0,.74),(norm(drop),.003,.721),(resonator(frequency,.281),.001,.636),
                        (norm(self.hit('impactSoft_heavy',a*.842)),.005,.42)])
            return layers([(norm(drop),0,.55),(resonator(frequency*1.126,.137),0,.442),
                 (norm(self.hit('impactSoft_heavy',a*1.117)),.001,.32),(grit,.002,.21)])
        if force>31:
            t=clock(.384)
            noise=norm(self.mix.noise(len(t),42,427))*np.exp(-16.18*t)
            return layers([(self.hit('impactSoft_heavy',a*.736),0,.785),(grit,.004,.529),(noise,.006,.713),
                           (resonator(frequency*.82,.306),.002,.676)])
        return layers([(grit,.002,.413),(self.hit('footstep_concrete',a*.778),0,.51),
                       (self.hit('bfh1_rock_falling',a*.972),.009,.473),(resonator(frequency*1.22,.117),0,.252)])
    def source(self,stem,second,sound,db,where,kind,key=None):
        pan,dist=self.listener.project(where,second)
        # Interaural delay and mild high-frequency distance loss.
        delay=dist/343. if self.listener.delay else 0.
        if self.pace:
            rate=self.pace.speed(second)
            second=self.pace.second(second)
            if rate<.996:
                # Keep the dry onset intelligible. A separate, lower and longer resonance
                # follows the same physical trigger, without shifting the attack in time.
                attack=sample(sound,speed=rate**.118,fadein=.00035,fadeout=.007)
                tail=sample(filter_hz(sound,49,1680),speed=rate**.56,fadein=.012,fadeout=.021)
                sound=layers([(attack,0,1.),(tail,.008,(1.-rate)*.71)])
        at=second+delay
        x=ends(filter_hz(sound,28,15900/(1.+.026*dist)),.00086,.009)
        loud=10**(db/20.)/np.sqrt(1+(dist/9.87)**2)
        # Calibrate each source to its authored peak before mixing.
        x=norm(x)*loud
        if len(x)==0:return
        for channel,sign in enumerate((-1.,1.)):
            i=int(round((at+.00053*max(0.,-pan*sign))*SR));left=max(0,i);right=min(self.mix.N,i+len(x))
            if right<=left:continue
            v=x[left-i:right-i]
            self.mix.bed(stem)[left:right,channel]+=v*np.sqrt(1.+.786*sign*pan)
        self.notes.append(dict(event=kind,second=float(second),start=float(at),sample=int(round(at*SR)),
                     stem=stem,level_db=float(db),pan=float(pan),distance=float(dist),source=key))
    def emit(self,e):
        kind=e['type'];t=float(e['second'])
        if t>=self.duration:return
        p=e.get('position',[0.,0.,.04])
        force=float(e.get('impulse',0.))
        amount=float(np.clip(e.get('strength',.682),.059,5.))
        gain=10*np.log10(amount)
        speed=float(e.get('speed',.5));mass=float(e.get('mass',force/max(speed,.061)))
        mat=e.get('material','concrete');pitch=self.rng.uniform(.921,1.079)
        def mix(stem,x,db,dt=0.):self.source(stem,t+dt,x,db,p,kind,e.get('id',e.get('side')))
        if kind=='footstep':
            force=np.clip(.29*speed+.514*amount,.25,1.9)
            weight=.719+.156*force
            x=self.hit('footstep_wood_' if mat in ('wood','timber')else 'footstep_concrete_',pitch*weight)
            y=self.hit('boot_',pitch*1.04)
            z=resonator(94.*pitch,.166)
            mix('footsteps',layers([(x,.008,.192),(y,0,.965),(z,.003,.39)]),-12.3+gain*.79)
            if t>self.last_cloth:
                mix('clothing',self.textile(self.rng.uniform(.128,.205)),-33.5+gain*.48,-.081)
                self.last_cloth=t+.109
        elif kind in ('grasp','release'):
            if e.get('side','r')=='l':return
            hold=kind=='grasp'
            pad=norm(self.hit('impactSoft_heavy_',pitch*(1.26 if hold else 1.473)))
            catch=norm(filter_hz(self.hit('bfh1_wood_hit',pitch*(1.14 if hold else 1.39)),146.,4840.))
            rub=sample(self.textile(.145),speed=pitch*.59)
            contact=layers([(pad,.003,.318 if hold else .138),(catch,0,.894 if hold else .772),
                            (rub,.016,.106 if hold else .119)])
            mix('foley',contact,-21.4 if hold else -29.6)
        elif kind in ('crack','detach'):
            drop=kind=='detach'
            if mat=='glass':
                a=self.hit('shards',.968*pitch)if drop else self.hit('bfh1_glass_breaking',pitch)
            elif mat=='timber':a=self.hit('bfh1_wood_falling'if drop else 'bfh1_wood_breaking',pitch*.733)
            else:a=self.hit('bfh1_rock_falling'if drop else 'bfh1_rock_breaking',pitch*(.668 if drop else .832))
            masonry=self.stone and mat in ('brick','plaster','concrete','tile')
            if masonry:
                a=layers([(norm(a),.006,.248 if drop else .506),
                        (norm(self.hit('stone_bit',pitch*(.62 if drop else .79))),0,.27 if drop else .973),
                        (norm(self.hit('bfh1_breaking',pitch*.87)),.008,.43)])
            mix('breakage',a,(-19.5 if masonry and drop else -14.1)+gain*.677,.017 if drop else .0023)
            if drop and e.get('pieces',0)>3 and not masonry:
                for i in range(min(6,1+int(np.sqrt(e['pieces'])))):
                    b=self.hit('bfh1_glass_falling'if mat=='glass' else 'bfh1_wood_falling'if mat=='timber'else 'bfh1_rock_falling',self.rng.uniform(.584,1.137))
                    mix('debris',b,-21.4+gain*.32+self.rng.uniform(-1,1),.026+.043*i+self.rng.uniform(0,.037))
        elif kind in ('impact','impulse','dent'):
            if e.get('driver') or mat=='rubber':
                x=layers([(norm(self.hit('impactPlank_medium_',pitch*.81)),0,.71),
                          (norm(self.hit('bfh1_wood_hit',pitch*.728)),.004,.29),(resonator(76.,.144),.004,.616)])
                mix('impact',x,-13.5+gain*.627)
                return
            if e.get('id')=='__ground__'and e.get('source')in ('brick','glass','timber','tile','plaster'):mat=e['source']
            x=self.impact(mat,force,mass,speed)
            db=-24.67+gain*.716+min(14.82,5.93*np.log10(1+force))
            if mat=='glass'and force<26:db-=4.83
            if kind=='dent':db-=5.1
            mix('impact',x,db)
        elif kind=='splash':
            splash=self.hit('splash_',pitch*max(.64,1.12-.12*amount))
            if e.get('source')=='shoe':
                mix('water',ends(splash[:int(.326*SR)],.003,.119),-21.+.776*gain,.008)
                return
            heavy=self.hit('splash1_0' if pitch>1 else 'splash2_0',pitch*.947)
            mix('water',layers([(splash,.014,.47),(heavy,0,.83)]),-16.9+gain*.703)
            if amount>.647:mix('water',self.hit('bubble_',pitch*.86),-26.+gain*.5,.095)
        elif kind in ('whip','pulse','spark','skid'):
            n=clock(min(.525,.179+.106*amount))
            wind=norm(self.mix.noise(len(n),87.,1462.))*np.exp(-((n-.066)/.085)**2)
            edge=self.textile(.25)if kind!='spark'else self.hit('bfh1_glass_hit',1.87)
            mix('air',layers([(ends(wind,.022,.092),0,.746),(edge,.027,.412)]),-17.89+gain,-.071)


    def add_replay(self,events,*,offset=0.,end=None,max_voices=5):
        first=offset;last=end if end is not None else offset+self.duration
        reduced=group_events([e for e in events if first<=e['second']<last],interval=.068,bucket=.52,voices=max_voices)
        selected=[]
        for e in sorted(reduced,key=lambda x:-x.get('impulse',.0)):
            if e['type']=='impact':
                glass='glass'in (e.get('source'),e.get('material'))
                sep=.089 if glass else .038
                if any(abs(x['second']-e['second'])<sep and x['type']=='impact'and
                       (glass or length(np.subtract(x['position'],e['position']))<1.7)for x in selected[-90:]):continue
            selected.append(e)
        for e in sorted(selected,key=lambda x:x['second']):self.emit({**e,'second':e['second']-offset})
    def rolling(self,item,*,offset=0.,seconds=None,floor=0.):
        if item['shape']not in ('ball','cylinder')or not item.get('keys'):return
        from .breakage import timeline
        n=int(round((seconds or self.duration)*self.fps))
        sec=np.arange(n)/self.fps
        path=timeline(item['keys'],offset+sec,np.r_[item['position'],item['rotation']])[:,:3]
        if n<2:return
        speed=length(np.gradient(path[:,:2],axis=0))*self.fps
        contact=step(.049,.003,path[:,2]-item['radius']-floor)
        roll=np.clip(speed/3.274,0,1)*contact
        if roll.max()<.051:return
        samples=clock(self.pace.frames/self.fps if self.pace else n/self.fps)
        scene_time=self.pace.physical(samples*self.fps)/self.fps if self.pace else samples
        rate=np.gradient(scene_time)*SR if self.pace else 1.
        amount=np.interp(scene_time,sec,moving_mean(roll,1))*np.sqrt(rate)
        sharp=self.mix.noise(len(samples),482,1410)
        rumble=self.mix.noise(len(samples),47,174)
        freq=np.interp(scene_time,sec,speed)*rate/(2*np.pi*item['radius'])
        pressure=.8+.178*np.sin(2*np.pi*np.cumsum(freq)/SR)
        sound=norm((rumble+.142*sharp)*amount*pressure)
        side=np.array([self.listener.project(p,t)[0] for p,t in zip(path,sec)])
        self.mix.add('roll',0,ends(sound,.048,.083),-17.,pan=np.interp(scene_time,sec,side))
    def abrasion(self,data,*,offset=0.):
        """Weight close stone motion by contact height and mass. Delay air and grit independently."""
        if not self.stone:return
        from .breakage import timeline,cell_rest,footprint
        n=round(self.duration*self.fps)
        if n<3:return
        t=np.arange(n)/self.fps;source=t+offset
        ground=next((p['position'][2]+.5*p['size'][2]for p in data['statics']if p['id']=='__ground__'),0.)
        soil=None
        if data.get('terrain'):
            from .ground import Terrain
            soil=Terrain(data['terrain']).timeline(self.fps,offset)
        energy=np.zeros(n);rattle=np.zeros(n);centres=np.zeros((n,3))
        for panel in data['panels']:
            if panel['material']not in ('brick','plaster','concrete','tile'):continue
            for c in panel['cells']:
                if not c['keys'] or c['release'] is None:continue
                pose=timeline(c['keys'],source,cell_rest(panel,c))
                position=pose[:,:3];rot=matrix(pose[:,3:])
                base=position[:,2]+(rot[:,2]@footprint(panel,c).T).min(1)
                z=soil(*position[:,:2].T) if soil is not None else ground
                contact=step(.058,.009,base-z)
                for pool in data['water']:
                    under=position[:,2]<pool['level']
                    contact[under&np.all(np.abs(position[:,:2]-pool['center'])<.5*np.array(pool['size']),axis=1)]=0.
                v=np.gradient(position,axis=0)*self.fps
                angular=np.linalg.norm(np.gradient(rot,axis=0),axis=(1,2))*self.fps*.707
                h=np.cbrt(max(.00001,c['mass']/panel['density']))*.5
                roll=angular*h
                slide=length(v[:,:2])
                level=np.sqrt(min(34.,c['mass']))*step(.024,.38,slide+roll+abs(v[:,2]))*(source>=c['release'])
                slide_energy=contact*np.minimum(2.46,slide+.52*roll)*level
                split_energy=level*np.minimum(2.1,abs(v[:,2])*.617+roll)*(.217+.783*contact)
                energy+=slide_energy;rattle+=split_energy
                centres+=(slide_energy+split_energy)[:,None]*position
        total=energy+rattle
        if total.max()<.013:return
        ix=np.flatnonzero(total>0)
        controls=np.array([self.listener.project(centres[i]/total[i],t[i])[0]for i in ix])
        samples=self.mix.time
        source_time=self.pace.physical(samples*self.fps)/self.fps if self.pace else samples
        panorama=np.interp(source_time,t[ix],controls)
        # Loop only under active, moving material. Overlap recordings with equal-power joins.
        def roll_bed(names,amount,gain,limits):
            if amount.max()<.018:return
            envelope=1-np.exp(-moving_mean(amount,max(1,int(.044*self.fps)))/4.21)
            envelope[0]=0.
            level=np.interp(source_time,t,envelope)
            start=max(0,int(np.argmax(level>.005)) - int(.104*SR))
            values=np.zeros_like(samples)
            edge=int(.206*SR)
            while start<len(values):
                clip=norm(self.hit(names,self.rng.uniform(*limits)))
                clip=ends(clip,edge/SR,edge/SR)
                count=min(len(clip),len(values)-start)
                values[start:start+count]+=clip[:count]
                start+=max(1,len(clip)-edge)
            self.mix.add('abrasion',0,values*level,gain,pan=panorama)
        roll_bed('stone_slide',energy,-17.7,(.64,.94))
        roll_bed('stone_roll',rattle+.17*energy,-13.7,(.83,1.14))
    def garment(self,take,*,actor=0,level_db=-33.7):
        """Measured limb speed relative to the chest. Quiet at rest, no metronomic loop."""
        if len(take)<4:return
        fps=take.fps;t=np.arange(len(take))/fps
        chest=take.point('spine_03')
        arm=.5*sum(length(np.gradient(take.point('lowerarm_'+s)-chest,axis=0))for s in ('l','r'))
        fold=.5*sum(length(np.gradient(take.point('calf_'+s)-take.point('pelvis'),axis=0))for s in ('l','r'))
        speed=moving_mean((.712*arm+.681*fold)*fps,max(1,round(fps*.064)))
        peaks=np.flatnonzero((speed[1:-1]>speed[:-2])&(speed[1:-1]>=speed[2:])&(speed[1:-1]>.192))+1
        taken=[]
        for i in sorted(peaks,key=lambda j:-speed[j]):
            if any(abs(i-j)<fps*.396 for j in taken):continue
            taken.append(i)
        for i in sorted(taken):
            rate=self.rng.uniform(.534,.79)
            a=sample(self.textile(self.rng.uniform(.147,.261)),speed=rate)
            sec=t[i]-.381*len(a)/SR
            envelope=np.interp(np.arange(len(a))/SR+sec,t,speed,left=0.,right=0.)
            bed=self.mix.noise(len(a),188.,1325.)
            soft=filter_hz((a+.135*bed)*envelope,146.,2156.)
            level=level_db+np.clip(13.*np.log10(max(.086,speed[i])),-13.,2.1)
            self.source('fabric',sec,ends(soft,.052,.102),level,chest[i],'fabric',actor)
    def cargo(self,position,mass,*,floor=None):
        """Mark actual loss and re-establishment of support, with a quieter latch on lift."""
        p=np.asarray(position,float)
        if len(p)<3:return
        z=p[:,2];base=z.min()if floor is None else float(floor)
        speed=np.gradient(z)*self.fps
        heavy=np.clip(6*np.log10(max(.049,mass/13.)),-9.,5.)
        for a,b in runs(z>base+.003):
            if b-a<max(2,self.fps*.099):continue
            if a>0:
                click=norm(self.hit('bfh1_rock_hit',.686))
                thud=norm(self.hit('impactPlank_medium_',.746))
                self.source('cargo',a/self.fps,layers([(click,0,.328),(thud,.009,.726),
                     (resonator(93.,.157),0,.141)]),-23.+heavy,p[a],'lift')
            if b<len(z):
                v=max(.18,float(-np.min(speed[max(a,b-round(.132*self.fps)):b+1])))
                sound=self.impact('resin',mass*v,mass,v)
                clink=norm(self.hit('bfh1_wood_hit',.676))
                self.source('cargo',b/self.fps,layers([(norm(sound),0,.674),(clink,.048,.429),
                     (resonator(59.,.307),.014,.43),(norm(self.hit('impactPlank_medium_',.652)),.008,.632)]),-13.+heavy+np.clip(8.*np.log10(v+.144),-4.,4.),p[b],'settle')

    def atmosphere(self,ambient=.22,wet=0.):
        n=self.mix.N;t=self.mix.time
        for side in range(2):
            hum=self.mix.noise(n,61,873)
            air=self.mix.noise(n,266,6547)
            wind=.68+.146*np.sin(t*.603+side*.913)+.145*np.sin(t*1.271)
            self.mix.bed('air')[...,side]+=ambient*(.012*hum+.00151*air)*wind
            if wet:
                a=self.hit('loop_water_0',.816+side*.042)
                if len(a):
                    repeats=np.resize(a,len(t)+SR)
                    self.mix.bed('water')[...,side]+=wet*repeats[side*SR:side*SR+n]*.045
    def complete(self,path,*,stems=False,gains=None):
        path=Path(path);path.parent.mkdir(exist_ok=True,parents=True)
        if not self.mix.stems:self.mix.bed('air')
        if self.room>0:
            x=sum(y for k,y in list(self.mix.stems.items())if k not in ('air','return'))
            if isinstance(x,np.ndarray):
                t=clock(.581);n=(1<<(len(x)+len(t)-2).bit_length())
                for i in range(2):
                    imp=filter_hz(self.rng.normal(size=len(t)),163,7251)*np.exp(-13.11*t)*ease(t,.015,.021)
                    imp*=.642/max(.0001,np.linalg.norm(imp))
                    for lag,k in [(.017,.284),(.037,.212),(.063,.174),(.094,.147),(.121,.091),(.159,.071)]:
                        imp[int(SR*lag*(.979+.043*i))]+=k
                    k=np.fft.rfft(imp,n)*np.fft.rfft(.806*x[:,i]+.194*x[:,1-i],n)
                    self.mix.bed('return')[:,i]+=np.fft.irfft(k,n)[:len(x)]*self.room
        if stems:
            folder=path.parent/(path.stem+'-stems');folder.mkdir(exist_ok=True)
            for key,x in self.mix.stems.items():
                self.mix.save(folder/(key+'.wav'),x/max(1.,abs(x).max()*1.083))
            atomic(folder/'index.json',canonical(sorted(key+'.wav'for key in self.mix.stems)))
        atomic(path.with_suffix('.cues.json'),canonical(sorted(self.notes,key=lambda r:r['start'])))
        # Do not turn a still portrait's room tone into loud broadband noise.
        peak=.856 if any(note['event']!='fabric'for note in self.notes) or 'roll' in self.mix.stems else (.178 if self.notes else .061)
        return self.mix.finish(path,gains=gains,ceiling=peak)

def render(data,path,*,events=(),duration=None,offset=0.,listener=None,seed=112,stems=False,room=.151,ambient=.144,tempo=None):
    seconds=duration or data['duration']-offset
    pace=foley_clock({'tempo':tempo},round(seconds*data['fps']),data['fps'])
    x=Sound(seconds,fps=data['fps'],seed=seed,listener=listener,room=room,pace=pace)
    x.atmosphere(ambient,.19 if data.get('water')else 0.)
    x.add_replay([*data['events'],*events],offset=offset)
    for prop in data.get('props',[]):x.rolling(prop,offset=offset)
    x.abrasion(data,offset=offset)
    return x.complete(path,stems=stems)


def performance(path,settings,takes,rigs,load=None,*,mass=13.,seed=8341,stems=False,replay=None):
    """Stereo, view-relative Foley. Body motion, grips and payload use the scene's sample clock."""
    from .staging import actor_camera
    spec=None if load is None else dict(size=load.size,position=load.position,rotation=load.rotation)
    view=actor_camera(settings,takes,rigs,load=spec)
    listener=Listener(view.eye,view.aim,view.fps)
    pace=foley_clock(settings,len(takes[0]),view.fps)
    s=Sound(len(takes[0])/view.fps,fps=view.fps,seed=seed,listener=listener,pace=pace)
    s.atmosphere(.124)
    events=list(replay['events'])if replay else []
    for i,take in enumerate(takes):
        s.garment(take,actor=i,level_db=-41.2 if len(takes)>1 else -39.8)
        events.extend(dict(e,actor=i)for e in take.events)
    s.add_replay(sorted(events,key=lambda e:e['second']))
    if load is not None:s.cargo(load.position,mass,floor=float(load.size[2])*.5)
    if replay:
        for prop in replay.get('props',[]):s.rolling(prop,seconds=len(takes[0])/view.fps)
        s.abrasion(replay)
    return s.complete(path,stems=stems)

