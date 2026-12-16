"""Materials and compact PC2 geometry for the shared impact and fluid event stream."""
from __future__ import annotations
from pathlib import Path
import math,struct
import bpy
from kit import Batch,make,collection,linked,Nodes,keys_for,rgb
from .math3 import *
from .effects import emit,allocate
from .water import simulate
from .cache import atomic
from .blender_stage import visible

def points_cache(path,obj,count,frames,*,start=1):
    """Stream samples. A failed bake cannot replace a previously valid point cache."""
    from people import apply_cache
    from uuid import uuid4
    n=len(obj.data.vertices)
    stage=path.with_name(path.name+'.'+uuid4().hex+'.part')
    wrote=0
    try:
        with stage.open('wb')as f:
            f.write(struct.pack('<12siiffi',b'POINTCACHE2\x00',1,n,0.,1.,count))
            for values in frames:
                if values.shape!=(n,3)or not np.isfinite(values).all():raise ValueError('bad point cache at sample '+str(wrote))
                f.write(np.ascontiguousarray(values,'<f').tobytes());wrote+=1
        if wrote!=count:raise ValueError('incomplete point cache')
        stage.replace(path)
    finally:stage.unlink(missing_ok=True)
    mod=apply_cache(obj,path.resolve());mod.name='动力学 · 点缓存';mod.frame_start=start
    return path.stat().st_size

def mesh_object(name,pts,faces,mat,group,smooth=True):
    data=bpy.data.meshes.new(name)
    data.from_pydata(pts.tolist(),[],faces.tolist())
    if smooth:data.polygons.foreach_set('use_smooth',np.ones(len(faces),bool))
    data.materials.append(mat);data.update()
    ob=linked(name,data,group)
    return ob

def instances(name,vertices,faces,count,mat,group,smooth=True):
    allFaces=(faces[None,:,:]+np.arange(count)[:,None,None]*len(vertices)).reshape(-1,faces.shape[1])
    return mesh_object(name,np.tile(vertices,(count,1)),allFaces,mat,group,smooth)

def scalar(socket,values):
    for frame,x in values:
        socket.default_value=float(x);socket.keyframe_insert(data_path='default_value',frame=frame)

def time_span(t0,t1,fps,count,offset):
    first=max(0,int(np.floor((t0-offset)*fps))-1)
    last=min(count-1,int(np.ceil((t1-offset)*fps))+1)
    return first,last

def particles(batch,folder,group,fps,count,offset,index):
    kind=batch.kind
    mat={'spray':(0xbfe8e5,.126,.127,.32,.51),'glint':(0xeaffff,.199,.37,.498,.54),
          'chip':(0x9c785c,.691,.075,0.,.08),'spark':(0xffb252,.139,.028,17.5,.36)}
    material=make('粒子 / '+kind,*mat[kind])
    if kind=='spray':Nodes(material).bsdf(Transmission_Weight=.648,IOR=1.334,Metallic=.027,Roughness=.051)
    vert=np.array([[1.,0,0],[0,1,0],[-1,0,0],[0,-1,0],[0,0,-1],[0,0,1]],'f')
    faces=np.asarray([(k,(k+1)%4,5)for k in range(4)]+[(k,(k-1)%4,4)for k in range(4)],'i')
    if kind=='spray':
        # Rounded refractive beads need a continuous silhouette even at macro scale.
        u=(1.+np.sqrt(5.))*.5
        vert=unit(np.array([[-1,u,0],[1,u,0],[-1,-u,0],[1,-u,0],
            [0,-1,u],[0,1,u],[0,-1,-u],[0,1,-u],[u,0,-1],[u,0,1],[-u,0,-1],[-u,0,1]],'f'))
        faces=np.array([[0,11,5],[0,5,1],[0,1,7],[0,7,10],[0,10,11],[1,5,9],
            [5,11,4],[11,10,2],[10,7,6],[7,1,8],[3,9,4],[3,4,2],[3,2,6],[3,6,8],
            [3,8,9],[4,9,5],[2,4,11],[6,2,10],[8,6,7],[9,8,1]],'i')
    n=batch.capacity
    first,last=time_span(batch.rows[:,0].min(),np.max(batch.rows[:,0]+batch.rows[:,1]),fps,count,offset)
    if first>last:return 0
    obj=instances('飞散 · '+kind,vert,faces,n,material,group,kind=='spray')
    obj.visible_shadow=False;visible(obj,first+1,last+2)
    def anim():
        centres=np.zeros((n,3),'f')
        # Collapse each inactive slot at the last known position, prewarm at its next spawn.
        born=np.floor((batch.rows[:,0]-offset)*fps).astype(int)
        next0=np.searchsorted(born,np.arange(first,last+2))
        for i,f in enumerate(range(first,last+1)):
            soon=np.arange(next0[i],next0[i+1])
            centres[batch.slot[soon]]=batch.rows[soon,2:5]
            ids,p,d,s,r,age=batch.sample(offset+f/fps)
            centres[ids]=p
            out=np.broadcast_to(centres[:,None,:],(n,len(vert),3)).copy()
            if len(ids):
                if kind in ('glint','chip'):
                    R=rot(2,r)@rot(0,1.284*r)
                    scale=[1.932,.634,.226]if kind=='glint'else [1.24,.813,.54]
                    delta=np.einsum('nij,vj->nvi',R,vert*scale)
                else:
                    axis=unit(d,Z)
                    bend=swing(Z,axis)
                    delta=np.einsum('nij,vj->nvi',bend,vert)
                    stretch=np.clip(length(d)*(.147 if kind=='spray'else 1.13),.052,6.)
                    delta+=axis[:,None,:]*vert[None,:,2:3]*stretch[:,None,None]
                out[ids]+=delta*s[:,None,None]
            yield out.reshape(-1,3)
    return points_cache(folder/f'bits-{index:03d}.pc2',obj,last-first+1,anim(),start=first+1)

