"""Recast one actor without modifying their source or copying animation keys.

python -B -m dynamics.studio4.examples.casting PATH [--detail 1|2]
"""
from __future__ import annotations
import argparse
import json
from pathlib import Path
from ...human import HumanBase
from ...cache import digest, atomic, canonical
from ..atelier import recipe
from ..binding import from_human

def lineup():
    model=HumanBase.studio()
    yield '原型',model
    yield '短身',model.derive(height=1.65,arm_ratio=.945,leg_ratio=.925,
                 hand_ratio=.98,foot_ratio=.965,hair='short04',
                 outfit='male_casualsuit06',shoes='shoes05')
    yield '长身',model.derive(height=1.98,arm_ratio=1.105,leg_ratio=1.075,
                 hand_ratio=1.04,foot_ratio=1.05,hair='ponytail01',
                 outfit='female_sportsuit01',shoes='shoes06')

def export(folder,detail=1):
    folder=Path(folder)
    folder.mkdir(parents=True,exist_ok=True)
    rows=[]
    for i,(label,base) in enumerate(lineup()):
        keys={k:v for k,v in vars(base.body).items() if k not in ('iris','eye_light','secondary','complexion')}
        assert recipe(keys)==base.body
        model=base.build()
        avatar=from_human(model,label,detail=detail,resolution=1536 if detail==2 else 1024)
        path=folder/f'cast{i}.bin'
        avatar.save(path)
        ident='model-'+digest(avatar.mesh)[:12]
        atomic(folder/f'cast{i}.rig.json',canonical(model.rig.as_dict()))
        atomic(folder/f'cast{i}.json',json.dumps(keys,ensure_ascii=False,indent=2).encode('utf8'))
        rows.append(dict(name=label,file=path.name,model=ident,vertices=avatar.meta['vertices'],
                         bones=len(model.rig.names),height=base.body.height))
        print(label,ident,rows[-1]['vertices'],flush=True)
    atomic(folder/'list.json',canonical(rows))

if __name__=='__main__':
    ap=argparse.ArgumentParser()
    ap.add_argument('folder',type=Path)
    ap.add_argument('--detail',type=int,choices=[1,2],default=1)
    opt=ap.parse_args()
    export(opt.folder,opt.detail)
