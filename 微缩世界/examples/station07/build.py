from pathlib import Path
import sys,argparse
EX=Path(__file__).resolve().parent
sys.path.insert(0,str(EX.parents[1]))
from launch import render
from prepare import PARTS,prepare
def create(job,part,frames=(),width=1120,samples=10,detail=1,volume=True,blur=False,liquid=None):
    job=Path(job).resolve();dest=job/'scenes';dest.mkdir(exist_ok=True)
    output=job/'previews'/part
    options=dict(part=part,detail=detail,volume=volume,liquid=str(Path(liquid).resolve(strict=True))if liquid else None)
    render(job,script=str(EX/'scene.py'),options=options,save=str(dest/(part+'.blend')),log=part+'-build.log',
           frames=list(frames),prefix='p',output=str(output),references=True,width=width,samples=samples,blur=blur,backend='AUTO')
if __name__=='__main__':
    p=argparse.ArgumentParser()
    p.add_argument('directory',type=Path)
    p.add_argument('part',choices=[*PARTS,'all'])
    p.add_argument('--frames',type=int,nargs='+',default=[])
    p.add_argument('--width',type=int,default=1120);p.add_argument('--samples',type=int,default=10)
    p.add_argument('--detail',type=int,default=1);p.add_argument('--prepare',action='store_true');p.add_argument('--blur',action='store_true')
    p.add_argument('--no-volume',action='store_true')
    p.add_argument('--liquid',type=Path,help='Optional cached three-dimensional liquid archive')
    a=p.parse_args()
    if a.prepare:prepare(a.directory)
    for part in (list(PARTS)if a.part=='all'else [a.part]):
        create(a.directory,part,a.frames,a.width,a.samples,a.detail,not a.no_volume,a.blur,a.liquid)

