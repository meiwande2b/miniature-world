"""Bake the presentation clock into generated Blender curves and PC2 files.
The original F-curve times and the simulation files remain the source of every new job.
"""
from pathlib import Path
import bpy,numpy as np
import struct,os
from uuid import uuid4
from .cache import canonical,digest

def remap_curve(fc,clock):
    keys=fc.keyframe_points
    if not len(keys):return
    xy=np.empty((len(keys),2),'f')
    keys.foreach_get('co',xy.ravel())
    target=1+clock.present(xy[:,0].astype(float)-1)
    # Invisible until release: never interpolate a visibility key into the previous sample.
    method=keys[0].interpolation
    discrete=method=='CONSTANT' or fc.data_path.endswith(('hide_render','hide_viewport'))
    if len(keys)>1 and not discrete and np.ptp(xy[:,1])>1.e-8:
        # Add the exact edited times of every source curve breakpoint and elapsed frame
        # inside the ramp. Outside the affected interval retain the artist's curve.
        changing=np.flatnonzero(np.abs(np.diff(clock.edit)-1.)>1.e-7)
        if len(changing):
            lo=clock.edit[changing[0]]+1;hi=clock.edit[changing[-1]+1]+1
            at=np.arange(int(np.ceil(max(lo,target[0]))),int(np.floor(min(hi,target[-1])))+1)
            if len(at):
                sample=np.unique(np.r_[target,at])
                mask=np.r_[True,np.diff(sample)>.0002]
                sample=sample[mask]
                values=[fc.evaluate(t)for t in (1+clock.physical(sample-1))]
                keys.clear();keys.add(len(sample))
                keys.foreach_set('co',np.column_stack((sample,values)).astype('f').ravel())
                for k in keys:k.interpolation='LINEAR'
                fc.update();return
    for key,x in zip(keys,target):
        key.co_ui.x=float(x)
        if discrete:key.interpolation='CONSTANT'
    fc.update()

def pc2(mod,clock):
    if (mod.cache_format!='PC2' or mod.time_mode!='FRAME' or mod.play_mode!='SCENE'
            or mod.frame_scale!=1.):raise ValueError('tempo expects the engine PC2 format')
    path=Path(bpy.path.abspath(mod.filepath)).resolve(strict=True)
    with path.open('rb')as src:
        magic,rev,vertices,start,step,n=struct.unpack('<12siiffi',src.read(32))
    if magic!=b'POINTCACHE2\x00'or rev!=1 or vertices<=0 or start!=0 or step!=1 or n<1:
        raise ValueError('unsupported PC2 timing')
    raw=np.memmap(path,offset=32,dtype='<f4',shape=(n,vertices,3),mode='r')
    source0=mod.frame_start-1.
    first=int(np.floor(clock.present(source0)))
    last=int(np.ceil(clock.present(source0+n-1)))
    times=np.clip(clock.physical(np.arange(first,last+1))-source0,0.,n-1.)
    dest=path.with_name(path.stem+'-t'+digest(canonical([clock.spec(),source0]))[:12]+'.pc2')
    stage=dest.with_name(dest.name+'.'+uuid4().hex+'.tmp')
    try:
        with stage.open('wb')as out:
            out.write(struct.pack('<12siiffi',magic,rev,vertices,0.,1.,len(times)))
            for t in times:
                i=int(t);j=min(i+1,n-1)
                frame=raw[i]if t-i<1.e-6 else raw[i]+np.float32(t-i)*(raw[j]-raw[i])
                out.write(np.ascontiguousarray(frame,'<f4'))
        os.replace(stage,dest)
    finally:stage.unlink(missing_ok=True)
    mod.filepath=str(dest);mod.frame_start=first+1

def bake(scene,clock,*,marker_seconds=None):
    if scene.frame_end!=clock.n or scene.frame_start!=1:raise ValueError('unexpected source frame range')
    if clock.n==clock.frames:return
    # Restrict to the active actions on generated data-blocks. Imported inactive clips stay intact.
    seen=set()
    for group in (bpy.data.objects,bpy.data.shape_keys,bpy.data.cameras,bpy.data.cache_files,bpy.data.lights,
                  bpy.data.materials,bpy.data.meshes,bpy.data.worlds,bpy.data.node_groups,bpy.data.scenes):
        for owner in group:
            for obj in (owner,getattr(owner,'node_tree',None)):
                anim=getattr(obj,'animation_data',None)
                action=anim.action if anim else None
                if not action or action in seen:continue
                seen.add(action)
                for curve in action.fcurves:remap_curve(curve,clock)
    for obj in scene.objects:
        for mod in obj.modifiers:
            if mod.type=='MESH_CACHE':pc2(mod,clock)
    for marker in scene.timeline_markers:
        t=(marker_seconds or {}).get(marker.as_pointer(),(marker.frame-1)/clock.fps)
        marker.frame=1+round(clock.second(t)*clock.fps)
    scene['physical_clock']=canonical(clock.spec()).decode('utf8')
    scene.frame_end=clock.frames
    scene.frame_set(1)

