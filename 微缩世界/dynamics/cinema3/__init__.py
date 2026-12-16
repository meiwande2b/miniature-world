"""Cinema3 lighting for Cycles. Coordinates in metres, angles in degrees, Z up.
The baked project has no external environment maps or render-time scripts.
"""
from __future__ import annotations

import math
import json
from pathlib import Path
from functools import lru_cache


@lru_cache(maxsize=1)
def _palette():
    return json.loads(Path(__file__).with_name('palettes.json').read_bytes())


def defaults(look='studio'):
    """A fresh parameter set matching Cinema3.defaults in the WebGL2 renderer."""
    return dict(_palette().get(look, _palette()['studio'])['params'])


def resolve(look):
    if isinstance(look,str):
        look={'look':look}
    look=look or {}
    out=defaults(look.get('look','studio'))
    limits=dict(exposure=(-3.,3.),key=(0.,3.),fill=(0.,3.),rim=(0.,3.),
                azimuth=(-360.,360.),elevation=(3.,89.),fog=(0.,.18),bloom=(0.,1.),
                grain=(0.,1.),softness=(.05,2.5),contrast=(.5,1.6),saturation=(0.,2.),
                vignette=(0.,1.))
    for key,(low,high) in limits.items():
        v=look.get(key)
        if isinstance(v,(float,int)) and math.isfinite(v):
            out[key]=min(high,max(low,float(v)))
    if look.get('ground') in ('grid','concrete','wet','dark'):
        out['ground']=look['ground']
    out['composite']=look.get('composite',True)
    return out


def _rgb(rgb):
    if isinstance(rgb,int):
        rgb=[((rgb>>k)&255)/255. for k in (16,8,0)]
    if len(rgb)!=3 or not all(math.isfinite(k) for k in rgb):
        raise ValueError('lamp colour needs three finite components')
    return tuple(max(0.,min(1.,v))**2.2 for v in rgb)


def _scale(color,k):
    return tuple(float(c)*k for c in color[:3])


class _Graph:
    """Small node builder. All colour values accepted by the graph are scene linear."""
    def __init__(self,tree):
        self.tree=tree
        tree.nodes.clear()

    def new(self,name,x,y,label=''):
        node=self.tree.nodes.new(name)
        node.location=(x,y)
        if label:
            node.label=label
        return node

    def socket(self,n,k,v):
        if hasattr(v,'is_output'):
            self.tree.links.new(v,n.inputs[k])
        else:
            if isinstance(v,(tuple,list)) and len(v)==3 and n.inputs[k].type=='RGBA':
                v=(*v,1.)
            n.inputs[k].default_value=v

    def op(self,op,left,right,x,y):
        m=self.new('ShaderNodeMath',x,y)
        m.operation=op
        self.socket(m,0,left)
        if right is not None:
            self.socket(m,1,right)
        return m.outputs[0]

    def mix(self,a,b,weight,x,y,mode='MIX'):
        m=self.new('ShaderNodeMixRGB',x,y)
        m.blend_type=mode
        for j,k in enumerate([weight,a,b]):
            self.socket(m,j,k)
        return m.outputs[0]

    def ramp(self,field,lo,hi,x,y,label=''):
        m=self.new('ShaderNodeValToRGB',x,y,label)
        m.color_ramp.interpolation='EASE'
        for item,pair in zip(m.color_ramp.elements,[lo,hi]):
            item.position=pair[0]
            value=pair[1]
            if isinstance(value,(int,float)):
                value=(value,)*3
            item.color=(*value,1.)
        self.socket(m,0,field)
        return m.outputs['Color']


