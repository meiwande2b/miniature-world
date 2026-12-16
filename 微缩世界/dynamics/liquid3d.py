"""Optional offline 3-D FLIP surface for a rectangular test tank.

The existing rigid replay supplies moving boundary conditions. Rigid trajectories do not depend
on a particular liquid grid resolution. The lighter two-way drag proxy stays in impact.cjs.
Run this file in a separate headless Blender instance or call bake() below from regular Python.
"""
from pathlib import Path
import sys,json,subprocess,time,hashlib,inspect
import numpy as np
HERE=Path(__file__).resolve().parent
sys.path.insert(0,str(HERE.parent))

def file_hash(path):
    with Path(path).open('rb') as f:return hashlib.file_digest(f,'sha256').hexdigest()

def bake(replay,output,*,resolution=112,pool=0,start=1,end=None,bottom=0.,scale=2,threads=6,method='APIC',rebuild=False,fragments=0):
    from launch import executable
    from dynamics.cache import sources,canonical,atomic
    source=Path(replay).resolve(strict=True);folder=Path(output).resolve()
    folder.mkdir(parents=True,exist_ok=True)
    opts=dict(resolution=resolution,pool=pool,start=start,end=end,bottom=bottom,mesh=scale,method=method,fragments=fragments)
    key=sources([opts,inspect.getsource(tank)],[source,HERE/'blender_stage.py',HERE.parent/'kit.py',HERE/'breakage.py'])
    root=folder/key;root.mkdir(exist_ok=True)
    anim=root/'surface.abc';receipt=root/'ready.json'
    if not rebuild and receipt.is_file()and anim.is_file():
        try:
            meta=json.loads(receipt.read_bytes())
            if anim.stat().st_size==meta['bytes']and meta['key']==key and meta['hash']==file_hash(anim):return anim
        except (OSError,ValueError,KeyError):pass
    cmd=[str(executable()),'-b','--factory-startup','-noaudio','-t',str(threads),'--python-exit-code','22',
         '-P',str(HERE/'liquid3d.py'),'--',str(source),str(root),json.dumps(opts)]
    t=time.perf_counter()
    with (root/'solve.log').open('wb')as fp:
        r=subprocess.run(cmd,cwd=root,stdout=fp,stderr=subprocess.STDOUT)
    logs=(root/'solve.log').read_text('utf8',errors='replace')
    if r.returncode or 'RuntimeError:'in logs or not anim.exists()or anim.stat().st_size<5000:
        text=(root/'solve.log').read_text('utf8',errors='replace')
        raise RuntimeError(f'FLIP failed {r.returncode} '+text[-1320:])
    atomic(receipt,canonical(dict(key=key,seconds=time.perf_counter()-t,bytes=anim.stat().st_size,hash=file_hash(anim),**opts)))
    return anim

