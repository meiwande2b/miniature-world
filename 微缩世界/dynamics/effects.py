"""Contact-driven particle pools. Physics time is continuous and independent from camera timing."""
from __future__ import annotations
from dataclasses import dataclass
from collections import defaultdict
import heapq,math
import numpy as np
from .math3 import *
from .water import water_events,inside

DUST={'brick':.81,'plaster':1.,'tile':.394,'concrete':.707,'glass':.052,'timber':.43,'earth':.926,'sand':1.}
def group_events(events,*,interval=.054,bucket=.26,voices=9):
    """Keep leading transients, coalesce the secondary material chatter in space and time."""
    packs={};fixed=[]
    for event in events:
        k=event['type']
        if k not in ('impact','splash','crack','detach'):
            fixed.append(event);continue
        e=dict(event)
        key=(k,e.get('material'),int(e['second']/interval),*np.floor(np.asarray(e['position'])/bucket).astype(int).tolist())
        if key not in packs:
            packs[key]=e;continue
        prev=packs[key]
        a=prev.get('strength',1.);b=e.get('strength',1.)
        lead=e if b>a else prev
        lead['strength']=float(min(6.,np.sqrt(a*a+b*b)))
        lead['second']=min(prev['second'],e['second'])
        lead['count']=prev.get('count',1)+1
        packs[key]=lead
    allocation=defaultdict(int)
    for e in sorted(packs.values(),key=lambda e:-e.get('strength',1.)):
        k=(e['type'],int(e['second']/interval))
        if allocation[k]>=voices:continue
        fixed.append(e);allocation[k]+=1
    return sorted(fixed,key=lambda e:e['second'])

def allocate(start,lifetime,fps):
    """Reuse a slot only after two collapsed samples. A motion-blur shutter cannot bridge two births."""
    free=[];live=[];count=0;out=np.empty(len(start),dtype='i')
    for i in np.argsort(start,kind='stable'):
        while live and live[0][0]<=start[i]:
            _,slot=heapq.heappop(live);heapq.heappush(free,slot)
        if free:slot=heapq.heappop(free)
        else:slot=count;count+=1
        out[i]=slot
        heapq.heappush(live,(start[i]+lifetime[i]+2.11/fps,slot))
    return count,out

@dataclass
class ParticleBatch:
    kind:str
    rows:np.ndarray  # t0, life, xyz, velocity, radius, gravity, spin, phase, drag, color variation
    fps:float
    def __post_init__(self):
        if self.rows.ndim!=2 or self.rows.shape[1]!=14 or not np.isfinite(self.rows).all():raise ValueError('invalid particle attributes')
        self.capacity,self.slot=allocate(self.rows[:,0],self.rows[:,1],self.fps)
    def sample(self,second):
        t=second-self.rows[:,0]
        active=(t>=0)&(t<=self.rows[:,1])
        q=self.rows[active]
        t=t[active];age=t/q[:,1];drag=q[:,12]
        # Exponential horizontal drag, gravity under constant vertical acceleration.
        tau=(1-np.exp(-drag*t))/np.maximum(.00001,drag)
        pos=q[:,2:5]+q[:,5:8]*tau[:,None]
        pos[:,2]=q[:,4]+q[:,7]*t-.5*q[:,9]*t*t
        direction=q[:,5:8]*np.exp(-drag*t)[:,None]
        direction[:,2]=q[:,7]-q[:,9]*t
        scale=q[:,8]*step(0.,.071,age)*step(1.,.761,age)
        return self.slot[active],pos,direction,scale,q[:,10]*t+q[:,11],age

@dataclass
class Effects:
    emitters:list
    particles:list
    ripples:list
    clouds:list
    crowns:list
    @property
    def stats(self):
        return {'groups':len(self.emitters),'particles':sum(len(x.rows)for x in self.particles),
        'slots_reserved':sum(x.capacity for x in self.particles),'clouds':len(self.clouds),'crowns':len(self.crowns),'ripples':len(self.ripples)}