def _sky(scene,s,p):
    import bpy
    # Reapplication in the same shot updates this graph but leaves any prior
    # user-authored world datablock intact.
    if not scene.world or not scene.world.get('miniature3_sky') or scene.world.users>1:
        scene.world=bpy.data.worlds.new('微缩世界 · 天空照明')
        scene.world['miniature3_sky']=True
    world=scene.world
    world.use_nodes=True
    graph=_Graph(world.node_tree)
    mapping=graph.new('ShaderNodeTexCoord',-1100,160)
    axes=graph.new('ShaderNodeSeparateXYZ',-880,160)
    graph.socket(axes,0,mapping.outputs['Generated'])
    z=axes.outputs['Z']
    visible=graph.ramp(z,(0.,p['lower']),(.72,p['upper']),-640,128,'地平线至天顶')
    hemi=graph.op('MULTIPLY_ADD',z,.5,-840,-180)
    hemi.node.inputs[2].default_value=.5
    bounce=graph.mix(_scale(p['bounce'],.52),_scale(p['fill'],.76),hemi,-570,-164)
    path=graph.new('ShaderNodeLightPath',-620,-430)
    light=graph.mix(_scale(p['bounce'],.24),bounce,.919,-285,-157)
    visible=graph.mix(light,visible,path.outputs['Is Camera Ray'],-92,134)
    sky=graph.new('ShaderNodeBackground',110,134,'可见天幕与环境补光')
    graph.socket(sky,'Color',visible)
    graph.socket(sky,'Strength',s['fill'])
    output=graph.new('ShaderNodeOutputWorld',324,134)
    graph.socket(output,'Surface',sky.outputs[0])
    return world


def _deck_material(slot,s,p):
    import bpy
    if not slot.data.materials:
        slot.data.materials.append(bpy.data.materials.new('场地 · 地坪'))
    m=slot.data.materials[0]
    m.use_nodes=True
    g=_Graph(m.node_tree)
    out=g.new('ShaderNodeOutputMaterial',790,75)
    bs=g.new('ShaderNodeBsdfPrincipled',495,75)
    g.socket(out,'Surface',bs.outputs[0])
    geo=g.new('ShaderNodeNewGeometry',-1550,245)
    pos=geo.outputs['Position']
    def noise(scale,detail,y):
        n=g.new('ShaderNodeTexNoise',-1290,y)
        g.socket(n,'Vector',pos)
        g.socket(n,'Scale',scale)
        g.socket(n,'Detail',detail)
        g.socket(n,'Roughness',.571)
        return n.outputs['Fac']
    base=p['ground']
    wet=s['ground']=='wet'
    if s['ground']=='dark':
        base=_scale(base,.206)
    if wet:
        base=_scale(base,.667)
    m.diffuse_color=(*base,1.)
    macro=noise(.912,4.,452)
    grit=noise(73.,2.37,46)
    grain=g.ramp(grit,(.176,_scale(base,.666)),(.82,_scale(base,1.245)),-610,-33,'骨料色差')
    tint=g.ramp(macro,(.163,.58),(.867,1.13),-610,269,'地面明暗')
    shade=g.mix(grain,tint,.83,-249,302,'MULTIPLY')
    lines=s['ground']=='grid'
    if s['ground']!='dark':
        split=g.new('ShaderNodeSeparateXYZ',-1300,-344)
        g.socket(split,'Vector',pos)
        widths=1. if lines else .444
        seams=[]
        for k,y in enumerate((-353,-574)):
            v=g.op('MULTIPLY',split.outputs[k],widths,-1094,y)
            f=g.op('PINGPONG',v,.5,-900,y)
            seams.append(f)
        limit=g.op('MINIMUM',*seams,-710,-368)
        line=g.ramp(limit,(0.,1.),(.00376 if lines else .00162,0.),-517,-331,'网格' if lines else '伸缩缝')
        shade=g.mix(shade,_scale(base,2.14 if lines else .322),line,5,263)
    if wet:
        pool=g.ramp(macro,(.384,.048),(.558,.932),-300,-130,'积水覆盖')
        roughness=g.mix((.797,)*3,(.122,)*3,pool,12,-8)
        g.socket(bs,'Coat Weight',pool)
        g.socket(bs,'Coat Roughness',.084)
        height=g.mix(grit,macro,pool,-33,-342)
        shade=g.mix(shade,(.524,.634,.697),pool,220,309,'MULTIPLY')
    else:
        roughness=.869 if s['ground']!='dark' else .524
        height=grit
    bump=g.new('ShaderNodeBump',196,-168,'细微起伏')
    g.socket(bump,'Height',height)
    g.socket(bump,'Strength',.287)
    g.socket(bump,'Distance',.0017)
    g.socket(bs,'Base Color',shade)
    g.socket(bs,'Roughness',roughness)
    g.socket(bs,'Normal',bump.outputs['Normal'])


