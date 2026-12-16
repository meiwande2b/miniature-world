"""Build a new, relocatable shot folder with Blender caches and the matching offline player."""
from pathlib import Path
import argparse,subprocess,shutil,tempfile,json,os
from .cache import HERE,canonical,atomic,digest
from .movie import state,stage_path,stage_info,doc

def movable(job,out,embed=24):
    import launch
    job=Path(job).resolve(strict=True)
    out=Path(out).resolve()
    if out.exists():raise FileExistsError('请选择一个新的输出目录，已有的工程会保留 '+str(out))
    if not 0<=embed<=512:raise ValueError('点缓存嵌入预算为 0 至 512 MiB')
    opt,meta=state(job)
    main=stage_path(job,meta)
    # Files created before the project descriptor existed can still be archived.
    if not (job/'project.json').exists() and (job/'stage.blend').is_file():main=job/'stage.blend'
    if not main.is_file():raise ValueError('没有与当前动作匹配的 Blender 场景，请用 scene 或 bind 重新生成')
    out.parent.mkdir(parents=True,exist_ok=True)
    def check_target(root,where):
        safe=where.resolve()
        if safe.parent!=root.resolve():raise ValueError('package destination changed')
    with tempfile.TemporaryDirectory(dir=out.parent,prefix='.mini-pack-')as tmp:
        base=Path(tmp).resolve()
        check_target(out.parent,base)
        folder=base/'shot'
        folder.mkdir()
        def copy(p,required=False):
            source=job/p
            if source.is_file():
                dest=folder/p
                dest.parent.mkdir(exist_ok=True,parents=True)
                shutil.copy2(source,dest)
                if digest(source.read_bytes())!=digest(dest.read_bytes()):raise IOError('copy failed '+p)
            elif required:raise FileNotFoundError(str(source))
        kind=opt['type']
        if kind=='studio3':
            copy('scene.mw3.json',True)
            copy('camera.json')
            copy('presentation-events.json')
        if kind=='team':
            for item in ('actor-0.npz','actor-1.npz','prop.npz'):copy(item,True)
        elif kind in ('actor','external'):
            for item in ('motion.npz','rig.json'):copy(item,True)
            if kind=='actor':copy('actor.json')
            if opt.get('load'):copy('prop.npz',True)
            if opt.get('avatar'):copy('avatar.bin',True)
            if opt.get('glb'):copy('actor.glb')
            if kind=='external':copy('mapping.json')
        if opt.get('tempo'):
            copy('tempo.json',True);copy('presentation-events.json')
        if opt.get('audio'):
            copy('mix.wav',True);copy('mix.cues.json')
            if opt.get('stems'):
                manifest=job/'mix-stems'/'index.json'
                if manifest.exists():
                    copy('mix-stems/index.json')
                    for k in doc(manifest):
                        if k==Path(k).name and k.endswith('.wav'):copy('mix-stems/'+k,True)
                else:
                    for p in (job/'mix-stems').glob('*.wav'):copy(str(p.relative_to(job)))
        if opt.get('world') or kind=='physics':copy('replay.json',True)
        for name in ('events.json','credits.txt','measurements.json','recipe.json'):copy(name)
        cmd=[str(launch.executable()),'-b','--factory-startup','--disable-autoexec','-noaudio','-t','6',
             '--python-exit-code','21','-P',str(HERE/'portable_blender.py'),'--',str(main),
             str(folder/'stage.blend'),str(round(embed*1024*1024))]
        result=subprocess.run(cmd,cwd=folder,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,
                              creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
        report=result.stdout.decode('utf8',errors='replace')
        if result.returncode or 'Packed ' not in report:raise RuntimeError(report[-2800:])
        print(next(x for x in report.splitlines() if x.startswith('Packed ')),flush=True)
        deps=doc(folder/'stage.blend.deps.json')
        for name in deps['files']:
            path=(folder/name).resolve(strict=True)
            if not path.is_relative_to(folder) or not path.is_file():raise ValueError('nonlocal dependency '+name)
        # Baked Alembic is already referenced locally by the saved stage.
        if opt.get('fx',{}).get('liquids'):
            abc=[x for x in deps['files']if x.lower().endswith('.abc')]
            if len(abc)==1 and len(opt['fx']['liquids'])==1:
                opt['fx']['liquids']={k:abc[0]for k in opt['fx']['liquids']}
        if opt.get('model'):opt['model']=Path(opt['model']).name
        viewer=kind in ('actor','team','physics','studio3') or opt.get('avatar',False)
        if viewer:
            if meta.get('viewer') and (job/'预演.html').is_file():copy('预演.html',True)
            else:
                from .screen import build
                build(folder,opt,title=out.name)
        atomic(folder/'settings.json',canonical(opt))
        new=stage_info(folder,opt)
        atomic(folder/'project.json',canonical(dict(version=3 if kind=='studio3' else 2,stage=True,viewer=bool(viewer),**new)))
        check_target(base,folder);check_target(out.parent,out)
        if out.exists():raise FileExistsError(str(out))
        folder.rename(out)
    print('已保存',out)
    return out

def main(argv):
    ap=argparse.ArgumentParser(prog='shoot.py pack',description='打包可搬动的镜头目录，保留动作、预演、混音和场景所需的缓存')
    ap.add_argument('job',type=Path,help='含 stage.blend 的镜头工程目录')
    ap.add_argument('--out',required=True,type=Path,help='新建目录。复制或移动时请带上整个目录')
    ap.add_argument('--embed-mb',type=int,default=24,help='小型 PC2 变为可编辑形态键的总预算，默认 24 MiB。0 表示只复制文件')
    a=ap.parse_args(argv)
    movable(a.job,a.out,a.embed_mb)

