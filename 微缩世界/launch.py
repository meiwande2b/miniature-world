"""Invoke the reusable Cycles adapter without shell expansion."""
import os,sys,subprocess,json,shutil
from pathlib import Path
from contextlib import contextmanager
import tempfile

@contextmanager
def payload(job,data):
 """Pass large camera, terrain and frame lists outside the Windows command line."""
 if isinstance(data,bytes):data=data.decode('utf8')
 if len(data)<7400:
  yield data
  return
 path=None
 try:
  with tempfile.NamedTemporaryFile(mode='w',encoding='utf8',prefix='.request-',suffix='.json',dir=job,delete=False)as f:
   path=Path(f.name)
   f.write(data)
  yield '@'+str(path.resolve())
 finally:
  if path is not None:path.unlink(missing_ok=True)

here=Path(__file__).resolve().parent
def executable():
 exe=os.environ.get('MINI_BLENDER') or here.parents[1]/'work/render_tools/blender-4.5.3-windows-x64/blender.exe'
 if not Path(exe).exists():exe=shutil.which('blender')
 if not exe:raise RuntimeError('Specify Blender 4.5 via MINI_BLENDER')
 return Path(exe).resolve()
def render(job,load=None,log='cycles.log',**kw):
 job=Path(job).resolve()
 exe=executable()
 kw=dict(work=str(job),build=not load,**kw)
 cmd=[str(exe),'-b','--factory-startup','-noaudio','-t','6']
 if load:cmd+=[str(Path(load).resolve())]
 cmd+=['--python-exit-code','21','-P',str(here/'runner.py'),'--']
 with payload(job,json.dumps(kw,ensure_ascii=False,allow_nan=False))as arg,open(job/log,'wb')as f:
  result=subprocess.run([*cmd,arg],stdout=f,stderr=subprocess.STDOUT,cwd=job)
 s=(job/log).read_text('utf8',errors='replace')
 if result.returncode or 'DONE ' not in s:
  print(s[-2400:]);raise RuntimeError('Blender job failed '+str(result.returncode))
 print('\n'.join(k for k in s.splitlines() if k.startswith(('Backend','Frame ','Assembly','DONE')))[-900:])

