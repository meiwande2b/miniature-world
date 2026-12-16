"""Modular harbour test bay. All dimensions in metres."""
from props import *
import optics
def lit(scene):
    # Low warm side light with a cool sky bounce.
    optics.daylight(scene,solar=(.864,.18,.743),power=5.964,warmth=0xffdeb4,haze=3.846,fill=.754,spin=4.52)
    scene.cycles.transparent_max_bounces=15
    scene.cycles.transmission_bounces=4
    scene.cycles.volume_bounces=1
    scene.cycles.sample_clamp_indirect=3.81
    scene.view_settings.exposure=.071
    scene.render.motion_blur_shutter=.34
    for position,dst,power,w,tint in [((1.7,-3.87,3.16),(-2,0,1.12),325,4.7,0xf8ebd8),((-3.46,1.33,3.47),(-1.,0,1.4),434,3.36,0xffefcd)]:
        spot=optics.lamp('软反射板',position,'AREA',power,tint,shape='DISK',size=w)
        spot.rotation_euler=(V(dst)-V(position)).to_track_quat('-Z','Y').to_euler()
def steel():
    return paint('墨绿铁漆',0x1e4d50,.413,.44),paint('旧黄护栏',0xe59731,.467,.28,.419,47.),paint('深青支架',0x243739,.518,.476),paint('金属件',0x9ba59f,.339,.863)
