"""Build a matching close-up mesh without regenerating animation clips."""
from __future__ import annotations
import base64
import gzip
import json
from pathlib import Path
from ..cache import Cache, sources, digest, canonical
from ..human import generate
from ..library import ACTORS
from .. import webpack
from .atelier import refined
from .binding import JIANING,from_human

def decode_header(data):
    raw=gzip.decompress(base64.b64decode(data))
    n=int.from_bytes(raw[:4],'little')
    return json.loads(raw[4:4+n])

def upgrade(assets,cache,only=None):
    directory=Cache(cache)
    names=[]
    for entry in assets['actors']:
        name=entry['id']
        if only is not None and name not in only:continue
        if name!='atelier' and name not in ACTORS:continue
        part=JIANING if name=='atelier' else ACTORS[name][1]
        key=sources(dict(key=digest(entry['mesh'].encode('ascii')),part=part,level=2,res=1536),
                    [Path(__file__).parent/f for f in ('quality.py','atelier.py','binding.py','../webpack.py','../fitting.py')])
        payload=directory.read('detail4',key,'mesh')
        if payload is None:
            model=generate(part)
            raw=from_human(model,detail=2,resolution=1536).mesh if name=='atelier' else webpack.mesh(refined(model),detail=1,resolution=1536)
            payload=webpack.compressed(raw).encode('ascii')
            directory.write('detail4',key,'mesh',payload)
        before=decode_header(entry['mesh'])
        after=decode_header(payload)
        if canonical(before['rig'])!=canonical(after['rig']) or before['morphs']!=after['morphs']:
            raise ValueError(name+' 的绑定数据与特写角色不匹配')
        if after['vertices']<=before['vertices']:raise ValueError(name+' 的细分网格未生效')
        print('Close-up',name,after['vertices'],'vertices',after['triangles'],'triangles',flush=True)
        entry['mesh']=payload.decode('ascii')
        entry['detail4']=2
        names.append(name)
    return names

