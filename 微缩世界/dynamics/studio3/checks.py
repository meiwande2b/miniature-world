"""Small, local end-to-end check for the editor, clock, materials and GPU packet."""
import argparse,subprocess,tempfile,json,os
from pathlib import Path
import numpy as np
from ..tempo import Clock
from . import HERE,ENGINE,bundle

def run(argv):
    ap=argparse.ArgumentParser(prog='shoot.py studio test',description='离线运行 3.0 编辑器和物理回归')
    ap.add_argument('--editor',type=Path,help='检查已生成的可信 3.0 离线网页')
    ap.add_argument('--cache',type=Path)
    ap.add_argument('--dxr',action='store_true',help='额外实测独立 DXR 光追程序')
    p=ap.parse_args(argv)
    cache=(p.cache or ENGINE.parents[1]/'work'/'微缩世界缓存'/'3').resolve()
    cache.mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory(dir=cache,prefix='check-')as td:
        folder=Path(td)
        page=p.editor.resolve(strict=True) if p.editor else bundle(folder/'check.html',cache)
        def invoke(cmd):
            result=subprocess.run(list(map(str,cmd)),cwd=folder,stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,encoding='utf8',errors='replace',
                creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
            print(result.stdout[-1800:],flush=True)
            if result.returncode:raise RuntimeError('检查失败 '+Path(cmd[0]).name)
        invoke(['node',HERE/'checks.cjs',page,folder])
        v=json.loads((folder/'checks.json').read_bytes())
        c=Clock(183,30,v['tempo'])
        if c.frames!=len(v['samples']) or np.max(np.abs(c.samples-v['samples']))>.000001:
            raise ValueError('网页和本机的慢放采样时刻不同')
        print('PASS 时轴',c.frames,'帧。地形',v['soil'],flush=True)
        if p.dxr:
            from .ray_export import EXE,valid,valid_exr
            from PIL import Image
            dest=folder/'probe.png'
            invoke([EXE,folder/'frame.mwrt',dest])
            if not valid(dest,512):raise ValueError('原生光追图像不完整')
            with Image.open(dest)as im:
                if np.std(np.asarray(im)[:,:,:3])<8:raise ValueError('光追图像异常')
            print('PASS 原生光追')
            cinema=folder/'cinema.png'
            invoke([EXE,folder/'frame.mwrt',cinema,'--cinema','--uniform','--exr'])
            if not valid(cinema,512) or not valid_exr(cinema.with_suffix('.exr'),512,75):
                raise ValueError('电影级光追静帧或 RGBZ 母版异常')
            with Image.open(cinema) as im,Image.open(dest) as ref:
                a=np.asarray(im,dtype=float)[:,:,:3]
                if np.std(a)<8 or np.abs(a-np.asarray(ref)[:,:,:3]).mean()<.05:raise ValueError('电影档图像异常')
            print('PASS 电影级光追及线性 RGBZ')
    print('微缩世界 3.0 检查通过')

