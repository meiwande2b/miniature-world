"""Self-contact for free arms. Garment-aware limb envelopes and coupled angular projection.

All rotations are evaluated about the real joint centres. Hand targets on props take
precedence in the main solver. This is a pose corrector, not a whole-body cloth model.
"""
from __future__ import annotations
import numpy as np
from .math3 import *
SIDES=('l','r')

def profile(model):
    """Measure the worn mesh near each limb, including sleeves and overalls."""
    rig=model.rig
    def vertices(bone,side='r'):
        k=bone+'_'+side
        group=[rig.index[j] for j in (k,k+'_twist') if j in rig.index]
        return np.concatenate([m.xyz[m.weights[:,group].sum(axis=1)>.18]for m in [model.parts[0],model.parts[-1]]])
    result=radius_profile(rig,vertices)
    # The ordinary 2-point fit describes the typical radius, not the outside
    # of a trouser fold. Keep separate contours for the two knees and calves.
    for s in SIDES:
        k='calf_'+s
        axis=unit(rig.tail[k]-rig.head[k])
        offsets=vertices('calf',s)-rig.head[k]
        t=offsets@axis/rig.lengths[k]
        radial=length(project(offsets,axis))
        rim=[]
        for u in np.linspace(0,1,9):
            samples=radial[abs(t-u)<.11]
            base=float(np.interp(u,result['calf'][:2],result['calf'][2:]))
            outer=np.percentile(samples,97.) if len(samples)>=6 else base
            rim.append(float(np.clip(outer,base*.74,base*1.47)))
        result[k+'_rim']=rim
        # A relaxed hanging arm rests against the *side of the fitted shirt*.
        # Measure the skin of the arm separately, excluding sleeve and hand.
        arm='upperarm_'+s
        start=rig.head[arm]
        direction=unit(rig.head['lowerarm_'+s]-start)
        length_arm=rig.lengths[arm]
        group=[rig.index[j] for j in [arm,arm+'_twist'] if j in rig.index]
        skin=model.layers['skin']
        d=skin.xyz[skin.weights[:,group].sum(axis=1)>.4]-start
        u=(d@direction)/length_arm
        samples=length(project(d[(u>.22)&(u<.46)],direction))
        fabric=model.layers['fabric']
        side=1 if s=='l' else -1
        lateral=(fabric.xyz[:,1]-rig.head['spine_03'][1])*side
        along=(start[2]-fabric.xyz[:,2])/length_arm
        trunk=[rig.index[j] for j in rig.names if j.startswith('spine_')]
        chest=(fabric.weights[:,trunk].sum(axis=1)>.45)&(fabric.weights[:,group].sum(axis=1)<.18)
        edge=lateral[chest&(lateral>.48*abs(start[1]))&(along>.22)&(along<.6)]
        if len(samples)>5 and len(edge)>5:
            result['axilla_'+s]=[float(np.percentile(samples,95.)),float(np.percentile(edge,90.))]
    return result

def radius_profile(rig,vertices):
    h=rig.height/1.81
    result={}
    for bone,start,end,default in [
            ('thigh',.29,.91,[.117,.086]),('calf',.16,.72,[.081,.061]),
            ('upperarm',.56,.90,[.064,.049]),('lowerarm',.15,.8,[.046,.034])]:
        k=bone+'_r'
        origin=rig.head[k];axis=unit(rig.tail[k]-origin)
        offsets=vertices(bone)-origin;t=offsets@axis/rig.lengths[k]
        radial=length(project(offsets,axis))
        r=[]
        for u,v in zip([start,end],default):
            samples=radial[abs(t-u)<.165]
            a=np.percentile(samples,85.) if len(samples)>7 else v*h
            r.append(float(np.clip(a,.764*v*h,1.84*v*h)))
        result[bone]=[start,end,*r]
    return result

def radius(rig,key,u):
    a,b,r,s=rig.envelope[key]
    return r+(s-r)*np.clip((u-a)/(b-a),0.,1.)

