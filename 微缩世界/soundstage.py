"""Small offline spatial sound mixer. PCM data in [-1,1]. Marker time is always output time."""
import json,subprocess,wave
from pathlib import Path
import numpy as np
TAU=np.pi*2
SR=48000
def clock(s):return np.arange(round(s*SR))/SR
def ease(t,a,b):
 t=np.clip((t-a)/max(1e-8,b-a),0,1);return t*t*(3-2*t)
def ends(x,i=.003,o=.008):
 t=np.arange(len(x))/SR
 return x*ease(t,0,i)*ease(len(x)/SR-t,0,o)
def norm(x):
 return x/(np.max(abs(x))+1e-7)
def unit(x):
 x=np.array(x,float);v=np.mean(x**2)**.5
 return x/(v+1e-7)
def interp(k,t):return np.interp(t,*zip(*k))
def osc(freq,phase=0):
 return np.sin(phase+(TAU/SR)*np.cumsum(freq))
def filter_hz(x,hp=40,lp=14000,order=3):
 if len(x)<8:return x
 w=np.fft.rfftfreq(len(x),d=1/SR)
 g=np.sqrt(1/(1+(hp/np.maximum(w,.001))**(order*2))/(1+(w/lp)**(order*2)))
 return np.fft.irfft(np.fft.rfft(x)*g,n=len(x))
def sample(x,start=0,stop=None,speed=1.,fadein=.004,fadeout=.015):
 a=round(start*SR);b=round(stop*SR) if stop is not None else len(x);x=x[a:b]
 if isinstance(speed,(float,int,np.float64)):
  if speed!=1:x=np.interp(np.arange(0,len(x),speed),np.arange(len(x)),x)
 else:
  u=np.cumsum(interp(speed,np.arange(len(x))/max(1,len(x)-1))**(-1));x=np.interp(np.arange(0,u[-1]),u,x)
 return ends(x,fadein,fadeout)
class Mixer:
 def __init__(self,duration=10.,seed=423,folder='sound',fps=30):
  self.N=round(duration*SR);self.fps=fps;self.time=clock(duration);self.np=np.random.default_rng(seed);self.stems={};self.cache={};self.folder=Path(folder);self.cues=[]
 def noise(self,n,hp=0,lp=15500):
  return unit(filter_hz(self.np.normal(size=n),hp,lp))
 def load(self,name,channel=None):
  key=(name,channel)
  if key in self.cache:return self.cache[key]
  src=self.folder/name
  if not src.exists():src=src.with_suffix('.mp3'if src.with_suffix('.mp3').exists()else'.wav')
  ch=1 if channel is None else 2
  raw=subprocess.check_output(['ffmpeg','-loglevel','error','-i',str(src),'-f','f32le','-ar',str(SR),'-ac',str(ch),'pipe:1'])
  y=np.frombuffer(raw,dtype='<f').astype(float)
  if ch>1:y=y[channel::2]
  self.cache[key]=y;return y
 def line(self,name,speed=1.45):
  x=self.load(name);cut=np.flatnonzero(np.abs(x)>.011);
  v=x[max(0,cut[0]-1344):cut[-1]+1472]
  return sample(v,speed=speed)
 def bed(self,stem):
  if stem not in self.stems:self.stems[stem]=np.zeros((self.N,2))
  return self.stems[stem]
 def add(self,stem,when,sound,db,pan=0,wet=.0,mark=None,dist=None):
  q=np.asarray(sound)*10**(db/20)
  p=np.clip(np.asarray(pan,dtype=float),-.92,.92)
  if dist is not None:q*=1/np.sqrt(1+(np.asarray(dist)/13.5)**2)
  buf=self.bed(stem)
  def write(st,x,chan):
   begin=int(round(st*SR));i=max(begin,0);j=min(self.N,begin+len(x))
   if j>i:buf[i:j,chan]+=x[i-begin:j-begin]
  for side in range(2):
   d=1 if side else -1
   w=q*np.sqrt(1+d*p)
   write(when,w,side)
   if wet:
    for t,r in [(.037,.45),(.081,.29),(.106,.22),(.147,.16),(.19,.146),(.263,.09),(.341,.071),(.453,.034)]:
     write(when+t+.0023*sinseed(t,d),q*(wet*r),side)
  if mark:self.cues.append((float(when),mark,round(len(sound)/SR,4),db))
 def vehicle(self,track,sound,onset=0.,ear=(1.,-4.),radius=8.6):
  y=np.arange(len(sound))/SR+onset;keys=np.asarray(track['keys']);at=(keys[:,0]-1)/self.fps
  x=np.interp(y,at,keys[:,1])-ear[0];z=np.interp(y,at,keys[:,2])-ear[1]
  return x/17+.013*z,1/np.sqrt(1+(x*x+z*z)/(radius*radius))
 def duck(self,lead,under,anticipation=.052,hold=.10,release=.14):
  """Compress interfering sources when a foreground stem is speaking.
  Compute the control signal at 100 Hz with a short attack and a soft release."""
  if lead not in self.stems:return
  step=SR//100;src=self.stems[lead]
  rms=np.sqrt(np.mean(np.pad(src,((0,-len(src)%step),(0,0))).reshape(-1,step,2)**2,axis=(1,2)))
  marks=ease(rms,.007,.047);front=int(anticipation*100);tail=int(hold*100)
  pad=np.pad(marks,(tail,front))
  envelope=np.maximum.reduce([pad[i:i+len(marks)] for i in range(front+tail+1)])
  for k in range(1,len(envelope)):
   a=.364 if envelope[k]>envelope[k-1] else np.exp(-.01/release)
   envelope[k]=a*envelope[k-1]+(1-a)*envelope[k]
  env=np.interp(self.time,np.arange(len(marks))*.01,envelope)[:,None]
  for name,amount in under.items():
   if name in self.stems:self.stems[name]*=10**(-env*amount/20)
 def finish(self,file,gains=None,ceiling=.926):
  total=np.zeros_like(next(iter(self.stems.values())))
  for name,y in self.stems.items():
   k=(gains or {}).get(name,1.)
   if not np.isscalar(k):k=interp(k,self.time)[:,None]
   total+=y*k
  for i in range(2):total[:,i]=filter_hz(total[:,i],45,14500)
  # Detector with lookahead, slow release, and a very short peak soft clip.
  power=np.mean(total*total,axis=1);v=np.r_[0.,np.cumsum(power)];idx=np.arange(self.N)
  env=((v[np.minimum(self.N,idx+1416)]-v[np.maximum(0,idx-6854)])/8270)**.5
  rms=power.mean()**.5;gain=.147/max(.00001,rms)
  gain=gain*(1+(env*gain/.179)**2)**(-.283)
  total=np.tanh(total*gain[:,None]*1.215)
  total*=ceiling/max(1e-8,np.max(abs(total)));total*=((ease(self.time,0,.013))*(1-ease(self.time,self.N/SR-.092,self.N/SR)))[:,None]
  self.save(file,total)
  print('Mix',round(20*np.log10(np.mean(total**2)**.5),2),'dBFS RMS',len(total),'samples')
  return total
 def save(self,p,x):
  with wave.open(str(p),'wb')as f:
   f.setparams((x.shape[-1]if x.ndim>1 else 1,2,SR,0,'NONE',''))
   f.writeframes((np.clip(x,-1,1)*32765).astype('<i2').tobytes())
def sinseed(t,d):return float(np.sin(9134.3*t+23.9*d))

