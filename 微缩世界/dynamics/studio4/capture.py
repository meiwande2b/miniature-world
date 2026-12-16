"""Import a skeletal performance into Studio 4 without a mesh conversion.

The source controls orientation, timing and displacement. The editor solves
the destination actor with its own joint lengths, shoe geometry and grip.
"""
from __future__ import annotations
import json
from pathlib import Path
import argparse
import numpy as np
from ..math3 import X,Y,Z,torso,slerp,quaternion,unit,project,step,length
from ..capture import read_clip
from ..retarget import joints,read,relative_trunk,plain
from ..cache import canonical,atomic

def mapping_for(names,override=None):
    """SOMA calls the thigh Leg, while Mixamo calls the calf Leg."""
    by={plain(k):k for k in names}
    table={}
    if all(n in by for n in ('leftleg','leftshin','rightleg','rightshin','neck1')):
        for key,src in [('spine_01','Spine1'),('spine_02','Spine2'),('spine_03','Chest'),('neck_01','Neck1')]:
            if plain(src) in by:table[key]=by[plain(src)]
        for s,side in zip('lr',('left','right')):
            for k,v in [('thigh','leg'),('calf','shin'),('hand_end','handmiddleend')]:
                if side+v in by:table[k+'_'+s]=by[side+v]
    if override:
        if not isinstance(override,dict) or any(not isinstance(k,str) or not isinstance(v,str) for k,v in override.items()):
            raise ValueError('映射需为标准关节名到源骨名的 JSON 字典')
        table.update(override)
    return joints(names,table)

def to_body30(track,gait='auto'):
    """Sampled world targets in the same convention as MotionBricks output."""
    if track.fps!=30 or not 2<=len(track)<=1800:
        raise ValueError('轨迹需为 30 Hz，长度 2–1800 帧')
    if gait not in ('walk','auto'):raise ValueError('步态需为 walk 或 auto')
    joints=track.points
    segments=[]
    for s in ('_l','_r'):
        segments.append(length(joints['foot'+s]-joints['calf'+s])+length(joints['calf'+s]-joints['thigh'+s]))
    leg=float(np.median(segments))
    if not np.isfinite(leg) or not .1<leg<4.:raise ValueError('腿长不合理，请检查单位和骨骼映射')
    scale=.862/leg
    n=len(track)
    p={k:v*scale for k,v in joints.items()}
    floor=np.percentile(np.concatenate([p['foot_l'][:,2],p['foot_r'][:,2]]),2)-.071
    for points in p.values():
        points[:,2]-=floor
    hips,mid,H,C=relative_trunk(p)
    axis=unit(p['head_end']-p['head'],Z)
    face=unit(project(p['gaze']-p['head'],axis),C[:,:,0])
    Head=torso(np.cross(axis,face),axis)
    c=quaternion(C);h=quaternion(H);top=quaternion(Head)
    orient=np.column_stack([h,slerp(h,c,.32),slerp(h,c,.64),c,slerp(c,top,.6),top])
    q=np.zeros((n,30,3))
    q[:,0]=hips+.079*H[:,:,2]
    q[:,1]=p.get('spine_01',hips*.77+mid*.23)
    q[:,2]=p.get('spine_02',hips*.58+mid*.42)
    q[:,3]=p.get('spine_03',hips*.39+mid*.61)
    q[:,4]=p['neck_01'];q[:,5]=(q[:,4]+p['head'])*.5;q[:,6]=p['head']
    q[:,7]=q[:,6]+face*.043-axis*.018
    q[:,8]=q[:,6]+face*.084+Head[:,:,1]*.032+axis*.041
    q[:,9]=q[:,8]-Head[:,:,1]*.064
    confidence=[]
    for side,a,b in [('l',10,22),('r',16,26)]:
        s='_'+side
        q[:,a]=p.get('clavicle'+s,mid*.84+p['upperarm'+s]*.16)
        for j,k in enumerate(('upperarm','lowerarm','hand'),1):
            q[:,a+j]=p[k+s]
        q[:,a+4]=q[:,a+3]+unit(p['hand_end'+s]-q[:,a+3],X)*.105+C[:,:,0]*.024
        q[:,a+5]=p['hand_end'+s]
        for j,k in enumerate(('thigh','calf','foot')):
            q[:,b+j]=p[k+s]
        foot=q[:,b+2];toe=p['ball'+s]
        # Calibrate the flat-foot angle per source. A long toe marker
        # must not raise the ankle when retargeted onto a short shoe.
        line=unit(toe-foot,H[:,:,0])
        elev=np.arctan2(-line[:,2],length(line[:,:2]))
        low=foot[:,2]<=np.percentile(foot[:,2],29)+.008
        rest=np.percentile(elev[low],30)
        pitch=np.clip(elev-rest+np.arctan2(.048,.138),-.64,1.45)
        yaw=np.arctan2(line[:,1],line[:,0])
        travel=np.hypot(.138,.048)*np.cos(pitch)
        q[:,b+3]=foot+np.column_stack([travel*np.cos(yaw),travel*np.sin(yaw),-np.hypot(.138,.048)*np.sin(pitch)])
    # Estimate low-frequency capture drift from the stationary heel/toe
    # envelope. Interpolate across flight instead of pulling a jump down to
    # the floor. The same correction goes to all joints and both legs.
    heights=q[:,[24,25,28,29],2]-[.071,.023,.071,.023]
    speed=length(np.gradient(q[:,[24,25,28,29]],axis=0))*30
    valid=(speed<(.66 if gait=='walk'else .37))&(np.abs(heights)<.116)
    if valid.any():
        low=np.where(valid,heights,np.inf).min(axis=1)
        ids=np.flatnonzero(np.isfinite(low))
        base=np.interp(np.arange(n),ids,low[ids])
        med=np.median(np.lib.stride_tricks.sliding_window_view(np.pad(base,5,mode='edge'),11),axis=1)
        drift=np.convolve(np.pad(med,4,mode='edge'),np.hanning(9)/4,mode='valid')
        if gait=='walk':drift=np.maximum(drift,heights.min(axis=1)-.016)
        q[:,:,2]-=np.clip(drift,-.116,.116)[:,None]
    for b in (22,26):
        for mark,z0 in [(q[:,b+2],.071),(q[:,b+3],.023)]:
            speed=length(np.gradient(mark,axis=0))*30
            z=mark[:,2]-z0
            confidence.append(step(.057,.013,z)*step(1.22,.117,speed))
    data=np.column_stack([q.reshape(n,90),orient,*confidence])
    if data.shape!=(n,118) or not np.isfinite(data).all():raise ValueError('轨迹包含无效数据')
    for j in (11,12,17,18,22,23,24,26,27,28):
        sizes=length(q[:,j]-q[:,j+1])
        if sizes.min()<.01 or sizes.max()>1.6:raise ValueError('源文件包含零长度或异常肢体，请检查映射')
    return dict(format='Studio4Body30',version=1,fps=30,gait=gait,model='capture',
                sourceFps=track.info.get('source_fps'),legLength=round(leg,6),
                frames=data.round(6).tolist())

