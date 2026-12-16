"""Small, repeatable clothing and body checks; no rendering or hand-keyed scene."""
from __future__ import annotations
from pathlib import Path
import json
import subprocess
import tempfile
import numpy as np
from ..human import generate, STYLES
from ..webpack import mesh, garment_controls
from .atelier import recipe, refined


def run():
    original=generate()
    skin=original.layers['skin']
    assert skin.xyz.shape==(13380,3) and len(skin.faces)==13378
    before=skin.xyz.copy()
    masks=set()
    for outfit in sorted({v[0] for v in STYLES.values()}):
        d=original.redress(outfit)
        s=d.layers['skin']
        assert np.array_equal(s.xyz,before) and s.faces==skin.faces
        assert d.rig.signature()==original.rig.signature() and d.layers['fabric'].label==outfit
        assert not np.shares_memory(s.xyz,d.layers['fabric'].xyz)
        assert not s.hidden_faces(0).any()
        masks.add(s.hidden_faces(1).tobytes())
        assert d.layers['shoes'].label==original.layers['shoes'].label
    assert len(masks)>1
    for shoes in sorted({v[1] for v in STYLES.values()}):
        d=original.redress(shoes=shoes)
        assert d.layers['shoes'].label==shoes
        assert abs(d.layers['shoes'].xyz[:,2].min())<1.e-5
        assert abs(original.scale-d.scale)<1.e-10
        v=d.layers['skin'].xyz-before
        assert np.max(np.abs(v-v[0]))<1.e-7
        assert abs(v[0,0])+abs(v[0,1])<1.e-8
        for key in d.rig.names:
            if key=='Root': continue
            err=d.rig.head[key]-original.rig.head[key]-v[0]
            assert np.linalg.norm(err)<1.e-6,(key,shoes,err)
    assert np.array_equal(before,skin.xyz)
    for key,value in [('outfit','shoes02'),('shoes','male_casualsuit05'),('outfit','../foo'),('shoes',[])]:
        try: recipe({key:value})
        except ValueError: pass
        else: raise AssertionError((key,value))
    assert recipe(dict(style='track',shoes='shoes04',outfit='male_worksuit01')).style=='track'
    fine=refined(original)
    assert len(fine.layers['skin'].coverage)==4*len(skin.coverage)
    control=garment_controls(fine.parts[0],True)
    assert control['n']==len(original.parts[0].xyz)
    assert np.all(np.rint(16*control['gain']).sum(axis=1)==16)
    with tempfile.TemporaryDirectory(prefix='mw4-clothing-') as folder:
        path=Path(folder)/'actor.bin'
        path.write_bytes(mesh(original,detail=1,resolution=64))
        res=subprocess.run(['node',Path(__file__).with_name('textile_checks.cjs'),path],
                           check=True,capture_output=True,encoding='utf-8')
        print(json.dumps(dict(outfits=len(STYLES),shoes=4,body=len(before),simulation=json.loads(res.stdout)),ensure_ascii=False))


if __name__=='__main__':
    run()
