"""Offline WebGL2 export: indexed, textured DQ meshes and independently replaceable motion clips."""
from __future__ import annotations
from pathlib import Path
from dataclasses import dataclass
import io,gzip,json,base64
import numpy as np
from .math3 import *
from .detail import CONTROLS
from .contact import inspect,mass_center,support_area
from .cache import canonical
from .camera import body_bounds

class Bundle:
    def __init__(self):self.data=bytearray()
    def add(self,values,dtype):
        while len(self.data)%4:self.data.append(0)
        data=np.ascontiguousarray(values,dtype)
        entry=[len(self.data),data.size]
        self.data.extend(data.tobytes())
        return entry
    def pack(self,meta):
        payload=canonical(meta)
        payload+=b' '*((-len(payload))%4)
        return len(payload).to_bytes(4,'little')+payload+self.data

def refine(vertices,quads,uv):
    """One Catmull-Clark level. Interpolate skin and pose-space data with the same stencil."""
    faces=np.asarray(quads,np.int32)
    count=len(vertices)
    face_points=vertices[faces].mean(1)
    pairs=np.stack((faces,np.roll(faces,-1,axis=1)),axis=-1).reshape(-1,2)
    pairs.sort(axis=1)
    edges,indices,num=np.unique(pairs,axis=0,return_inverse=True,return_counts=True)
    idx=indices.ravel()
    mids=vertices[edges].mean(1)
    edge_sum=np.zeros_like(mids)
    np.add.at(edge_sum,idx,np.repeat(face_points,4,axis=0))
    edge_points=np.where((num==2)[:,None],(2*mids+edge_sum)*.25,mids)
    face_sum=np.zeros_like(vertices);mid_sum=np.zeros_like(vertices)
    np.add.at(face_sum,faces.ravel(),np.repeat(face_points,4,axis=0))
    np.add.at(mid_sum,edges.ravel(),np.repeat(mids,2,axis=0))
    n=np.maximum(1,np.bincount(faces.ravel(),minlength=count)).astype('f')[:,None]
    points=((face_sum+2*mid_sum)/n+(n-3)*vertices)/n
    # Boundary rule. Leave isolated or non-manifold corners fixed.
    if np.any(num!=2):
        boundary=edges[num!=2]
        neighbours=np.zeros_like(vertices)
        np.add.at(neighbours,boundary.ravel(),vertices[boundary[:,::-1].ravel()])
        degree=np.bincount(boundary.ravel(),minlength=count)
        points[degree>0]=vertices[degree>0]
        points[degree==2]=.75*vertices[degree==2]+.125*neighbours[degree==2]
    centre=count+len(edges)+np.arange(len(faces))
    edge=idx.reshape(faces.shape)+count
    faces1=np.stack((faces,edge,np.broadcast_to(centre[:,None],faces.shape),np.roll(edge,1,axis=1)),axis=-1)
    tex=uv.reshape(-1,4,2)
    midway=(tex+np.roll(tex,-1,axis=1))*.5
    uv1=np.stack((tex,midway,np.broadcast_to(tex.mean(1)[:,None,:],tex.shape),np.roll(midway,1,axis=1)),axis=2)
    return np.vstack((points,edge_points,face_points)),faces1.reshape(-1,4),uv1.reshape(-1,2)

def garment_controls(part,subdivide=False):
    """Render detail is decoupled from the sewn fabric grid. Retain the
    original quad connectivity across subdivision levels and UV splits."""
    base=part.controls
    if base is None:
        n=len(part.xyz)
        faces=np.asarray(part.faces,'i4')
        ids=np.zeros((n,4),'i4');ids[:,0]=np.arange(n)
        gain=np.zeros((n,4),'f');gain[:,0]=1.
        base=dict(n=n,faces=faces,ids=ids,gain=gain)
    if not subdivide:return base
    faces=np.asarray(part.faces,'i4')
    edges=np.stack((faces,np.roll(faces,-1,axis=1)),axis=-1).reshape(-1,2)
    edges.sort(axis=1)
    edges=np.unique(edges,axis=0)
    # Each subdivided point lies inside one original face for the purpose
    # of interpolating simulated offsets. Rest geometry stays Catmull-Clark.
    def average(group):
        size=len(group)
        gain=base['gain'][group].reshape(size,-1)/group.shape[1]
        ids=np.where(gain>0,base['ids'][group].reshape(size,-1),-1)
        order=np.argsort(-ids,axis=1)
        ids=np.take_along_axis(ids,order,axis=1)
        gain=np.take_along_axis(gain,order,axis=1)
        idx=np.cumsum(np.diff(ids,axis=1,prepend=-2)!=0,axis=1)-1
        i,j=np.where(gain>0);col=idx[i,j]
        if col.max()>=4:raise ValueError('fabric mapping exceeds one quad')
        out=np.zeros((size,4),'i4');weight=np.zeros((size,4),'f')
        out[i,col]=ids[i,j];np.add.at(weight,(i,col),gain[i,j])
        return out,weight
    left,lw=average(edges);right,rw=average(faces)
    return dict(n=base['n'],faces=base['faces'],ids=np.vstack((base['ids'],left,right)),gain=np.vstack((base['gain'],lw,rw)))

