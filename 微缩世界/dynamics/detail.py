"""Pose-space mesh correctives, twist bones and damped secondary chains. Portable NumPy only."""
from __future__ import annotations
import numpy as np
from .math3 import *

CONTROLS={
 'blink':'闭眼','wink_l':'左眨眼','wink_r':'右眨眼','squint':'眯眼','wide':'睁眼','smile':'微笑','brow':'扬眉',
 'focus':'压眉','worried':'提内眉','jaw':'张口','lips':'抿唇','strain':'紧张','part':'唇间隙','purse':'噘嘴',
 'nostril':'鼻翼','sneer':'皱鼻','frown':'嘴角下垂','breath':'胸腔呼吸','flex_l':'左臂收缩','flex_r':'右臂收缩',
 'bend_l':'左膝褶皱','bend_r':'右膝褶皱','lift_l':'左肩','lift_r':'右肩','hem_l':'左衣摆','hem_r':'右衣摆'}
TWISTS={'upperarm':('clavicle',.615,False),'lowerarm':('hand',.85,True),'thigh':('pelvis',.497,False)}

def add_shape(mesh,name,value):
    amp=length(value)
    if amp.max()<.000035:return
    value[amp<.000012]=0.
    mesh.targets[name]=value.astype('f')

def correctives(model):
    rig=model.rig
    h=rig.height/1.803
    for mesh in [model.parts[-1],model.parts[0]]:
        suit=mesh is model.parts[0]
        v=mesh.xyz
        def weight(*names):return np.clip(np.sum(mesh.weights[:,[rig.index[k]for k in names]],axis=1),0.,1.)
        z=(v[:,2]-rig.head['spine_03'][2])/h
        rib=weight('spine_02','spine_03')
        stretch=unit((v-rig.head['spine_03'])*np.array([1,.89,0]))
        chest=step(-.076,.143,z)*step(.398,.22,z)*rib
        add_shape(mesh,'breath',h*(.0038*stretch+.0021*Z+.0012*X)*chest[:,None])
        for side,sign in (('l',1.),('r',-1.)):
            q='_'+side
            shoulder,elbow,hip,knee,ankle=[rig.head[k+q]for k in ('upperarm','lowerarm','thigh','calf','foot')]
            arm=unit(elbow-shoulder)
            along=dot(v-shoulder,arm)/length(elbow-shoulder)
            radial=project(v-shoulder,arm)
            flexor=unit(project(rig.head['hand'+q]-elbow,arm))
            facing=np.clip(dot(unit(radial),flexor),-1,1)
            flex=step(.03,.438,along)*step(1.044,.619,along)*weight('upperarm'+q)
            # Increase biceps radius while compressing the inside of the elbow.
            fullness=(.0023+.0073*step(-.11,.84,facing))*flex
            bulge=unit(radial)*fullness[:,None]
            if suit:
                fold=np.sin(along*41.7+facing*3.4)*step(.52,.906,along)*step(1.157,.916,along)
                bulge+=unit(radial)*(.0036*fold*weight('upperarm'+q,'lowerarm'+q))[:,None]
            add_shape(mesh,'flex'+q,h*bulge)
            cap=step(.177,.047,length(v-shoulder)/h)*weight('upperarm'+q,'clavicle'+q)
            add_shape(mesh,'lift'+q,h*cap[:,None]*(.0063*Z-.003*X+sign*.0027*Y))
            if not suit:continue
            axis=unit(knee-hip)
            delta=v-knee
            dz=dot(delta,axis)/h
            normal=unit(project(delta,axis))
            front=dot(normal,X)
            influence=step(.198,.044,abs(dz))*weight('thigh'+q,'calf'+q)
            # A broader patella at the front, compressed folds across the rear and above the cuff.
            folds=step(.7,-.35,front)*np.sin(dz*102.+sign*dot(normal,Y)*2.61)
            wave=.0074*folds+.0054*step(.63,.97,front)
            add_shape(mesh,'bend'+q,normal*(h*influence*wave)[:,None])
            hem=step(-.246,-.186,z)*step(.018,-.121,z)*step(-.052,.068,sign*v[:,1])*rib
            add_shape(mesh,'hem'+q,h*hem[:,None]*(-X*.012+sign*Y*.004+Z*.006))
    teeth=model.parts[-2]
    # Follow the lower row as the lips open, without shearing each tooth.
    if teeth.label.startswith('teeth'):
        edges=np.asarray([(f[i-1],f[i])for f in teeth.faces for i in range(len(f))])
        ix=np.arange(len(teeth.xyz))
        for _ in range(32):
            prev=ix
            ix=prev.copy()
            np.minimum.at(ix,edges[:,0],prev[edges[:,1]])
            np.minimum.at(ix,edges[:,1],prev[edges[:,0]])
            ix=ix[ix]
            if np.array_equal(ix,prev):break
        z=teeth.xyz[:,2]
        mid=(z.min()+z.max())*.5
        lower=(np.bincount(ix,z)[ix]/np.bincount(ix)[ix])<mid
        centre=model.landmarks['joint-tongue-1']
        add_shape(teeth,'jaw',(mul(rot(1,.332),teeth.xyz-centre)-(teeth.xyz-centre))*lower[:,None])

