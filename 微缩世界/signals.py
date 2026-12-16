"""Vehicle signals. Sampling the luminous lens and the small bounce source at the same times
allows nearby puddles and chassis to catch the colour of a flashing indicator."""
from kit import *
import optics
def blink(parent,kind,start=0,end=300,period=19,duration=8,phase=0,index=0):
 if not parent:return
 c=0xff8008 if kind=='hazard' else 0xfa1a06 if kind=='brake' else 0xffebd5
 label=parent.name+' · '+kind
 lens=make(label,c,.31,.075,.164,.45);em=Nodes(lens).bs.inputs['Emission Strength']
 b=Batch();lights=[]
 if kind=='hazard':
  for direction in [-1,1]:
   for s in [-1,1]:
    if direction>0:
     b.ell((2.067,s*.576,.739),(.024,.131,.035),lens,9,5,(0,.076,-.294*s))
     p=(2.137,s*.624,.762)
    else:
     b.box((-2.169,s*.443,.529),(.024,.114,.067),lens)
     p=(-2.223,s*.494,.548)
    lamp=optics.lamp(label,p,'POINT',0,c,shadow_soft_size=.136)
    lamp.parent=parent;lights.append(lamp)
 else:
  for s in [-1,1]:
   y=s*.683;xx=-2.153 if kind=='brake' else -2.154
   b.ell((xx,y,.536),(.028,.119,.059),lens,9,5)
 o=b.emit(label,None,False);o.parent=parent
 def setval(frame,f):
  em.default_value=.095+f*(10.4 if kind=='hazard' else 4.05);em.keyframe_insert(data_path='default_value',frame=frame)
  for l in lights:
   l.data.energy=f*13.97;l.data.keyframe_insert(data_path='energy',frame=frame)
 setval(1,0);k=round(start+phase)
 while k<end:
  setval(k-1,0);setval(k+1,1);setval(k+duration-1,1);setval(k+duration+1,0);k+=period
