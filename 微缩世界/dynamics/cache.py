"""Content-keyed local caches. Corrupt and interrupted writes are never accepted as a hit."""
from __future__ import annotations
from pathlib import Path
from hashlib import blake2b
from uuid import uuid4
import json,os
import numpy as np
HERE=Path(__file__).resolve().parent
ENGINE=HERE.parent
def convert(x):
    if isinstance(x,Path):return str(x)
    if isinstance(x,np.ndarray):return x.tolist()
    if isinstance(x,np.generic):return x.item()
    raise TypeError(x)
def canonical(x):
    return json.dumps(x,ensure_ascii=False,sort_keys=True,allow_nan=False,separators=(',',':'),default=convert).encode('utf8')
def digest(data):
    return blake2b(data,digest_size=20).hexdigest()
def sources(settings,paths):
    h=blake2b(canonical(settings),digest_size=16)
    for p in sorted(set(map(Path,paths))):
        h.update(p.name.encode('utf8')+bytes([0]));h.update(bytes.fromhex(digest(p.read_bytes())))
    return h.hexdigest()
def atomic(path,payload):
    path=Path(path);path.parent.mkdir(parents=True,exist_ok=True)
    stage=path.with_name(path.name+'.'+uuid4().hex+'.tmp')
    try:
        stage.write_bytes(payload)
        os.replace(stage,path)
    finally:stage.unlink(missing_ok=True)
class Cache:
    def __init__(self,folder):
        self.folder=Path(folder).resolve()
    def read(self,group,key,ext):
        path=self.folder/group/(key+'.'+ext)
        try:
            tag,size=path.with_suffix(path.suffix+'.check').read_text('ascii').strip().split()
            if size!=str(path.stat().st_size):return None
            data=path.read_bytes()
            if digest(data)==tag:return data
        except (OSError,ValueError,UnicodeError):pass
        return None
    def write(self,group,key,ext,content):
        path=self.folder/group/(key+'.'+ext)
        atomic(path,content)
        atomic(path.with_suffix(path.suffix+'.check'),(digest(content)+' '+str(len(content))).encode('ascii'))
        return path