def panels():
    b=Batch();detail=Batch();r=random.Random(770)
    group=collection('07 / 翻修车间')
    green,yellow,iron,silver=steel()
    wall0=mapped('外墙浅灰','plaster_grey_04',2.07,0xd3cebb,.73,1.16,.812)
    glaze=mapped('青釉砖','concrete_tile_facade',1.26,0x449596,.881,.75,.539)
    siding=mapped('钢片','corrugated_iron_03',1.748,0x3c7776,.805,.785,.617)
    grime=mapped('工业锈','rusty_corrugated_iron',1.72,0xa26b4c,.47,1.,.762)
    rust=paint('赭红管',0x954f34,.537,.38,.423)
    concrete=mapped('梁柱','concrete_pavement_03',2.48,0x9b9187,.44,1.33,.777)
    under=paint('阴影墙',0x263436,.66)
    lights=[make('夹丝玻璃'+str(i),c,.276,.431,coat=.274)for i,c in enumerate([0x143439,0x304646,0x42575a,0x758281,0x20333a,0x263942])]
    gaps=paint('门槽',0x051e20,.48)
    b.box((0,5.514,2.618),(43,.936,5.452),wall0)
    b.box((0,4.99,.798),(43,.19,1.619),glaze)
    b.box((0,4.892,1.638),(41,.163,.061),green)
    b.box((0,4.913,.121),(41,.296,.24),concrete)
    for ix in range(-4,5):
        x=ix*4.48-1.51
        if ix in (-3,-1,0,2):
            # Recessed rolling shutters.
            b.box((x,4.811,1.697),(3.435,.208,3.399),gaps)
            b.box((x,4.682,1.692),(3.221,.069,3.292),siding)
            for j in range(43):
                z=.105+j*.076
                col=green if j%9 else iron
                detail.box((x,4.637,z),(3.192,.019,.019),col)
            for side in (-1,1):
                b.box((x+side*1.665,4.661,1.677),(.14,.222,3.352),green)
                b.box((x+side*1.603,4.543,1.66),(.038,.036,3.22),iron)
            b.box((x,4.592,3.362),(3.594,.31,.238),iron)
            b.box((x,4.601,.088),(3.42,.187,.087),silver)
            if ix==0:
                b.box((x,4.57,2.307),(1.666,.058,.627),iron)
                label(detail,(x,4.536,2.307),1.64,.599,plate('division'))
        elif ix in (-2,1,3):
            b.box((x+.58,4.778,1.221),(1.253,.136,2.47),iron)
            b.box((x+.58,4.671,1.211),(1.126,.067,2.349),green)
            b.box((x+.58,4.631,1.753),(.777,.037,.697),silver)
            b.box((x+.58,4.599,1.753),(.703,.042,.617),lights[1])
            detail.box((x+.58,4.572,1.75),(.715,.036,.028),iron)
            detail.box((x+.58,4.572,1.75),(.032,.036,.626),iron)
            detail.rod((x+.914,4.57,.929),(x+1.031,4.57,.929),.0155,silver)
            label(detail,(x+.564,4.621,1.202),.64,.247,plate('door'))
            label(detail,(x-.504,4.855,1.456),.509,.369,plate('warning'))
            label(detail,(x-1.176,4.794,1.524),.417,.52,plate('sheet'))
            b.box((x-1.173,4.842,1.528),(.47,.079,.578),silver)
        x0=x+2.24
        b.box((x0,4.643,2.392),(.352,.583,4.779),concrete)
        b.box((x0,4.616,.714),(.371,.603,1.397),green)
        b.box((x0,4.618,.221),(.477,.642,.447),under)
        for z in [.562,.854,1.148]:
            detail.box((x0,4.611,z),(.387,.627,.157),yellow)
        # Clerestory modules and folded sheet canopy.
        b.box((x,4.795,4.2),(4.084,.217,.908),iron)
        for i in range(7):
            for j in range(2):
                detail.box((x+(i-3)*.556,4.664,3.994+j*.422),(.511,.072,.377),r.choice(lights))
        b.box((x,4.173,3.74),(4.45,1.947,.137),grime,(.084,0,0))
        b.box((x,3.257,3.622),(4.477,.108,.205),green)
        detail.box((x,3.184,3.641),(4.478,.067,.038),yellow)
        for s in (-1,1):
            u=x+1.81*s
            detail.box((u,4.046,3.583),(.102,1.61,.11),iron)
            detail.rod((u,3.401,3.555),(u,4.64,2.853),.039,iron,6)
        b.box((x,3.962,3.53),(1.451,.135,.103),iron)
        detail.box((x,3.941,3.472),(1.286,.122,.032),glow(0xffefc5,2.36))
        for k in range(2):
            detail.cable((x-2.241,3.41,3.433-k*.084),(x+2.241,3.41,3.427-k*.093),.147+r.random()*.28,.011,iron,19)
        # Downpipes, refill meter, junction cabinet, anchor flanges.
        px=x0-.286
        detail.rod((px,4.365,.069),(px,4.365,3.626),.057,silver,18)
        for z in [.327,1.373,2.24,3.14]:
            detail.rod((px,4.365,z-.022),(px,4.365,z+.022),.072,iron,18)
            detail.box((px+.081,4.393,z),(.18,.083,.031),iron)
        if ix%2==0:
            px=x0+.455
            b.box((px,4.63,1.415),(.483,.364,.734),paint('开关箱',0x818879))
            detail.box((px,4.442,1.415),(.391,.038,.602),silver)
            for j in range(5):detail.box((px,4.417,1.31-.033*j),(.268,.016,.011),iron)
            detail.box((px-.129,4.407,1.531),(.038,.037,.078),0xe48225)
            detail.rod((px,4.63,.02),(px,4.63,1.067),.03,iron)
        else:
            b.box((x0,4.281,2.28),(.377,.096,.724),iron)
            label(detail,(x0,4.229,2.28),.353,.69,plate('vertical'))
    for i in range(3):
        y=3.11-.152*i;z=3.195+.164*i
        detail.rod((-18,y,z),(19,y,z),.075 if i else .108,[green,rust,silver][i],17)
        for j in range(-7,8):
            x=j*2.447+.62
            detail.rod((x-.038,y,z),(x+.038,y,z),.119 if not i else .099,iron,18)
    for x in [-8.901,.084,9.044]:
        b.box((x,3.476,2.911),(4.282,.136,.713),iron)
        label(detail,(x,3.402,2.911),4.236,.686,plate('station'))
    b.emit('库房 / 主体',group,True,.015)
    detail.emit('厂牌、管线、门窗与檐口',group,True)


