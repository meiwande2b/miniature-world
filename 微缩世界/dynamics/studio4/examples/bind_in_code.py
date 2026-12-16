"""Minimal skinned mesh and body API. Run with the engine root on sys.path.

python -m dynamics.studio4.examples.bind_in_code --out .../new-actor.bin
Optional --arrays saves a second lightweight vertex colour model.
"""
import argparse
from pathlib import Path
import numpy as np
from ...avatar import Avatar
from ...human import generate
from ..binding import arrays,from_arrays,from_human,validate


def custom_mesh(src):
    """Substitute your own rest geometry and weights for this example."""
    skin=arrays(src)
    # The four influence indices refer to skin['rig'].names. Positions are
    # Z up in metres. A new pose always starts from these rest coordinates.
    xyz=skin['xyz']
    palette=np.array([[.13,.29,.39],[.69,.76,.81],[.97,.58,.27]])
    slot=np.where(xyz[:,2]>1.50,1,np.where(xyz[:,2]<.13,2,0))
    return from_arrays(**skin,color=palette[slot],name='蒙皮检视')


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--out',type=Path,required=True)
    parser.add_argument('--arrays',type=Path)
    a=parser.parse_args()
    if a.out.suffix.lower()!='.bin' or a.arrays and (a.arrays.resolve()==a.out.resolve()or a.arrays.suffix.lower()!='.bin'):
        parser.error('请选择互不相同的 .bin 角色包')
    body=generate(dict(style='runner',hair='short02',height=1.788,shoulders=1.024,
                       leg_ratio=1.03,arm_ratio=.946,muscle=.482,definition=.429))
    actor=from_human(body,'林舟',detail=1,resolution=1024)
    actor.save(a.out)
    avatar=Avatar.open(a.out)
    validate(**arrays(avatar))
    print('角色已保存',a.out,len(avatar.rig.names),'骨骼',avatar.meta['vertices'],'顶点')
    if a.arrays:
        plain=custom_mesh(avatar)
        plain.save(a.arrays)
        restored=Avatar.open(a.arrays)
        data=arrays(restored)
        validate(**data)
        assert restored.rig.signature()==avatar.rig.signature()
        assert np.max(np.abs(data['weights'].sum(1)-1))<1e-6
        print('顶点色示例已保存',a.arrays)

if __name__=='__main__':main()

