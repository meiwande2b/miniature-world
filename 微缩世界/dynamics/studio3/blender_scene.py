"""Assemble the editor's evaluated pose and physics packets as native Blender objects."""
from pathlib import Path as File
import json,math
import numpy as np
import bpy
from mathutils import Vector
import optics
from kit import make,Nodes,rgb,keys_for,linked,collection
from dynamics import blender_actor,blender_drape,blender_fx,blender_stage,blender_textile,cinema3
from dynamics.cinema3.geometry import import_geometry
from dynamics.assembly import packed_actor,label_events,_marker_seconds
from dynamics.camera import Path
from dynamics.tempo import Clock
from dynamics.blender_tempo import bake
from dynamics.human import Rig
from dynamics.retarget import Take
from dynamics.detail import CONTROLS
from dynamics.studio3.presentation import Presentation

def read(p):
    return json.loads(File(p).read_bytes())
def external(actor,meshfile,tk,group,clock=None):
    """Rebuild an indexed four-influence avatar incl. sparse morphs and packed textures."""
    data=meshfile.read_bytes()
    head=4+int.from_bytes(data[:4],'little')
    spec=json.loads(data[4:head])
    def val(entry,dtype='f'):
        start,count=entry
        return np.frombuffer(data,dtype=dtype,offset=head+start,count=count)
    rig=Rig.from_dict(actor['rig'])
    arm=blender_actor.skeleton(rig,group,actor['name'])
    for field,title in CONTROLS.items():
        arm[field]=0.
        arm.id_properties_ui(field).update(min=0.,max=1.,description=title)
    p=val(spec['p']).reshape(-1,3);uv=val(spec['uv']).reshape(-1,2)
    idx=val(spec['index'],'<u4').reshape(-1,3)
    paint=val(spec['paint'],'u1').reshape(-1,3)
    color=np.ones((len(p),4),'f');color[:,:3]=np.power(paint/255,2.2)
    slots=val(spec['mat'],'u1')
    normals=val(spec['n'],'<i2').reshape(-1,3).astype(float)/32767.
    materials=[]
    for i,mat in enumerate(spec['materials']):
        material=bpy.data.materials.new(actor['name']+' / '+str(mat['name']))
        material.use_nodes=True
        nodes=Nodes(material);tex=nodes.node('TexImage')
        file=meshfile.with_name(meshfile.stem+'-%02d.webp'%i)
        file.write_bytes(val(mat['image'],'u1').tobytes())
        image=bpy.data.images.load(str(file),check_existing=False);image.pack();tex.image=image
        tex.extension='REPEAT'
        vertex=nodes.node('VertexColor');vertex.layer_name='Pigment'
        rough,metal=mat.get('surface',[.5,0])
        nodes.bsdf(Base_Color=nodes.mix(vertex.outputs[0],tex.outputs[0],1.,'MULTIPLY'),Roughness=rough,Metallic=metal,Alpha=tex.outputs['Alpha'])
        materials.append(material)
    weights=np.zeros((len(p),len(tk.names)),dtype='f')
    bone=val(spec['joints'],'u1').reshape(-1,4)
    factors=val(spec['weights'],'u1').reshape(-1,4)
    np.add.at(weights,(np.arange(len(p))[:,None],bone),factors/255.)
    deltas=val(spec['delta'],'<f2').reshape(-1,4).astype('f')
    address=val(spec['address'],'<u4')
    row=np.repeat(np.arange(len(p)),address&31)
    # Parametric actor packages preserve each authored layer, including UV
    # islands. Unstructured third-party meshes use their original single mesh.
    layers=spec.get('layers') if spec.get('human4') and spec.get('anatomy') else None
    for layer in layers or [dict(role='外部网格',vertex=0,vertices=len(p),first=0,indices=idx.size)]:
        role=layer['role'];lo=layer['vertex'];hi=lo+layer['vertices']
        tri=idx.ravel()[layer['first']:layer['first']+layer['indices']].reshape(-1,3)
        cover=None
        if role=='skin':
            tri=val(spec['anatomy']['index'],'<u4').reshape(-1,3)
            cover=np.repeat(val(spec['anatomy']['cover'],'u1').reshape(-1,4).all(axis=1),2)
        if not len(tri) or tri.min()<lo or tri.max()>=hi:raise ValueError('invalid actor layer '+role)
        geo=bpy.data.meshes.new(actor['name']+' · '+role)
        geo.from_pydata(p[lo:hi].tolist(),[],(tri-lo).tolist());geo.update()
        geo.uv_layers.new(name='UV').data.foreach_set('uv',np.ascontiguousarray(uv[tri],'f').ravel())
        geo.color_attributes.new('Pigment','FLOAT_COLOR','POINT').data.foreach_set('color',color[lo:hi].ravel())
        geo.polygons.foreach_set('use_smooth',np.ones(len(tri),dtype=bool))
        if layers:
            geo.materials.append(materials[slots[lo]])
        else:
            for material in materials:geo.materials.append(material)
            geo.polygons.foreach_set('material_index',np.asarray(slots[tri[:,0]],dtype='i'))
        geo.normals_split_custom_set_from_vertices(normals[lo:hi].tolist())
        ob=linked(geo.name,geo,group);ob.parent=arm
        if layers:ob['mw4_layer']=role
        blender_actor.add_weight(ob,weights[lo:hi],tk.names)
        first,end=np.searchsorted(row,[lo,hi])
        if end>first:
            ob.shape_key_add(name='初始形态',from_mix=False)
            sub=deltas[first:end];lookup=row[first:end]-lo
            for j in np.unique(sub[:,3]).astype(int):
                k=spec['morphs'][j]
                if k not in arm:continue
                use=sub[:,3]==j;pts=p[lo:hi].copy();pts[lookup[use]]+=sub[use,:3]
                shape=ob.shape_key_add(name=k,from_mix=False)
                shape.data.foreach_set('co',pts.ravel());blender_actor.driver(shape,arm,k)
        mod=ob.modifiers.new('骨架','ARMATURE');mod.object=arm;mod.use_deform_preserve_volume=not spec.get('linear',False)
        if cover is not None:blender_actor.cover_mask(ob,cover)
        if role=='fabric' and actor.get('drape'):
            grid=spec['fabricGrid']
            links=(val(grid['ids'],'<u2').reshape(-1,4),val(grid['gain'],'u1').reshape(-1,4))
            blender_drape.apply(ob,actor['drape'],clock,group,source=layer['source'],links=links)
    blender_actor.write_action(arm,rig,tk)
    return arm