def indexed(part,detail,*,fabric=False):
    morphs=list(part.targets)
    blocks=[part.xyz,part.weights]+[part.targets[k]for k in morphs]
    data=np.column_stack(blocks).astype('f')
    quads=all(len(f)==4 for f in part.faces)
    if quads and detail:
        data,faces,uv=refine(data,part.faces,part.uv)
    else:faces,uv=part.faces,part.uv
    if quads:
        faces=np.asarray(faces,np.int32)
        vertex=faces.ravel()
        tri=np.arange(len(vertex),dtype='i').reshape(-1,4)[:,[0,1,2,0,2,3]].reshape(-1,3)
    else:
        vertex=np.asarray([i for f in faces for i in f])
        offsets=np.cumsum([0]+list(map(len,faces)))
        tri=np.asarray([(k,k+j-1,k+j)for k,f in zip(offsets,faces)for j in range(2,len(f))])
    # Share vertices only when their texcoords agree. Normals stay smooth across UV seams.
    key=np.column_stack((vertex,np.rint(uv*1e6))).astype('i')
    _,keep,remap=np.unique(key,axis=0,return_index=True,return_inverse=True)
    pick=vertex[keep]
    faces=vertex[tri]
    def normals(xyz):
        p,q,r=xyz[faces].transpose(1,0,2)
        face_n=cross(q-p,r-p)
        sm=np.zeros_like(xyz)
        for i in range(3):np.add.at(sm,faces[:,i],face_n)
        return unit(sm,Z)
    xyz=data[:,:3]
    n=normals(xyz)
    sk=data[:,3:3+part.weights.shape[1]]
    weight=np.maximum(0.,sk[pick])
    bones=np.argsort(-weight,axis=1)[:,:4]
    weight=np.take_along_axis(weight,bones,axis=1)
    weight/=np.maximum(weight.sum(1,keepdims=True),1.e-8)
    quant=np.rint(weight*255).astype('i')
    quant[:,0]+=255-quant.sum(axis=1)
    if quant.min()<0 or quant.max()>255:raise ValueError('invalid four-weight quantisation')
    if morphs:
        offsets=data[:,3+sk.shape[1]:].reshape(len(data),len(morphs),3)
        rows,cols=np.where(np.max(abs(offsets[pick]),axis=2)>.000028)
        amount=np.bincount(rows,minlength=len(pick)).astype('u4')
        if amount.max()>31:raise ValueError('more than 31 active morphs per vertex')
        indices=np.array([list(CONTROLS).index(k)for k in morphs])
        delta=np.column_stack((offsets[pick[rows],cols],indices[cols]))
        # Sparse normal deltas keep the highlights attached to brows and elbows.
        dn=np.zeros_like(delta)
        for i in np.unique(cols):
            sub=cols==i;ids=pick[rows[sub]]
            dn[sub,:3]=(normals(xyz+offsets[:,i])-n)[ids]
    else:
        delta=dn=np.empty((0,4),'f');amount=np.zeros(len(pick),'u4')
    full=remap.ravel()[tri].reshape(-1)
    layer=dict(p=xyz[pick],n=n[pick],uv=uv[keep],weights=quant,joints=bones,amount=amount,
               delta=delta,dn=dn,index=full)
    if part.coverage is not None:
        c=np.repeat(part.coverage,4,axis=0) if detail else part.coverage
        layer['full']=full
        layer['coverage']=c
        layer['index']=full.reshape(-1,6)[~np.all(c!=0,axis=1)].ravel()
    if fabric and quads:
        ctl=garment_controls(part,detail)
        if ctl['n']>=65535:raise ValueError('fabric control grid too large')
        representative=np.full(ctl['n'],-1,'i4')
        take=np.flatnonzero(pick<ctl['n'])
        representative[pick[take]]=take
        if (representative<0).any():raise ValueError('unreferenced fabric controls')
        layer['controls']=dict(n=ctl['n'],faces=ctl['faces'],representative=representative,
            ids=ctl['ids'][pick],gain=np.rint(16*ctl['gain'][pick]).astype('u1'))
    return layer

