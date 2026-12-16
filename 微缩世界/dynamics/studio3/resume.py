"""Reuse a validated Studio bake only with the exact same inputs and dependencies."""
from __future__ import annotations
from pathlib import Path
import json, os
from ..cache import ENGINE, atomic, canonical, sources
HERE=Path(__file__).resolve().parent
STAMP='.stage3-cache.json'

def bake_key(job,args):
    # The self-contained page includes all models, physics, source keys, lights,
    # material settings, sound slots and generator code. The second set covers
    # changes on the Blender-adapter side that would not affect that page.
    from launch import executable
    exe=executable()
    script=[*ENGINE.glob('*.py'),*HERE.parent.glob('*.py'),*HERE.glob('*.py'),
        *((HERE.parent/'cinema3').glob('*.py')),*((HERE.parent/'cinema3').glob('*.json'))]
    cfg=dict(version=2,detail=args.detail,mute=bool(args.mute),width=args.width,samples=args.samples,
             shutter=args.shutter,exe=[str(exe),exe.stat().st_size,exe.stat().st_mtime_ns])
    return sources(cfg,[job/'预演.html',*script])

def baked_content(job):
    # Include the actual caches referenced by the .blend. Refuse partial or
    # removed caches even when the .blend filename still matches.
    deps=job/'stage.blend.deps.json'
    manifest=json.loads(deps.read_bytes())
    if manifest.get('version')!=1 or not isinstance(manifest.get('files'),list):
        raise ValueError('无法核对场景依赖')
    files=[deps,job/'stage.blend',job/'settings.json',job/'project.json',job/'scene.mw3.json']
    files.extend((job/p).resolve()for p in manifest['files'])
    return sources({'paths':[str(x) for x in files]},files)

def matches(job,key):
    try:
        stamp=json.loads((job/STAMP).read_bytes())
        return stamp.get('key')==key and stamp.get('content')==baked_content(job)
    except (OSError,ValueError,TypeError,AttributeError,KeyError):
        return False

def remember(job,key):
    atomic(job/STAMP,canonical(dict(key=key,content=baked_content(job))))

def mode(job,hit,missing):
    state='缓存' if hit and not missing else '续跑' if hit else '全量'
    if dest:=os.environ.get('MINI_RENDER_MODE'):
        # The wrapper supplies a unique status file for this run.
        out=Path(dest)
        if out.parent.resolve()==job.resolve() and out.name.startswith('.render-mode-') and out.suffix=='.txt':
            atomic(out,state.encode('utf8'))
    return state

