"""Custom, skinned actors. Renderer and motion library both use the same metre-space rest rig."""
from __future__ import annotations

import argparse
import json
from pathlib import Path
import numpy as np
from .. import webpack
from ..avatar import Avatar
from ..cache import Cache, HERE, atomic, canonical, sources
from ..human import generate, Rig

# Deliberately distinct proportions. Hand and ankle targets have to be solved again.
JIANING = dict(style='casual', height=1.719, shoulders=.985, head=1.05, arm_ratio=.916,
               shape='oval', jawline=.44, cheekbones=.12, hair='ponytail01')
ROUGH = dict(fabric=.73, shoes=.48, eyes=.2, hair=.41, brow=.62, lashes=.55, teeth=.42, skin=.56)


def unpack(data):
    n = int.from_bytes(data[:4], 'little')
    info = json.loads(data[4:4+n])
    bundle = webpack.Bundle()
    bundle.data = bytearray(data[4+n:])
    return info, bundle


def validate(rig, xyz, triangles, joints, weights):
    """Validate in the same space as the solver, before any lossy packing."""
    n = len(xyz)
    if not 3 <= n <= 2_000_000 or xyz.shape != (n, 3) or not np.isfinite(xyz).all():
        raise ValueError('静止姿势的顶点无效')
    if triangles.ndim != 2 or triangles.shape[1] != 3 or triangles.size < 3 or triangles.dtype.kind not in 'iu' or triangles.min() < 0 or triangles.max() >= n:
        raise ValueError('三角面索引越界')
    if not 1 <= len(rig.names) <= 128 or len(rig.index) != len(rig.names) or not .2 <= rig.height <= 8.:
        raise ValueError('人形高度或骨架无效，请使用米')
    required = {'Root', 'pelvis', 'spine_01', 'spine_02', 'spine_03', 'neck_01', 'head'}
    for side in ('l', 'r'):
        required.update(x+'_'+side for x in ('clavicle', 'upperarm', 'lowerarm', 'hand', 'thigh', 'calf', 'foot', 'ball'))
        foot = np.asarray(rig.soles.get(side))
        if foot.ndim != 2 or foot.shape[1] != 3 or len(foot) < 1 or not np.isfinite(foot).all():
            raise ValueError('需要脚底支撑采样 '+side)
    if not required.issubset(rig.index):
        raise ValueError('骨骼不完整 '+str(sorted(required.difference(rig.index))))
    for name in rig.names:
        chain = set()
        k = name
        while k is not None:
            if k in chain or k not in rig.index or k not in rig.parents:
                raise ValueError('骨骼父子关系无效 '+name)
            chain.add(k)
            k = rig.parents[k]
        for p in (rig.head[name], rig.tail[name]):
            if np.shape(p) != (3,) or not np.isfinite(p).all():
                raise ValueError('静止姿势无效 '+name)
    if joints.shape != weights.shape or joints.ndim != 2 or joints.shape[0] != n or not 1 <= joints.shape[1] <= 4:
        raise ValueError('每个顶点需要 1 至 4 个影响关节及其权重')
    if joints.dtype.kind not in 'ui' or joints.min() < 0 or joints.max() >= len(rig.names):
        raise ValueError('蒙皮引用了不存在的关节')
    if not np.isfinite(weights).all() or weights.min() < 0 or np.max(abs(weights.sum(axis=1)-1)) > .006:
        raise ValueError('每个顶点的蒙皮权重须非负、有限且和为 1')


def arrays(avatar):
    """A zero-copy inspection API for rest geometry, hierarchy, skin and triangle indices."""
    m, data = avatar.meta, avatar.mesh
    offset = int.from_bytes(data[:4], 'little') + 4
    def get(k, code, width):
        start, count = m[k]
        return np.frombuffer(data, code, count, offset+start).reshape(-1, width)
    return dict(rig=avatar.rig, xyz=get('p','<f4',3), triangles=get('index','<u4',3),
                joints=get('joints','u1',4), weights=get('weights','u1',4).astype(float)/255.)


def from_human(model, name='嘉宁', *, detail=1, resolution=1024):
    model.check()
    if detail not in (0,1,2):
        raise ValueError('模型精度只支持 0、1、2')
    if detail==2:
        from .atelier import refined
        model=refined(model)
    m, b = unpack(webpack.mesh(model, detail=min(1,detail), resolution=resolution))
    m.update(external=True, source=str(name)+'.bin', signature=model.rig.signature(),
             linear=False, human4=True, detail4=detail, paint=b.add(np.full((m['vertices'],3),255,'u1'), 'u1'))
    for mat in m['materials']:
        mat.update(surface=[ROUGH.get(mat['name'], .56), 0.])
    avatar = Avatar(model.rig, bytes(b.pack(m)), m)
    validate(**arrays(avatar))
    return avatar


