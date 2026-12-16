"""4.x motion tools over the shared studio runtime. No global process/environment switches."""
from __future__ import annotations

from contextvars import ContextVar
import argparse
import json
from pathlib import Path
from .. import studio3
from ..cache import atomic, canonical, ENGINE

HERE = Path(__file__).resolve().parent
from .. import __version__ as VERSION


hero=ContextVar('studio4_closeup',default=False)


def extend(assets, cache, project=None, *, full=True):
    from .binding import sample
    assets['actors'].append(sample(cache))
    assets['v'] = VERSION
    assets['major'] = 4
    assets['closeup']=[]
    # Both cards must be usable even when the editor was opened on another project.
    from .costume import add,CAST,PRACTICE,FITTED
    cast={u.get('model') for u in (project or {}).get('units',[]) if u.get('kind')=='human'}
    high=hero.get() or bool(project and project.get('closeup') and cast.intersection(CAST))
    # A batch export only ever reads the cast named by the project.
    # Leave other shots on their original cache path.
    available=cast.intersection(CAST)
    if full or not project:
        if not cast.intersection(FITTED):
            available.update(base for k,base in PRACTICE.items() if k not in cast)
    if available:add(assets,cache,available,2 if high else 1)
    if hero.get() or project and project.get('closeup') is True:
        from .quality import upgrade
        ids=None
        if project and not hero.get():
            ids={u.get('model') for u in project.get('units',[]) if u.get('kind')=='human'}
        assets['closeup']=upgrade(assets,cache,ids)


def application(page, cache):
    scripts = ['rig', 'continuity', 'compliance', 'casting', 'shell', 'fabric', 'inspect', 'surface', 'footwork', 'flow', 'duet', 'arrange', 'score', 'coverage', 'choreography', 'spacing', 'stride', 'track_set', 'meshcheck', 'perform', 'props', 'pavilion', 'workshop', 'acoustics', 'studio', 'path', 'charts', 'score_panel', 'panel', 'creator']
    src = ['const SALUTE4='+studio3.inline(json.loads((HERE/'salute_probe.json').read_text('utf8')))+';']
    src.append('const BODY4='+studio3.inline(json.loads((HERE/'examples'/'turn.body.json').read_text('utf8')))+';')
    src.append('const PATH4='+studio3.inline(json.loads((HERE/'examples'/'turn.keys.json').read_text('utf8')))+';')
    src.append('const CAST4='+studio3.inline(json.loads((HERE/'motions'/'cast.json').read_text('utf8')))+';')
    src.append('const BANK4='+studio3.inline(json.loads((HERE/'motions'/'stage60.json').read_text('utf8')))+';')
    for key in scripts:
        src.append(studio3.read(HERE/(key+'.js')))
    page = page.replace('微缩世界 3.0','微缩世界 4.0').replace('<span>3.0</span>','<span>4.0</span>')
    page = page.replace('的 3.0 编辑器','的 4.0 编辑器')
    page = page.replace('<input type="file" id="modelReader"', '<button id="create4" data-icon="user" title="创建带骨骼的新角色"><span>角色建模</span></button>\n   <input type="file" id="modelReader"')
    page = page.replace('<h3>常用快捷键</h3>',
        '<h3>4.0 人物与动作</h3><p>选“新建 → 双人过招”，再点“中文编排”。可写“8秒，乙先手，步法为主，编号12”，也可逐段写“甲进逼，乙横移，甲格挡反击，乙后撤”。双方一起重新计算脚步、视线和拟音。点“动作分解”可以看左右脚踝速度与支撑时间。</p><p>从“新建”选“错步”，再选中一位角色，打开“表演”。可以同时调整双方节奏，单独调手和视线。动作检查里的数字可点击定位，网格检查覆盖角色间、前臂及手与自身头颈的相交。</p>'
        '<p>在“转身出发”里点“编辑衔接姿势”。本机工作室可直接生成，离线页支持保存姿势参数并导入已生成的轨迹。路径坐标以米计，X 向前，Y 向左。</p>'
        '<p>“角色建模”可调整身高、肩宽、四肢、头脸和发型。编辑时间线为 30 帧每秒，WebGL 与本机电影光追可按 24、30、48、60 帧输出。</p><h3>常用快捷键</h3>')
    page = page.replace('<h3>素材与许可</h3>','<h3>素材与许可</h3><p>编排用 <a href="https://accad.osu.edu/research/motion-lab/mocap-system-and-data" target="_blank" rel="noreferrer">Open Motion Project by ACCAD, The Ohio State University</a> 的标记点数据，按 <a href="https://creativecommons.org/licenses/by/3.0/" target="_blank" rel="noreferrer">CC BY 3.0</a> 使用。已校准、剪选、镜像、变速和重新编排。</p><p>过招拟音取自 artisticdude 与 qubodup 整理的 CC0 录音，见 <a href="https://opengameart.org/content/swishes-sound-pack" target="_blank" rel="noreferrer">Swishes</a>、<a href="https://opengameart.org/content/punch" target="_blank" rel="noreferrer">Punch</a> 和 <a href="https://opengameart.org/content/37-hitspunches" target="_blank" rel="noreferrer">37 hits/punches</a>。</p>')
    page = page.replace('</style>',studio3.read(HERE/'panel.css')+'\n</style>',1)
    return page, '\n'.join(src)+'\n'


