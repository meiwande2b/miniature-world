"""Portable stage export. Run only on a separate headless Blender process."""
from pathlib import Path
import sys,json,shutil,struct,hashlib
import bpy
import numpy as np
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from kit import keys_for
from dynamics.cache import canonical,atomic

def path_for(s):
    return Path(bpy.path.abspath(s)).resolve(strict=True)

def fingerprint(s):
    return hashlib.sha256(s).hexdigest()

def cache_spec(obj,mod,cap):
    if (mod.type!='MESH_CACHE' or mod.cache_format!='PC2' or not cap or
        mod.time_mode!='FRAME' or mod.play_mode!='SCENE' or mod.interpolation!='LINEAR' or
        mod.frame_scale!=1. or mod.forward_axis!='POS_Y' or mod.up_axis!='POS_Z' or
        any(mod.flip_axis) or mod.factor!=1. or mod.deform_mode!='OVERWRITE' or mod.vertex_group or
        obj.modifiers[0]!=mod or obj.type!='MESH' or obj.data.users!=1 or obj.data.shape_keys or
        not mod.show_viewport or not mod.show_render):return
    file=path_for(mod.filepath)
    size=file.stat().st_size
    if size>cap:return
    with file.open('rb')as f:
        magic,version,n,start,step,frames=struct.unpack('<12siiffi',f.read(32))
    if magic!=b'POINTCACHE2\x00'or version!=1 or size!=32+frames*n*12 or n!=len(obj.data.vertices):
        raise ValueError('point cache dimensions do not match '+obj.name)
    if start!=0 or step!=1 or not 2<=frames<=480:return
    return file,n,frames,size

def embed(obj,mod,spec):
    """Static topology only. PC2 frame 0 maps to modifier.frame_start."""
    file,n,frames,size=spec
    first=float(mod.frame_start)
    column=np.empty((n,3),'f')
    with file.open('rb') as f:
        f.seek(32);obj.modifiers.remove(mod)
        basis=obj.shape_key_add(name='逐帧 / 001',from_mix=False)
        block=obj.data.shape_keys;block.use_relative=False
        values=[]
        for i in range(frames):
            if f.readinto(column)!=column.nbytes or not np.isfinite(column).all():raise ValueError('invalid PC2 sample')
            key=basis if not i else obj.shape_key_add(name=f'逐帧 / {i+1:03d}',from_mix=False)
            key.interpolation='KEY_LINEAR'
            key.data.foreach_set('co',column.ravel())
            values.append((first+i,[float(key.frame)]))
        keys_for(block,values,'eval_time','点缓存')
    obj['baked_vertex_samples']=n*frames
    return size