def _deck(rig,center,level,extent,s,p):
    import bpy
    # One connected mesh avoids z-fighting in wide shots. Studio ground blends
    # into a curved backdrop. The dock uses a broad continuous outdoor surface.
    floor=rig.object('floor','场地 · 地坪',lambda name:bpy.data.meshes.new(name))
    geo=floor.data
    geo.clear_geometry()
    radius=max(12.,extent*.825+3.) if s['look']=='studio' and extent<5. else max(120.,2.*extent)
    smooth=s['look']=='studio' and extent<5.
    n=112 if smooth else 24
    ring=[(math.cos(j*math.tau/n),math.sin(j*math.tau/n)) for j in range(n)]
    rows=[(radius,0.)]
    if smooth:
        for j in range(1,13):
            a=math.pi*.5*j/12.
            rows.append((radius+4.3*math.sin(a),4.3*(1.-math.cos(a))))
        rows.append((radius+4.3,58.))
    vertices=[(x*r,y*r,h) for r,h in rows for x,y in ring]
    faces=[tuple(range(n))]
    for j in range(1,len(rows)):
        for i in range(n):
            a=(j-1)*n+i
            b=(j-1)*n+(i+1)%n
            faces.append((a,a+n,b+n,b))
    geo.from_pydata(vertices,[],faces)
    geo.update()
    if smooth:
        for f in geo.polygons:
            f.use_smooth=True
    floor.location=(center[0],center[1],level-.00036)
    _deck_material(floor,s,p)
    return floor


class _LightRig:
    def __init__(self,scene):
        import bpy
        group=next((g for g in scene.collection.children if g.get('miniature3_light_rig')),None)
        if not group:
            group=bpy.data.collections.new('微缩世界 3.0 · 灯光与地面')
            group['miniature3_light_rig']=True
            scene.collection.children.link(group)
        self.collection=group
        self.used=set()
        self.slots={o['miniature3_role']:o for o in group.objects if 'miniature3_role' in o}

    def object(self,role,name,create):
        import bpy
        o=self.slots.get(role)
        if o is None:
            o=bpy.data.objects.new(name,create(name))
            self.collection.objects.link(o)
            o['miniature3_role']=role
        o.hide_viewport=o.hide_render=False
        self.used.add(role)
        return o

    def lamp(self,role,name,kind,location,energy,color,direction=None,size=None):
        from mathutils import Vector
        import bpy
        o=self.object(role,name,lambda name:bpy.data.lights.new(name,kind))
        peak=max(1.,max(color))
        lamp=o.data
        lamp.energy=max(0.,energy)*peak
        lamp.color=_scale(color,1./peak)
        o.location=tuple(location)
        if direction is not None:
            o.rotation_euler=(-Vector(direction)).to_track_quat('-Z','Y').to_euler()
        if kind=='AREA':
            lamp.shape='DISK'
            lamp.size=size
        elif kind=='SUN':lamp.angle=size
        else:lamp.shadow_soft_size=size
        return o

    def finish(self):
        # Retain animated but currently disabled slots to allow later restoration.
        for slot,obj in self.slots.items():
            if slot not in self.used:
                obj.hide_viewport=obj.hide_render=True