def bundle(dest, cache, project=None, avatars=()):
    token = studio3.generation.set(4)
    try:
        return studio3.bundle(dest, cache, project, avatars)
    finally:
        studio3.generation.reset(token)


def audit(argv):
    from tempfile import TemporaryDirectory
    from ..studio3.publish import drive, checked
    ap = argparse.ArgumentParser(prog='shoot.py studio4 audit',description='检查已求解的绑定骨长、手脚接触和手腕目标')
    ap.add_argument('file',type=Path)
    ap.add_argument('--out',type=Path,required=True)
    ap.add_argument('--avatar',type=Path,action='append',default=[])
    ap.add_argument('--cache',type=Path)
    ap.add_argument('--verbose',action='store_true',help='包含逐帧数据和重心')
    ap.add_argument('--mesh',action='store_true',help='回读逐帧 GPU 网格，检查角色间、手臂与头颈、左右前臂和小腿等区域的三角面相交')
    ap.add_argument('--cloth',action='store_true',help='检查衣物与外露皮肤、覆盖处皮肤及鞋面，分别报告相交区间')
    ap.add_argument('--substeps',type=int,choices=[1,2,4],default=1,help='--mesh 每源帧检查的相位数')
    ap.add_argument('--strict',action='store_true',help='若发现超差，输出报告后以 2 退出')
    ap.set_defaults(width=960,frames=[],samples=1,shutter=0,mute=True)
    a=ap.parse_args(argv)
    if a.file.resolve()==a.out.resolve() or a.out.suffix.lower()!='.json':
        ap.error('请指定与工程不同的 JSON 报告路径')
    data,_ = checked(a)
    cache=a.cache or ENGINE.parents[1]/'work'/'微缩世界缓存'/'3'
    with TemporaryDirectory(prefix='mw4-audit-') as folder:
        job=Path(folder)
        bundle(job/'预演.html',cache,data,a.avatar)
        drive(job,'audit',a,options={'verbose':a.verbose,'mesh':a.mesh,'cloth':a.cloth,'substeps':a.substeps})
        report=json.loads((job/'audit.json').read_bytes())
        atomic(a.out,json.dumps(report,ensure_ascii=False,allow_nan=False,indent=2).encode('utf8'))
    n=sum(len(actor['issues']) for actor in report['actors'])
    print(len(report['actors']),'位角色，',n,'段待查。报告',a.out)
    if a.mesh:
        result=report['mesh']
        print('网格检查',result['samples'],'次，发现交叉',result['affected'],'次')
        n+=len(result['ranges'])
    if a.cloth:
        result=report['cloth']
        print('布料检查',result['samples'],'次，外露皮肤或鞋面相交',result['affected'],'次，衣下相交',result['underlying'],'次，未覆盖角色',result['unsupported'])
        n+=len(result['ranges'])+len(result['unsupported'])
    if a.strict and n:
        raise SystemExit(2)


def inbetween(argv):
    """Launch optional CPU inference in its own environment, never in the editor."""
    import subprocess
    base=ENGINE/'runtime'/'motion4'
    ap=argparse.ArgumentParser(prog='shoot.py studio4 inbetween',description='离线生成两组姿势间的 30 关节人体轨迹')
    ap.add_argument('recipe',type=Path,help='JSON 姿势文件，见 examples/turn.keys.json')
    ap.add_argument('--out',type=Path,required=True)
    ap.add_argument('--model',type=Path,default=base/'soma.f32.onnx')
    ap.add_argument('--python',type=Path,default=base/'env'/'Scripts'/'python.exe')
    ap.add_argument('--threads',type=int,default=3,choices=range(1,9))
    a=ap.parse_args(argv)
    if not a.python.is_file() or not a.model.is_file():
        ap.error('请用 --python 指定已安装 numpy、scipy、onnxruntime 的解释器，用 --model 指定官方 SOMA FP32 ONNX 文件')
    cmd=[str(a.python.resolve()),'-I','-X','utf8',str(HERE/'soma.py'),str(a.recipe.resolve(strict=True)),
         '--model',str(a.model.resolve()),'--out',str(a.out.resolve()),'--threads',str(a.threads)]
    subprocess.run(cmd,check=True,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))


def main(argv):
    token = studio3.generation.set(4)
    mode=hero.set('--hero' in argv)
    argv=[arg for arg in argv if arg!='--hero']
    try:
        if argv and argv[0]=='act':
            from . import act
            return act.main(argv[1:])
        if argv and argv[0]=='reel':
            from . import reel
            return reel.run(argv[1:])
        if argv and argv[0]=='import-motion':
            from . import capture
            return capture.main(argv[1:])
        if argv and argv[0]=='inbetween':
            return inbetween(argv[1:])
        if argv and argv[0]=='bind':
            from . import binding
            return binding.main(argv[1:])
        if argv and argv[0]=='audit':
            return audit(argv[1:])
        if argv and argv[0]=='test':
            from . import checks
            return checks.run(argv[1:])
        return studio3.main(argv)
    finally:
        hero.reset(mode)
        studio3.generation.reset(token)

