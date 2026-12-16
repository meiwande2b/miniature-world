"""Local parameter-to-skin build, used by the native desktop bridge."""
from __future__ import annotations

from copy import copy
from pathlib import Path
import json
import sys
import numpy as np
from .. import webpack
from ..cache import atomic, canonical
from ..human import Body, generate


def refined(model):
    """An extra Catmull-Clark pass before seam splitting, including morphs and all weights."""
    result=copy(model)
    result.parts=list(model.parts)
    for i in (0,1,7):
        part=model.parts[i]
        if not all(len(face)==4 for face in part.faces):
            continue
        channels=list(part.targets)
        data=np.column_stack([part.xyz,part.weights,*(part.targets[k]for k in channels)]).astype('f')
        xyz,quads,uv=webpack.refine(data,part.faces,part.uv)
        layer=result.parts[i]=copy(part)
        if i==0:layer.controls=webpack.garment_controls(part,True)
        if part.coverage is not None:layer.coverage=np.repeat(part.coverage,4,axis=0)
        layer.xyz=xyz[:,:3].copy()
        layer.faces=quads
        layer.uv=uv
        start=3+len(model.rig.names)
        w=np.maximum(0.,xyz[:,3:start])
        layer.weights=w/np.maximum(w.sum(1,keepdims=True),1e-8)
        layer.targets={key:xyz[:,start+3*j:start+3*j+3].copy() for j,key in enumerate(channels)}
    return result


def recipe(raw):
    fields=('style','height','width','arm_ratio','leg_ratio','shoulders','head','muscle',
            'definition','waist','face','jawline','cheekbones','shape','maturity','hair','outfit','shoes',
            'hand_ratio','foot_ratio','reference_arm','reference_leg','complexion','secondary','eye_light','iris')
    if not isinstance(raw,dict) or not set(raw)<=set(fields):
        raise ValueError('未知的捏人参数')
    from ..human import HOME, STYLES
    for key,directory,valid,label in (
        ('hair','hair',None,'发型'),('outfit','clothes',{s[0] for s in STYLES.values()},'服装'),
        ('shoes','clothes',{s[1] for s in STYLES.values()},'鞋子')):
        value=raw.get(key,'')
        available={p.name for p in (HOME/directory).iterdir() if p.is_dir()}
        if not isinstance(value,str) or value and (value not in available or valid is not None and value not in valid):
            raise ValueError('未安装这个'+label)
    for name,value in raw.items():
        if name in ('style','face','shape','hair','outfit','shoes','iris'):
            if type(value) is not str:raise ValueError('角色选项无效')
            continue
        if name=='secondary':
            if type(value) is not bool:raise ValueError('次级动作开关无效')
            continue
        if name in ('reference_arm','reference_leg') and value is None:continue
        if type(value) not in (float,int) or not np.isfinite(value):
            raise ValueError('身体尺寸无效')
    return Body(**raw)


def create(spec,cache,out):
    from .binding import from_human
    from ..studio3.desktop import register
    settings=json.loads(spec.read_bytes())
    level=settings.get('detail',1)
    if level not in (1,2):
        raise ValueError('请选择标准或特写精度')
    label=settings.get('name','新角色')
    if not isinstance(label,str) or not label.strip() or len(label)>36 or any(k in label for k in '<>:"/\\|?*\x00\r\n'):
        raise ValueError('请输入 1–36 个不含路径符号的字符')
    body=recipe(settings['body'])
    avatar=from_human(generate(body),label.strip(),detail=level,resolution=1536 if level==2 else 1024)
    product=spec.parent/(spec.stem+'.bin')
    avatar.save(product)
    ident=register(product,cache,out)
    print('本机建模',ident,avatar.meta['vertices'],'顶点',avatar.meta['triangles'],'三角面',flush=True)


if __name__=='__main__':
    create(*(Path(v) for v in sys.argv[1:4]))

