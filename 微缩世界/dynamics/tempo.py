"""One physical time, one presentation time. The underlying motion is always retained.

The map uses fractional source frames, numbered from zero. Its final interval and both
tails are unit rate. Integral output lengths never shift first contact to a whole frame.
"""
from __future__ import annotations
import io,json,wave
from pathlib import Path
import numpy as np
from .cache import atomic,canonical

def request(value,fps,n):
    if not isinstance(value,dict)or set(value)-{'center','rate','width','fade','audio'}:
        raise ValueError('tempo expects center, rate, width, fade in seconds')
    v={'rate':.35,'width':.32,'fade':.16,**value}
    if v.get('audio','events')not in ('events','tape'):raise ValueError('tempo.audio accepts events or tape')
    if 'center'not in v or any(isinstance(x,bool)or not isinstance(x,(int,float))or not np.isfinite(x) for k,x in v.items()if k!='audio'):
        raise ValueError('tempo settings must be finite and include a centre time')
    if not(.125<=v['rate']<=1 and .001<=v['width']<=30 and 0<=v['fade']<=5 and 0<=v['center']<n/fps):
        raise ValueError('指定镜头内的慢放中心、0.125 至 1 倍速度、0.001 至 30 秒宽度和 0 至 5 秒渐变')
    return v

class Clock:
    def __init__(self,n,fps,spec=None):
        self.n=int(n);self.fps=float(fps)
        if n!=self.n or n<1 or not np.isfinite(fps)or fps<=0:raise ValueError('invalid shot dimensions')
        x=self.raw=np.arange(n,dtype=float)
        self.tempo=request(spec,fps,n) if spec is not None else None
        edit=x.copy()
        if self.tempo:
            p=self.tempo
            t=np.abs((x[:-1]+.5)/fps-p['center'])-.5*p['width']
            u=np.clip(1-t/max(.000001,p['fade']),0,1)
            weight=u*u*(3-2*u)
            total=np.cumsum(weight)
            if len(total)and total[-1]>0:
                extra=int(np.floor(total[-1]*(1./p['rate']-1)+.5))
                edit[1:]+=extra*(total/total[-1])
        self.edit=edit
        self.frames=int(round(edit[-1]))+1
        self.samples=np.interp(np.arange(self.frames),edit,x)
    @staticmethod
    def convert(v,a,b):
        z=np.asarray(v,dtype=float)
        return np.interp(z,a,b)+np.minimum(z,0)+np.maximum(z-a[-1],0)
    def present(self,source):return self.convert(source,self.raw,self.edit)
    def physical(self,display):return self.convert(display,self.edit,self.raw)
    def second(self,t):return float(self.present(t*self.fps)/self.fps)
    def cue(self,event):
        value=dict(event)
        for k in ('second','start'):
            if k in event:value[k]=self.second(event[k])
        if 'frame'in value:value['frame']=int(round(value['second']*self.fps))
        if 'sample'in value:value['sample']=int(round(value.get('start',value['second'])*48000))
        return value
    def speed(self,t):
        i=int(np.floor(t*self.fps))
        return 1. if i<0 or i>=self.n-1 else 1./(self.edit[i+1]-self.edit[i])
    def spec(self):
        return dict(tempo=self.tempo,source_frames=self.n,frames=self.frames,fps=self.fps)

def foley_clock(options,n,fps):
    spec=options.get('tempo')
    return Clock(n,fps,spec) if spec and spec.get('audio','events')=='events' else None

def pcm(a,clock,hz=48000):
    """Four-point interpolation with continuous phase. Slow motion lowers pitch deliberately."""
    old=np.asarray(a)
    if old.dtype!=np.dtype('<i2')or old.ndim!=2 or not len(old):raise ValueError('expected [samples,channels] PCM16')
    if abs(len(old)-hz*clock.n/clock.fps)>hz/clock.fps+1:raise ValueError('audio length mismatch for retiming')
    output=np.empty((round(clock.frames*hz/clock.fps),old.shape[1]),dtype='<i2')
    chunk=49152
    for first in range(0,len(output),chunk):
        sec=np.arange(first,min(len(output),first+chunk),dtype=float)/hz
        ix=clock.physical(sec*clock.fps)*(hz/clock.fps)
        k=np.floor(ix).astype('int64');u=(ix-k)[:,None]
        a,b,c,d=[old[np.clip(k+i,0,len(old)-1)].astype(float)for i in (-1,0,1,2)]
        v=b+.5*u*((c-a)+u*((2*a-5*b+4*c-d)+u*(3*(b-c)+d-a)))
        v[ix>=len(old)]=0
        output[first:first+len(ix)]=np.rint(np.clip(v,-32768.,32767.)).astype('<i2')
    return output

def rewrite_wav(file,clock):
    with wave.open(str(file),'rb') as src:
        if src.getframerate()!=48000 or src.getsampwidth()!=2:raise ValueError('use PCM16 at 48 kHz')
        count=src.getnchannels()
        sound=np.frombuffer(src.readframes(src.getnframes()),'<i2').reshape(-1,count)
    raw=pcm(sound,clock)
    buffer=io.BytesIO()
    with wave.open(buffer,'wb')as dst:
        dst.setparams((count,2,48000,len(raw),'NONE','not compressed'))
        dst.writeframes(raw.tobytes())
    atomic(file,buffer.getvalue())

def apply_output(job,clock,opt):
    """Run immediately after synthesis, once per new evaluation. Source physics remains immutable."""
    job=Path(job)
    if opt.get('audio')and clock.tempo.get('audio','events')=='tape':
        paths=[job/'mix.wav']
        if opt.get('stems'):
            names=json.loads((job/'mix-stems'/'index.json').read_bytes())
            paths.extend(job/'mix-stems'/k for k in names if k==Path(k).name and k.endswith('.wav'))
        if clock.n!=clock.frames:
            for path in paths:rewrite_wav(path,clock)
        cues=job/'mix.cues.json'
        if cues.is_file():
            data=json.loads(cues.read_bytes())
            atomic(cues,canonical([clock.cue(e)for e in data]))
    if opt.get('audio'):
        with wave.open(str(job/'mix.wav'),'rb')as wav:
            if wav.getnframes()!=round(48000*clock.frames/clock.fps):raise ValueError('presentation mix length changed')
    events=job/'events.json'
    if events.is_file():
        atomic(job/'presentation-events.json',canonical([clock.cue(e)for e in json.loads(events.read_bytes())]))
    atomic(job/'tempo.json',canonical(clock.spec()))
    print('Tempo',clock.n,'->',clock.frames,'frames',flush=True)

