"""Industrial wayfinding and props. All plates are procedural, rendered from local fonts."""
from pathlib import Path
from PIL import Image,ImageFont,ImageDraw
import numpy as np
from functools import lru_cache

def draw(where):
    where=Path(where);where.mkdir(exist_ok=True,parents=True)
    paper='#f4e9c8';coal='#182f37';blue='#12616a';red='#ce4b2c';amber='#ffb43d'
    fonts=Path('C:/Windows/Fonts')
    rng=np.random.default_rng(707)
    @lru_cache(maxsize=128)
    def font(size,en=False):
        return ImageFont.truetype(str(fonts/('bahnschrift.ttf'if en else 'msyhbd.ttc')),size)
    def start(w,h,bg):
        nonlocal im,d
        im=Image.new('RGB',(w,h),bg);d=ImageDraw.Draw(im)
    def text(x,y,string,size,pigment=paper,en=False,align='left'):
        f=font(size,en);a,b,c,e=d.textbbox((0,0),string,font=f)
        dx=0 if align=='left'else .5 if align=='center'else 1
        d.text((int(x-a-dx*(c-a)),int(y-b-.5*(e-b))),string,font=f,fill=pigment)
    def stripe(x,y,w,h,color):d.rectangle([x,y,x+w,y+h],fill=color)
    def icon(x,y,u,pigment):
        for k in range(3):
            a=y+k*u*.29
            d.polygon([(x,a),(x+u*.69,a),(x+u*.87,a-u*.15),(x+u,a+.01*u),(x+u*.78,a+u*.19),(x+.15*u,a+u*.19)],fill=pigment)
    def save(key,wear=.045):
        a=np.array(im).astype('f')
        h,w=a.shape[:2]
        stains=rng.normal(0.,wear*.39,(h,w,1))
        fade=rng.uniform(0,.073,(1,w,1))
        a*=(1.+stains-.38*fade)
        p=(np.minimum(np.linspace(0,1,h),np.linspace(1,0,h))<.072).astype('f')
        a-=rng.exponential(5.,(h,w,1))*p[:,None,None]
        out=Image.fromarray(np.clip(a,0,255).astype('u1'))
        out.save(where/(key+'.png'),compress_level=3)
    im=d=None
    start(1920,320,blue)
    d.rectangle([12,12,1907,307],outline=paper,width=5)
    icon(73,101,161,paper);stripe(279,51,4,221,'#afcfc6')
    text(352,137,'江 州 港 水 工 试 验 站',142)
    text(355,258,'JIANGZHOU   /   HYDRAULIC TEST FACILITY',40,'#b7ded1',True)
    text(1852,164,'07',227,amber,True,'right');save('station')
    start(870,320,paper)
    stripe(0,0,311,320,red);text(156,144,'07',207,paper,True,'center')
    text(156,286,'BAY',43,paper,True,'center')
    text(581,117,'荷载试验',110,coal,False,'center')
    stripe(360,202,462,4,coal)
    text(589,254,'LOAD   /   IMPACT',48,coal,True,'center');save('division')
    start(570,420,paper);stripe(0,0,570,122,red)
    text(285,62,'注意安全',84,paper,False,'center')
    text(285,206,'试验期间',66,coal,False,'center')
    text(285,301,'禁止入内',66,coal,False,'center')
    text(285,381,'KEEP  CLEAR',36,coal,True,'center');save('warning')
    start(630,270,coal)
    icon(27,69,161,amber);text(225,104,'港务试验',89,paper)
    text(227,209,'JIANGZHOU   ·   07',44,amber,True);save('patch',.16)
    start(780,340,paper)
    stripe(0,0,690,77,coal);text(28,41,'JZ   /   DROP TEST',44,paper,True)
    stripe(690,0,90,77,red);text(732,39,'B',48,paper,True,'center')
    text(28,197,'07',201,coal,True)
    stripe(309,104,4,196,coal)
    text(340,156,'试验配重',64,coal);text(736,152,'13 kg',56,red,True,'right')
    for j in range(67):
        x=339+j*6;width=int(rng.integers(1,5))
        stripe(x,222,width,59,coal)
    text(341,310,'JZ   07-138  /  1403',21,coal,True)
    save('cargo')
    start(676,332,blue)
    text(32,167,'JZ',188,paper,True);stripe(295,39,4,253,paper)
    text(339,117,'测试部',83,paper);text(339,226,'LAB 07',61,amber,True);save('logo')
    start(384,756,coal)
    text(192,160,'07',196,amber,True,'center');stripe(56,313,272,8,paper)
    text(191,470,'材 料',92,paper,False,'center');text(191,612,'检 验',92,paper,False,'center');save('vertical')
    start(576,220,paper)
    text(28,110,'02',154,coal,True)
    stripe(239,35,3,150,coal);text(277,72,'设备间',69,coal);text(275,162,'SERVICE',46,coal,True);save('door')
    start(860,200,'#245155')
    text(24,103,'水槽',91,paper)
    for i in range(27):
        x=277+i*21
        stripe(x,151 if i%5 else 119,3,48 if i%5 else 80,paper)
        if i%5==0:text(x,64,str(i*2),46,paper,True,'center')
    save('scale')
    start(960,156,coal)
    text(47,78,'试 验 区',85,amber)
    for i in range(6):
        x=483+70*i
        d.polygon([(x,23),(x+30,23),(x+70,78),(x+30,133),(x,133),(x+40,78)],fill=amber)
    save('direction')
    start(576,576,paper);stripe(0,0,576,576,coal)
    d.ellipse([22,22,554,554],outline=amber,width=14)
    text(284,253,'07',282,paper,True,'center')
    text(286,447,'JZ    L A B',48,amber,True,'center');save('id')
    start(612,762,'#e6e0cf')
    text(302,87,'岗 位 操 作 规 程',58,red,False,'center');stripe(45,152,516,5,red)
    for i in range(17):
        v=187+i*31;stripe(49,v,18,11,blue)
        x=80
        while x<540:
            w=int(rng.integers(12,58))
            stripe(x,v,min(558-x,w),10,coal);x+=w+int(rng.integers(4,11))
    save('sheet')