def crown(event,folder,group,fps,count,offset,index):
    """A thin expanding sheet with a broken crest. Mesh positions are in world space."""
    first,last=time_span(event['second'],event['second']+event['life'],fps,count,offset)
    if first>=last:return 0
    rng=np.random.default_rng(event['seed']);n=112
    a=np.linspace(0,np.pi*2,n,endpoint=False)
    t=np.linspace(0,1,8)[:,None]
    axis=np.stack((np.cos(a),np.sin(a),np.zeros(n)),axis=-1)
    # Correlate the seams around a closed circumference. Higher ridges thin into fingers.
    phase=rng.uniform(0,2*np.pi,8)
    jitter=(1+.161*np.cos(3*a+phase[0])+.088*np.sin(7*a+phase[1])+.041*np.sin(23*a+phase[2]))[None,:]
    h=jitter*(.62+.192*np.sin(a*6+phase[3])+.21*np.cos(4*a+phase[4])+.094*np.sin(a*15+phase[5]))
    cutoff=np.clip(.06+(h[0]-.17)*1.45,.235,1.1)
    faces=np.asarray([(j*n+i,j*n+(i+1)%n,(j+1)*n+(i+1)%n,(j+1)*n+i)for j in range(7)for i in range(n)if j<=1 or j/7.<cutoff[i]],int)
    sheet=make('水膜 / 冠',0xc2e4e5,.054,.022,.037,.378)
    Nodes(sheet).bsdf(Transmission_Weight=.832,IOR=1.335)
    center=np.asarray(event['position'])
    def at_time(f):
        u=np.clip(((f/fps+offset)-event['second'])/event['life'],0.,1.)
        radius=(.475+u*1.782)*event['radius']
        height=(4*u*(1.-u))**1.63 * event['height']
        r=radius+event['radius']*(.612*t**3+.197*t-.056*np.sin(2*np.pi*t))*(jitter+.3*u)
        z=t*h*height*(1+.064*np.sin(a*13+phase[7]+t*8.-u*9.))-.006
        return (center+axis[None,:,:]*r[...,None]+Z*z[...,None]).reshape(-1,3)
    obj=mesh_object('水冠 · '+str(index),at_time(first),faces,sheet,group)
    obj.visible_shadow=False;visible(obj,first+1,last+2)
    return points_cache(folder/f'crest-{index:03d}.pc2',obj,last-first+1,(at_time(f)for f in range(first,last+1)),start=first+1)

def water_material(puddle=False):
    from kit import MATS
    if puddle:
        if '水 / 薄层反射'in MATS:return MATS['水 / 薄层反射']
        m=make('水 / 薄层反射',0x94a4a7,.057)
        g=Nodes(m)
        clear=g.node('BsdfTransparent');g.set(clear,'Color',(.878,.917,.924,1.))
        reflection=g.node('BsdfAnisotropic')
        g.set(reflection,'Color',(.788,.892,.942,1.));g.set(reflection,'Roughness',.076)
        g.set(reflection,'Normal',g.bump(g.noise(57.,2.6),.236,.00113))
        fresnel=g.node('Fresnel');g.set(fresnel,'IOR',1.334)
        mix=g.node('MixShader');g.set(mix,0,g.op('MULTIPLY',fresnel.outputs[0],1.226))
        g.set(mix,1,clear.outputs[0]);g.set(mix,2,reflection.outputs[0])
        g.set(g.n.get('Material Output'),0,mix.outputs[0]);return m
    if '水 / 动态浅滩'in MATS:return MATS['水 / 动态浅滩']
    m=make('水 / 动态浅滩',0xa9e3ec,.052)
    g=Nodes(m)
    noise=g.noise(53.,3.)
    g.bsdf(Normal=g.bump(noise,.136,.000664),IOR=1.333,Transmission_Weight=.892,Coat_Weight=.28,
           Coat_Roughness=.031,Roughness=.047,Specular_IOR_Level=.541)
    return m