def _samples(rig,loc,s,ori):
    """Proxy spheres from the middle of the bicep through individual fingertips."""
    p=lambda j:loc[j+'_'+s]
    upper,elbow,wrist=p('upperarm'),p('lowerarm'),p('hand')
    h=rig.height/1.81
    centers=[];radii=[];joints=[]
    def add(pt,r,level):
        centers.append(pt);radii.append(r);joints.append(level)
    for k,a,b,ts,level in [('upperarm',upper,elbow,[.58,.76,.921,1.],1),
                            ('lowerarm',elbow,wrist,[.12,.26,.42,.58,.74,.89,1.],2)]:
        for u in ts:add(lerp(a,b,u),radius(rig,k,u)+.0028*h,level)
    palm=len(centers)
    add(wrist,.036*h,3)
    for finger in ('index','pinky','middle','thumb','ring'):
        k=finger+'_01_'+s
        if k not in loc:continue
        if finger in ('index','pinky','middle'):add(lerp(wrist,loc[k],.57),.031*h,3)
        else:add(loc[k],.024*h,3)
        add(loc[k],.021*h,3)
        for j in ('02','03'):
            k=finger+'_'+j+'_'+s
            if k in loc:add(loc[k],(.014 if j=='02'else .016)*h,3)
        if k in loc and k in ori:
            # The last phalanx is long enough to catch the seam even with a clear distal joint.
            tip=loc[k]+mul(ori[k],rig.tail[k]-rig.head[k])
            add(lerp(loc[k],tip,.80),.0118*h,3)
    origin=np.stack((p('clavicle'),upper,elbow,wrist),axis=1)
    return origin,np.stack(centers,axis=1),np.array(radii),np.array(joints),palm

def _legs(rig,loc):
    curves=[]
    for s in SIDES:
        for k,l,a,b in [('thigh','calf',.215,1.),('calf','foot',0.,.876)]:
            o=loc[k+'_'+s];d=loc[l+'_'+s]-o
            curves.append((k,o,d,a,b,1./np.maximum(.0001,dot(d,d))))
    return curves

def _obstacles(rig,curves,x,r):
    gaps=np.full(x.shape[:2],np.inf)
    vectors=np.zeros_like(x)
    for k,o,d,a,b,inverse in curves:
        v=x-o[:,None]
        u=np.clip(dot(v,d[:,None])*inverse[:,None],a,b)
        diff=v-u[...,None]*d[:,None]
        dist=length(diff)
        gap=dist-radius(rig,k,u)-r
        lower=gap<gaps
        vectors[lower]=diff[lower];gaps[lower]=gap[lower]
    return gaps,unit(vectors,Z)

def _apply(origin,x,level,angles):
    # Each delta is expressed in world space. Apply distal-to-proximal rotations.
    center=origin.copy();out=x.copy()
    for i in range(3,-1,-1):
        at=center[:,i,None,:]
        R=rot(unit(angles[:,i]),length(angles[:,i]))[:,None]
        selection=slice(int(np.searchsorted(level,i)),None)
        out[:,selection]=at+mul(R,out[:,selection]-at)
        if i<3:center[:,i+1:]=at+mul(R,center[:,i+1:]-at)
    return center,out

def _palm_plane(left,right,radii,normal):
    """Separate intersecting fingers along the more stable wrist-to-wrist direction."""
    v0=left[:,0]-right[:,0]
    # Retain the direction through a near coincidence of wrists.
    u=unit(v0,normal)
    close=length(v0)<.392
    gaps=np.ones(len(left));idx0=np.zeros(len(left),int);idx1=np.zeros(len(left),int)
    if close.any():
        a=left[close];b=right[close]
        proj0=dot(a,u[close,None])-radii
        proj1=dot(b,u[close,None])+radii
        idx0[close]=proj0.argmin(axis=1);idx1[close]=proj1.argmax(axis=1)
        side_dist=length(a[:,:,None]-b[:,None,:])-radii[None,:,None]-radii[None,None,:]
        proximity=np.min(side_dist,axis=(1,2))
        d=proj0.min(axis=1)-proj1.max(axis=1)
        gaps[close]=np.where(proximity<.009,np.maximum(-.131,d),proximity)
    return gaps,u,idx0,idx1

