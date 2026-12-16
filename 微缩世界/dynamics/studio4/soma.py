"""Offline MotionBricks-SOMA adapter for Studio 4. Local path to weights required.

The runtime workspace and the exported project do not depend on one another.
Tensor interface: https://github.com/NVlabs/motionbricks/blob/main/docs/soma_model.md
This implementation does not import vendor demo code, assets, or motion samples.
"""
from __future__ import annotations
import argparse
import hashlib
import json
from pathlib import Path
import time
import numpy as np
from scipy.spatial.transform import Rotation as Rot
import onnxruntime as ort

SOMA32 = "856419dc72aeb14e591eebf4dd0ea05734a2506ddb00bcd39dd6dac2ad60f4fb"
VERSION = "MotionBricks-SOMA-RP-v1"
PARENT = np.array([-1,0,1,2,3,4,5,6,6,6, 3,10,11,12,13,13, 3,16,17,18,19,19, 0,22,23,24, 0,26,27,28])
YZ = np.asarray([[0.,1,0],[0,0,1],[1,0,0]])   # X forward, Y left, Z up -> SOMA
def unit(x):
    n = np.linalg.norm(x,axis=-1,keepdims=True)
    if (n<1.e-7).any():
        raise ValueError('退化的方向向量')
    return x/n

def axes(x,y):
    x=unit(x)
    z=unit(np.cross(x,y))
    return np.stack([x,np.cross(z,x),z],axis=-1)

def angle(p):
    across=p[...,26,:]-p[...,22,:]
    return np.arctan2(across[...,2],-across[...,0])

def finite(x,shape):
    a=np.asarray(x,dtype=np.float64)
    if a.shape!=shape or not np.isfinite(a).all():
        raise ValueError(f'需要有限数组，形状 {shape}，实际 {a.shape}')
    return a

