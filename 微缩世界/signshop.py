"""Build local print artwork for shop fascias, placards and plates. Run with system Python."""
from PIL import Image,ImageFont,ImageDraw
import os
from pathlib import Path
FONT=Path(os.environ.get('WINDIR','C:/Windows'))/'Fonts'
def tint(c):
 return tuple((c>>s)&255 for s in (16,8,0))
def imprint(d,area,text,color,font='msyhbd.ttc',outline=None):
 x,y,w,h=[int(round(v)) for v in area]
 if not text:return
 face=ImageFont.truetype(str(FONT/font),max(19,int(h*1.2)))
 edge=int(h*.05) if outline else 0
 bbox=face.getbbox(text,stroke_width=edge)
 patch=Image.new('RGBA',(max(1,bbox[2]-bbox[0]),max(1,bbox[3]-bbox[1])))
 ImageDraw.Draw(patch).text((-bbox[0],-bbox[1]),text,font=face,fill=tint(color),stroke_width=edge,stroke_fill=tint(outline or 0))
 patch=patch.resize((w,h),Image.Resampling.LANCZOS)
 d.paste(patch,(x,y),patch)
def printshop(folder,signs):
 folder=Path(folder);folder.mkdir(exist_ok=True,parents=True)
 for name,(w,h,bg,fg,main,minor,kind,font)in signs.items():
  bg0=bg
  im=Image.new('RGB',(w,h),tint(bg));d=ImageDraw.Draw(im)
  def line(y,thick=.01,color=fg):
   d.rectangle((0,int(h*y),w,int(h*(y+thick))),fill=tint(color))
  def frame(pad=10,width=5,c=fg,rad=1):
   d.rounded_rectangle((pad,pad,w-1-pad,h-1-pad),rad,outline=tint(c),width=width)
  if kind=='tile':
   for y in range(4,h,8):line(y/h,1/h,0xd2c4a5)
   frame(5,5,fg,1)
   imprint(im,(.09*w,.82*h,.82*w,.087*h),minor,0x45564c,'arialbd.ttf')
  elif kind=='awning':
   for x in range(0,w,40):
    d.rectangle((x,0,x+18,h),fill=tint(0xf3dfad))
   line(.15,.7,bg)
   imprint(im,(.17*w,.255*h,.66*w,.49*h),main,fg,font)
  elif kind=='poster':
   frame(6,5,fg);line(.175,.008)
   imprint(im,(.13*w,.049*h,.74*w,.089*h),main,fg,font)
   for i,t in enumerate(minor.split('|')):imprint(im,(.09*w,h*(.22+.154*i),w*.82,h*.108),t,fg,'simhei.ttf')
  elif kind=='flag':
   frame(5,4,fg,7)
   n=len(main)
   for i,ch in enumerate(main):
    imprint(im,(.132*w,h*(.072+.86*i/n),.736*w,h*.677/n),ch,fg,font)
   if minor:imprint(im,(.23*w,.92*h,.54*w,.037*h),minor,fg)
  elif kind in ['plate','taxi','box','route','street','pack']:
   frame(5,4,fg,12)
   if kind=='street':
    imprint(im,(.17*w,.158*h,.66*w,.456*h),main,fg,font)
    imprint(im,(.168*w,.71*h,.664*w,.108*h),minor,fg,'arialbd.ttf')
    for i,t in enumerate('东西'):imprint(im,((.035+.855*i)*w,.256*h,.076*w,.206*h),t,fg)
   else:imprint(im,(.075*w,.19*h,.85*w,.61*h),main,fg,font)
  else:
   if kind=='cross':
    x0=.057*w;y0=.16*h;s=.67*h
    for a in range(2):
     dx=.5*s*(.34 if a else 1);dy=.5*s*(1 if a else .34)
     d.rectangle((x0+s/2-dx,y0+s/2-dy,x0+s/2+dx,y0+s/2+dy),fill=tint(0x32e589))
    left=.238*w;right=.95*w
   else:left=.085*w;right=.915*w
   if kind=='badge':
    for j in (0.036,.964):
     d.ellipse((w*j-h*.045,h*.455,w*j+h*.045,h*.545),fill=tint(fg))
    frame(5,3,fg,6);frame(13,2,fg,12)
   elif kind=='neon':line(.024,.015);line(.915,.032);line(.961,.009)
   else:line(.961,.028)
   if minor and h>145:
    imprint(im,(left,.125*h,right-left,.533*h),main,fg,font,bg if kind=='badge' else None)
    imprint(im,(left+.025*w,.737*h,right-left-.05*w,.117*h),minor,fg,'msyhbd.ttc')
   else:
    imprint(im,(left,.155*h,right-left,.662*h),main,fg,font)
  im.save(folder/(name+'.png'))