def emit(events,*,duration,fps=30.,pools=(),seed=43,density=1.,budget=12500,ground=0.,wind=(.23,.09,0.)):
    """Seeded chips, airborne dust, glass glints, spray, crowns and secondary impacts."""
    if not 0<=density<=8 or budget<0:raise ValueError('particle budget')
    rng=np.random.default_rng(seed)
    wind=np.asarray(wind,float)
    def radius_at(x,y):
        return float(ground(np.asarray(x),np.asarray(y)) if callable(ground) else ground)
    sources=group_events([e for e in events if 0.<=e['second']<duration],voices=7)
    ripples=water_events(sources,pools)
    sources=sorted(sources+[e for e in ripples if e.get('source')in ('footstep','surface')],key=lambda e:e['second'])
    out=defaultdict(list);clouds=[];crowns=[];remaining=budget
    # Allocate bursts across the full duration. A collapse early in a shot cannot exhaust all later particles.
    allowance=defaultdict(int);cap=max(24,math.ceil(budget/max(duration*1.3,1.)))
    for e in sources:
        kind=e['type'];t=float(e['second'])
        if kind not in ('impact','crack','splash','pulse','dent','footstep','skid','spark','impulse'):continue
        where=np.asarray(e['position'],float)
        mat=e.get('material','concrete');flow=min(4.86,e.get('strength',.4))
        if flow<.081:continue
        water=kind=='splash';spark=kind=='spark'
        light=kind in ('footstep','skid')
        if light and any(inside(q,where[:2])and abs(q['level']-where[2])<.22 for q in pools):continue
        d=unit(np.array(e.get('normal',Z),float),Z)
        if kind in ('impact','crack'):d=-d
        surface=d if d[2]>-.5 else -d
        material=DUST.get(mat,.262)
        speed=min(11.,max(.41,e.get('speed',1.3*flow)))
        strength=np.sqrt(flow)
        if not water and not spark and kind!='impact'and flow>.19:
            count=min(6,int((2.43*strength if not light else .922)*density))
            for i in range(count):
                axis=unit(rng.uniform(-1,1,3)+surface)
                axis[2]=abs(axis[2])*.657+.293
                p=where+rng.uniform(.017,.208)*strength*axis
                p[2]=max(p[2],radius_at(*p[:2])+.013)
                life=rng.uniform(.43,1.69)*(.65+.33*strength)
                vel=axis*strength*rng.uniform(.277,.922)+wind
                clouds.append(dict(second=t+rng.uniform(0,.059),life=life,position=p.tolist(),velocity=vel.tolist(),
                         radius=rng.uniform(.19,.415)*strength*(.48 if light else 1.),density=material*rng.uniform(.32,.83),
                         seed=int(rng.integers(1000000)),material=mat))
        if water and flow>.235:
            small=e.get('source')in ('footstep','shoe')
            crowns.append(dict(second=t,life=.215 if small else min(.716,.303+.193*strength),position=where.tolist(),
                radius=.061 if small else max(.073,e.get('radius',.142)),height=.043 if small else min(.76,.123+.368*flow),
                pool=e.get('pool'),seed=int(rng.integers(1000000))))
        factor=54.7 if water else 47. if spark else 3.6 if light else 2.84 if kind=='impact'else 23.8
        total=min(remaining,max(0,cap-allowance[int(t*1.3)]),int(round(factor*density*(flow**.729))))
        remaining-=total;allowance[int(t*1.3)]+=total
        for _ in range(total):
            phi=rng.uniform(0.,2*np.pi)
            unit2=np.array([np.cos(phi),np.sin(phi),0])
            origin=where.copy()
            start=t+rng.uniform(0,.067 if water else .042)
            if water:
                typ='spray'
                size=rng.uniform(.0021,.0098)*(.735+.411*strength)
                radius=e.get('radius',.11)
                origin+=unit2*rng.uniform(.279,1.053)*radius+Z*.004
                vel=unit2*rng.uniform(.43,2.36)*strength
                vel+=np.asarray(e.get('velocity',zero3),float)*[.123,.123,0]
                vel[2]=rng.uniform(.53,3.51)*(.53+.483*strength)
                if e.get('source')in ('footstep','shoe'):
                    vel*=np.array([.756,.756,.621]);size*=.61
                floor=where[2];gravity=9.81;drag=rng.uniform(.843,1.66)
            else:
                typ='spark' if spark else 'glint' if mat=='glass' else 'chip'
                size=rng.uniform(.00105,.0058) if spark or light else rng.uniform(.0026,.013)*strength
                axis=unit(unit2*rng.uniform(.46,1.24)+surface*rng.uniform(.19,1.23)+Z*rng.uniform(.12,1.217))
                vel=axis*rng.uniform(.86,3.47)*(.736+.296*strength)
                if light:vel*=.31
                if spark:vel*=1.44
                origin+=unit2*min(.217,rng.exponential(.061))*strength+.009*surface
                floor=radius_at(*origin[:2])
                origin[2]=max(origin[2],floor+.004)
                gravity=9.81;drag=rng.uniform(.246,.672)
            life=(vel[2]+np.sqrt(max(0.,vel[2]*vel[2]+2*gravity*(origin[2]-floor))))/gravity
            life=float(np.clip(life,.059,.531 if spark else 1.887))
            if start>=duration:continue
            spin=rng.uniform(-23.,23.);phase=rng.uniform(0,6.283)
            out[typ].append([start,life,*origin,*vel,size,gravity,spin,phase,drag,rng.random()])
            x=origin+((1-np.exp(-life*drag))/drag)*vel
            x[2]=floor
            if water and size>.006 and start+life<duration:
                ripples.append(dict(second=start+life,type='drip',pool=e.get('pool'),position=x.tolist(),radius=.035,strength=.034*strength))
            elif typ in ('chip','glint') and not light and size>.0063 and remaining>0 and start+life<duration:
                # A single residual bounce loses energy and spin, independent of presentation FPS.
                v2=.51*vel;v2[2]=min(1.83,abs(vel[2]-life*gravity)*rng.uniform(.152,.467))
                bounce=2*v2[2]/gravity
                if bounce>.065:
                    out[typ].append([start+life,bounce,*x,*v2,size*.82,gravity,spin*.5,phase+spin*life,drag*1.63,.5]);remaining-=1
    def pack(kind,rows):return ParticleBatch(kind,np.ascontiguousarray(sorted(rows,key=lambda e:e[0]),'f'),fps)
    return Effects(sources,[pack(k,v)for k,v in out.items()if len(v)],ripples,clouds,crowns)
zero3=[0.,0.,0.]