def _finish(scene,s,p):
    """Build a lightweight screen-space haze and glow only on a fresh editor shot."""
    if not s.get('composite'):
        if scene.node_tree and scene.node_tree.get('miniature3_finish'):
            scene.use_nodes=False
        return
    if scene.node_tree and not scene.node_tree.get('miniature3_finish'):
        return
    if not (s['fog'] or s['bloom'] or s['vignette'] or s['grain'] or s['saturation']!=1. or s['contrast']!=1.):
        if scene.node_tree and scene.node_tree.get('miniature3_finish'):
            scene.use_nodes=False
        return
    scene.use_nodes=True
    scene.node_tree['miniature3_finish']=True
    scene.render.use_compositing=True
    graph=_Graph(scene.node_tree)
    layer=scene.view_layers[0]
    layer.use_pass_mist=bool(s['fog'])
    inputs=graph.new('CompositorNodeRLayers',-907,129)
    inputs.layer=layer.name
    value=inputs.outputs['Image']
    if s['fog']>0 and inputs.outputs.get('Mist') is not None:
        mist=scene.world.mist_settings
        mist.start=1.2
        mist.depth=max(3.,min(320.,1./s['fog']))
        mist.falloff='LINEAR'
        scale=graph.new('CompositorNodeMath',-582,-227)
        scale.operation='MULTIPLY'
        graph.socket(scale,0,inputs.outputs['Mist'])
        graph.socket(scale,1,min(.619,s['fog']*220.))
        blend=graph.new('CompositorNodeMixRGB',-384,129,'空气透视')
        graph.socket(blend,0,scale.outputs[0])
        graph.socket(blend,1,value)
        graph.socket(blend,2,p['haze'])
        value=blend.outputs[0]
    if s['bloom']>0:
        glare=graph.new('CompositorNodeGlare',-159,129,'镜头辉光')
        glare.glare_type='FOG_GLOW'
        glare.quality='MEDIUM'
        graph.socket(glare,0,value)
        graph.socket(glare,'Size',.517)
        graph.socket(glare,'Threshold',1.07/2**s['exposure'])
        graph.socket(glare,'Strength',1.16*s['bloom'])
        value=glare.outputs['Image']
    if s['saturation']!=1.:
        hue=graph.new('CompositorNodeHueSat',68,129,'色度')
        graph.socket(hue,'Image',value)
        graph.socket(hue,'Saturation',s['saturation'])
        value=hue.outputs['Image']
    if s['contrast']!=1.:
        contrast=graph.new('CompositorNodeBrightContrast',279,129,'对比度')
        graph.socket(contrast,'Image',value)
        graph.socket(contrast,'Contrast',(s['contrast']-1.)*16.5)
        value=contrast.outputs['Image']
    if s['vignette'] or s['grain']:
        # Pixel-accurate coordinates allow a stable radial falloff at any output
        # resolution. White noise is keyed to the source frame, never wall time.
        coords=graph.new('CompositorNodeImageCoordinates',-875,-488,'画幅坐标')
        graph.socket(coords,'Image',inputs.outputs['Image'])
        gain=1.
        if s['vignette']:
            sub=graph.new('ShaderNodeVectorMath',-634,-471)
            sub.operation='SUBTRACT'
            graph.socket(sub,0,coords.outputs['Normalized'])
            graph.socket(sub,1,(.5,.5,0.))
            shape=graph.new('ShaderNodeVectorMath',-430,-446)
            shape.operation='MULTIPLY'
            graph.socket(shape,0,sub.outputs[0])
            graph.socket(shape,1,(1.,.923,0.))
            radius=graph.new('ShaderNodeVectorMath',-218,-437)
            radius.operation='DOT_PRODUCT'
            graph.socket(radius,0,shape.outputs[0])
            graph.socket(radius,1,shape.outputs[0])
            light=graph.new('ShaderNodeMath',6,-264,'镜头暗角')
            light.operation='MULTIPLY_ADD'
            graph.socket(light,0,radius.outputs['Value'])
            graph.socket(light,1,-1.31*s['vignette'])
            graph.socket(light,2,1.)
            gain=light.outputs[0]
        if s['grain']:
            time=graph.new('CompositorNodeSceneTime',-615,-792)
            speckles=graph.new('ShaderNodeTexWhiteNoise',-378,-752,'细颗粒')
            speckles.noise_dimensions='4D'
            graph.socket(speckles,'Vector',coords.outputs['Pixel'])
            graph.socket(speckles,'W',time.outputs['Frame'])
            centered=graph.op('SUBTRACT',speckles.outputs['Value'],.5,-94,-731)
            coarse=graph.new('ShaderNodeMath',244,-305)
            coarse.operation='MULTIPLY_ADD'
            graph.socket(coarse,0,centered)
            graph.socket(coarse,1,s['grain']*.214)
            graph.socket(coarse,2,gain)
            gain=coarse.outputs[0]
        finish=graph.new('CompositorNodeMixRGB',528,125,'镜头暗角与胶片颗粒')
        finish.blend_type='MULTIPLY'
        graph.socket(finish,0,1.)
        graph.socket(finish,1,value)
        graph.socket(finish,2,gain)
        value=finish.outputs['Image']
    out=graph.new('CompositorNodeComposite',749,129)
    graph.socket(out,'Image',value)