def probe(scene,ids):
    """Sample evaluated vertices, camera and transform data, including a subframe."""
    poses={};original=scene.frame_current
    span=scene.frame_end-scene.frame_start
    frames=sorted({scene.frame_start+round(span*t)for t in (0.,.18,.34,.49,.76,1.)}|{scene.frame_start+int(span*.276)+.5})
    try:
        for f in frames:
            scene.frame_set(int(f),subframe=float(f-int(f)))
            deps=bpy.context.evaluated_depsgraph_get()
            for name in ids:
                ob=scene.objects[name].evaluated_get(deps)
                poses[(name,f,'world')]=np.asarray(ob.matrix_world).copy()
                if ob.type=='MESH':
                    n=len(ob.data.vertices)
                    points=np.empty((n,3),'f')
                    ob.data.vertices.foreach_get('co',points.ravel())
                    poses[(name,f,'v')]=points[::max(1,n//16000)].copy()
                elif ob.type=='CAMERA':
                    poses[(name,f,'optics')]=np.asarray([ob.data.lens,ob.data.dof.aperture_fstop])
    finally:scene.frame_set(original)
    return poses

def run(input_file,target,cap):
    root=target.parent
    bpy.ops.wm.open_mainfile(filepath=str(input_file),load_ui=False,use_scripts=False)
    bpy.context.preferences.filepaths.save_version=0
    scene=bpy.context.scene
    ids=[o.name for o in scene.objects if o.type in ('CAMERA','ARMATURE') or
          o.type=='MESH'and any(m.type in ('MESH_CACHE','MESH_SEQUENCE_CACHE','ARMATURE')for m in o.modifiers)]
    before=probe(scene,ids)
    embedded=0;total=0;refs={};cache=[]
    def relative(path):
        src=path_for(path)
        if src in refs:return refs[src]
        file=root/'resources'/(str(len(refs)).zfill(3)+'-'+src.name)
        file.parent.mkdir(exist_ok=True)
        shutil.copy2(src,file)
        if file.stat().st_size!=src.stat().st_size:raise IOError('incomplete file copy')
        refs[src]='//'+file.relative_to(root).as_posix()
        return refs[src]
    for obj in scene.objects:
        for mod in list(obj.modifiers):
            if mod.type!='MESH_CACHE':continue
            spec=cache_spec(obj,mod,cap-total)
            if spec:
                cache.append(obj.name)
                total+=embed(obj,mod,spec);embedded+=1
            elif mod.filepath:mod.filepath=relative(mod.filepath)
    for item in bpy.data.cache_files:
        if item.filepath:
            if item.is_sequence:raise ValueError('multiple-file cache sequence requires a separate archive')
            item.filepath=relative(item.filepath)
    bpy.ops.file.pack_all()
    audio={s.name:fingerprint(s.packed_file.data)for s in bpy.data.sounds if s.users and s.packed_file}
    for group in [bpy.data.images,bpy.data.sounds,bpy.data.fonts,bpy.data.volumes,bpy.data.movieclips]:
        for item in group:
            if not item.users or not item.filepath or item.filepath=='<builtin>':continue
            if getattr(item,'packed_file',None) or getattr(item,'packed_files',None):
                # Images and sound are packed in the blend. Make the unpack destinations local too.
                item.filepath='//'+('mix.wav' if item.name in audio and len(audio)==1 else 'unpack/'+Path(item.filepath).name)
            elif not getattr(item,'source','')in ('GENERATED','VIEWER'):item.filepath=relative(item.filepath)
    if bpy.data.libraries:raise ValueError('linked libraries must be made local in a copy before packing')
    bpy.ops.wm.save_as_mainfile(filepath=str(target),compress=True,relative_remap=False)
    bpy.ops.wm.open_mainfile(filepath=str(target),load_ui=False,use_scripts=False)
    current=bpy.context.scene
    after=probe(current,ids)
    same={s.name:fingerprint(s.packed_file.data)for s in bpy.data.sounds if s.users and s.packed_file}
    if audio!=same:raise ValueError('packed audio changed')
    paths=set()
    for x in bpy.utils.blend_paths(absolute=True,packed=False):
        if not x:continue
        p=Path(x).resolve()
        # Some Blender builds report packed sequencer audio as an additional loose path.
        if p.name=='mix.wav' and p.parent==root and len(same)==1:continue
        if not p.is_relative_to(root) or not p.is_file():raise ValueError('unresolved stage resource '+x)
        paths.add(p.relative_to(root).as_posix())
    for file in refs.values():paths.add(file[2:])
    worst=0.;vertices=0
    for key,x in before.items():
        y=after[key]
        if x.shape!=y.shape:raise ValueError('changed topology '+str(key))
        diff=float(np.max(abs(x-y),initial=0.))
        if not np.isfinite(diff)or diff>3.5e-5:raise ValueError('staging drift '+str(key)+' '+str(diff))
        if key[2]=='v':vertices+=len(x)
        worst=max(worst,diff)
    atomic(target.with_suffix('.blend.deps.json'),canonical(dict(version=1,files=sorted(paths))))
    print('Packed',embedded,'PC2 embedded',total,'bytes',len(paths),'loose files',len(same),'sounds',vertices,
             'sampled vertices. Peak numerical deviation',round(worst,9),flush=True)

if __name__=='__main__':
    source,target,cap=sys.argv[sys.argv.index('--')+1:]
    run(Path(source).resolve(),Path(target).resolve(),int(cap))