def from_arrays(rig, xyz, triangles, joints, weights, *, color=(.43,.57,.63), name='绑定示例'):
    """Bind an indexed mesh in code. Joints are indices in rig.names, RGB values are sRGB floats."""
    from ..avatar import images
    if isinstance(rig,dict):
        rig = Rig.from_dict(rig)
    x, idx, j, w = map(np.asarray,(xyz,triangles,joints,weights))
    validate(rig, x, idx, j, w)
    x = x.astype(float)
    colors = np.broadcast_to(np.asarray(color,dtype=float),(len(x),3))
    if not np.isfinite(colors).all() or colors.min()<0 or colors.max()>1:
        raise ValueError('顶点颜色在 0–1 之间')
    # Largest remainder quantisation preserves a sum of exactly 255 at every vertex.
    w = w / w.sum(axis=1,keepdims=True)*255
    floor = np.floor(w).astype('i4')
    order = np.argsort(floor-w, axis=1)
    floor += np.argsort(order,axis=1) < (255-floor.sum(axis=1,keepdims=True))
    order = np.argsort(-floor,axis=1)
    j = np.take_along_axis(j,order,axis=1)
    floor = np.take_along_axis(floor,order,axis=1)
    j = np.pad(j,((0,0),(0,4-j.shape[1])))
    w = np.pad(floor,((0,0),(0,4-floor.shape[1])))
    a, d, e = x[idx.T]
    face = np.cross(d-a, e-a)
    n = np.zeros_like(x)
    for i in range(3):
        np.add.at(n, idx[:,i], face)
    norm = np.linalg.norm(n,axis=1,keepdims=True)
    if np.any(norm < 1.e-12):
        raise ValueError('存在未使用或法线退化的顶点')
    b = webpack.Bundle()
    mats = images(b, {}, [dict(name='fabric',factor=[1,1,1,1],surface=[.65,0.],alpha=False)],32)
    # One zero displacement keeps the sparse texture valid for a rigid face.
    m = dict(version=2, external=True, signature=rig.signature(), rig=rig.as_dict(),
             linear=False, materials=mats, resolution=32, morphs=list(webpack.CONTROLS), animated=[],
             vertices=len(x),triangles=len(idx),source=str(name)+'.bin',
             p=b.add(x,'<f4'),n=b.add(np.rint(32767*n/norm),'<i2'),uv=b.add(np.full((len(x),2),.5),'<f4'),
             weights=b.add(w,'u1'),joints=b.add(j,'u1'),mat=b.add(np.zeros(len(x)),'u1'),
             address=b.add(np.zeros(len(x)),'<u4'),index=b.add(idx,'<u4'),
             delta=b.add(np.zeros(4),'<f2'),deltaN=b.add(np.zeros(4),'<f2'),
             paint=b.add(np.rint(colors*255),'u1'))
    return Avatar(rig, bytes(b.pack(m)), m)


def sample(cache):
    from ..library import avatar_library
    db = Cache(cache)
    stamp = sources(JIANING,[Path(__file__), *(HERE/(n+'.py') for n in ('human','fitting','avatar','detail','webpack','clearance'))])
    dest = db.folder/'studio4'/(stamp+'.bin')
    if db.read('studio4',stamp,'bin') is None:
        from ..avatar import MAGIC
        from ..cache import digest
        actor = from_human(generate(JIANING))
        db.write('studio4',stamp,'bin',MAGIC+bytes.fromhex(digest(actor.mesh))+actor.mesh)
    record = avatar_library(cache, dest)['actors'][0]
    record.update(id='atelier',title='嘉宁 · 短臂',external=False)
    return record


def main(argv):
    ap=argparse.ArgumentParser(prog='shoot.py studio4 bind',description='把代码生成的带衣人形绑定为可复用角色包')
    ap.add_argument('--out',type=Path,required=True)
    ap.add_argument('--body',type=Path,help='可选人体参数 JSON')
    ap.add_argument('--name',default='嘉宁')
    ap.add_argument('--detail',type=int,choices=(0,1,2),default=1,help='0 原网格，1 标准，2 特写')
    ap.add_argument('--rig',type=Path,help='另存休息姿势、父子关系和权重为 NPZ')
    opt = ap.parse_args(argv)
    if opt.out.suffix.lower()!='.bin':
        ap.error('角色包使用 .bin 扩展名')
    if opt.rig and opt.rig.suffix.lower()!='.npz':
        ap.error('静止姿势包使用 .npz 扩展名')
    spec = json.loads(opt.body.read_text('utf-8-sig')) if opt.body else JIANING
    model = from_human(generate(spec), opt.name,detail=opt.detail,resolution=1536 if opt.detail==2 else 1024)
    model.save(opt.out)
    check = Avatar.open(opt.out)
    data = arrays(check)
    validate(**data)
    if opt.rig:
        import io
        data['rig']=np.frombuffer(canonical(check.rig.as_dict()),'u1')
        buf=io.BytesIO()
        np.savez_compressed(buf, **data)
        atomic(opt.rig,buf.getvalue())
    print(opt.name, len(check.rig.names),'骨骼',check.meta['vertices'],'顶点',check.meta['triangles'],'三角面', opt.out)