def encode(p,r,frames=None,targets=4):
    """Eight world-space poses in Y-up metres. Velocity never crosses a gap."""
    p=finite(p,(8,30,3));r=finite(r,(8,30,3,3))
    if not 1<=targets<=4:raise ValueError('终点条件数量需为 1 到 4')
    if frames is not None and frames not in range(18,59,4):
        raise ValueError('首尾姿势都计入帧数，可选 18, 22, …, 58 帧')
    origin=p[3,0]*[1,0,1]
    align=Rot.from_euler("y",angle(p[3])).as_matrix()
    pts=(p-origin)@align
    mats=align.T@r
    root=pts[:,0]
    a=angle(pts)
    anchors=np.column_stack([root,np.cos(a),np.sin(a)])
    speed=np.zeros((8,4))
    delta=np.diff(a)
    speed[:-1,0]=np.arctan2(np.sin(delta),np.cos(delta))*30
    speed[:-1,1:3]=np.diff(root[:,::2],axis=0)*30
    speed[[3,3+targets],:3]=0
    speed[:,3]=root[:,1]
    loc=pts[:,1:]-root[:,None,:]*[1.,0.,1.]
    pose=np.column_stack([loc.reshape(8,87),mats.transpose(0,1,3,2)[:,:,:2].reshape(8,180)])
    use=(np.arange(8)<4+targets).astype(np.int32)
    valid=use.copy()
    valid[[3,3+targets]]=0
    allow=np.ones(11,np.int32)
    if frames is not None:
        allow[:]=0
        allow[(frames-18)//4]=1
    data=dict(global_root_values=anchors,local_root_values=speed,local_poses=pose,
              has_global_root_values=use,has_local_root_values=valid,
              has_local_poses=use,allowed_pred_num_tokens=allow)
    feed={k:np.ascontiguousarray(v[None],dtype=np.int32 if v.ndim==1 else np.float32) for k,v in data.items()}
    return feed,(origin,align)

def decode(motion,tokens,align):
    n=int(np.asarray(tokens).item())
    if n<6 or n>16: raise ValueError('无效输出长度')
    raw=np.asarray(motion[0,3:4*n-3],dtype=np.float64)
    if raw.shape!=(4*n-6,366) or not np.isfinite(raw).all():
        raise ValueError('模型输出包含缺失或无效的帧')
    rot=raw[:,92:272].reshape(-1,30,2,3)
    origin,q=align
    root=raw[:,:3]@q.T+origin
    return root,q@axes(rot[:,:,0],rot[:,:,1]),np.clip(raw[:,-4:],0,1)

def local(m):
    x=m.copy()
    x[...,1:,:,:]=np.swapaxes(m[...,PARENT[1:],:,:],-1,-2)@m[...,1:,:,:]
    return x

def corrected(roots,world,p,r):
    """Meet the exact authored endpoints. Blend errors in parent space."""
    n=len(roots)
    mid=local(world)
    ends=local(r[[3,4]])
    u=np.linspace(0.,1.,n)
    w=np.maximum(0.,1.-np.stack([u,1.-u])*max(2.,(n-1)/8.))
    w=w*w*(3.-2.*w)
    out=roots.copy()
    for i,t in enumerate([0,-1]):
        out+=w[i,:,None]*(p[i+3,0]-roots[t])
        delta=Rot.from_matrix(ends[i]@mid[t].transpose(0,2,1)).as_rotvec()
        fix=Rot.from_rotvec((w[i,:,None,None]*delta).reshape(-1,3)).as_matrix()
        mid=fix.reshape(mid.shape)@mid
    for j,parent in enumerate(PARENT[1:],1):
        mid[:,j]=mid[:,parent]@mid[:,j]
    return out,mid

class Generator:
    def __init__(self,model,threads=3):
        path=Path(model)
        with path.open('rb') as file:
            digest=hashlib.file_digest(file,"sha256").hexdigest()
        if digest!=SOMA32: raise ValueError('本适配器使用官方 FP32 SOMA 模型，文件 SHA-256 不匹配')
        opt=ort.SessionOptions()
        opt.intra_op_num_threads=max(1,min(threads,8))
        opt.inter_op_num_threads=1
        opt.add_session_config_entry("session.intra_op.allow_spinning","0")
        self.session=ort.InferenceSession(str(path),sess_options=opt,providers=['CPUExecutionProvider'])
    def __call__(self,p,r,frames=None,targets=4):
        feed,alignment=encode(p,r,frames,targets)
        t=time.perf_counter()
        features,tokens=self.session.run(['pred_global_motions','pred_num_tokens'],feed)
        sec=time.perf_counter()-t
        root,pose,contacts=decode(features,tokens,alignment)
        if frames is not None and len(root)!=frames:raise ValueError('模型没有遵循时长条件')
        anchored,body=corrected(root,pose,p,r)
        stats={'n':len(root),'seconds':round(sec,4),
               'rawEndpointM':np.linalg.norm(root[[0,-1]]-p[[3,4],0],axis=1).round(5).tolist(),
               'rawEndpointDeg':np.rad2deg(Rot.from_matrix((pose[[0,-1]]@r[[3,4]].swapaxes(-1,-2)).reshape(-1,3,3)).magnitude()).reshape(2,30).mean(1).round(3).tolist(),
               'correctedEndpointM':float(abs(anchored[[0,-1]]-p[[3,4],0]).max()),
               'correctedEndpointRotation':float(abs(body[[0,-1]]-r[[3,4]]).max())}
        return anchored,body,contacts,stats


# Analytic authoring mannequin. The request uses metres and degrees, moving
# forward along +X and turning left around +Z, just like the stage. Its
# proportions and the posture controls are independent of any example BVH.
def mannequin(key):
    allowed={'position','yaw','stance','stride','crouch','lean','look','twist','roll','hands','frames'}
    if set(key)-allowed:raise ValueError(f'未知姿势参数 {set(key)-allowed}')
    def number(k,low,high,default=0.):
        v=key.get(k,default)
        if not isinstance(v,(int,float)) or not low<=v<=high:raise ValueError(f'{k} 超出范围')
        return float(v)
    root=finite(key.get('position',[0.,0.,0.]),(3,))@YZ.T
    if np.max(abs(root))>1000:raise ValueError('位移超出范围')
    yaw=number('yaw',-720,720)
    lean=number('lean',-24,55,2)
    turn=number('twist',-62,62)
    tilt=number('roll',-27,27)
    look=number('look',-80,80)
    stride=number('stride',-.46,.46,.077)
    crouch=number('crouch',0.,.32,.018)
    stance=number('stance',.14,.65,.283)
    front=np.array([0.,0.,1.]); up=np.array([0.,1.,0.]); left=np.array([1.,0.,0.])
    pos=np.zeros((30,3));rot=np.tile(np.eye(3),(30,1,1))
    def body(pitch=0.,face=0.,roll=0.):
        return Rot.from_euler('YXZ',[face,pitch,roll],degrees=True).as_matrix()
    def hinge(a,b,l1,l2,pole):
        d=np.linalg.norm(b-a);axis=unit(b-a)
        if not abs(l1-l2)<d<l1+l2:
            raise ValueError(f'端点超出活动范围，实际 {d:.3f} m，可达 {l1+l2:.3f} m')
        r=(d*d+l1*l1-l2*l2)/(2*d)
        return a+r*axis+np.sqrt(max(0,l1*l1-r*r))*unit(pole-np.dot(axis,pole)*axis)
    def trunk(j,p,q):
        pos[j]=p; rot[j]=q@np.column_stack([up,front,left])
    h=1.002-crouch
    lateral=(stance/2-.095)
    h=min(h,.15+np.sqrt(.855**2-lateral**2-(abs(stride)/2+.024)**2))
    trunk(0,[0,h,-.018],np.eye(3))
    for j,d,w in [(1,.056,.17),(2,.074,.48),(3,.082,1.)]:
        trunk(j,pos[j-1]+d*rot[j-1,:,0],body(lean*w,turn*w,tilt*w))
    chest=body(lean,turn,tilt)
    trunk(4,pos[3]+chest@[0,.262,.016],body(lean*.70+13,turn+look*.26,tilt*.64))
    trunk(5,pos[4]+rot[4,:,0]*.076,body(lean*.42+12,turn+look*.65,tilt*.39))
    trunk(6,pos[5]+rot[5,:,0]*.061,body(lean*.20-2,turn+look,tilt*.11))
    for j,off in [(7,[-.018,.036,0]),(8,[.048,.089,.032]),(9,[.048,.089,-.032])]:
        pos[j]=pos[6]+rot[6]@off;rot[j]=rot[6]
    hands=key.get('hands',{})
    for sign,side,i,k in [(1,'l',10,22),(-1,'r',16,26)]:
        f=body(face=sign*6)
        foot=f@(front*.138-up*.048)
        pos[k]=pos[0]+[sign*.095,-.079,.009]
        pos[k+2]=[sign*stance*.5,.071,-sign*.5*stride]
        pos[k+1]=hinge(pos[k],pos[k+2],.433,.429,f@front)
        pos[k+3]=pos[k+2]+foot
        for j in [k,k+1]:
            rot[j]=axes(sign*(pos[j+1]-pos[j]),-sign*(f@front))
        rot[k+2]=rot[k+3]=axes(foot*sign,-sign*up)
        # Use the full arm arc and the order of the two shoulders. Keep
        # pronation separate from the upper-arm plane.
        pos[i]=pos[3]+chest@[sign*.018,.219,.056]
        pos[i+1]=pos[3]+chest@[sign*.181,.205,.002]
        rot[i]=axes(sign*(pos[i+1]-pos[i]),sign*chest@front)
        goal=finite(hands.get(side,[.078,sign*.096,-.511]),(3,))
        pos[i+3]=pos[i+1]+chest@(YZ@goal)
        elbow=chest@np.array([sign*.57,-.69,-.84])
        pos[i+2]=hinge(pos[i+1],pos[i+3],.279,.272,elbow)
        for j in [i+1,i+2]:
            d=sign*unit(pos[j+1]-pos[j])
            hint=chest@np.array([-.79,-.16,sign*.63])
            if abs(np.dot(d,hint))>.94:hint=-sign*(chest@up)
            rot[j]=axes(d,hint)
        rot[i+3]=rot[i+2]
        pos[i+4]=pos[i+3]+rot[i+3]@[sign*.104,.047,sign*.023]
        pos[i+5]=pos[i+3]+rot[i+3]@[sign*.174,.003,0]
        rot[i+4]=rot[i+5]=rot[i+3]
    orientation=body(face=yaw)
    return pos@orientation.T+root,orientation@rot

def reconstruct(root,matrix,p0,r0):
    """Project decoded world rotations onto fixed length mannequin links."""
    pos=np.empty((len(root),30,3),dtype=np.float64)
    pos[:,0]=root
    for j,parent in enumerate(PARENT[1:],1):
        delta=r0[parent].T@(p0[j]-p0[parent])
        pos[:,j]=pos[:,parent]+matrix[:,parent]@delta
    return pos

def quat(matrix):
    return np.roll(Rot.from_matrix(matrix).as_quat(),1,axis=-1)

def track(root,body,contacts,p0,r0):
    """90 positions, six torso quaternions and four heel/toe confidences."""
    joints=reconstruct(root,body,p0,r0)@YZ
    q=np.column_stack([quat(YZ.T@body[:,j][:,:,[1,2,0]]) for j in (0,1,2,3,5,6)])
    return np.column_stack((joints.reshape(len(root),90),q,contacts))

def generate(generator,recipe):
    keys=recipe['keys']
    if not 2<=len(keys)<=32: raise ValueError('需要 2 至 32 个姿势')
    parts=[];log=[]
    p0,r0=mannequin(keys[0])
    start_p=np.tile(p0,(4,1,1));start_r=np.tile(r0,(4,1,1,1))
    for j,key in enumerate(keys[1:]):
        p1,r1=mannequin(key)
        p=np.concatenate([start_p,np.tile(p1,(4,1,1))])
        r=np.concatenate([start_r,np.tile(r1,(4,1,1,1))])
        # Four stationary conditions at the end of a stop. For a waypoint
        # leave its next velocity unknown, then continue from the last 4 poses.
        targets=4 if j+2==len(keys) else 1
        root,world,touch,stats=generator(p,r,frames=key.get('frames'),targets=targets)
        a=track(root,world,touch,p0,r0)
        parts.append(a[int(j>0):]); log.append(stats)
        start_p=reconstruct(root[-4:],world[-4:],p0,r0)
        start_r=world[-4:]
    data=np.concatenate(parts)
    assert np.isfinite(data).all() and data.shape[1]==118
    gait=recipe.get('gait','auto')
    if gait not in ('walk','auto'):raise ValueError('步态无效')
    return {'format':'Studio4Body30','gait':gait,'version':1,'fps':30,'model':VERSION,
            'frames':data.round(6).tolist()},log

def main(argv=None):
    ap=argparse.ArgumentParser(description='用本地 MotionBricks SOMA 模型生成可导入的动作轨迹')
    ap.add_argument('recipe',type=Path)
    ap.add_argument('--model',type=Path,required=True)
    ap.add_argument('--out',type=Path,required=True)
    ap.add_argument('--threads',type=int,default=3)
    a=ap.parse_args(argv)
    if a.out.suffix.lower()!='.json' or a.out.resolve() in (a.recipe.resolve(),a.model.resolve()):
        ap.error('请使用单独的 JSON 输出文件')
    data=json.loads(a.recipe.read_text('utf-8-sig'))
    body,log=generate(Generator(a.model,a.threads),data)
    a.out.parent.mkdir(parents=True,exist_ok=True)
    a.out.write_text(json.dumps(body,allow_nan=False,separators=(',',':')),'utf-8')
    print(json.dumps({'path':str(a.out),'count':len(body['frames']),'clips':log},ensure_ascii=False))
if __name__=='__main__':
    main()