def apply(scene,look=None,*,center=(0.,0.,1.),extent=4.,lamps=(),world_floor=0.):
    """Create the Cycles equivalent of a Cinema3 lighting plan on a fresh scene.

    Return the local point-light objects in input order for animation. The sun,
    softboxes, sky and optional floor stay in Blender and are not in the return list.
    Call after optics.blank(), before the global camera or motion bake.
    """
    from mathutils import Vector
    s=resolve(look)
    p=_palette()[s['look']]
    center=Vector(tuple(float(x) for x in center))
    if len(center)!=3 or not all(math.isfinite(x) for x in center):
        raise ValueError('lighting center must have three finite coordinates')
    extent=max(.1,float(extent))
    rig=_LightRig(scene)
    _sky(scene,s,p)
    az=math.radians(s['azimuth'])
    el=math.radians(s['elevation'])
    sun=Vector((math.cos(el)*math.cos(az),math.cos(el)*math.sin(az),math.sin(el)))
    az2=az+(2.05 if s['look']=='blue' else 2.19)
    rim=Vector((math.cos(az2),math.sin(az2),.431)).normalized()
    tilt=max(1.15,min(10.5,.69*extent+2.68))
    studio=s['look']=='studio'
    # Area illuminance follows inverse square falloff. Scale the panel dimensions
    # and power together when framing the larger stages.
    def panel(role,title,source,power,rgb,size):
        source=Vector(source).normalized()
        rig.lamp(role,title,'AREA',center+source*tilt,power*tilt*tilt,rgb,source,size*tilt)
    if studio:
        panel('key','主光 · 柔光箱',sun,11.47*s['key'],p['key'],.653*s['softness'])
    else:
        angle=math.radians(9.6 if s['look']=='cloud' else 3.63)*s['softness']
        rig.lamp('day','主光 · 太阳','SUN',center+sun*24.,3.38*s['key'],p['key'],sun,angle)
    panel('rim','轮廓光',rim,(9.58 if studio else 6.32)*s['rim'],p['rim'],.556)
    front={'studio':6.36,'sunset':8.94,'blue':8.42,'cloud':7.21}[s['look']]
    fill_tint=tuple(k*.812+sum(p['fill'])*.188/3. for k in p['fill'])
    panel('fill','天幕补光',(.054,-.957,.391),front*s['fill'],fill_tint,.921)
    if world_floor is not None:
        _deck(rig,center,float(world_floor),extent,s,p)
    local=[]
    for i,source in enumerate(lamps or ()):
        pos=tuple(float(v) for v in source['position'])
        if len(pos)!=3 or not all(math.isfinite(v) for v in pos):
            raise ValueError('local lamp requires a finite XYZ position')
        k=max(.02,min(10.,float(source.get('radius',.18))))
        energy=max(0.,min(500.,float(source.get('power',1.))))
        color=_rgb(source.get('color',0xffe4ce))
        o=rig.lamp('local-'+str(i),'局部灯光 · %02d'%(i+1),'POINT',pos,39.478418*energy,color,size=k)
        lamp=o.data
        lamp.use_custom_distance=True
        lamp.cutoff_distance=min(160.,max(.05,float(source.get('range',5.))))
        local.append(o)
    rig.finish()
    scene.view_settings.exposure=s['exposure']+dict(studio=-.149,sunset=.027,blue=.062,cloud=-.046)[s['look']]
    scene.cycles.transparent_max_bounces=max(scene.cycles.transparent_max_bounces,14)
    _finish(scene,s,p)
    return local

