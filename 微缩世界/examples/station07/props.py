"""Reusable test cargo, custom livery and studio workwear."""
from pathlib import Path
from kit import *
from dynamics.attachments import bind_prop,patch
from dynamics.blender_actor import Actor
from dynamics.library import ACTORS
import numpy as np

LETTERS=Path.cwd()/'letters'
def paint(name,base,rough=.44,metal=.23,amount=.19,scale=37.,sheen=.0):
    if name in MATS:return MATS[name]
    m=make(name,base,rough,metal,coat=sheen)
    g=Nodes(m);pos=g.node('TexCoord').outputs['Object']
    q=g.noise(scale*.19,4.8,pos)
    a=rgb(base)
    f=g.ramp(q,[x*(1.-amount)for x in a[:3]],[x*(1.+amount*.66)for x in a[:3]],.274,.739)
    grime=g.noise(scale,3.35,pos)
    c=g.mix(f,g.ramp(grime,(.591,.58,.563),(1.16,1.24,1.28)),.22,'MULTIPLY')
    g.bsdf(Base_Color=c,Normal=g.bump(grime,.314,.0013))
    return m
def plate(tag,rough=.573):
    name='铭牌 / '+tag
    if name in MATS:return MATS[name]
    m=make(name,0xeee5c9,rough,.081);g=Nodes(m)
    co=g.uvimg(LETTERS/(tag+'.png'));g.bsdf(Base_Color=co,Normal=g.bump(g.noise(211.,3),.136,.0005))
    return m
def label(b,pos,w,h,material,angle=0.):
    # Read from -Y. Rotation around Z allows mounting to the end of an object.
    x,y,z=pos;u=V((cos(angle)*w*.5,sin(angle)*w*.5,0));n=V((0,0,h*.5));o=V(pos)
    b.plane([o-u-n,o+u-n,o+u+n,o-u+n],material,[(0,0),(1,0),(1,1),(0,1)])
def cap(b,pos,w,h,material):
    x,y,z=pos
    b.plane([(x-w*.5,y-h*.5,z),(x+w*.5,y-h*.5,z),(x+w*.5,y+h*.5,z),(x-w*.5,y+h*.5,z)],material,[(0,0),(1,0),(1,1),(0,1)])
def stripes(b,position,size,yaw=0,step=.122,c1=0xf1aa32,c2=0x1b2629,vertical=False):
    w,h=size
    with b.at(position,(pi/2 if vertical else 0,0,yaw)):
        b.plane([(-w/2,-h/2,0),(w/2,-h/2,0),(w/2,h/2,0),(-w/2,h/2,0)],c1)
        i=-w/2-step
        def trim(poly,axis,sign):
            out=[]
            for a,c in zip(poly,poly[1:]+poly[:1]):
                aa=sign*(a[0]-axis);cc=sign*(c[0]-axis)
                if aa>=0:out.append(a)
                if aa*cc<0:out.append((axis,a[1]+aa/(aa-cc)*(c[1]-a[1]),.00053))
            return out
        while i<w/2:
            p=[(i,-h/2,.00053),(i+step,-h/2,.00053),(i+step+.68*h,h/2,.00053),(i+.68*h,h/2,.00053)]
            p=trim(trim(p,-w/2,1),w/2,-1)
            if len(p)>2:b.plane(p,c2)
            i+=2*step

def cargo(layer,name='07 / 校验箱'):
    # Identical geometry in the IK and drop rigs.
    b=Batch()
    body=paint('琥珀色树脂',0xe9791d,.358,.184,.16,127.,.174)
    rim=paint('耐磨包角',0x29302d,.474,.153,.13,116.)
    handle=make('黑橡胶',0x161c1e,.684,.0)
    hi=paint('银锌扣',0x98a6a5,.281,.687,.142,186.)
    orange=make('壳体亮边',0xf99424,.391,.216)
    from prepare import RAIL,HEIGHT,BOX
    b.box((0,0,0),(.306,.21,.266),body)
    # Room for fingertips behind the grip. Full-depth corner guards keep the handles recessed.
    for i in (-1,1):
        b.box((i*.134,0,0),(.038,.318,.263),body)
        b.box((0,i*.131,-.108),(.249,.056,.042),body)
        b.box((0,i*.131,.11),(.249,.056,.037),body)
        b.box((0,i*.106,0),(.216,.004,.191),rim)
    for side in (-1,1):
        z=side*.127
        b.box((0,0,z),(.32,.328,.025),rim)
        b.box((0,0,z-side*.02),(.311,.321,.009),orange)
        origin=RAIL.centre(BOX,'l' if side>0 else 'r',HEIGHT)
        half=RAIL.axis()*RAIL.half_span
        b.rod(origin-half,origin+half,RAIL.radius,handle,20)
        for end in [-1.,1.]:
            u=origin+half*end
            b.rod(u-[0.,.05*side,0.],u,RAIL.radius*.91,hi,16)
            b.rod(u-RAIL.axis()*.008,u+RAIL.axis()*.008,RAIL.radius*1.14,orange,16)
            b.rod(u+[0.,.011*side,0.],u+[0.,.017*side,0.],.008,hi,6)
            for j in (1,2,3):
                k=u-RAIL.axis()*(.0091+.0031*j)*end
                b.rod(k-.00068*RAIL.axis(),k+.00068*RAIL.axis(),RAIL.radius*1.02,rim,16)
        label(b,(.0,side*.1601,-.106),.117,.032,plate('cargo'),0 if side<0 else pi)
        label(b,(side*.1537,0,.006),.155,.063,plate('logo'),pi/2 if side>0 else -pi/2)
        for k in (-1,1):
            b.box((side*.142,k*.146,0),(.026,.028,.228),orange)
            b.box((side*.093,k*.161,.096),(.037,.009,.053),rim)
            b.box((side*.093,k*.166,.098),(.026,.005,.039),hi)
            b.box((side*.093,k*.169,.1),(.017,.002,.008),handle)
            b.box((side*.125,k*.125,.141),(.056,.058,.014),rim)
            for sig in [-1,1]:
                b.box((side*.138,k*.14,sig*.13),(.047,.054,.035),rim)
                b.rod((side*.138,k*.14,sig*.1455),(side*.138,k*.14,sig*.148),.0041,hi,8)
        for k in range(4):
            b.box((side*.128,(k-1.5)*.049,.14),(.034,.017,.006),rim)
    b.box((0,0,.136),(.213,.262,.011),rim)
    cap(b,(0,0,.1419),.156,.07,plate('cargo'))
    obj=b.emit(name,layer,True);bevel(obj,.0025,3).modifiers[-1].use_clamp_overlap=True
    return obj

