"""Short, head-tracked speaker cues in display space. Source coordinates remain in metres."""
from pathlib import Path
import numpy as np,json,math,struct
from math import sin,cos,pi
def read(p):return json.loads(Path(p).read_text('utf8'))
def heading(cache,model,cues):
 cache=Path(cache);cast=read(cache/'cast.json')
 people=cast['people'];start=[p['name']for p in people]
 K=len(cast['keys']);F=cast['count'];N=len(people);H=cast['keys'].index('Head')
 P=np.memmap(str(cache/'poses.f32'),dtype='<f',mode='r',shape=(F,N,K,3,4))
 camera=np.asarray(model['camera'])
 assert len(camera)==F
 eye=camera[:,:3];d=camera[:,3:6]-eye
 d/=np.linalg.norm(d,axis=1,keepdims=True)
 r=np.cross(d,[0.,0.,1.]);r/=np.linalg.norm(r,axis=1,keepdims=True);up=np.cross(r,d)
 dot=lambda a,b:np.einsum('ij,ij->i',a,b)
 for cue in cues:
  k=start.index(cue['actor'])
  # The same lower-body lift applied by the skinning cache, if available.
  point=P[:,k,H]@np.array([.13,0.,1.655,1.])
  correction=model.get('lift',{}).get(cue['actor'])
  if correction is not None:point[:,2]+=np.asarray(correction)
  delta=point-eye;z=dot(delta,d)
  scale=camera[:,9]/36/np.maximum(.01,z)
  x=.5-camera[:,11]+scale*dot(delta,r)
  y=.5+(camera[:,12]-scale*dot(delta,up))*16/9
  cue['positions']={};cue['slot']=k*K+H
  for n in cue['pulses']:
   i=int(n)
   if 0<=i<F and z[i]>.25 and 0<x[i]<1 and 0<y[i]<1:
    cue['positions'][n]=[round(float(x[i]),7),round(float(y[i]),7)]
 return cues
def duration(cs):
 h,cs=divmod(cs,360000);m,cs=divmod(cs,6000);s,cs=divmod(cs,100)
 return f'{h}:{m:02d}:{s:02d}.{cs:02d}'
def glyphs(voice,pos,n):
 pulses=voice['pulses'];k=int(n);p=pulses[str(n)]
 a=min(map(int,pulses));b=max(map(int,pulses))
 scale=.83+.17*p
 visible=min(1.,(k-a+1)/2,(b-k+.3)/2.25)
 alpha=visible*(.65+.35*p)
 start=math.radians(voice['direction'])
 X,Y=pos[0]*2560,pos[1]*1440
 if voice.get('shape','ticks')=='ticks':
  # Small hand-painted exclamation strokes. The taper points towards the speaker.
  for j,(theta,length,radius) in enumerate([(-.556,22,3.16),(-.036,31,4.18),(.559,19.7,3.44)]):
   pulse=pulses.get(str(k-(j%2)),p)
   angle=start+theta+.021*math.sin((k-a)*.79+j)
   inner=17.7+2.6*(j%2);outer=inner+length*(.557+.512*pulse)
   width=radius*(.771+.217*pulse)
   def pt(u,v):return X+u*cos(angle)-v*sin(angle),Y+u*sin(angle)+v*cos(angle)
   verts=[pt(inner,-1.139)]
   verts.extend(pt(outer+width*cos(q),width*sin(q))for q in np.linspace(-pi/2.,pi/2.,11))
   verts.append(pt(inner,1.139))
   verts.extend(pt(inner+1.139*cos(q),1.139*sin(q))for q in np.linspace(pi/2.,3*pi/2.,6))
   yield verts,alpha
  return
 # Round ends, three expanding arcs. Keep the inner gap around the face.
 for j in range(3):
  pulse=pulses.get(str(k-j),0.)
  R=(20.5+13.22*j+3.9*pulse)*scale
  width=(3.07-.177*j)*(.841+.159*pulse)
  arc=.337+.064*j+.047*pulse
  high=start+arc;low=start-arc
  point=lambda t,r:(X+r*cos(t),Y+r*sin(t))
  def cap(t,v,s):
   x,y=point(t,R);return x+width*cos(t+s*v),y+width*sin(t+s*v)
  verts=[point(t,R+width)for t in np.linspace(low,high,13)]
  verts.extend(cap(high,t,1)for t in np.linspace(.02,pi,9))
  verts.extend(point(t,R-width)for t in np.linspace(high,low,13))
  verts.extend(cap(low,t,-1)for t in np.linspace(pi,0.,9))
  yield verts,alpha*min(1.,.92-.04*j+.19*pulse)
def ass(cues,path,fps=30):
 head="""[Script Info]
ScriptType: v4.00+
PlayResX: 2560
PlayResY: 1440
ScaledBorderAndShadow: yes
YCbCr Matrix: TV.709
WrapStyle: 2
[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Sound,Arial,40,&H00FFFFFF,&H00FFFFFF,&H5215181D,&H74090702,0,0,0,0,100,100,0,0,1,2.1,1.5,7,0,0,0,1
[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
"""
 lines=[head]
 for cue in cues:
  c=cue['color'].strip('#');BGR=c[4:6]+c[2:4]+c[:2]
  for n,pos in cue['positions'].items():
   k=int(n)
   # libass timestamps use hundredths of a second. Bracket frame centres instead of rounding up.
   a=duration(max(0,round(100*(k-.5)/fps)));b=duration(round(100*(k+.5)/fps))
   for points,opacity in glyphs(cue,pos,n):
    pathdata=['%d %d'%(round(8*x),round(8*y)) for x,y in points]
    g='m '+pathdata[0]+' l '+' '.join(pathdata[1:])
    op=lambda x:f'{max(0,min(255,round(255*(1.-opacity*x)))):02X}'
    tags=(r'{\an7\pos(0,0)\bord2.1\shad1.9\blur0.88\p4\1c&H'+BGR+
     r'&\1a&H'+op(1)+r'&\3a&H'+op(.54)+r'&\4a&H'+op(.39)+'&}')
    lines.append('Dialogue: 0,'+a+','+b+',Sound,,0,0,0,,'+tags+g+'\n')
 Path(path).write_text(''.join(lines),encoding='utf8')
def prepare(folder,manifest,speech,output):
 model=read(manifest)
 C=heading(folder,model,read(speech))
 ass(C,output,model['fps'])
 return C
if __name__=='__main__':
 import sys
 for q in prepare(*sys.argv[1:]):
  pts=list(q['positions'].values())
  print(q['actor'],len(pts),pts[:1],pts[-1:])