def mesh(model,*,detail=1,resolution=1024):
    from PIL import Image
    bundle=Bundle();layers=[];mats=[];count=0
    from .human import LAYERS as names
    segments=[];offset=0;extra={}
    for index,part in enumerate(model.parts):
        layer=indexed(part,detail and index in (0,1,7),fabric=index==0)
        segments.append(dict(role=names[index],source=part.label,vertex=count,vertices=len(layer['p']),
                            first=offset,indices=len(layer['index'])))
        offset+=len(layer['index'])
        if 'coverage' in layer:
            extra['anatomy']=dict(index=bundle.add(layer['full']+count,'<u4'),
                cover=bundle.add(layer['coverage'],'u1'),faces=len(layer['coverage']))
        if 'controls' in layer:
            ctl=layer['controls']
            extra['fabricGrid']=dict(count=ctl['n'],faces=bundle.add(ctl['faces'],'<u2'),
                representative=bundle.add(ctl['representative'],'<u4'),
                ids=bundle.add(ctl['ids'],'<u2'),gain=bundle.add(ctl['gain'],'u1'))
        layer['index']+=count;count+=len(layer['p'])
        layer['mat']=np.full(len(layer['p']),index,dtype='u1')
        layers.append(layer)
        with Image.open(part.diffuse)as im:
            # A uniform texture array keeps a dressed actor at a single indexed draw.
            temp=io.BytesIO()
            im.convert('RGBA').resize((resolution,resolution),Image.Resampling.LANCZOS).save(temp,format='WEBP',quality=89,method=3)
            encoded=bundle.add(np.frombuffer(temp.getvalue(),dtype='u1'),'u1')
        mats.append({'name':names[index],'image':encoded})
    get=lambda key:np.concatenate([layer[key]for layer in layers],axis=0)
    amount=get('amount')
    addr=((np.cumsum(amount,dtype='u4')-amount)<<5)|amount
    delta=get('delta');dn=get('dn')
    if len(delta)>2**27:raise ValueError('morph address space exceeded')
    payload=dict(p=bundle.add(get('p'),'<f4'),n=bundle.add(np.rint(np.clip(get('n'),-1,1)*32767),'<i2'),
        uv=bundle.add(get('uv'),'<f4'),weights=bundle.add(get('weights'),'u1'),joints=bundle.add(get('joints'),'u1'),
        mat=bundle.add(get('mat'),'u1'),address=bundle.add(addr,'<u4'),index=bundle.add(get('index'),'<u4'),
        delta=bundle.add(delta,'<f2'),deltaN=bundle.add(dn,'<f2'))
    return bundle.pack(dict(version=2,rig=model.rig.as_dict(),model=vars(model.body),materials=mats,resolution=resolution,
                            morphs=list(CONTROLS),vertices=count,triangles=payload['index'][1]//3,
                            layers=segments,**extra,**payload))

def quantized_pose(take,rig,origin):
    # Store translations relative to each frame's root for sub-millimetre precision far from zero.
    skin=take.skin_matrices(rig)
    rotation=continuous(quaternion(skin[...,:3,:3]))
    trans=skin[...,:3,3]-origin[:,None]
    w=rotation[...,:1];v=rotation[...,1:]
    real=np.concatenate((v,w),axis=-1)
    dual=np.concatenate((w*trans+cross(trans,v),-dot(trans,v)[...,None]),axis=-1)*.5
    span=max(1.,float(abs(dual).max()))
    q=np.concatenate((real,dual/span),axis=-1)
    return np.rint(np.clip(q,-1.,1.)*32767.).astype('<i2'),span

def motion(model,take,*,before=None,load=None,label='',start=0):
    rig=model.rig;b=Bundle()
    from .ground import Terrain
    from .contact import plane
    ground=Terrain(take.terrain).timeline(take.fps)if take.terrain is not None else plane
    def stream(current):
        origin=current.point('Root')
        data,span=quantized_pose(current,rig,origin)
        keys=np.zeros((len(current),len(CONTROLS)),'f')
        for i,key in enumerate(CONTROLS):
            if key in current.channels:keys[:,i]=current.channels[key]
        bounds=body_bounds(current,rig)
        tracking=np.concatenate((bounds.min(1),bounds.max(1),mass_center(current,rig)),axis=1)
        outlines,_=support_area(current,rig,floor=ground,masks=take.contacts)
        offsets=np.cumsum([0,*map(len,outlines)])
        vertices=np.concatenate(outlines,axis=0)
        area=dict(offsets=b.add(offsets,'<u4'),vertices=b.add(vertices,'<f4'))
        return {'area':area,'q':b.add(data,'<i2'),'span':span,'root':b.add(origin,'<f4'),'track':b.add(tracking,'<f4'),
                'keys':b.add(np.rint(255*keys),'u1'),'stats':inspect(current,rig,masks=take.contacts,floor=ground)}
    info=dict(version=2,label=label or take.name,start=start,frames=len(take),fps=take.fps,
           bones=len(rig.names),solved=stream(take),events=take.events,details=take.info,
           support={k:runs(take.contacts[k])for k in ('l','r')if k in take.contacts})
    if before is not None:
        if len(before)!=len(take)or before.fps!=take.fps:raise ValueError('unequal comparison timeline')
        info['raw']=stream(before)
    if take.terrain is not None:info['terrain']=take.terrain
    if load is not None:
        info['load']=dict(size=load.size,rail=load.grip_shape(),path=b.add(np.column_stack((load.position,continuous(quaternion(load.rotation)))),'<f4'))
    return b.pack(info)
def compressed(data):
    return base64.b64encode(gzip.compress(data,compresslevel=4,mtime=0)).decode('ascii')