def fit_details(model):
    from .human import Rig
    rig=model.rig
    correctives(model)
    names=list(rig.names)
    H,T,P=dict(rig.head),dict(rig.tail),dict(rig.parents)
    def bone(name,a,b,parent):
        names.append(name);H[name]=a;T[name]=b;P[name]=parent
    for s in ('l','r'):
        for key in TWISTS:
            orig=key+'_'+s
            bone(orig+'_twist',H[orig],T[orig],orig)
        p=model.landmarks['joint-'+s+'-eye']
        bone('eye_'+s,p,p+.022*X,'head')
    hair=model.parts[3]
    tail=model.body.secondary and hair.label in ('ponytail01','braid01')
    if tail:
        h=rig.height
        z0=min(H['head'][2]+h*.014,h*.943)
        z1=hair.xyz[:,2].min()
        chain=[]
        for i,z in enumerate(np.linspace(z0,z1,4)):
            near=(np.abs(hair.xyz[:,2]-z)<.023*h)&(hair.xyz[:,0]<H['head'][0]-.064*h)
            if not near.any():near=np.abs(hair.xyz[:,2]-z)<.032*h
            p=hair.xyz[near].mean(0) if near.any()else H['head']-.08*h*X
            p[2]=z;chain.append(p)
            if i:bone('tail_%d'%i,chain[-2],chain[-1],'head' if i==1 else 'tail_%d'%(i-1))
    rig2=model.rig=Rig(tuple(names),P,H,T,rig.soles,rig.height,rig.toe_flex)
    for mesh in model.parts:
        wt=np.zeros((len(mesh.xyz),len(names)),'f')
        wt[:,:len(rig.names)]=mesh.weights;mesh.weights=wt
        if mesh is model.parts[2]:
            wt[:]=0.
            for s,sign in (('l',1),('r',-1)):wt[:,rig2.index['eye_'+s]]=(mesh.xyz[:,1]*sign>0)
        if mesh is hair and tail:
            v=mesh.xyz
            loc=(z0-v[:,2])*3./(z0-z1)
            free=step(H['head'][0]-.028*h,H['head'][0]-.066*h,v[:,0])
            free=np.maximum(free,step(H['head'][2]-.012*h,H['head'][2]-.062*h,v[:,2]))
            weights=[free*step(i-.133,i+.36,loc)for i in range(3)]
            wt[:,rig2.index['head']]=1.-weights[0]
            for i in range(3):
                wt[:,rig2.index['tail_%d'%(i+1)]]=weights[i]-(weights[i+1]if i<2 else 0)
        for s in ('l','r'):
            for key,(_,amount,distal) in TWISTS.items():
                orig=key+'_'+s;src=rig.index[orig];dest=rig2.index[orig+'_twist']
                if wt[:,src].max()<1.e-6:continue
                d=T[orig]-H[orig]
                t=dot(mesh.xyz-H[orig],d)/dot(d,d)
                k=step(.165,.959,t if distal else 1.-t)
                wt[:,dest]=wt[:,src]*k;wt[:,src]-=wt[:,dest]


