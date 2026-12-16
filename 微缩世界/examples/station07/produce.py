"""Rebuild or resume the neutral, 15 second Bay 07 integration test. This script logs exports."""
from pathlib import Path
import argparse,hashlib,os,subprocess,sys,shutil
EX=Path(__file__).resolve().parent
ENGINE=EX.parents[1]
sys.path.insert(0,str(ENGINE))
from prepare import prepare,PARTS,FPS
from build import create
from audio import scene as sound
from dynamics.cache import canonical,atomic
from batch import sequence,dependencies
import finish

def frames(job,args):
    tracks=[]
    for k,count in PARTS.items():
        scene=Path('scenes')/(k+'.blend')
        external=dependencies(job/scene)
        if not external:raise ValueError('rebuild this scene with build.py to include the dependency list')
        print('Shot',k,count,'frames','dependencies',len(external),flush=True)
        output=sequence(job,scene,'cache/'+k,work='frames/'+k,width=args.width,samples=args.samples,
                   fps=FPS,count=count,log=k+'-production.log',backend=args.backend,blur=k!='drop')
        tracks.append((output,count))
    tag=hashlib.sha256(canonical(tracks)).hexdigest()[:16]
    dest=job/'join'/tag
    dest.mkdir(exist_ok=True,parents=True)
    n=0
    for directory,count in tracks:
        for j in range(1,count+1):
            source=directory/('f%04d.png'%j)
            n+=1
            target=dest/('f%04d.png'%n)
            if target.exists() and os.path.samefile(target,source):continue
            temp=target.with_suffix('.png.partial')
            if temp.exists():temp.unlink()
            try:os.link(source,temp)
            except OSError:shutil.copy2(source,temp)
            temp.replace(target)
    assert n==sum(PARTS.values())
    atomic(job/'cut.json',canonical(dict(frames=n,fps=FPS,directory=dest,parts=tracks)))
    return dest

def build(job,args):
    prepare(job)
    liquid=args.liquid
    if args.apic:
        from dynamics.liquid3d import bake
        liquid=bake(job/'drop.json',job/'liquid',resolution=args.apic,start=41,scale=2)
    for part in PARTS:
        create(job,part,width=args.width,samples=args.samples,detail=2,blur=part!='drop',
               liquid=liquid if part=='drop'else None)

def main(argv):
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('directory',type=Path);p.add_argument('output',type=Path)
    p.add_argument('--width',type=int,default=1920);p.add_argument('--samples',type=int,default=48)
    p.add_argument('--backend',default='AUTO',choices=('AUTO','OPTIX','CUDA','CPU','HIP','ONEAPI','METAL'))
    p.add_argument('--rebuild',action='store_true',help='Prepare, solve and assemble all inputs again')
    p.add_argument('--stems',action='store_true')
    water=p.add_mutually_exclusive_group()
    water.add_argument('--apic',type=int,metavar='RESOLUTION',help='Run an optional APIC simulation during assembly')
    water.add_argument('--liquid',type=Path,help='Existing liquid3d surface.abc, requires its samples.json')
    p.add_argument('--mode',choices=['全量','续跑','缓存'],default='全量')
    p.add_argument('--logged',action='store_true',help=argparse.SUPPRESS)
    args=p.parse_args(argv)
    job=args.directory.resolve();output=args.output.resolve()
    if args.width%16 or args.width<320 or args.samples<1 or output.suffix.lower()!='.mp4':p.error('invalid output size, samples or file')
    if not args.logged:
        cmd=[sys.executable,str(ENGINE.parent/'渲染计时.py'),'--name','七号试验台','--engine','微缩世界 / Cycles '+args.backend,
           '--quality',f'{args.width}×{args.width*9//16} 上限 {args.samples} 采样 自适应采样、16 位中间帧','--mode',args.mode,
           '--output',str(output),'--',sys.executable,'-u',str(Path(__file__).resolve()),*argv,'--logged']
        return subprocess.call(cmd)
    job.mkdir(parents=True,exist_ok=True)
    if args.rebuild or args.apic or args.liquid or any(not (job/'scenes'/(k+'.blend')).is_file()for k in PARTS):
        build(job,args)
    sound(job,stems=args.stems)
    path=frames(job,args)
    os.chdir(job)
    finish.encode(path,job/'mix.wav',output,width=args.width,fps=FPS,count=sum(PARTS.values()),crf=15,sharp=.184)
    print('Master',output,flush=True)
if __name__=='__main__':sys.exit(main(sys.argv[1:]))