def particles(studio,folder,frames,fps,floor):
    if not studio['extras']:return
    group=collection('自定义粒子')
    for i,stream in enumerate(studio['extras']):
        items=stream['points']
        if not items:continue
        kind=stream['kind'];mist=kind in ('mist','dust')
        light=10. if kind=='spark' else .038
        mat=make('发射器 %02d / '%i+stream['name'],stream['color'],.69 if mist else .18,.09,light)
        shader=Nodes(mat)
        if mist:
            geom=shader.node('LayerWeight')
            shader.bsdf(Alpha=shader.op('MULTIPLY',min(.13,items[0]['alpha']),shader.op('SUBTRACT',1.,geom.outputs['Facing'])))
        elif kind=='spray':shader.bsdf(Transmission_Weight=.39,IOR=1.333)
        pts=np.array([[0.,0.,1.],[0.,0.,-1.],[1.,0.,0.],[0.,1.,0.],[-1.,0.,0.],[0.,-1.,0.]])
        if kind=='rain':pts*=[.046,.046,1.]
        if kind=='spark':pts*=[.58,.58,1.6]
        faces=np.array([(a,j+2,(j+1)%4+2) if a==0 else (a,(j+1)%4+2,j+2)for a in (0,1)for j in range(4)])
        ob=blender_fx.instances(stream['name'],pts,faces,len(items),mat,group)
        ob.visible_shadow=False
        def field(name):return np.array([q[name]for q in items])
        p=field('p');vel=field('velocity');start=field('at');life=field('life')
        size=field('size');g=field('gravity');seed=field('seed')
        def advance():
            for f in range(frames):
                u=f/fps-start;ratio=u/life
                center=p+vel*u[:,None];center[:,2]-=.5*g*u*u
                if kind=='spark':
                    z=center[:,2]
                    hit=(vel[:,2]+np.sqrt(vel[:,2]**2+2*g*np.maximum(0,p[:,2]-floor)))/g
                    t=u-hit
                    center[:,2]=np.where(z<floor,floor+.004+(g*hit-vel[:,2])*t*.34-.5*g*t*t,z)
                radius=size*(np.sqrt(np.clip(1-ratio*ratio,0,1)))
                if mist:
                    radius*=np.maximum(0,.27+1.76*ratio)
                    center[:,0]+=.185*np.sin(u*2.4+seed*17.)*ratio
                    center[:,1]+=.137*np.cos(u*2.54+seed*9.)*ratio
                active=(center[:,2]>=floor)&(u>=0)&(u<life)
                radius=np.where(active,radius,0.)
                center[~active]=p[~active]
                yield (center[:,None]+pts[None]*radius[:,None,None]).reshape(-1,3)
        blender_fx.points_cache(folder/f'studio-emit-{i}.pc2',ob,frames,advance())

