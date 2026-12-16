from props import *
from dynamics.blender_stage import animate
from dynamics import blender_stage
from dynamics.math3 import step
from yard import steel
def basin():
    layer=collection('07 / 试验台')
    green,yellow,iron,silver=steel()
    b=Batch();a=Batch()
    tile=mapped('水池 / 青砖','concrete_tile_facade',.825,0x659191,.876,.613,.501)
    stone=mapped('水池 / 防滑石','concrete_pavement_03',2.58,0x847d6f,.401,.74,.619,.452)
    pad=paint('水池 / 横梁',0x246570,.447,.486)
    black=paint('耐磨软垫',0x182b31,.616,.121)
    bolts=paint('黑锌栓',0x384045,.317,.629)
    b.box((0,0,-.052),(3.6,2.888,.103),tile)
    for sign in [-1,1]:
        b.box((sign*1.794,0,.098),(.074,2.881,.319),tile)
        b.box((0,sign*1.451,.098),(3.625,.092,.319),tile)
        b.box((sign*1.791,0,.263),(.123,2.981,.029),silver)
        b.box((0,sign*1.456,.263),(3.712,.124,.029),silver)
        b.box((sign*6.851,0,.101),(10.,10.,.323),stone)
        b.box((0,sign*3.518,.101),(3.71,4.,.323),stone)
        for j in range(-6,7):
            x=j*.286
            b.box((x,sign*1.321,.0),(.136,.022,.007),0xf3e6bf)
            b.box((x,sign*1.561,.266),(.141,.036,.002),yellow)
        # Load frame and foundation plates.
        x=sign*.872
        b.box((x,0,.491),(.073,1.15,.079),pad)
        b.box((0,sign*.579,.491),(1.84,.076,.079),pad)
        a.box((0,sign*.572,.5361),(1.854,.101,.0131),silver)
        a.box((x,0,.535),(.107,1.216,.016),silver)
        for y in [-.569,.569]:
            b.box((x,y,.234),(.066,.066,.457),iron)
            b.box((x,y,.043),(.187,.177,.082),pad)
            b.box((x,y,.412),(.113,.114,.096),green)
            a.rod((x,y,.538),(x,y,.55),.019,bolts,6)
            for k in (-1,1):
                a.rod((x+k*.061,y,.077),(x+k*.061,y,.095),.013,silver,8)
            a.rod((x,y,.213),(x-sign*.184,y,.457),.016,pad,10)
        for side in (-1,1):
            a.rod((sign*.69,side*.576,.533),(sign*.69,side*.576,.546),.011,iron,8)
        stripes(a,(0,sign*.618,.492),(1.731,.064),step=.065,vertical=True)
        # Linear guide and support posts for the drop mechanism. Clear central view.
        x=sign*1.164
        b.box((x,.284,.972),(.138,.188,1.941),pad)
        b.box((x,.284,.127),(.277,.327,.252),iron)
        b.box((x,.284,.338),(.217,.271,.221),yellow)
        b.box((x,.175,1.107),(.108,.036,1.361),black)
        b.box((x,.147,1.135),(.047,.032,1.372),silver)
        for z in np.linspace(.51,1.791,11):
            a.rod((x,.119,z),(x,.145,z),.009,bolts,6)
        a.box((x,.165,1.372),(.147,.081,.287),yellow)
        a.box((x,.115,1.371),(.086,.033,.084),iron)
        label(a,(x,.096,1.371),.078,.076,plate('id'))
        b.box((x,.284,1.883),(.192,.262,.222),iron)
        a.cable((x,.37,1.764),(x*1.327,.88,.19),.455,.017,black,16)
        a.cable((x-.033,.341,1.63),(x*1.278,.88,.19),.347,.013,pad,22)
    b.box((0,.28,1.932),(2.49,.224,.142),pad)
    b.box((0,.151,1.934),(2.177,.065,.108),yellow)
    stripes(a,(0,.116,1.938),(2.093,.093),step=.1,vertical=True)
    label(a,(0,.126,1.864),.484,.087,plate('direction'))
    for x in np.linspace(-1.634,1.634,9):
        a.rod((x,1.781,.26),(x,1.781,.872),.022,green,12)
        a.rod((x,1.781,.258),(x,1.781,.336),.047,iron,12)
    for z in [.544,.862]:
        a.rod((-4.777,1.781,z),(4.777,1.781,z),.0284,yellow,12)
    b.box((-.761,1.725,.669),(.66,.063,.283),iron)
    label(a,(-.761,1.691,.669),.645,.259,plate('division'))
    b.box((.616,1.718,.654),(.951,.058,.234),green)
    label(a,(.616,1.683,.654),.909,.214,plate('scale'))
    for j in range(7):
        a.box((.0,(j-3)*.394,.003),(.067,.213,.004),0xf5c546)
    for x in (-.42,.42):
        for i in range(-7,8):a.box((x,i*.176,.001),(.021,.103,.004),green)
    b.emit('水槽 / 固定墙和滑轨',layer,True,.008)
    a.emit('水槽 / 警戒线和引导标',layer,True)
