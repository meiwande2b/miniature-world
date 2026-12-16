"""Pose-specific previews for Blender's asset browser, baked when requested."""
from __future__ import annotations
import bpy
from mathutils import Vector
from pathlib import Path
import numpy as np
import optics
from kit import linked,collection
from .camera import body_bounds

def load_preview(asset,file):
    with bpy.context.temp_override(id=asset):
        status=bpy.ops.ed.lib_id_load_custom_preview(filepath=str(file))
    if 'FINISHED'not in status or not asset.preview or not asset.preview.image_size[0]:
        raise RuntimeError('could not attach Blender asset preview: '+asset.name)

def activate(arm,action):
    owner=arm.animation_data
    owner.action=action
    if hasattr(action,'slots')and len(action.slots):owner.action_slot=action.slots[0]

def render_cards(scene,job,cast,cards,load_box,backend='AUTO'):
    out=Path(job)/'thumbnails';out.mkdir(exist_ok=True)
    r=scene.render
    optics.device(scene,backend);optics.quality(scene,320,8,False)
    stored={a:(a.arm.location.copy(),a.arm.animation_data.action) for a in cast}
    original=scene.camera
    current=scene.frame_current
    before=r.filepath
    prev_simplify=r.use_simplify,r.simplify_subdivision_render
    r.use_simplify=True;r.simplify_subdivision_render=1
    r.resolution_y=320
    cam_data=bpy.data.cameras.new('Asset preview')
    preview=linked(cam_data.name,cam_data);scene.camera=preview
    cam_data.lens=72.
    try:
        for actor,action,take,which,k in cards:
            style=actor.human.body.style
            for who in cast:who.group.hide_render=who!=actor
            actor.arm.location=(0.,0.,0.)
            activate(actor.arm,action)
            box=None;ground=None
            if which=='sand'and take.terrain is not None:
                from .ground import Terrain
                ground=collection('资产预览 / 软地')
                Terrain(take.terrain).translated((0.,0.,.049)).install(ground,take.fps)
                actor.arm.location.z=.049
                k=94
            if which in ('carry','haul'):
                box=load_box(scene,Path(job)/style/(which+'-load.json'))
                k=76 if which=='haul' else 83
            if which=='jump':k=112
            if which=='turn':k=95
            if which=='look':k=9
            frame=max(1,min(len(take),k))
            scene.frame_set(frame)
            cloud=body_bounds(take,actor.rig)[frame-1]
            centre=.5*(cloud.max(axis=0)+cloud.min(axis=0))
            direction=np.array([.68,-1.,.241])
            span=max(float(np.ptp(cloud,axis=0).max())*1.18,1.07)
            if which=='sand':
                centre=take.point('pelvis')[frame-1].copy();centre[0]-=.361;centre[2]=.22
                direction=np.array([-.362,-1.,1.078]);span=1.563
            if which in ('neutral','look'):direction=np.array([1.,-.456,.15])
            if which in ('portrait','look'):
                centre=take.point('head')[frame-1]+take.rotation('head')[frame-1]@np.array([.054,0.,.033])
                direction=np.array([1.,-.31,.027]);span=.407 if which=='portrait'else .697
            preview.location=Vector(centre)+Vector(direction).normalized()*(span*cam_data.lens/36.)
            preview.rotation_euler=(Vector(centre)-preview.location).to_track_quat('-Z','Y').to_euler()
            path=out/(style+'-'+which+'.png')
            r.filepath=str(path)
            bpy.ops.render.render(write_still=True)
            load_preview(action,path)
            if which=='neutral':load_preview(actor.group,path)
            if ground is not None:
                for ob in list(ground.objects):bpy.data.objects.remove(ob,do_unlink=True)
                bpy.data.collections.remove(ground)
            if box is not None:
                container=box.users_collection[0]
                bpy.data.objects.remove(box,do_unlink=True)
                if not len(container.objects):bpy.data.collections.remove(container)
            print('Preview',style,which,frame,tuple(action.preview.image_size),flush=True)
    finally:
        for a,(loc,action)in stored.items():
            a.group.hide_render=False;a.arm.location=loc;activate(a.arm,action)
        r.use_simplify,r.simplify_subdivision_render=prev_simplify
        r.filepath=before;scene.camera=original;scene.frame_set(current)
        bpy.data.objects.remove(preview,do_unlink=True)
        bpy.data.cameras.remove(cam_data)