def liquid_material():
    """Transmissive water for a closed, animated volume. Calibrated for metre units."""
    from kit import MATS
    name='水 / 容积折射'
    if name in MATS:return MATS[name]
    m=make(name,0xe4f5f6,.035)
    g=Nodes(m)
    attribute=g.node('Attribute');attribute.attribute_name='waveFoam'
    mask=g.op('MINIMUM',1.,g.op('MULTIPLY',attribute.outputs['Fac'],1.8))
    foam=g.op('MULTIPLY',mask,g.ramp(g.noise(116.,3.6),0x383838,0xffffff,.319,.657))
    g.bsdf(IOR=1.333,Base_Color=g.mix(rgb(0xb6e3e5),rgb(0xeafafa),foam),
           Roughness=g.op('ADD',.036,g.op('MULTIPLY',foam,.447)),
           Transmission_Weight=g.op('SUBTRACT',.952,g.op('MULTIPLY',foam,.919)),
           Coat_Weight=.187,Coat_Roughness=.041,Specular_IOR_Level=.51)
    ab=g.node('VolumeAbsorption')
    g.set(ab,'Color',rgb(0x6dbcc4));g.set(ab,'Density',1.28)
    g.set(g.n.get('Material Output'),'Volume',ab.outputs[0])
    return m

def fluid(waves,folder,group,index,count,offset=0.,foam=True):
    grid,faces=waves.grid();p=grid.copy()
    ob=mesh_object('浅水 · '+waves.pool['id'],grid,faces,water_material(bool(waves.pool.get('puddle'))),group)
    ob.visible_shadow=False
    def advance():
        for f in range(count):
            p[:,2]=grid[:,2]+waves.at(offset+f/waves.hz).ravel()
            yield p
    size=points_cache(folder/f'pool-{index:03d}.pc2',ob,count,advance())
    if not foam or waves.foam.max()<26:return size
    rng=np.random.default_rng(index+386)
    sample=np.arange(count)+round(offset*waves.hz)
    sample=np.clip(sample,0,len(waves.height)-1)
    maxval=waves.foam.max(axis=0).ravel()
    ids=np.flatnonzero((maxval>22)&(rng.uniform(0.,1.,len(maxval))<.452))
    if len(ids)>3400:ids=rng.choice(ids,size=3400,replace=False)
    if len(ids):
        bubbles=make('水 / 泡沫',0xd0ede5,.361,.03,.19,.1)
        tri=np.asarray([[1.,0,0],[0,1.,0],[-1.,0,0],[0,-1.,0],[0,0,1.]])
        obj=instances('泡沫 · '+str(index),tri,np.asarray([(i,(i+1)%4,4)for i in range(4)]),len(ids),bubbles,group)
        obj.visible_shadow=False
        k=waves.pool['size'][0]/(waves.size[0]-1)
        jitter=rng.normal(0,.28,(len(ids),3))*k;jitter[:,2]=.0011
        radius=k*rng.uniform(.119,.433,len(ids))
        positions=grid[ids]+jitter
        def white():
            for j in sample:
                positions[:,2]=grid[ids,2]+jitter[:,2]+waves.height[j].ravel()[ids]
                a=step(9,188,waves.foam[j].ravel()[ids].astype(float))
                yield (positions[:,None]+tri[None]*((radius*a)[:,None,None])*[1.,1.,.352]).reshape(-1,3)
        size+=points_cache(folder/f'foam-{index:03d}.pc2',obj,count,white())
    return size


