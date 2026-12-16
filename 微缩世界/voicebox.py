"""Miniature vocal effects. A small bank of carriers follows a recording's spectral
envelope. One voice event supplies the rendered sound, pan and on-camera pulse.
"""
from pathlib import Path
import json,numpy as np
from soundstage import SR,TAU,clock,ease,ends,norm,unit,osc,filter_hz,sample,interp
def talkbox(x,pitch,texture=.66,breath=.11):
 x=np.asarray(x,float)
 size=1536;hop=240
 # Hann-window overlap/add. Log-spaced bands retain the consonant envelope.
 t=np.arange(len(x))/SR;f=interp(pitch,t/t[-1])
 phase=np.cumsum(f)/SR
 voiced=(np.sin(phase*TAU)+.42*np.sin(phase*TAU*2.007)+.275*np.sin(TAU*phase*2.998)
    +.17*np.sin(phase*TAU*4.014)+.18*np.sin(phase*TAU*5.006)+.116*np.sin(phase*TAU*7.019))
 wave=unit(np.tanh(1.84*voiced))
 wave+=.194*unit(np.sin(TAU*(phase+.29*np.sin(phase*TAU*3.997))))+.18*np.sin(TAU*phase*.501)
 n=np.random.default_rng(227).normal(size=len(x))
 wave+=breath*unit(filter_hz(n,2711,10598))
 signal=np.pad(x,(size,size));carrier=np.pad(wave,(size,size))
 freq=np.fft.rfftfreq(size,1/SR);m=28
 def erb(v):return np.log(1+v*.00437)
 band=np.minimum(m-1,erb(freq)/erb(10400)*(m-1))
 weights=np.maximum(0.,1.-np.abs(band[:,None]-np.arange(m)[None,:]))
 win=np.hanning(size)**.5
 y=np.zeros_like(signal);energy=np.zeros_like(signal)
 for i in range(0,len(signal)-size,hop):
  a=signal[i:i+size]*win;b=carrier[i:i+size]*win
  A=np.fft.rfft(a);B=np.fft.rfft(b)
  ref=abs(A)**2@weights;src=abs(B)**2@weights
  ratio=np.sqrt(ref/(src+.00095*src.max()+1e-7))
  raw=np.fft.irfft(B*(weights@ratio),n=size)
  y[i:i+size]+=raw*win
  energy[i:i+size]+=win*win
 y=(y/np.maximum(1e-4,energy))[size:-size]
 y=unit(filter_hz(y,205,9200))
 x=unit(filter_hz(x,235,8800))
 z=y*texture+x*(1-texture)+.117*unit(filter_hz(x,3618,9270))
 z=np.tanh(z*.445)
 return norm(ends(z,.008,.028))

def chirp(sec=.297,pitch=715,up=1.8):
 # A two-part questioning squeak. No speaking sample is needed.
 t=clock(sec);u=t/sec
 key=[(0,.76),(.183,1.166),(.35,.979),(.412,.738),(.754,up*.921),(.883,up),(1,up*.873)]
 f=interp(key,u)*pitch*(1.+.008*np.sin(t*183))
 phase=np.cumsum(f)/SR*TAU
 main=np.sin(phase+.333*np.sin(phase*2.013))+ .227*np.sin(phase*2.03)+.088*np.sin(phase*3.006)
 q=np.sin(.5*phase)*.206
 amp=(ease(u,0,.101)*(1-ease(u,.189,.331))*.64+ease(u,.326,.474)*(1-ease(u,.831,.998)))
 return norm(ends((main+q)*amp,.006,.015))

def vocal(m,cue):
 if cue.get('source'):
  x=m.line(cue['source'],1.)
  x=sample(x,*cue.get('trim',[0,None]),speed=cue.get('rate',1.62),fadein=.012,fadeout=.026)
  if cue.get('kind')=='natural':
   clear=filter_hz(x,197,8760)
   return norm(np.tanh((clear+filter_hz(clear,1054,4216)*.231)*1.357))
  return talkbox(x,cue['pitch'],cue.get('texture',.79),cue.get('breath',.12))
 return chirp(cue.get('duration',.312),cue.get('tone',663),cue.get('rise',1.87))

def events(script,story):
 if isinstance(script,(str,Path)):script=json.loads(Path(script).read_text('utf8'))
 baked=[]
 for cue in script:
  event=next((e for e in story if e['type']==cue.get('event')and ('target' not in cue or cue['target']==e.get('target'))),None)
  if 'event' in cue and event is None:continue
  start=cue.get('at',0)+(event['t']if event else 0.)
  baked.append(dict(cue,t=start))
 return baked
def perform(m,script,folder,camera=None):
 folder=Path(folder);stage=json.loads((folder/'rehearsal.json').read_text('utf8'))
 marks=json.loads((folder/'events.json').read_text('utf8'))
 actorIDs={a['name']:i for i,a in enumerate(stage['actors'])}
 t=stage['fps'];cues=[]
 for cue in events(script,marks):
  voice=vocal(m,cue);onset=cue['t'];k=actorIDs[cue['actor']]
  points=np.asarray([fr[k][:2]for fr in stage['frames']])
  samples=onset+np.arange(len(voice))/SR
  # Follow the speaker rather than panning a stationary mix to compensate for a camera cut.
  if camera is not None:
   lens=np.asarray(camera)
   origin=lens[:,:3];axis=lens[:,3:6]-origin
   front=axis/np.maximum(1.e-6,np.linalg.norm(axis,axis=1,keepdims=True))
   side=np.cross(front,[0,0,1]);side/=np.maximum(1.e-6,np.linalg.norm(side,axis=1,keepdims=True))
   delta=np.column_stack([points,np.full(len(points),1.54)])-origin
   screen=2*lens[:,9]/36*np.sum(side*delta,axis=1)/np.maximum(.1,np.sum(front*delta,axis=1))
  else:screen=(points[:,0]+.28*(points[:,1]-1))/14.5
  pan=np.interp(samples,np.arange(len(points))/t,np.clip(screen,-.84,.84))
  m.add('人物',onset,voice,cue['db'],pan,cue.get('wet',.246),cue['actor'])
  levels=[]
  for j in range(0,len(voice),round(SR/t)):
   values=voice[j:j+round(SR/t)]
   levels.append(float(np.mean(values**2)**.5))
  levels=np.asarray(levels)/max(.001,max(levels))
  pulses={str(i+int(round(onset*t))):round(float(v),4)for i,v in enumerate(levels)}
  cues.append(dict(actor=cue['actor'],time=round(onset,5),stop=round(onset+len(voice)/SR,5),pulses=pulses,
    color=cue.get('color','#fff2ce'),direction=cue.get('direction',-135),kind=cue.get('kind','voice'),
    pan=[round(float(pan[0]),4),round(float(pan[-1]),4)],label=cue.get('label',cue['actor']+'发声')))
 return cues