def convert(source,*,first=0.,last=None,rate=1.,animation=0,unit='auto',up='Y',mapping=None,gait='auto'):
    p=Path(source).resolve(strict=True)
    if p.name.lower().endswith(('.bvh','.bvh.gz')):
        raw=read_clip(p,unit=unit,up=up)
    elif p.suffix.lower()=='.glb':
        if animation<0:raise ValueError('动画序号从 0 开始')
        raw=read_clip(p,animation=animation)
    else:raise ValueError('动作文件需要 BVH、BVH.GZ 或带动画的 GLB')
    if not np.isfinite([first,rate,raw.duration,raw.fps]).all() or rate<=0 or first<0:
        raise ValueError('动作时间或速率无效')
    end=raw.duration if last is None else min(last,raw.duration)
    if not np.isfinite(end) or end<first or (end-first)*30/rate>=1800:
        raise ValueError('请用 --first 和 --last 选取 60 秒以内的时间段')
    mapping=mapping_for(raw.names,mapping)
    path=read(raw,first=first,last=end,rate=rate,mapping=mapping)
    return to_body30(path,gait)

def main(argv):
    ap=argparse.ArgumentParser(prog='shoot.py studio4 import-motion',description='把 BVH 或内嵌动画 GLB 转为 30 关节人体轨迹')
    ap.add_argument('source',type=Path)
    ap.add_argument('--out',type=Path,required=True)
    ap.add_argument('--first',type=float,default=0.,help='起点秒数')
    ap.add_argument('--last',type=float,help='终点秒数，包含恰在此时的姿势')
    ap.add_argument('--rate',type=float,default=1.)
    ap.add_argument('--animation',type=int,default=0,help='GLB 动画序号，从 0 起')
    ap.add_argument('--unit',choices=['auto','m','cm','mm','in'],default='auto',help='BVH 单位')
    ap.add_argument('--up',choices=['Y','Z'],default='Y',help='BVH 向上方向')
    ap.add_argument('--map',type=Path,help='标准关节名到文件关节名的映射')
    ap.add_argument('--gait',choices=['auto','walk'],default='auto')
    a=vars(ap.parse_args(argv))
    dest=a.pop('out');file=a.pop('map')
    if dest.suffix.lower()!='.json' or dest.resolve() in (a['source'].resolve(),file.resolve()if file else None):
        ap.error('选择独立的 JSON 输出文件')
    mapping=json.loads(file.read_text('utf-8-sig')) if file else None
    data=convert(**a,mapping=mapping)
    atomic(dest,canonical(data))
    print(data['sourceFps'],'Hz → 30 Hz，',len(data['frames']),'帧。输出',dest)

