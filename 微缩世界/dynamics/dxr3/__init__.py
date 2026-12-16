"""Single-frame DXR preview of a trusted, editable Blender 3D project."""
from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path
import subprocess
import tempfile
import time

from ..cache import atomic,canonical
HERE=Path(__file__).resolve().parent
ENGINE=HERE.parents[1]
DXR=ENGINE.parent/'DXR'
BIN=DXR/'bin'

def _file_hash(path):
    with open(path,'rb') as fh:
        return hashlib.file_digest(fh,'sha256').hexdigest()

def _run(cmd,work):
    environment=dict(os.environ,PYTHONNOUSERSITE='1',PYTHONDONTWRITEBYTECODE='1')
    for key in ('PYTHONHOME','PYTHONPATH'):
        environment.pop(key,None)
    result=subprocess.run(list(map(str,cmd)),cwd=work,env=environment,
                      stdout=subprocess.PIPE,stderr=subprocess.STDOUT,
                      creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
    text=result.stdout.decode('utf-8','replace')
    if result.returncode:
        raise RuntimeError(Path(cmd[0]).name+' 回报错误 '+str(result.returncode)+'\n'+text[-2500:])
    return text

def _cached(blob,receipt):
    """The blend and extraction code are in the key. Also validate external assets."""
    try:
        meta=json.loads(receipt.read_bytes())
        if meta['size']!=blob.stat().st_size or _file_hash(blob)!=meta['sha256']:
            return None
        for filename,size,mtime in meta['dependencies']:
            p=Path(filename)
            if size<0:
                if p.exists():return None
                continue
            st=p.stat()
            if st.st_size!=size or st.st_mtime_ns!=mtime:return None
        return meta
    except (OSError,TypeError,ValueError,KeyError):
        return None

def _geometry(source,frame,width,work,cache,refresh):
    import launch
    exe=launch.executable()
    target=work/'scene.bin'
    receipt=work/'extract.json'
    if cache is not None:
        root=Path(cache).expanduser().resolve()
        root.mkdir(parents=True,exist_ok=True)
        h=hashlib.blake2b(canonical([str(source),frame,width,str(exe),exe.stat().st_mtime_ns]),digest_size=18)
        for p in [source,*sorted(HERE.glob('*.py')),DXR/'adaptive'/'calibration.py']:
            h.update(bytes.fromhex(_file_hash(p)))
        name='still-'+h.hexdigest()
        target=root/(name+'.bin');receipt=root/(name+'.json')
        if not refresh:
            meta=_cached(target,receipt)
            if meta is not None:return target,meta,True
    # The loader script disables file auto-execution and opens only the requested file.
    cfg={'source':str(source),'frame':frame,'width':width,'stage':str(target),'report':str(receipt)}
    request=work/'frame.json'
    request.write_bytes(canonical(cfg))
    _run([exe,'--background','--factory-startup','--disable-autoexec','-noaudio','-t','6',
          '--python-exit-code','14','--python',HERE/'extract.py','--',request],work)
    data=json.loads(receipt.read_bytes())
    if target.stat().st_size!=data['size']:raise RuntimeError('DXR 场景未完整写入')
    return target,data,False

def render(source,*,frame=1,width=1280,samples=32,adaptive=False,out,cache=None,
           refresh=False,dof=True):
    """Extract the requested evaluated frame and trace the fixed studio3 still pass.

    The cache is opt-in. Only the scene binary is cached, never rendered pixels.
    """
    from PIL import Image
    import io
    start=time.perf_counter()
    source=Path(source).expanduser().resolve(strict=True)
    out=Path(out).expanduser().resolve()
    if source.suffix.lower()!='.blend' or not source.is_file():
        raise ValueError('源文件应是本机受信任的 .blend 工程')
    if out.suffix.lower()!='.png' or out==source:
        raise ValueError('请指定不同于源文件的 PNG 路径')
    if not 16<=width<=8192 or not 1<=samples<=8192:
        raise ValueError('宽度范围 16–8192，采样上限范围 1–8192')
    use_model=bool(adaptive and samples>=12)
    shader=BIN/('studio3-still-adaptive.dxil' if use_model else 'studio3-still.dxil')
    for p in (BIN/'render.exe',shader,DXR/'adaptive'/'calibration.py'):
        if not p.is_file():raise FileNotFoundError('缺少 DXR 组件 '+str(p))
    out.parent.mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='.dxr3-',dir=out.parent) as folder:
        work=Path(folder)
        stage,data,cached=_geometry(source,frame,width,work,cache,refresh)
        ready=time.perf_counter()
        W,H=data['raster']
        aperture=int(data['aperture_um']) if dof else 0
        if not 1<=W<=8192 or not 1<=H<=8192:raise ValueError('实际光追画幅超出 8192，请降低宽度')
        status=_run([BIN/'render.exe',stage,shader,work,'studio',W,H,samples,
                     0,1,30,6,2,'.24',1,4,aperture],work)
        traced=time.perf_counter()
        with Image.open(work/'frame-00000.ppm') as picture:
            if picture.size!=(W,H):raise ValueError('DXR 输出尺寸不匹配')
            picture=picture.crop(data['crop'])
            buffer=io.BytesIO()
            picture.save(buffer,format='PNG',compress_level=3)
            atomic(out,buffer.getvalue())
        stop=time.perf_counter()
    brief={k:v for k,v in data.items() if k not in ('dependencies','sha256','size')}
    brief.update(output=str(out),shader=shader.name,adaptive=use_model,aperture_um=aperture,
                 cached=cached,samples=samples,
                 prepare_s=round(ready-start,4),trace_s=round(traced-ready,4),
                 write_s=round(stop-traced,4),total_s=round(stop-start,4))
    if adaptive and not use_model:brief['warnings'].append('低于 12 采样时使用固定光线数')
    return brief

def main(argv=None):
    p=argparse.ArgumentParser(prog='python -m dynamics.dxr3',description='微缩世界 3.0 · DXR 单帧预览，限本机可信 Blender 工程')
    p.add_argument('source',type=Path,help='自有的 .blend 文件')
    p.add_argument('--frame',type=int,default=1,help='Blender 帧号，默认 1')
    p.add_argument('--width',type=int,default=1280)
    p.add_argument('--samples',type=int,default=32,help='每像素采样上限')
    p.add_argument('--adaptive',action='store_true',help='至少 12 采样时使用已训练的分块分配器')
    p.add_argument('--no-dof',action='store_false',dest='dof',help='忽略镜头景深')
    p.add_argument('--out',type=Path,required=True)
    p.add_argument('--cache',type=Path,help='保留当前帧的几何与材质，方便对照采样数')
    p.add_argument('--refresh',action='store_true',help='忽略已有缓存')
    p.add_argument('--json',action='store_true',help='打印结构化统计')
    opts=vars(p.parse_args(argv));as_json=opts.pop('json')
    try:result=render(**opts)
    except (OSError,RuntimeError,ValueError) as exc:p.error(str(exc))
    if as_json:
        print(json.dumps(result,ensure_ascii=False))
    else:
        print('DXR 3.0',result['frame'],str(result['width'])+'×'+str(result['height']),
              '自适应上限' if result['adaptive'] else '固定',result['samples'],'spp',
              '三角形',result['triangles'],'色表',result['palette'])
        print('读取缓存' if result['cached'] else '提取场景',result['prepare_s'],'秒，光追进程',result['trace_s'],'秒，合计',result['total_s'],'秒')
        for message in result['warnings']:print('说明',message)
        print(result['output'])
    return result

