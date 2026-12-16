"""Optional, self-contained x64 crowd accelerator with a compatible NumPy fallback."""
from __future__ import annotations
import ctypes,os,platform,hashlib
from pathlib import Path
from functools import lru_cache
import numpy as np
HOME=Path(__file__).resolve().parents[1]/'native'

@lru_cache(maxsize=1)
def library():
    if os.name!='nt' or ctypes.sizeof(ctypes.c_void_p)!=8:return None
    # Blender's embedded Python can return an empty platform.machine() on Windows.
    machine=(platform.machine() or os.environ.get('PROCESSOR_ARCHITECTURE','')).lower()
    if machine and machine not in ('amd64','x86_64'):return None
    dll=HOME/'skin64.dll'
    def sha(p):return hashlib.sha256(p.read_bytes()).hexdigest().upper()
    try:
        if (HOME/'skin64.dll.sha256').read_text('ascii').strip().split()!=[sha(HOME/'skin.cpp'),sha(dll)]:
            return None
        fn=ctypes.CDLL(str(dll)).miniature_skin_v1
        fn.argtypes=[ctypes.c_void_p]*6+[ctypes.c_int]*3+[ctypes.c_void_p]
        fn.restype=ctypes.c_int
        return fn
    except (AttributeError,OSError,UnicodeError):return None

def prepare(rest,poses,first,second,weights,starts,bones):
    if os.getenv('MINI_NATIVE','1').lower()in ('0','false','off'):return None
    fn=library()
    if fn is None:return None
    a=len(starts);n=len(rest)
    if not 0<a<=n or not 0<bones<=4096:raise ValueError('empty crowd')
    if poses.shape[1:]!=(a*bones,3,4)or poses.dtype!=np.float32 or not poses.flags.c_contiguous:
        raise ValueError('invalid pose layout')
    data=[np.ascontiguousarray(rest,'f'),np.ascontiguousarray(first,'i'),np.ascontiguousarray(second,'i'),
          np.ascontiguousarray(weights,'f').reshape(-1),np.ascontiguousarray([*starts,n],'i')]
    if data[0].shape!=(n,4)or any(d.shape!=(n,)for d in data[1:4])or data[4].shape!=(a+1,):
        raise ValueError('invalid vertex layout')
    out=np.empty((n,3),dtype='f')
    # Pin every array for the full lifetime of this single-writer evaluator.
    def run(frame):
        r,i,j,w,s=data
        code=fn(r.ctypes.data,poses[frame].ctypes.data,i.ctypes.data,j.ctypes.data,w.ctypes.data,
                s.ctypes.data,n,a,bones,out.ctypes.data)
        if code:raise ValueError(f'bad native skin buffer at sample {frame}, status {code}')
        return out
    return run
