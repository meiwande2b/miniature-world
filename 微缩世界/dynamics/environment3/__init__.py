"""Decode optional 3.0 Worker caches from the Rapier replay without resimulating."""
from __future__ import annotations
import base64, binascii
import numpy as np

def _packed(item, channels):
    dims = [item[k] for k in ('frames','ny','nx')]
    if not all(type(x) is int and x > 0 for x in dims):
        raise ValueError('invalid environment grid dimensions')
    count = dims[0]*dims[1]*dims[2]*channels
    if count > 28_000_000:
        raise ValueError('oversize environment cache')
    raw = item['packed']
    if isinstance(raw,str):
        if len(raw) != 4*((count*4+2)//3):
            raise ValueError('invalid environment cache size')
        try:
            raw=base64.b64decode(raw,validate=True)
        except binascii.Error as exc:
            raise ValueError('invalid environment cache encoding') from exc
    if isinstance(raw,(bytes,bytearray,memoryview)):
        data=np.frombuffer(raw,dtype='<f4')
    else:
        data=np.asarray(raw,dtype='<f4')
    if data.size!=count or not np.isfinite(data).all():
        raise ValueError('invalid environment cache')
    return data.reshape(*dims,channels)

def waves(data,pool):
    """Return the actual field which applied forces, or None for a legacy pool."""
    item=next((a for a in data.get('fields',[]) if a['pool']['id']==pool['id']),None)
    if item is None:return None
    from ..water import Waves,shore
    field=_packed(item,2)
    if len(field)!=round(data['duration']*data['fps'])+1:
        raise ValueError('water samples and rigid-body timeline differ')
    w,h=pool['size'];cx,cy=pool['center']
    x=np.linspace(cx-.5*w,cx+.5*w,item['nx'])
    y=np.linspace(cy-.5*h,cy+.5*h,item['ny'])
    wet=shore(pool,x[None,:],y[:,None])>0
    return Waves(pool,data['fps'],field[...,0].copy(),np.clip(255*field[...,1]+.5,0,255).astype('u1'),wet)

def cloth(entry):
    """World-space xyz (frame, row, column, 3). First row runs from the origin along across."""
    return _packed(entry,3)