def _write(rig,loc,ori,s,angles):
    q='_'+s
    base=[k+q for k in ('clavicle','upperarm','lowerarm','hand')]
    keys=base.copy()
    for k in rig.names:
        if rig.parents[k] in keys and k not in keys:keys.append(k)
    for j in range(3,-1,-1):
        center=loc[base[j]]
        R=rot(unit(angles[:,j]),length(angles[:,j]))
        for k in keys[j:]:
            if k in loc and k!=base[j]:loc[k]=center+mul(R,loc[k]-center)
            if k in ori:ori[k]=R@ori[k]

def fit(rig,loc,ori,fps,*,gain=1.,rounds=12):
    """Project shoulder, elbow and wrist rotations. Damped least squares, shared by both arms."""
    if not 0.<=gain<=1.:raise ValueError('arm clearance gain must be in [0,1]')
    if not gain or not rig.envelope:return {}
    n=len(loc['pelvis']);idx=np.arange(n);h=rig.height/1.81
    legs=_legs(rig,loc)
    proxy=[_samples(rig,loc,s,ori) for s in SIDES]
    _,_,r,level,palm=proxy[0]
    if len(proxy[1][2])!=len(r):return {}
    # A close-fitting sleeve has less loose fabric around the elbow. Allow for the
    # extensor and compressed seam between the two sampled rings in that case.
    sleeve=radius(rig,'lowerarm',.17)/h
    shell=h*(.004+.0105*step(.055,.04,sleeve))
    total=np.zeros((n,8,3));limit=np.array([.336,.478,.418,.259]*2)
    compliance=np.array([.739,1.12,1.,.792]*2)
    smoothing=max(1,round(.067*fps))
    first=0.
    for it in range(rounds):
        rows=np.zeros((n,7,8,3));err=np.zeros((n,7))
        arms=[]
        def assign(k,row,point,depth,normal):
            delta=point[:,None,:]-arms[k][0]
            grad=cross(delta,normal[:,None,:])
            grad*=np.less_equal(np.arange(4),depth[:,None])[...,None]
            rows[:,row,4*k:4*k+4]=grad
        for k,(o,x,_,_,_) in enumerate(proxy):
            origin,pts=_apply(o,x,level,total[:,4*k:4*k+4])
            arms.append((origin,pts))
            gaps,dirs=_obstacles(rig,legs,pts,r)
            for j,(a,b) in enumerate([(0,5),(5,palm),(palm,len(r))]):
                ix=a+gaps[:,a:b].argmin(axis=1)
                gap=gaps[idx,ix]
                row=k*3+j
                err[:,row]=np.maximum((.013*h if j==2 else shell)-gap,0.)
                assign(k,row,pts[idx,ix],level[ix],dirs[idx,ix])
        gap,normal,left,right=_palm_plane(arms[0][1][:,palm:],arms[1][1][:,palm:],r[palm:],ori['spine_03'][:,:,1])
        err[:,6]=np.maximum(.003*h-gap,0.)
        for k,which in enumerate((left,right)):
            assign(k,6,arms[k][1][idx,palm+which],level[palm+which],normal*(1-2*k))
        if it==0:first=float(np.max(err))
        if np.max(err)<.0007:break
        active=err>.00002
        rows*=active[:,:,None,None]*compliance[None,None,:,None]
        J=rows.reshape(n,7,24)
        # Unilateral contacts only. Small damping avoids unstable equal/opposite rows.
        inv=np.linalg.solve(J@transpose(J)+np.eye(7)*.00163,err[:,:,None])
        change=(transpose(J)@inv).reshape(n,8,3)*compliance[None,:,None]
        change*=np.minimum(.834,.145/np.maximum(1.e-7,length(change)))[:,:,None]
        total+=change
        total*=np.minimum(1.,limit/np.maximum(length(total),1.e-7))[:,:,None]
        total=lerp(total,moving_mean(total,smoothing),.61 if it<rounds-3 else .34)
    if first>.0007:
        for k,s in enumerate(SIDES):_write(rig,loc,ori,s,total[:,4*k:4*k+4]*gain)
    return {'adjusted_frames':int((length(total).max(axis=1)>.001).sum()),'max_rotation_deg':round(float(np.rad2deg(length(total).max()*gain)),3)}

