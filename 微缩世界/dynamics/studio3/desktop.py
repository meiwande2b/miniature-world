"""Optional local desktop bridge. The exported HTML remains usable on its own."""
from __future__ import annotations
import argparse,json,os,subprocess,sys,tempfile,hashlib
from pathlib import Path
from . import HERE,ENGINE,bundle,title,command,major,read_variants
from ..cache import atomic,canonical,digest
from ..library import avatar_library

def asset(cache,source):
    source=Path(source).resolve(strict=True)
    if source.suffix.lower()=='.glb':
        from ..glb3 import convert
        if source.stat().st_size>256*1024**2:raise ValueError('GLB 超过 256 MiB')
        with source.open('rb') as f:sig=hashlib.file_digest(f,'sha256').hexdigest()
        output=Path(cache)/'avatars'/('glb-'+sig+'.bin')
        # Parsing the source is cheap and the importer can change between releases.
        output.parent.mkdir(parents=True,exist_ok=True)
        convert(source,output)
        source=output
    if source.suffix.lower()!='.bin':raise ValueError('请选择有内嵌材质的 GLB 或已转换的角色包 BIN')
    return source

def register(filename,cache,dest):
    from ..avatar import Avatar
    source=asset(cache,filename)
    value=Avatar.open(source)
    key=digest(value.mesh)
    saved=cache/'actors'/('model-'+key[:12]+'.bin')
    record=avatar_library(cache,source)
    item=record['actors'][0]
    item['external']=True;item['source_hash']=key
    atomic(saved,source.read_bytes())
    atomic(dest,canonical(item))
    return item['id']

def launch(argv):
    ap=argparse.ArgumentParser(prog='shoot.py '+command()+' desktop',description='在独立的本机浏览器窗口中编辑、导入人形和出片')
    ap.add_argument('--out',type=Path,help='本机导出的保存目录')
    ap.add_argument('--project',type=Path,help='打开指定工作室工程')
    ap.add_argument('--cache',type=Path)
    ap.add_argument('--avatar',type=Path,action='append',default=[])
    ap.add_argument('--check',action='store_true',help=argparse.SUPPRESS)
    ap.add_argument('--demo',action='store_true',help=argparse.SUPPRESS)
    ap.add_argument('--fixture',type=Path,help=argparse.SUPPRESS)
    if major()==4:ap.add_argument('--motion-check',action='store_true',help=argparse.SUPPRESS)
    if major()==4:ap.add_argument('--casting-check',action='store_true',help=argparse.SUPPRESS)
    if major()==4:ap.add_argument('--variants',type=Path,help='附带可切换的场景组 JSON')
    a=ap.parse_args(argv)
    motion=bool(getattr(a,'motion_check',False))
    casting=bool(getattr(a,'casting_check',False))
    if motion or casting:a.check=True
    root=ENGINE.parents[1]
    cache=(a.cache or root/'work'/'微缩世界缓存'/'3').resolve()
    lib=cache/'actors'
    folder=(a.out or root/'outputs'/title()/'本机导出').resolve()
    folder.mkdir(exist_ok=True,parents=True);lib.mkdir(exist_ok=True,parents=True)
    project=json.loads(a.project.read_text('utf-8-sig')) if a.project else None
    variants=read_variants(getattr(a,'variants',None))
    with tempfile.TemporaryDirectory(prefix='session-',dir=cache) as temp:
        work=Path(temp)
        requested={register(p,cache,work/'data.json') for p in a.avatar}
        docs=[project or {}]+[v['doc'] for v in variants]
        ids={x.get('model') for doc in docs for x in doc.get('units',[]) if x.get('kind')=='human'}
        backed={p.stem:p for p in lib.glob('model-*.bin')}
        avatars=[backed[k]for k in sorted(set(backed)&(ids|requested))]
        html=bundle(work/'studio.html',cache,project,avatars,variants=variants)
        cfg=work/'session.json'
        atomic(cfg,canonical(dict(python=sys.executable,major=major(),command=command(),html=html,out=folder,work=work,cache=cache,assets=lib,
            check=a.check,motion=motion,casting=casting,demo=bool(a.check and a.demo),fixture=a.fixture.resolve(strict=True) if a.check and a.fixture else None)))
        print(title()+' · 本机工作室',flush=True)
        print('保存至',folder,flush=True)
        with subprocess.Popen(['node',HERE/'desktop.cjs',cfg],cwd=work,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,
                   encoding='utf8',errors='replace',creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0)) as app:
            for line in app.stdout:print(line.rstrip(),flush=True)
        if app.returncode:raise RuntimeError('本机工作室没有正常结束')

if __name__=='__main__':
    # Fixed arguments from the desktop process, never Python source from a project.
    try:register(Path(sys.argv[1]),Path(sys.argv[2]),Path(sys.argv[3]))
    except Exception as e:print('导入失败。'+str(e),file=sys.stderr);sys.exit(1)

