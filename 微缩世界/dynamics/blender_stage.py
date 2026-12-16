"""Write structural physics as ordinary editable Blender objects with local, fractional frame keys."""
from __future__ import annotations
from collections import defaultdict
import bpy,numpy as np
from kit import Batch,make,Nodes,bevel,rgb,keys_for,collection
from .breakage import cell_rest,footprint,crack_segments
from .math3 import *

def at(obj,position,rotation):
    obj.location=position;obj.rotation_mode='QUATERNION';obj.rotation_quaternion=rotation

def animate(obj,keys,fps,offset=0.):
    """No head-of-take interpolation before release. Keys use absolute seconds."""
    if not keys:return
    obj.rotation_mode='QUATERNION'
    frames=[(k[0]-offset)*fps+1 for k in keys]
    keys_for(obj,list(zip(frames,[k[1:4]for k in keys])),'location','碰撞')
    keys_for(obj,list(zip(frames,[k[4:8]for k in keys])),'rotation_quaternion','碰撞')

def visible(obj,start,end=None):
    """Visibility is stepped, even during subframe shutter samples."""
    for key in ('hide_render','hide_viewport'):
        for x,v in [(start-1.,True),(start,False)]+([]if end is None else [(end,True)]):
            setattr(obj,key,v);obj.keyframe_insert(data_path=key,frame=x,group='可见')
    if obj.animation_data:
        for fc in obj.animation_data.action.fcurves:
            if fc.data_path.startswith('hide_'):
                for kp in fc.keyframe_points:kp.interpolation='CONSTANT'

def materials(panel):
    category=panel['material']
    name=panel['id']
    base=rgb(panel['color'])
    main=make(name+' · 表层',base,.67)
    inner=make(name+' · 断面',base,.736)
    if category=='glass':
        Nodes(main).bsdf(Transmission_Weight=.815,IOR=1.489,Roughness=.081,Coat_Weight=.58)
        Nodes(inner).bsdf(Transmission_Weight=.488,IOR=1.49,Roughness=.186,Base_Color=rgb(0x99dedc))
        return main,inner
    for i,m in enumerate([main,inner]):
        g=Nodes(m)
        uv=g.node('TexCoord').outputs['UV']
        surf=g.noise(4.31 if not i else 23.,4.,uv)
        grains=g.noise(137.,3.5,uv)
        tint=g.node('ObjectInfo').outputs['Color']
        low=[k*(.61 if not i else .432)for k in base[:3]]
        high=[k*(1.11 if not i else 1.394)for k in base[:3]]
        col=g.ramp(surf,low,high,.319,.743)
        if category in ('timber','brick','tile'):col=g.mix(col,tint,.97,'MULTIPLY')
        col=g.mix(col,g.ramp(grains,(.441,)*3,(1.32,)*3),.384,'MULTIPLY')
        if panel.get('band')and not i:
            # Optional original painted stripe, sampled in unbroken metre-space UVs.
            lo,hi,pigment=panel['band']
            y=g.node('SeparateXYZ');g.set(y,'Vector',uv)
            mask=g.op('MULTIPLY',g.op('GREATER_THAN',y.outputs[1],lo),g.op('LESS_THAN',y.outputs[1],hi))
            col=g.mix(col,rgb(pigment),g.op('MULTIPLY',mask,g.ramp(surf,(.72,)*3,(.966,)*3)))
        g.bsdf(Base_Color=col,Roughness=.368 if category=='tile'and not i else .684,
               Normal=g.bump(grains,.369,.00174 if not i else .00344))
    return main,inner

def geometry(batch,panel,cell,main,inner,offset=(0,0,0)):
    if panel['layout']=='solid':
        verts=np.asarray(cell['vertices'])
        faces=cell['faces'];uv=[]
        for face in faces:
            p=verts[face]+cell['center']
            # Planar projections meet in the intact solid. The vertical coordinate is
            # continuous across cells so a painted stripe survives the fracture.
            n=np.cross(p[1]-p[0],p[2]-p[0])
            if abs(n[1])>max(abs(n[0]),abs(n[2])):q=p[:,[0,2]]+[0.,panel['size'][1]]
            else:q=p[:,[2 if abs(n[0])>abs(n[2])else 0,1]]
            uv.append(q.tolist())
        batch.add(verts+offset,faces,main,False,uv)
        ids=[batch.slot(main),batch.slot(inner)]
        batch.mids[-len(faces):]=[ids[int(x is not None)] for x in cell['neighbours']]
        return
    structured=panel['layout']in ('masonry','strips')
    verts=footprint(panel,cell,shrink=structured)
    n=len(verts)//2
    plus=np.asarray(cell['center'])
    faces=[tuple(range(n)),tuple(reversed(range(n,2*n)))]
    texture=[(verts[list(k)]+plus)[:,:2].tolist()for k in faces]
    for j in range(n):
        i=(j-1)%n
        faces.append((i,i+n,j+n,j))
        a,b=verts[i],verts[j]
        d=length(b-a);w=panel['depth']
        texture.append([(0,w),(0,0),(d,0),(d,w)])
    batch.add(verts+offset,faces,main,False,texture)
    batch.mids[-n:]=[batch.slot(inner)]*n