def tank(source,root,opts):
    import bpy
    from kit import Batch,collection
    from dynamics.breakage import validate
    from dynamics.blender_stage import at,animate,geometry
    from dynamics.cache import atomic,canonical
    from dynamics.math3 import matrix
    from dynamics.breakage import cell_rest
    if not bpy.app.build_options.fluid or not bpy.app.build_options.alembic:raise RuntimeError('requires Blender with FLIP and Alembic')
    bpy.ops.wm.read_factory_settings(use_empty=True)
    doc=validate(json.loads(source.read_bytes()))
    water=doc['water'][opts['pool']];s=bpy.context.scene
    count=round(doc['duration']*doc['fps'])
    start=int(opts['start']);end=int(opts['end']or count)
    if not 1<=start<end<=count or not 32<=opts['resolution']<=448 or opts['mesh']not in (1,2,3,4):raise ValueError('invalid bake range or density')
    if opts['method'] not in ('APIC','FLIP'):raise ValueError('use APIC or FLIP')
    s.render.fps=int(doc['fps']);s.frame_start=start;s.frame_end=end;s.frame_set(start)
    x,y=water['center'];w,h=water['size'];bottom=opts['bottom'];height=water['level']-bottom
    if height<=0:raise ValueError('water plane must sit above tank bottom')
    grid=max(w,h)/opts['resolution'];dz=max(.96,height+1.043)
    def box(label,p,size):
        b=Batch();b.box((0,0,0),size,0x344f69)
        obj=b.emit(label,None,False);obj.location=p
        return obj
    def modifier(o,kind):
        mod=o.modifiers.new('流体','FLUID');mod.fluid_type=kind
        bpy.context.view_layer.update()
        return getattr(mod,kind.lower()+'_settings')
    def collision(obj,thickness=.005):
        a=modifier(obj,'EFFECTOR');a.effector_type='COLLISION';a.surface_distance=thickness;a.subframes=1
        a.velocity_factor=.91
    extent=box('Tank',(x,y,bottom+dz*.5),(w,h,dz))
    domain=modifier(extent,'DOMAIN')
    domain.domain_type='LIQUID';bpy.context.view_layer.update()
    domain.cache_directory=str(root/'fluid')
    domain.cache_type='ALL';domain.cache_frame_start=start;domain.cache_frame_end=end
    domain.cache_data_format='UNI';domain.cache_mesh_format='BOBJECT';domain.cache_resumable=False
    domain.resolution_max=opts['resolution'];domain.mesh_scale=opts['mesh']
    domain.time_scale=1.;domain.timesteps_min=1;domain.timesteps_max=5;domain.cfl_condition=2.
    domain.use_mesh=True;domain.mesh_particle_radius=1.91
    domain.mesh_smoothen_pos=2;domain.mesh_smoothen_neg=2
    domain.simulation_method=opts['method']
    if opts['method']=='FLIP':domain.flip_ratio=.873
    for direction in ('back','front','bottom','left','right'):setattr(domain,'use_collision_border_'+direction,True)
    domain.use_collision_border_top=False
    source0=box('Fill',(x,y,bottom+height*.5),(w+.01,h+.01,height))
    flow=modifier(source0,'FLOW');flow.flow_type='LIQUID';flow.flow_behavior='GEOMETRY'
    flow.surface_distance=0.
    colliders=collection('Displacement')
    for entry in doc['props']:
        b=Batch()
        if entry['shape']=='ball':b.ell((0,0,0),entry['radius'],0xffffff,24,18)
        elif entry['shape']=='cylinder':
            v=entry['length']/2;b.rod((0,-v,0),(0,v,0),entry['radius'],0xffffff,24)
        else:b.box((0,0,0),entry['size'],0xffffff)
        o=b.emit('Prop',colliders,False);at(o,entry['position'],entry['rotation'])
        animate(o,entry['keys'],doc['fps']);collision(o)
    # Sub-voxel shards in narrow gaps can make Mantaflow's pressure solve singular.
    # The full shard population still drives the spray and surface-field passes.
    for p in doc['panels']:
        movers=[c for c in p['cells'] if c['keys'] and c['area']>12*grid**2 and p['depth']>=1.35*grid]
        for c in sorted(movers,key=lambda c:-c['area'])[:max(0,opts['fragments'])]:
            positions=np.array(c['keys'])[:,1:4]
            if positions[:,2].min()>water['level']+.18:continue
            b=Batch();geometry(b,p,c,0xffffff,0xffffff)
            ob=b.emit('Cell',colliders,False);base=cell_rest(p,c)
            at(ob,base[:3],base[3:]);animate(ob,c['keys'],doc['fps'])
            collision(ob,.27)
    for entry in doc['statics']:
        if entry['id']=='__ground__'or entry['shape']!='box':continue
        px,py,pz=entry['position'];sx,sy,sz=entry['size']
        if abs(px-x)>=.5*w or abs(py-y)>=.5*h or pz-sz*.5>water['level']+.13:continue
        ob=box('Support',(px,py,pz),entry['size']);at(ob,entry['position'],entry['rotation']);collision(ob)
    bpy.ops.object.select_all(action='DESELECT')
    extent.select_set(True);bpy.context.view_layer.objects.active=extent
    s.frame_set(start);bpy.context.view_layer.update()
    bpy.context.preferences.filepaths.save_version=0
    bpy.ops.wm.save_as_mainfile(filepath=str(root/'simulation.blend'),relative_remap=False)
    print('FLIP',len(s.objects),'boundaries',start,end,'cell',grid,'m',flush=True)
    t=time.perf_counter();result=bpy.ops.fluid.bake_all()
    if 'FINISHED'not in result:raise RuntimeError('FLIP bake cancelled')
    print('FLIP data',round(time.perf_counter()-t,2),'s',flush=True)
    samples=[]
    for f in sorted({start,start+1,end,*range(start,end,6)}):
        s.frame_set(f)
        obj=extent.evaluated_get(bpy.context.evaluated_depsgraph_get())
        count=len(obj.data.vertices)
        if count<24:raise RuntimeError('no liquid mesh at sample '+str(f))
        coords=np.empty(3*count,'f');obj.data.vertices.foreach_get('co',coords)
        z=coords.reshape(-1,3)[:,2]+extent.location.z
        samples.append([f,count,*np.percentile(z,[2,50,95,99,100]).tolist()])
        print('Surface',f,count,np.round(samples[-1][2:],4).tolist(),flush=True)
    atomic(root/'samples.json',canonical(samples))
    # Preserve geometry topology frame by frame. Avoid exporting particle duplicates.
    for mod in extent.modifiers:
        if mod.type=='PARTICLE_SYSTEM':mod.show_render=False;mod.show_viewport=False
    s.frame_set(start)
    tmp=root/'temporary.abc'
    result=bpy.ops.wm.alembic_export(filepath=str(tmp),start=start,end=end,selected=True,flatten=True,
        uvs=False,packuv=False,normals=False,face_sets=False,subdiv_schema=False,export_hair=False,
        export_particles=False,use_instancing=False,global_scale=1.,as_background_job=False)
    if 'FINISHED'not in result:raise RuntimeError('Alembic archive failed')
    tmp.replace(root/'surface.abc')
    print('DONE',round(time.perf_counter()-t,2),'s',flush=True)
