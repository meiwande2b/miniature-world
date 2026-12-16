"""Run the actual offline studio, browser input, WebGL, export and optional ray preview."""
from __future__ import annotations
import argparse
import json
import subprocess
import tempfile
from pathlib import Path
from ..cache import atomic,canonical,ENGINE
from .. import studio3
from . import bundle

def run(argv):
    ap=argparse.ArgumentParser(prog='shoot.py studio4 test')
    ap.add_argument('--out',type=Path,help='保留检查工程与结果')
    ap.add_argument('--cache',type=Path)
    ap.add_argument('--dxr',action='store_true',help='同时导出原生 DXR 静帧')
    ap.add_argument('--screenshots',action='store_true',help='本机保存工作室操作截图')
    a=ap.parse_args(argv)
    cache=(a.cache or ENGINE.parents[1]/'work'/'微缩世界缓存'/'3').resolve()
    with tempfile.TemporaryDirectory(prefix='mw4-test-') as temp:
        job=(a.out or Path(temp)).resolve()
        job.mkdir(parents=True,exist_ok=True)
        html=bundle(job/'test.html',cache)
        opts=job/'run.json'
        atomic(opts,canonical(dict(html=html,op='check4',screenshots=a.screenshots,folder=job)))
        # The editor driver runs in a hidden process. Keep its messages
        # visible when PowerShell redirects both output streams to a log.
        run=subprocess.run(['node',studio3.HERE/'driver.cjs',opts],
            stdout=subprocess.PIPE,stderr=subprocess.STDOUT,encoding='utf8',errors='replace',
            creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
        print(run.stdout,flush=True)
        run.check_returncode()
        result=json.loads((job/'checks.json').read_bytes())
        if a.dxr:
            from ..studio3.publish import run as publish
            publish(['preview',str(job/'meet.mw4.json'),'--backend','DXR','--cache',str(cache),
                '--width','640','--samples','12','--frames','42','--out',str(job/'native')])
            from PIL import Image
            with Image.open(job/'native'/'f0042.png') as check:
                check.load()
                assert check.size==(640,360) and sum(y-x for x,y in check.convert('RGB').getextrema())>125
        print('通过',len(result['tests']),'组检查，',len(result['examples']),'个场景', '含 DXR 静帧' if a.dxr else '')