def clutter():
    layer=collection('07 / 码头杂物')
    b=Batch();a=Batch();rng=random.Random(73123)
    green,yellow,iron,silver=steel()
    wood=paint('旧木',0x966443,.67,.032,.41,11.2)
    pallet=paint('栈板',0xaa825b,.723,.043,.319,86.)
    palette=[paint('周转箱'+str(i),c,.416,.087,.262)for i,c in enumerate([0xb85c2a,0x355e65,0x4a8883,0xafa58b,0xca9c4e])]
    fabric=paint('苫布',0x365f4a,.697,.0,.264)
    rubber=make('橡胶垫',0x1a262b,.646)
    def cargo_stack(x,y,yaw,count):
        with b.at((x,y,0),yaw):
            for j in range(7):b.box((0.,(j-3)*.131,.119),(1.216,.107,.031),pallet)
            for j in range(3):
                b.box(((j-1)*.465,0,.079),(.104,.895,.088),wood)
                b.box(((j-1)*.465,0,.018),(.12,.875,.029),pallet)
        h0=0
        for j in range(count):
            for i in (-1,1):
                for l in (-1,1):
                    with b.at((x,y,0),yaw):
                        with b.at((.279*i,.197*l,.309+j*.337),rng.uniform(-.036,.036)):
                            col=palette[rng.randrange(len(palette))];sz=(.534,.367,.317)
                            b.box((0,0,0),sz,col)
                            for h in [-.145,.139]:
                                b.box((0,0,h),(.555,.378,.026),col)
                            for k in (-1,1):
                                b.box((0,k*.184,.104),(.112,.011,.032),iron)
                                b.box((.197*k,0,0),(.032,.38,.333),col)
                    if l<0:
                        with a.at((x,y,0),yaw):
                            label(a,(.279*i,-.397,.311+j*.337),.183,.09,plate('logo'))
        if rng.random()<.52:
            with b.at((x,y,0),yaw):
                b.box((0,0,.174+count*.337),(1.138,.824,.079),fabric)
                for k in [-.33,.34]:b.box((k,0,.216+count*.337),(.046,.853,.012),iron)
    for x,y,k in [(-9,2.68,3),(-7.006,3.061,2),(-4.043,2.844,3),(-2.73,3.83,1),(.94,3.409,3),(2.388,3.568,1),(5.823,3.121,2),(8.241,2.676,3)]:
        cargo_stack(x,y,rng.uniform(-.227,.243),k)
    def drum(pos,index):
        col=palette[index%5]
        with a.at(pos):
            a.zloft([(z,0,0,r,r)for z,r in [(0,.252),(.019,.269),(.058,.273),(.76,.274),(.801,.268),(.818,.258)]],col,32)
            for j,z in enumerate([.032,.287,.537,.799]):
                a.torus((0,0,z),.274,.012,iron if j in (0,3)else col,'Z',36)
            a.rod((.123,0,.815),(.123,0,.839),.0357,silver,16)
            a.rod((-.132,0,.811),(-.132,0,.834),.0234,iron,16)
            label(a,(-.006,-.281,.43),.144,.078,plate('logo'))
    for j,p in enumerate([(-6.446,2.246,.0),(-5.882,2.33,0),(-5.717,2.864,0),(-.251,3.064,0),(-.814,3.141,0),(3.556,3.179,0),(4.172,3.33,0),(7.316,3.33,0)]):drum(p,j+2)
    # Utility trolley, cord reel and markings.
    for pos in [(-1.598,2.267,0),(4.818,2.11,0)]:
        with b.at(pos,-.115):
            b.box((0,0,.189),(1.011,.588,.071),green)
            b.box((0,0,.219),(.962,.553,.028),rubber)
            for side in (-1.,1.):
                b.rod((-.43,.237*side,.211),(-.511,.237*side,.904),.025,silver)
                for j in (-1,1):
                    at=(.364*j,.216*side,.085)
                    b.torus(at,.061,.0235,rubber,'Y',19)
                    b.rod((.364*j,.19*side,.085),(.364*j,.24*side,.085),.036,silver,14)
                    b.box((.364*j,.2*side,.126),(.061,.024,.106),iron)
            b.rod((-.511,.237,.904),(-.511,-.237,.904),.028,silver)
            b.rod((-.511,.179,.904),(-.511,-.179,.904),.032,iron)
            b.box((.19,0,.402),(.517,.407,.326),wood)
            for j in (-1,1):b.box((.19+.19*j,0,.402),(.028,.412,.341),iron)
    for px,py in [(-5.02,1.82),(.11,2.247),(4.674,3.45)]:
        for j in range(7):
            a.torus((px+.016*cos(2*j),py+.016*sin(j),.019+.026*j),.266+.022*sin(j*4.26),.017,iron,'Z',36)
        a.path([(px+.278+.56*t,py-.484*t*t,.014+.149*(1-t)**3)for t in np.linspace(0,1,18)],.0134,iron,7)
    for k in [-7.5,-4.625,-3.346,1.38,2.74,6.17]:
        p=(k,1.537,0)
        with b.at(p,rng.uniform(-.24,.24)):
            b.box((0,0,.024),(.263,.263,.047),rubber)
            for i in range(4):
                z=.048+.098*i;r=.097-.018*i
                b.rod((0,0,z),(0,0,z+.098),r,0xed692b if i in (0,1,3)else 0xf2e2c1,19,r2=r-.018)
    b.emit('集装箱、工装和地脚',layer,True,.0042);a.emit('周转标牌、胶管、油桶',layer)