def calibration(file,level):
    """Shift the measured calm upper surface to the physical water line."""
    samples=json.loads(Path(file).with_name('samples.json').read_bytes())
    return float(level)-float(samples[0][-2])

def load(file,material,*,source_fps,first=1,offset=0,level_shift=0.,target_fps=None):
    """Read a baked fluid on a scene timeline. Seconds offset and source rate are explicit."""
    import bpy
    s=bpy.context.scene;before=set(s.objects)
    result=bpy.ops.wm.alembic_import(filepath=str(Path(file).resolve()),as_background_job=False,
            set_frame_range=False,validate_meshes=True,always_add_cache_reader=True)
    if 'FINISHED'not in result:raise RuntimeError('could not load liquid')
    objects=[o for o in s.objects if o not in before and o.type=='MESH']
    if len(objects)!=1:raise ValueError('expected one fluid surface')
    ob=objects[0];ob.name='液体体积 / FLIP'
    m=next(x for x in ob.modifiers if x.type=='MESH_SEQUENCE_CACHE')
    cache=m.cache_file;cache.override_frame=True
    # Blender evaluates CacheFile.frame in units of the receiving scene's frames.
    rate=target_fps or source_fps
    if min(rate,source_fps)<=0:raise ValueError('liquid rates must be positive')
    scale=s.render.fps/s.render.fps_base/source_fps
    hold_end=1.+((first-1)/source_fps-offset)*rate
    for f in sorted(set([1.,max(1.,hold_end),float(s.frame_end)])):
        src=1.+((f-1.)/rate+offset)*source_fps
        cache.frame=max(first,src)*scale
        cache.keyframe_insert(data_path='frame',frame=f)
    for fc in cache.animation_data.action.fcurves:
        for k in fc.keyframe_points:k.interpolation='LINEAR'
    # The archived domain is stationary. Its object-level transform reader overrides
    # ordinary Blender location edits, so retain its transform and only stream vertices.
    if level_shift:
        bpy.context.view_layer.update()
        world=ob.matrix_world.copy()
        for con in list(ob.constraints):
            if con.type=='TRANSFORM_CACHE':ob.constraints.remove(con)
        ob.matrix_world=world
        ob.location.z+=level_shift
    ob.data.materials.clear();ob.data.materials.append(material)
    ob.data.polygons.foreach_set('use_smooth',np.ones(len(ob.data.polygons),bool))
    ob.visible_shadow=False
    return ob

if __name__=='__main__':
    args=sys.argv[sys.argv.index('--')+1:]
    tank(Path(args[0]),Path(args[1]),json.loads(args[2]))