def seams(layer,panel,events,fps,offset,relief=None):
    """Rest cracks exist only while adjacent pieces share the panel's original space."""
    bins={}
    rng=np.random.default_rng(int(panel['seed'])&0xffffffff)
    masonry=panel['layout']=='masonry'
    color=0x352420 if masonry else 0x8bdee2 if panel['material']=='glass'else 0x272529
    ink=make(panel['id']+' · 裂纹',color,.622)
    for index,at0,link in crack_segments(panel,events):
        ends=[panel['cells'][link[q]]['release']for q in ['i','j']if link[q]is not None]
        end=min((k for k in ends if k is not None),default=None)
        if end is not None and end-at0<.5/fps:continue
        start=1+round((at0-offset)*fps)
        stop=None if end is None else 1+round((end-offset)*fps)
        batch=bins.setdefault((start,stop),Batch())
        u=np.array(link['a']);v=np.array(link['b'])
        side=unit((u-v)[::-1]*[-1.,1.])
        n=max(3,min(21,round(link['span']/.034)))
        width=.0017*min(1.,link['damage']+.3)
        for sign in (-1,1):
            if relief and link['j'] is not None:
                line=relief.trace(link,sign)
                z=sign*(panel['depth']*.5+.00024)
                batch.path([(x,y,z)for x,y in line],width*.76,ink,5)
                if len(line)>5 and rng.random()>.52:
                    # Taper a short side crack out towards the interior. Only add it
                    # to a surviving cell and constrain the tip to its surface.
                    which=panel['cells'][link['i']]
                    if which['release'] is None:
                        p=line[len(line)//2];end0=np.asarray(which['center'][:2])
                        direction=end0-p
                        if length(direction)>.033:
                            tip=p+direction*min(.054/length(direction),.473)
                            path=np.linspace(p,tip,6)
                            path[1:-1]+=rng.normal(0.,.0021,(4,2))
                            for k,(a,b)in enumerate(zip(path,path[1:])):
                                batch.rod((*a,z),(*b,z),width*(.57-.098*k),ink,5)
                continue
            points=[]
            for i,r in enumerate(np.linspace(0.,1.,n)):
                dev=0. if i==0 or i==n-1 else rng.normal(0,.0017 if masonry else .0034)
                p=(1-r)*u+v*r+dev*side
                points.append([p[0],p[1],sign*(panel['depth']*.5+.00026)])
            batch.path(points,width,ink,4)
    for (start,end),batch in bins.items():
        obj=batch.emit(panel['id']+' · 张裂',layer,False)
        at(obj,panel['center'],panel['rotation']);visible(obj,start,end)
    return len(bins)

def standard_prop(info,layer):
    if info['id']=='__ground__':return
    b=Batch()
    paint=info.get('color',0xe89537 if 'keys'in info else 0x728393)
    trim=info.get('appearance')!='plain'
    c=make('道具 · '+info['id'],paint,.392,.174,coat=.116)
    if info['shape']=='ball':
        if trim:
            # Ring paint is evaluated in object space, including when the body rolls.
            g=Nodes(c);coord=g.node('SeparateXYZ');g.set(coord,0,g.node('TexCoord').outputs['Generated'])
            x,y,z=coord.outputs
            def dist(a,u):return g.op('ABSOLUTE',g.op('SUBTRACT',a,u),0.)
            def edge(a,lo,hi):
                return g.op('MINIMUM',1.,g.op('MAXIMUM',0.,g.op('DIVIDE',g.op('SUBTRACT',hi,a),hi-lo)))
            r=edge(g.op('MINIMUM',dist(y,.22653),dist(y,.73798)),.008,.028)
            angle=g.op('ARCTAN2',g.op('SUBTRACT',.5,z),g.op('SUBTRACT',x,.5))
            cross=g.op('MULTIPLY',edge(dist(angle,.3366),.023,.068),edge(dist(y,.5),.222,.242))
            mask=g.op('MAXIMUM',r,cross)
            g.bsdf(Base_Color=g.mix(rgb(paint),rgb(0xffe2ad),mask),Roughness=.382,Normal=g.bump(g.noise(313.,2),.232,.00061))
        b.ell((0,0,0),info['radius'],c,64,47)
    elif info['shape']=='cylinder':
        r=info['radius'];d=info['length']*.5
        b.rod((0,-d,0),(0,d,0),r,c,42,smooth=False)
    elif trim and 'keys'in info and min(info['size'])>.16:
        x,y,z=info['size'];rim=make('箱盖 · 深灰涂装',0x303842,.476,.263)
        b.box((0,0,0),(x,y,z-.021),c)
        for sign in (-1.,1.):
            b.box((0,0,sign*(z*.5-.016)),(x+.008,y+.008,.032),rim)
            b.box((.016,sign*(y*.5+.007),z*.14),(min(.168,x*.69),.014,.046),0x222e37)
            b.box((sign*(x*.5+.002),0,.024),(.004,y*.54,z*.27),0xf1ead5)
            for v in (-1.,1.):
                for level,h in [(.024,.009),(.007,.004)]:
                    b.box((sign*(x*.5+.005),min(.036,y*.134)*v,level),(.002,min(.042,y*.18),h),0x374652)
        return b.emit(info['id'],layer,True,min(.0046,float(info.get('round',.004))))
    else:b.box((0,0,0),info['size'],c)
    return b.emit(info['id'],layer,True,float(info.get('round',0)))

def install(data,*,offset=0.,fps=None,prop_factory=None,panel_shader=None,show_cracks=True,relief=0.):
    """Accept a validated breakage.bake result. Unmoving cells share one mesh per panel."""
    fps=fps or data['fps']
    result={'panels':{},'props':{},'statics':{}}
    if data.get('terrain'):
        from .ground import Terrain
        result['terrain']=Terrain(data['terrain']).install(collection('可变地形'),fps,offset)
    for panel in data['panels']:
        name=panel['id']
        layer=collection('结构 · '+name)
        main,inner=(panel_shader or materials)(panel)
        fixed=Batch();members=[]
        structured=panel['layout']in ('masonry','strips')
        detail=None;front=None;switch=None
        releases=[x['release'] for x in panel['cells']if x['release'] is not None]
        if relief and panel['layout']!='solid' and not structured and releases and panel['material'] not in ('glass','timber'):
            from .fracture_surface import Relief
            detail=Relief(panel,relief)
            switch=1+(min(releases)-offset)*fps
            # Keep a pristine surface until actual separation. UVs match the intact panel.
            plain=Batch();plain.box((0,0,0),(*panel['size'],panel['depth']),main)
            front=plain.emit(name+' · 完整面',layer)
            at(front,panel['center'],panel['rotation'])
            visible(front,min(-999.,switch-2),switch)
        def add_cell(batch,cell,origin=(0,0,0)):
            if detail:detail.add(batch,cell,main,inner,origin)
            else:geometry(batch,panel,cell,main,inner,origin)
        for cell in panel['cells']:
            if cell['release'] is None:
                add_cell(fixed,cell,cell['center']);continue
            temp=Batch();add_cell(temp,cell)
            obj=temp.emit(name+' / '+str(cell['id']),layer)
            obj.color=(cell['tint'],)*3+(1.,)
            obj['release_time']=cell['release']
            base=cell_rest(panel,cell)
            at(obj,base[:3],base[3:])
            animate(obj,cell['keys'],fps,offset)
            if detail:visible(obj,switch)
            elif structured:
                bevel(obj,min(.00357,panel['depth']*.043),2)
            else:
                # No advance warning in the intact silhouette. Expose the interior only at release.
                bevel(obj,.001,1)
                mod=obj.modifiers[-1];mod.use_clamp_overlap=True
                frame=1+(cell['release']-offset)*fps
                mod.width=0.;mod.keyframe_insert(data_path='width',frame=frame-.16)
                mod.width=min(.0017,panel['depth']*.026);mod.keyframe_insert(data_path='width',frame=frame+.18)
            members.append(obj)
        anchor=fixed.emit(name+' · 锚固区',layer,True,.0034 if structured else 0.)
        if anchor:at(anchor,panel['center'],panel['rotation'])
        if anchor and detail:visible(anchor,switch)
        result['panels'][name]={'fixed':anchor,'moving':members,'intact':front}
        if show_cracks and panel['layout']!='solid':seams(layer,panel,data['events'],fps,offset,detail)
    layer=collection('物理 · 道具')
    for category in ('statics','props'):
        for item in data[category]:
            factory=prop_factory or standard_prop
            obj=factory(item,layer)
            if obj is None:continue
            at(obj,item['position'],item['rotation'])
            if 'keys'in item:animate(obj,item['keys'],fps,offset)
            result[category][item['id']]=obj
    return result