def filtered(values,fps,hz=3.6,damping=.706):
    """Stable implicit spring, sampled in seconds. Accepts vector or scalar targets."""
    y=np.array(values,float)
    if not len(y):return y
    k=(2*np.pi*hz/fps)
    denom=1.+2*damping*k+k*k
    vel=np.zeros_like(y[0])
    for i in range(1,len(y)):
        vel=(vel+(y[i]-y[i-1])*k*k)/denom
        y[i]=y[i-1]+vel
    return y

def derivative(p,fps):
    return np.gradient(p,axis=0)*fps if len(p)>1 else np.zeros_like(p)

def expression(n,fps,*,blink=True,seed=7,keys=None):
    """Optional timed facial animation. Keys are (second, value) pairs in ascending order."""
    t=np.arange(n)/fps;out={}
    if blink:
        rng=np.random.default_rng(seed)
        b=np.zeros(n);at=rng.uniform(.48,2.3)
        while at<t[-1]+.12:
            b=np.maximum(b,step(at-.075,at,t)*(1-step(at+.027,at+.148,t)))
            at+=rng.uniform(2.16,5.33)
        out['blink']=b
    for key,values in (keys or {}).items():
        if key not in CONTROLS:raise ValueError('unknown expression '+key)
        if np.isscalar(values):out[key]=np.full(n,float(values));continue
        a=np.asarray(values,float)
        if a.ndim!=2 or a.shape[1]!=2 or not len(a)or not np.isfinite(a).all()or (np.diff(a[:,0])<=0).any():
            raise ValueError('keys require strictly increasing times')
        x,y=a.T
        if len(y)==1:out[key]=np.full(n,y[0]);continue
        i=np.clip(np.searchsorted(x,t)-1,0,len(x)-2)
        out[key]=y[i]+(y[i+1]-y[i])*step(x[i],x[i+1],t)
    return out

def pose_channels(rig,loc,ori,fps,custom):
    n=len(loc['pelvis']);t=np.arange(n)/fps
    speed=length(derivative(loc['pelvis'],fps))
    speed=moving_mean(speed,round(fps*.186))
    rate=.223+.04*np.clip(speed,0,5.)
    phase=2*np.pi*np.cumsum(rate)/fps
    fields={'breath':(.36+.31*np.sin(phase))*(.74+step(0,3,speed)*.72)}
    vel=derivative(loc['spine_03'],fps)
    speed_local=mul(transpose(ori['spine_03']),vel)
    accel=derivative(speed_local,fps)
    for s,sign in (('l',1.),('r',-1.)):
        arm,elbow,hand,hip,knee,ankle=[loc[k+'_'+s]for k in ('upperarm','lowerarm','hand','thigh','calf','foot')]
        bend=lambda a,b,c:np.arccos(np.clip(dot(unit(b-a),unit(c-b)),-1,1))
        fields['flex_'+s]=step(.21,2.39,bend(arm,elbow,hand))
        fields['lift_'+s]=step(-.87,.682,dot(unit(elbow-arm),ori['spine_03'][:,:,2]))
        fields['bend_'+s]=step(.24,1.973,bend(hip,knee,ankle))
        drift=speed_local[:,0]*.18+np.abs(speed_local[:,1])*.152
        flap=drift+.036*accel[:,0]+sign*(.016*accel[:,1])+.059*np.sin(phase*6.41+.41*sign)
        fields['hem_'+s]=filtered(flap,fps,2.84,.536)
    for k,val in (custom or {}).items():
        if k not in CONTROLS:raise ValueError('unrecognised character channel '+k)
        field=np.broadcast_to(np.asarray(val,float),(n,))
        if not np.isfinite(field).all():raise ValueError('nonfinite channel '+k)
        fields[k]=field
    if 'blink'in fields:
        for k in ('wide','squint','wink_l','wink_r'):
            if k in fields:fields[k]=fields[k]*(1.-np.clip(fields['blink'],0.,1.))
    return {k:np.clip(v,0.,1.).astype('f')for k,v in fields.items()}