def helmet(actor):
    rig=actor.rig
    z=.5*(actor.human.landmarks['joint-l-eye'][2]+actor.human.landmarks['joint-r-eye'][2])
    h=rig.height/1.812
    x=rig.head['head'][0]-.007*h
    b=Batch();amber=paint('安全帽｜琥珀聚合物',0xf9a723,.294,.094,.083,130,.418)
    edge=make('帽沿阴影',0x583715,.37,.272);trim=make('反光嵌条',0xf7e0ae,.223,.42)
    black=make('透气孔',0x212625,.561,.12)
    with b.at((x,0,z),0,h):
        b.zloft([(.037,0,0,.132,.102),(.039,.003,0,.136,.106),(.049,0,0,.135,.105),
            (.064,-.005,0,.131,.101),(.094,-.009,0,.121,.094),(.115,-.011,0,.104,.084),
            (.135,-.01,0,.072,.059),(.142,-.008,0,.039,.033),(.143,-.007,0,.013,.012)],amber,48,1.0)
        def brim(a,outer):
            ux=cos(a);uy=sin(a);extension=max(0,ux)**3
            return (ux*(.132+.011*outer)+.048*extension*outer,uy*(.102+.013*outer),.041-.017*outer*extension)
        for i in range(52):
            t=i*TAU/52;k=(i+1)*TAU/52
            l=brim(t,0);r=brim(k,0);p=brim(t,1);q=brim(k,1)
            b.plane([l,p,q,r],amber)
            b.plane([p,(p[0],p[1],p[2]-.004),(q[0],q[1],q[2]-.004),q],amber)
            b.plane([(p[0],p[1],p[2]-.004),l,r,(q[0],q[1],q[2]-.004)],edge)
        # Longitudinal reinforcing ribs with a slight crown.
        for sign in (-1,1):
            pts=[(-.009+.108*cos(t),.024*sign,.069+.073*sin(t))for t in np.linspace(.232,2.929,28)]
            b.path(pts,.0048,amber,9)
            for i in range(4):
                b.box((-.049+i*.018,sign*(.099+.002*sin(i*.71)),.071),(.012,.0027,.0044),black)
            b.box((-.014,.105*sign,.053),(.077,.003,.0074),trim)
            b.box((.026,.098*sign,.077),(.037,.014,.035),amber)
            label(b,(.026,.1051*sign,.077),.034,.032,plate('id'),0. if sign<0 else pi)
        b.box((-.131,0,.023),(.022,.081,.016),black)
        b.rod((-.146,0,.021),(-.137,0,.021),.013,amber,14)
    hat=b.emit('作业帽 / 07',actor.group,True)
    return bind_prop(hat,actor.arm,'head')
def worker(take,detail=1):
    actor=Actor(ACTORS['crew'][1],name='07 号试验员',detail=detail)
    # Preserve the garment's stitching and painted seams when changing the textile dye.
    mat=actor.objects['male_worksuit01'].data.materials[0]
    g=Nodes(mat)
    tex=next(t for t in g.n if t.type=='TEX_IMAGE'and t.label=='底色')
    rgb0=tex.outputs[0]
    separate=g.node('SeparateXYZ');g.set(separate,0,rgb0)
    difference=g.op('SUBTRACT',separate.outputs[2],separate.outputs[0])
    dye=g.ramp(difference,(0.,0.,0.),(1.,1.,1.),.018,.132)
    cloth=g.mix(rgb0,(.103,.247,.229,1.),1.,'MULTIPLY')
    cotton=g.mix(rgb0,(.831,.782,.643,1.),1.,'MULTIPLY')
    g.bsdf(Base_Color=g.mix(cotton,cloth,dye))
    helmet(actor)
    patch(actor,'07 / 胸章',(.255,-.037,1.245),[0,1,0],[0,0,1],.083,.035,plate('patch'),relief=.0034)
    patch(actor,'07 / 背章',(-.217,0,1.371),[0,-1,0],[0,0,1],.193,.077,plate('patch'),relief=.0029)
    actor.animate(take)
    return actor