def install_tracks(s,job,cache,doc,shot,scope,lens,display=None):
    fps=doc['fps']
    clock=Clock(doc['frames'],fps,doc.get('tempo'))
    if display:lens=display.merge(lens,shot['presentation']['lens'])
    eye=lens[:,:3];target=lens[:,3:6]
    direction=target-eye;distance=np.linalg.norm(direction,axis=1)
    focus=eye+direction*(lens[:,7]/distance)[:,None]
    cam=Path(eye,target,focus,lens[:,6],fps)
    camera=doc['camera'];fx=doc['effects']
    camObj=cam.install(s,name='主摄影机 · '+doc['name'],scale=camera['scale']*max(.01,fx['dof']),fstop=camera['fstop'])
    camObj.data.dof.use_dof=fx['dof']>.001
    if display:display.retime(camObj,camObj.data,camObj.data.dof.focus_object)
    for i in range(shot['actors']):
        spec=read(job/f'actor-{i}.json');take=Take.load(job/f'take-{i}.npz')
        if display:take=display.take(take,spec)
        if spec['external']:
            arm=external(spec,job/f'model-{i}.bin',take,collection(spec['name']+' / 角色包'),clock)
        else:
            model=blender_actor.Actor(spec['settings'],name=spec['name'],detail=scope['detail'],tint=spec.get('garment')or 0x010101)
            model.animate(take);packed_actor(model)
            if spec.get('drape'):
                source=model.human.layers['fabric'].label
                blender_drape.apply(model.objects[source],spec['drape'],clock,model.group,source=source)
            arm=model.arm
        if display:display.retime(arm)
        arm['studio_id']=spec['id'];arm['studio_index']=i
    for i in range(shot['sets']):
        packet=read(job/f'geometry-{i}.json')
        if display:
            for k,values in packet.get('keys',{}).items():
                packet['keys'][k]=display.merge(values,packet['presentation'][k])
        objects=import_geometry(packet,cache,packet['name'])
        if display:display.retime(*objects)

def lamp_tracks(lamps,shot,display=None):
    for light,values in zip(lamps,shot['lamps']):
        positions=values['positions']
        if not positions:continue
        if display:positions=display.merge(positions,values['presentation'])
        keys_for(light,list(enumerate(positions,start=1)),'location','照明轨迹')
        if display:display.retime(light)

def build(args):
    job=File(args['work']);scope=args['options'];cache=job/'cache';cache.mkdir(exist_ok=True)
    doc=read(job/'scene.mw3.json');shot=read(job/'shot.json');data=read(job/'scene.json')
    n=doc['frames'];fps=doc['fps'];events=read(job/'events.json')
    clock=Clock(n,fps,doc.get('tempo'))
    assert clock.frames==shot['count']
    s=optics.blank();s.frame_start=1;s.frame_end=n;s.render.fps=fps
    lens=np.array(read(job/'camera.json')['lens'],float)
    target=lens[:,3:6]
    distance=np.linalg.norm(target-lens[:,:3],axis=1)
    fx=doc['effects']
    display=Presentation(clock,shot['presentation']) if shot.get('presentation') else None
    if not display:install_tracks(s,job,cache,doc,shot,scope,lens)
    level=next((p['position'][2]+p['size'][2]*.5 for p in data['statics'] if p['id']=='__ground__'),0.)
    result=blender_stage.install(data,relief=.82)
    for item in data['statics']:
        if item.get('appearance')=='ice':
            ice=result['statics'][item['id']]
            mat=make('冰 · 薄霜',0x506a83,.135,.395,0.,.49)
            ice.data.materials.clear();ice.data.materials.append(mat)
    if data.get('cloths'):blender_textile.install(data,cache)
    if fx['dust']or data.get('water'):
        blender_fx.install(data,cache,density=1. if fx['dust']else 0.,volume=fx['dust'],
                foam=fx['dust'],crest_gain=1. if fx['dust']else 0.,ground=level)
    if fx['dust']:particles(shot,cache,n,fps,level)
    lamps=cinema3.apply(s,doc['look'],center=np.mean(target,axis=0),extent=float(np.median(distance)*.69),lamps=shot['lamps'],world_floor=level)
    if not display:lamp_tracks(lamps,shot)
    label_events(s,events)
    extra={'supportLost':'支承失效','knee':'屈膝着地','brace':'掌根触地','rise':'起身','regain':'站稳','fabric':'布面受力','slip':'滑移'}
    seen=set()
    for e in events:
        if e['type']not in extra:continue
        frame=1+round(fps*e['second']);name=extra[e['type']]
        if (name,frame)in seen or frame>n:continue
        seen.add((name,frame));marker=s.timeline_markers.new(name,frame=frame)
        _marker_seconds[marker.as_pointer()]=e['second']
    if doc.get('tempo'):bake(s,clock,marker_seconds=_marker_seconds)
    # Physics caches and markers still use the original global time remap.
    # Add exact fully evaluated actor/camera/accessory curves only afterwards.
    if display:
        install_tracks(s,job,cache,doc,shot,scope,lens,display)
        lamp_tracks(lamps,shot,display)
    if scope['audio']:
        s.sequence_editor_create()
        soundtrack=s.sequence_editor.strips.new_sound('接触与环境声',str(job/'mix.wav'),1,1)
        soundtrack.sound.pack()
    note=bpy.data.texts.new('微缩世界 3.0 · 工程.json');note.write((job/'scene.mw3.json').read_text('utf8'))
    note=bpy.data.texts.new('作者与许可');note.write((job/'credits.txt').read_text('utf8'))
    s.frame_set(1);bpy.ops.file.pack_all()
    return s