def runway():
    layer=collection('07 / 跑道')
    b=Batch();d=Batch()
    green,yellow,iron,silver=steel()
    wet=mapped('潮湿地坪','asphalt_02',3.257,0x989789,.27,.542,.576,.493)
    stone=mapped('侧台','concrete_pavement_03',2.5,0xa2988a,.465,1.,.71,.218)
    mark=paint('地面 / 白线',0xe5d8c4,.641,.053,.618,44.)
    band=paint('标线磨耗',0xeeb031,.585,.042,.723,27.)
    b.box((0,.315,-.171),(52,3.854,.34),wet)
    b.box((0,3.493,-.137),(52,2.456,.273),stone)
    b.box((0,-3.965,-.148),(52,4.664,.285),stone)
    b.box((0,-1.619,-.041),(52,.035,.052),iron)
    for y in [-.932,1.325]:
        d.box((0,y,0),(33,.052,.0012),band)
        d.box((0,y+.072,0),(33,.011,.0011),mark)
    for i in range(-30,31):
        x=i*.49+.3
        d.box((x,1.249,0),(.022,.127 if i%2 else .206,.00091),mark)
        d.box((x,-1.236,.00067),(.339,.039,.00086),mark)
    # A machined drain with individual grate slots, bevels and sunlit fasteners.
    for i in range(-14,14):
        x=i*1.045
        b.box((x,-1.444,-.023),(1.02,.239,.047),iron)
        for j in range(26):
            d.box((x+(j-12.5)*.0381,-1.444,.0017),(.018,.156,.0034),0x101717)
        for s in (-1,1):
            d.box((x,-1.444+s*.103,.0027),(1.022,.022,.0043),silver)
            for k in (-1,1):d.rod((x+k*.472,-1.444+s*.094,.002),(x+k*.472,-1.444+s*.094,.006),.0078,iron,7)
    for x in [.57,-6.492,-3.413,3.677]:
        for sign in [-1,1]:
            for side in [-1,1]:
                d.box((x+sign*.284,side*.315,0.),(.169,.032,.0014),band)
                d.box((x+sign*.354,side*.245,0.),(.029,.159,.0013),band)
    for i in range(-5,6):
        x=i*2.108
        b.box((x,-2.711,.202),(.136,.133,.415),yellow)
        b.box((x,-2.711,.045),(.262,.267,.09),iron)
        b.box((x,-2.711,.291),(.142,.142,.06),iron)
        if i!=5:d.rod((x,-2.71,.371),(x+2.108,-2.71,.371),.034,green,11)
    b.emit('车间外沿与路面',layer,True,.0073)
    d.emit('测距线与排水槽',layer)

