"""Compile a self-contained humanoid .glb directly into an editable Studio 3 actor."""
from pathlib import Path
import argparse
import numpy as np
from PIL import Image
from .document import Document
from .skeleton import Skeleton
from .mesh import compile_mesh


def convert(source,destination,*,scale=1.,mapping=None):
    """Build an Avatar with no Blender runtime and no external resource lookup."""
    source,destination=Path(source),Path(destination)
    if destination.suffix.lower()!='.bin':raise ValueError('输出文件应以 .bin 结尾')
    if not np.isfinite(scale) or scale<=0:raise ValueError('--scale 须为正数')
    if destination.exists() and source.samefile(destination):raise ValueError('输入与输出不能是同一文件')
    try:
        with np.errstate(over='raise',invalid='raise',divide='raise'):
            doc=Document(source)
            rig=Skeleton(doc,scale,mapping or {})
            return compile_mesh(doc,rig,source,destination)
    except KeyError as exc:
        raise ValueError(f'缺少 GLB 数据项 {exc}') from exc
    except (IndexError,AttributeError,TypeError,OverflowError,FloatingPointError,RecursionError,
            np.linalg.LinAlgError,Image.DecompressionBombError,SyntaxError) as exc:
        raise ValueError('GLB 结构、贴图或绑定矩阵无效') from exc


def main(argv):
    fallback='复杂骨架、FBX 或外部贴图请用原 Blender 路线 python shoot.py bind 模型.glb --viewer --out 角色工程'
    parser=argparse.ArgumentParser(prog='shoot.py studio avatar',
        description='将一个有蒙皮的人形 GLB 直接转成 3.0 角色包，无需 Blender。',
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog='标准单人 glTF 2.0。识别常见 Mixamo / UE / 人形节点名，支持 --joint 手动映射。\n'
               '最低要求为 pelvis、head 以及左右两侧的 upperarm、lowerarm、hand、thigh、calf、foot。\n'
               '左右部位使用 _l / _r 后缀。文件需内嵌蒙皮三角网格及可选的 PNG、JPEG 或 WebP。\n'
               '保留绑定姿态、基础色、顶点色和可识别的命名表情，源动作请在编辑器中另选。\n'
               '限 256 MiB、75 万顶点、32 个材质，每顶点最多保留四个权重。不读取 URI 或压缩网格。\n'
               '导入角色包可用 python shoot.py studio build --avatar 角色.bin --out 编辑器.html\n'+fallback)
    parser.add_argument('model',type=Path,help='包含骨架、蒙皮及内嵌贴图的 .glb')
    parser.add_argument('--out',type=Path,required=True,help='输出角色包 .bin')
    parser.add_argument('--scale',type=float,default=1.,help='每单位米数，默认 1。厘米模型填 0.01')
    parser.add_argument('--joint',action='append',default=[],metavar='语义名=节点名',help='手动指定骨骼，可多次传入，例如 --joint pelvis=Waist')
    args=parser.parse_args(argv)
    mapping={}
    for pair in args.joint:
        key,sep,name=pair.partition('=')
        if not sep or not key or not name or key in mapping:parser.error('--joint 须为不重复的 语义名=节点名')
        mapping[key]=name
    try:
        model=convert(args.model,args.out,scale=args.scale,mapping=mapping)
    except (ValueError,OSError) as exc:
        parser.error(f'角色接入失败，{exc}。{fallback}')
    spec=model.meta
    print('角色包',args.out.resolve())
    print(f"{len(model.rig.names)} 骨骼，{spec['vertices']} 顶点，{spec['triangles']} 三角面，"
          f"{len(spec['materials'])} 材质，{len(spec['animated'])} 个表情和形变通道")
    for note in spec['notes']:print('提示',note)
