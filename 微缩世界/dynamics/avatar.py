"""External deformation rigs compiled once, then fitted to new motion without Blender.

The interchange .bin contains only a fixed mesh, a metre-space rig and material data.
The human motion stream and its timestamps are always generated separately.
"""
from __future__ import annotations
from dataclasses import dataclass
from pathlib import Path
import io, json
import numpy as np
from .cache import atomic, canonical, digest
from .human import Rig
from .detail import CONTROLS
from .webpack import Bundle
from .math3 import length, unit, Z

MAGIC=b'MINIAV2\x00'

@dataclass
class Avatar:
    rig: Rig
    mesh: bytes
    meta: dict

    @classmethod
    def open(cls,source):
        buf=Path(source).read_bytes()
        payload=buf[len(MAGIC)+20:]
        if not buf.startswith(MAGIC) or bytes.fromhex(digest(payload))!=buf[len(MAGIC):len(MAGIC)+20]:
            raise ValueError('角色包版本不符或文件不完整，请重新运行 bind --viewer')
        n=int.from_bytes(payload[:4],'little')
        if n>len(payload)-4 or n%4:raise ValueError('invalid avatar header')
        meta=json.loads(payload[4:4+n])
        rig=Rig.from_dict(meta['rig'])
        if meta['version']!=2 or not meta.get('external') or meta['signature']!=rig.signature():
            raise ValueError('unknown avatar version or rig')
        if meta['morphs']!=list(CONTROLS):raise ValueError('角色包的表情通道不兼容，请重新导入')
        return cls(rig,payload,meta)

    def save(self,path):
        atomic(path,MAGIC+bytes.fromhex(digest(self.mesh))+self.mesh)

def srgb(linear):
    x=np.clip(linear,0.,1.)
    return np.where(x<=.0031308,12.92*x,1.055*np.power(x,1/2.4)-.055)

def images(bundle,archive,source,res):
    from PIL import Image
    mats=[]
    for item in source:
        rgba=item['factor']
        img=None
        if 'image'in item:
            data=archive[item['image']]
            if data.ndim==3:img=Image.fromarray(data)
            else:
                with Image.open(io.BytesIO(data.tobytes())) as im:
                    im.draft('RGBA',(res,res))
                    img=im.convert('RGBA')
            img=img.resize((res,res),Image.Resampling.LANCZOS)
            f=[*srgb(rgba[:3]),rgba[3]]
            if not item['alpha']:img.putalpha(255)
            if min(f)<.9999:
                img=img.point([round(i*c) for c in f for i in range(256)])
        else:
            color=tuple(int(round(255*v))for v in (*srgb(rgba[:3]),rgba[3]))
            img=Image.new('RGBA',(res,res),color)
        encoded=io.BytesIO()
        img.save(encoded,format='WEBP',quality=91,method=3,lossless='image'not in item)
        mats.append(dict(name=item['name'],surface=item['surface'],image=bundle.add(np.frombuffer(encoded.getvalue(),'u1'),'u1')))
    return mats

def compile_avatar(source,destination):
    """Final packing runs in ordinary Python. Pillow is never installed in Blender."""
    bundle=Bundle()
    with np.load(source,allow_pickle=False) as data:
        meta=json.loads(data['manifest'].tobytes())
        rig=Rig.from_dict(meta['rig'])
        requested=meta.pop('surfaces')
        if not requested or len(requested)>32:raise ValueError('预演最多使用 32 种材质，请先合并贴图')
        res=1024 if len(requested)<=16 else 512
        if not any('image'in s for s in requested):res=32
        materials=images(bundle,data,requested,res)
        fields={key:bundle.add(data[key],code)for key,code in (
            ('p','<f4'),('n','<i2'),('uv','<f4'),('weights','u1'),('joints','u1'),('mat','u1'),
            ('address','<u4'),('index','<u4'),('delta','<f2'),('deltaN','<f2'),('paint','u1'))}
        meta.update(version=2,external=True,signature=rig.signature(),materials=materials,
                    resolution=res,morphs=list(CONTROLS),**fields)
    model=Avatar(rig,bytes(bundle.pack(meta)),meta)
    model.save(destination)
    return model

def split_indices(vertex,material,normals,uv,paint):
    """Share loops only where the base mesh, material, normals, colour and UV all agree."""
    keys=np.column_stack((vertex,material,normals,uv.astype('f').view('i4'),paint)).astype('<i4')
    key=keys.view(np.dtype((np.void,keys.dtype.itemsize*keys.shape[1]))).ravel()
    _,selected,index=np.unique(key,return_index=True,return_inverse=True)
    return selected,index.ravel()

def sparse(deltas,points,pick,triangles):
    """Keep the 26-channel contract and carry facial changes through the lighting pass."""
    zeros=np.zeros(len(pick),'u4')
    if not deltas:return zeros,np.empty((0,4),'f'),np.empty((0,4),'f')
    def normals(v):
        normal=np.zeros_like(v)
        a,b,c=v[triangles].transpose(1,0,2)
        face=np.cross(b-a,c-a)
        for i in range(3):np.add.at(normal,triangles[:,i],face)
        return unit(normal,Z)
    n0=normals(points)
    indices=[];delta=[];dn=[]
    for i,key in enumerate(CONTROLS):
        if key not in deltas:continue
        v=deltas[key]
        rows=np.flatnonzero(np.max(abs(v[pick]),axis=1)>.000019)
        if len(rows):
            ix=pick[rows]
            indices.append(rows)
            delta.append(np.column_stack((v[ix],np.full(len(ix),i))))
            diff=normals(points+v)-n0
            dn.append(np.column_stack((diff[ix],np.zeros(len(rows)))))
    if not indices:return zeros,np.empty((0,4),'f'),np.empty((0,4),'f')
    indices=np.concatenate(indices);order=np.argsort(indices,kind='stable')
    return np.bincount(indices,minlength=len(pick)).astype('u4'),np.vstack(delta)[order],np.vstack(dn)[order]