def add_twist(rig,loc,ori):
    for s in ('l','r'):
        q='_'+s
        for key,(near,amount,distal)in TWISTS.items():
            source=key+q
            name=source+'_twist'
            if name not in rig.head:continue
            target=near+q if near!='pelvis'else near
            world=ori[source]
            axis=mul(world,unit(rig.tail[source]-rig.head[source]))
            delta=continuous(quaternion(ori[target]@transpose(world)))
            # Project relative rotation onto the limb axis. Attenuate twist near a singular swing.
            v=dot(delta[:,1:],axis);w=delta[:,0]
            angle=2.*np.unwrap(np.arctan2(v,w))
            angle-=2*np.pi*np.round(np.median(angle)/(2*np.pi))
            weight=step(.10,.54,np.hypot(w,v))
            value=np.clip(angle,-1.53,1.53)*amount*weight
            ori[name]=rot(axis,value)@world
            loc[name]=loc[source]

def eyes(rig,loc,ori,fps,focus=None):
    if 'eye_l'not in rig.head:return
    head=ori['head'];n=len(head)
    for s in ('l','r'):
        k='eye_'+s
        loc[k]=loc['head']+mul(head,rig.head[k]-rig.head['head'])
        if focus is None:ori[k]=head.copy();continue
        target=np.broadcast_to(np.asarray(focus,float),(n,3))
        v=mul(transpose(head),unit(target-loc[k],X))
        yaw=np.arctan2(v[:,1],np.maximum(.001,v[:,0]))
        pitch=np.arctan2(-v[:,2],length(v[:,:2]))
        yaw=filtered(np.clip(yaw,-.475,.475),fps,11.6,.783)
        pitch=filtered(np.clip(pitch,-.34,.425),fps,11.6,.783)
        ori[k]=head@rot(2,yaw)@rot(1,pitch)

def tail_chain(rig,loc,ori,fps,wind):
    """Inertial follow in a transported head frame. Rest lengths and spine clearance are hard limits."""
    if 'tail_1'not in rig.head:return
    head=ori['head'];n=len(head)
    root=loc['head']+mul(head,rig.head['tail_1']-rig.head['head'])
    neck=loc['neck_01']
    accel=derivative(moving_mean(derivative(root,fps),max(1,round(fps*.036))),fps)
    wind=np.broadcast_to(np.asarray(wind,float),(n,3))
    C=ori['spine_03']
    rear=-C[:,:,0]
    for j in range(1,4):
        name='tail_%d'%j
        off=rig.tail[name]-rig.head[name]
        base=mul(head,off)
        axis=unit(base)
        delta=-.00203*accel*j+.024*wind+.094*(-Z)*j
        v=filtered(axis+delta,fps,6.21-j*1.134,.511)
        # Clamp sweep. Prevent an instantaneous reversal on cuts or teleports.
        angle=np.arccos(np.clip(dot(axis,unit(v,axis)),-1,1))
        swing_dir=unit(v,axis)
        clamped=mul(blend(np.eye(3),swing(axis,swing_dir),np.minimum(1.,.846/np.maximum(angle,1.e-6))),axis)
        # Use a local back plane below the head. It follows the actor through a crouch.
        half=rig.height*.063
        end=root+length(off)*clamped
        dist=dot(end-neck,rear)
        influence=step(.101,-.017,dot(end-neck,C[:,:,2]))
        correction=np.maximum(0,half-dist)*influence
        final=unit(clamped+rear*(correction/length(off))[:,None],axis)
        ori[name]=swing(axis,final)@head
        loc[name]=root
        root=root+length(off)*final

def finish(rig,loc,ori,fps,channels=None,focus=None,wind=(0.,0.,0.)):
    add_twist(rig,loc,ori)
    eyes(rig,loc,ori,fps,focus)
    tail_chain(rig,loc,ori,fps,wind)
    return pose_channels(rig,loc,ori,fps,channels)