def dust(event,layer,fps,offset,index):
    """Animated 3D participating volume with turbulence in its expanding local frame."""
    seed=event['seed'];label='扬尘 · '+str(seed)
    mat=make(label,0xd7cabd)
    g=Nodes(mat)
    out=g.n.get('Material Output')
    if out.inputs[0].links:g.tree.links.remove(out.inputs[0].links[0])
    coord=g.node('TexCoord').outputs['Generated']
    shift=g.node('VectorMath');shift.operation='SUBTRACT'
    g.set(shift,0,coord);g.set(shift,1,(.5,.5,.5))
    distance=g.node('VectorMath');distance.operation='LENGTH';g.set(distance,0,shift.outputs[0])
    mask=g.op('MAXIMUM',0,g.op('SUBTRACT',1.,g.op('MULTIPLY',distance.outputs[1],2.)))
    noise=g.node('TexNoise');noise.noise_dimensions='4D'
    g.set(noise,'Vector',coord);g.set(noise,'Scale',4.74);g.set(noise,'Roughness',.721);g.set(noise,'Detail',4.)
    f0=(event['second']-offset)*fps+1;span=event['life']*fps
    scalar(noise.inputs['W'],[(f0,seed%31*.61),(f0+span,seed%31*.61+1.63)])
    p=g.op('MAXIMUM',0.,g.op('SUBTRACT',noise.outputs[0],.334))
    power=g.node('Value').outputs[0]
    strength=event['density']*24.
    scalar(power,[(f0,0.),(f0+.103*span,strength),(f0+.428*span,.357*strength),(f0+.737*span,strength*.094),(f0+span,0.)])
    density=g.op('MULTIPLY',power,g.op('MULTIPLY',g.op('POWER',mask,1.58),p))
    volume=g.node('VolumeScatter')
    color={'brick':0xe4a17d,'concrete':0xc8c0af,'plaster':0xe3ddce,'earth':0xb88766}.get(event['material'],0xddd3bf)
    g.set(volume,'Color',rgb(color));g.set(volume,'Density',density);g.set(volume,'Anisotropy',.148)
    g.set(out,'Volume',volume.outputs[0])
    b=Batch();b.box((0,0,0),(2.,2.,2.),mat)
    obj=b.emit(label,layer,False)
    p0=np.asarray(event['position']);v0=np.asarray(event['velocity'])
    times=[0.,.079,.205,.4,.68,1.]
    def track(f):
        age=f*event['life']
        return p0+v0*((1-np.exp(-1.94*age))/1.94)+[0.,0.,.071*age]
    keys_for(obj,[(f0+span*t,track(t))for t in times],'location')
    keys_for(obj,[(f0+span*t,np.array([1.,.887,.713])*event['radius']*(.198+1.33*t**.659))for t in times],'scale')
    obj.visible_shadow=False
    visible(obj,f0-.01,f0+span+.01)
    return obj

def install(data,folder,*,events=(),fps=None,offset=0.,duration=None,spacing=.043,wind=.68,density=1.,seed=43,
            volume=True,foam=True,liquids=None,crest_gain=1.,wave_gain=1.,liquid_detail=0.,wave_damping=1.27,depth=None,ground=0.,flow=(.232,.09,0.),obstacles=()):
    """Reuse a simulation at another shot offset. Event and water time stays global."""
    from .environment3 import waves as solved_field
    fps=fps or data['fps']
    duration=duration or data['duration']-offset
    count=round(duration*fps)
    if count<1 or offset<0:raise ValueError('invalid FX range')
    folder=Path(folder);folder.mkdir(parents=True,exist_ok=True)
    layer=collection('碰撞 · 飞散、水面与悬尘')
    effects=emit([*data['events'],*events],duration=offset+duration,fps=fps,pools=data['water'],wind=flow,
                 ground=ground,seed=seed,density=density)
    size=0
    for i,b in enumerate(effects.particles):
        size+=particles(b,folder,layer,fps,count,offset,i)
    for i,c in enumerate(effects.crowns):
        if crest_gain>0:
            size+=crown(dict(c,height=c['height']*crest_gain),folder,layer,fps,count,offset,i)
    for i,item in enumerate(data['water']):
        if liquids and item['id'] in liquids:
            from . import liquid3d
            import json
            path=Path(liquids[item['id']])
            first=json.loads(path.with_name('samples.json').read_bytes())[0][0]
            ob=liquid3d.load(path,liquid_material(),source_fps=data['fps'],target_fps=fps,first=first,
                          offset=offset,level_shift=liquid3d.calibration(path,item['level']))
            if liquid_detail:
                from . import blender_field
                waves=solved_field(data,item) or simulate(item,effects.ripples,offset+duration,fps,spacing=spacing,depth=depth,wind=wind,
                         gain=wave_gain,damping=wave_damping,props=data['props'],obstacles=obstacles,seed=seed+i)
                size+=blender_field.install(ob,waves,folder,layer,i,count,offset,foam=foam,gain=liquid_detail)
            continue
        waves=solved_field(data,item) or simulate(item,effects.ripples,offset+duration,fps,spacing=spacing,depth=depth,wind=wind,gain=wave_gain,damping=wave_damping,props=data['props'],obstacles=obstacles,seed=seed+i)
        size+=fluid(waves,folder,layer,i,count,offset,foam=foam)
    if volume:
        if density>0:
            effects.clouds.extend(dict(p,density=p['density']*density) for p in data.get('plumes',[]))
        for i,c in enumerate(effects.clouds):
            if c['second']+c['life']>=offset:dust(c,layer,fps,offset,i)
    return dict(**effects.stats,cache_bytes=size)