def dropper():
    layer=collection('07 / 落箱机构')
    green,yellow,iron,silver=steel()
    b=Batch()
    for x in (-.32,.32):
        b.box((x,.032,1.841),(.088,.423,.127),iron)
        b.box((x,-.061,1.776),(.126,.191,.116),green)
        b.rod((x,-.028,1.674),(x,-.028,1.797),.032,silver,16)
    b.box((.032,0,1.694),(1.129,.224,.102),iron)
    b.box((.032,-.121,1.697),(1.104,.048,.077),yellow)
    b.box((.032,-.155,1.688),(.382,.024,.095),green)
    label(b,(.032,-.169,1.688),.351,.061,plate('direction'))
    b.emit('落箱器 / 承台',layer,True,.005)
    pivot=.032
    for sign in (-1,1):
        x=pivot+sign*.184
        b=Batch()
        b.box((x,.028,1.475),(.046,.205,.351),green)
        b.box((x,.028,1.559),(.056,.231,.117),yellow)
        b.box((x-sign*.024,.028,1.458),(.008,.174,.097),iron)
        b.box((x,.028,1.636),(.088,.252,.082),silver)
        b.rod((x,-.108,1.556),(x,-.08,1.556),.027,iron,14)
        b.rod((x,-.115,1.556),(x,-.107,1.556),.0152,silver,7)
        arm=b.emit('落箱器 / 夹爪',layer,True,.005)
        # The physical release at sample 31.5 is reflected in the visible guides.
        def offset(f):
            t=np.clip((f-30.5)/12.,0.,1.);u=np.clip((f-3)/20,0.,1.)
            return [sign*.259*t*t*(3-2*t)-.352*(1-u*u*(3-2*u)),0.,0.]
        keys_for(arm,[(i,offset(i))for i in range(1,46)],'location')
        b=Batch();b.cable((x+.01,.014,1.802),(x+sign*.247,.111,1.863),.086,.012,iron,12)
        b.emit('落箱器 / 导线',layer)
    m=make('释放信号',0xf59244,.25,.1,1.26,.2)
    n=Nodes(m);lamp=n.bs.inputs['Emission Color']
    for f,col in [(1,0xff511b),(30,0xff511b),(31,0xd9ffb0),(41,0x85fdab),(72,0xff9133),(180,0xe8ac62)]:
        lamp.default_value=rgb(col);lamp.keyframe_insert(data_path='default_value',frame=f)
    b=Batch()
    for x in [-.449,.449]:b.box((x,-.153,1.693),(.057,.017,.022),m)
    b.emit('信号灯',layer,True,.007)
    # After the clamp opens the carriage parks over the rear support beam.
    carriage=linked('回撤滑座',None,layer)
    for child in list(layer.objects):
        if child!=carriage:child.parent=carriage
    keys_for(carriage,[(i,(0.,.32*float(step(52,99,i)),0.))for i in range(52,101)],'location')
def test(data):
    import optics
    basin();dropper()
    for sign in (-1,1):
        pos=(sign*.715,.064,.328)
        lamp=optics.lamp('水槽 / 检视灯',pos,'AREA',7.58,0xb0eafa,shape='RECTANGLE',size=.745,size_y=.047)
        lamp.rotation_euler=(V((-.17*sign,.0,.154))-V(pos)).to_track_quat('-Z','Y').to_euler()
        lamp.visible_camera=False
    def factory(obj,layer):
        if obj['id']=='case07':return cargo(layer)
    return blender_stage.install(data,prop_factory=factory,relief=1.14)

