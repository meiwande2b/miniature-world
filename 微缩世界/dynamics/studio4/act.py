"""Small, offline action authoring API. The editor and CLI share Score4."""
import argparse,json,subprocess
from pathlib import Path
from ..cache import atomic,canonical
HERE=Path(__file__).resolve().parent

def _call(payload):
    proc=subprocess.run(['node',HERE/'direct_score.cjs'],input=canonical(payload),
        stdout=subprocess.PIPE,stderr=subprocess.PIPE,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
    if proc.returncode:
        diag=proc.stderr.decode('utf8','replace')
        raise ValueError(next((q[7:] for q in diag.splitlines() if q.startswith('Error: ')),diag[:500]))
    return json.loads(proc.stdout)
def direct(request, *, base=None, title=None, keep_camera=False, film=None):
    """Compile supported Chinese beats or an action dict to a v4 project or a reel."""
    if keep_camera and film is not None:
        raise ValueError('自动分镜不能和保留原机位一起使用')
    return _call(dict(request=request,title=title,base=base,keepCamera=keep_camera,film=film))

def catalog():
    """Return the same word list, roles and timing limits as the offline editor."""
    return _call(dict(op='list'))

def plan(request, *, base=None):
    """Return an inexpensive beat sheet. Does not simulate the actors."""
    return _call(dict(op='plan',request=request,base=base))

def report(doc, *, cache=None, avatars=()):
    """Sample both bodies, support changes and contact QA on the CPU."""
    from ..avatar import Avatar
    from ..cache import ENGINE,digest
    from ..library import ACTORS
    from ..human import generate
    from .binding import JIANING
    from .costume import CAST,actor
    cache=Path(cache) if cache else ENGINE.parents[1]/'work'/'微缩世界缓存'/'3'
    if not doc.get('linePlan') or not all(
          u.get('performance',{}).get('routine')==doc.get('linePlan')
          for u in doc['units'] if u['kind']=='human'):
        raise ValueError('两位角色的编排不一致，请重新应用编排')
    rigs={}
    for f in avatars:
        if Path(f).suffix.lower()=='.glb':
            from ..studio3.desktop import asset
            f=asset(cache,Path(f))
        av=Avatar.open(Path(f))
        rigs['model-'+digest(av.mesh)[:12]]=av.rig.as_dict()
    for u in doc['units']:
        if u['kind']!='human':continue
        key=u['model']
        if key in rigs:continue
        if key in CAST:
            av=Avatar.open(actor(key,cache,2 if doc.get('closeup') else 1))
            rigs[key]=av.rig.as_dict()
        elif key in ACTORS or key=='atelier':
            rigs[key]=generate(JIANING if key=='atelier' else ACTORS[key][1]).rig.as_dict()
        else:
            raise ValueError('检查需要角色 '+str(key)+' 的绑定文件，请用 --avatar 指定')
    return _call(dict(op='report',base=doc,rigs=rigs))

def main(argv):
    p=argparse.ArgumentParser(prog='shoot.py studio4 act',description='离线编排双人表演，支持一行分段指令和 JSON 两种输入')
    p.add_argument('text',nargs='?',help='例如 8秒，乙先手，步法为主，编号12，也可逐段写 甲进逼，乙高踢，甲回身，乙连打，甲格挡反击，甲侧踢，乙退过线')
    p.add_argument('--script',type=Path,help='读取动作 JSON')
    p.add_argument('--style',help='自动编排，选步法、交锋或短打')
    p.add_argument('--seconds',type=float,help='自动编排时长，3 到 18 秒，默认 8 秒')
    p.add_argument('--lead',help='自动编排先手，甲或乙')
    p.add_argument('--seed',type=int,help='自动编排编号，可重复生成同一方案')
    p.add_argument('--base',type=Path,help='沿用一个双人 4.0 工程的人物')
    p.add_argument('--keep-camera',action='store_true',help='保留原机位')
    p.add_argument('--name',help='工程标题')
    p.add_argument('--tempo',type=float,help='整体速度倍率')
    p.add_argument('--stride',type=float,help='移动幅度倍率')
    p.add_argument('--gap',type=float,help='起始间距，米')
    p.add_argument('--origin',type=float,help='起始中心 X，米')
    p.add_argument('--depth',type=float,help='起始中心 Y，米')
    p.add_argument('--angle',type=float,help='舞台方向，度')
    p.add_argument('--out',type=Path,help='输出可编辑的 .mw4.json')
    p.add_argument('--list',action='store_true',help='输出 JSON 动词表和参数范围，无需 --out')
    p.add_argument('--plan',action='store_true',help='仅输出 JSON 分段、响应、拟音时点及建议预览帧，无需 --out')
    p.add_argument('--preview',type=Path,help='按关键动作、重心、速度和检查项自动选帧，输出 WebGL 预览目录')
    p.add_argument('--report',type=Path,help='另存 CPU 姿势检查、左右脚支撑区间与建议复看帧')
    p.add_argument('--cache',type=Path)
    p.add_argument('--avatar',type=Path,action='append',default=[],help='检查外部角色时指定绑定文件，可重复')
    p.add_argument('--reel',type=Path,help='另存自动分镜的合片 JSON 及各个镜头')
    p.add_argument('--master',action='store_true',help='合片全程保留全身主机位')
    p.add_argument('--fps',type=int,choices=(24,30,48,60),default=60)
    a=p.parse_args(argv)
    auto=any(getattr(a,k) is not None for k in ('lead','style','seconds','seed'))
    if a.list:
        if any((a.text,a.script,a.out,a.report,a.base,a.plan,a.reel,a.preview,auto)):p.error('--list 请单独使用')
        print(json.dumps(catalog(),ensure_ascii=False,indent=2))
        return
    if a.text and a.script:p.error('请在文字与 --script 之间选择一个')
    if a.plan and any((a.out,a.report,a.reel,a.preview)):p.error('--plan 仅在终端显示编排，不能与输出路径一起使用')
    if not a.plan and not a.out:p.error('请指定 --out，或使用 --list / --plan')
    if a.preview and a.preview.exists() and not a.preview.is_dir():p.error('--preview 请指定文件夹')
    if a.master and not a.reel:p.error('--master 需要提供 --reel')
    originals=[v.resolve() for v in (a.script,a.base,*a.avatar) if v]
    targets=[v.resolve() for v in (a.out,a.report,a.reel) if v]
    if len(set(targets))!=len(targets) or set(originals)&set(targets) or any(v.suffix.lower()!='.json' for v in targets):
        p.error('请为每种输出指定不同于输入文件的独立 JSON 路径')
    def read(f):return json.loads(f.read_text('utf-8-sig'))
    result=None
    try:
        request=read(a.script)if a.script else {'text':a.text}
        if not isinstance(request,dict):p.error('动作脚本需要 JSON 对象')
        if a.script and not any(request.get(k) is not None for k in ('text','beats','style','seconds','lead','seed')):
            p.error('动作脚本应包含 text、beats 或自动编排参数')
        for k in ('tempo','stride','gap','origin','depth','angle','lead','style','seed','seconds'):
            if getattr(a,k)!=None:request[k]=getattr(a,k)
        base=read(a.base) if a.base else None
        if a.base and (not isinstance(base,dict) or base.get('version')!=4 or base.get('format')!='MiniatureStudio'):
            p.error('--base 需要 4.0 工作室工程')
        if a.plan:
            print(json.dumps(plan(request,base=base),ensure_ascii=False,indent=2))
            return
        d=direct(request,base=base,title=a.name,keep_camera=a.keep_camera)
        if a.report or a.preview:result=report(d,cache=a.cache,avatars=a.avatar)
    except (OSError,ValueError,TypeError,KeyError) as e:p.error(str(e))
    if a.reel:
        if a.keep_camera:p.error('自动分镜不能和 --keep-camera 一起使用')
        if a.reel.suffix.lower()!='.json':p.error('请给合片使用 JSON 扩展名')
        film=direct(request,base=d,film=dict(fps=a.fps,master=a.master))
        # Keep neighbouring reels independent even when both contain the
        # same shot labels. Each manifest uses portable relative file paths.
        folder=a.reel.stem+' · 分镜'
        for ref,src in zip(film['reel']['shots'],film['files']):
            ref['file']=folder+'/'+src['name']
        paths=[a.out,a.reel]+[a.reel.parent/s['file'] for s in film['reel']['shots']]
        used={p.resolve()for p in paths}
        if len(used)!=len(paths) or set(originals)&used or a.report and a.report.resolve() in used:
            p.error('合片、镜头、原始文件、输出工程需要分别保存')
        for part,path in zip(film['files'],paths[2:]):
            atomic(path,json.dumps(part['doc'],ensure_ascii=False,indent=2).encode('utf8'))
        atomic(a.reel,json.dumps(film['reel'],ensure_ascii=False,indent=2).encode('utf8'))
        print('分镜',len(film['files']),'个，合片',a.reel)
    if a.report:
        atomic(a.report,json.dumps(result,ensure_ascii=False,indent=2,allow_nan=False).encode('utf8'))
        print('CPU 姿势检查',result['issues'],'段待查，分脚支撑记录',a.report)
    atomic(a.out,json.dumps(d,ensure_ascii=False,indent=2,allow_nan=False).encode('utf8'))
    print(d['name'],'|',len(d['linePlan']['beats']),'段 |',d['frames'],'帧 |',a.out)
    if a.preview:
        from ..studio3.publish import run
        frames=sorted(set(result['previewFrames']+result['reviewFrames'][:48]))
        args=['preview',str(a.out),'--out',str(a.preview),'--backend','WEBGL','--width','960',
              '--samples','3','--shutter','0','--frames',*[str(x)for x in frames]]
        if a.cache:args+=['--cache',str(a.cache)]
        for f in a.avatar:args+=['--avatar',str(f)]
        print('自动选帧',len(frames),'张，CPU 姿势检查',result['issues'],'段待查',flush=True)
        run(args)

