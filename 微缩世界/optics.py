"""Optical backend. Focus is measured in actual scene units, including motion and depth of field."""
import bpy,math,json
from mathutils import Vector,Matrix
from pathlib import Path
from kit import ASSETS,linked,keys_for,rgb,MATS
from math import sin,cos,pi,sqrt
def blank():
 bpy.ops.wm.read_factory_settings(use_empty=True)
 MATS.clear()
 scene=bpy.context.scene;scene.name='微缩世界'
 scene.render.engine='CYCLES';scene.unit_settings.system='METRIC'
 scene.render.fps=30;scene.render.fps_base=1
 scene.render.image_settings.file_format='PNG';scene.render.image_settings.color_mode='RGB';scene.render.image_settings.compression=16
 scene.render.use_file_extension=True;scene.render.use_persistent_data=True
 scene.render.film_transparent=False;scene.render.resolution_percentage=100
 scene.view_settings.view_transform='AgX';scene.view_settings.look='AgX - Medium High Contrast'
 scene.view_settings.exposure=.25
 scene.cycles.max_bounces=5;scene.cycles.diffuse_bounces=2;scene.cycles.glossy_bounces=3;scene.cycles.transparent_max_bounces=5
 scene.cycles.transmission_bounces=3;scene.cycles.use_denoising=True
 scene.cycles.sample_clamp_indirect=3.5;scene.cycles.blur_glossy=1.
 scene.cycles.caustics_reflective=False;scene.cycles.caustics_refractive=False
 scene.cycles.use_adaptive_sampling=True;scene.cycles.adaptive_threshold=.028
 scene.cycles.adaptive_min_samples=12
 scene.cycles.seed=437;scene.cycles.use_animated_seed=False
 scene.render.use_motion_blur=True;scene.render.motion_blur_shutter=.32
 return scene
def device(scene,requested='AUTO'):
 requested=requested.upper()
 if requested=='CPU':
  scene.cycles.device='CPU';print('Backend CPU',flush=True);return 'CPU'
 p=bpy.context.preferences.addons['cycles'].preferences
 for engine in ['OPTIX','CUDA','HIP','METAL','ONEAPI']:
  if requested!='AUTO' and engine!=requested:continue
  try:p.compute_device_type=engine;p.refresh_devices()
  except (TypeError,RuntimeError):continue
  active=[d for d in p.devices if d.type==engine]
  if active:
   for d in p.devices:d.use=d.type==engine
   scene.cycles.device='GPU'
   print('Backend',engine,[d.name for d in active],flush=True)
   return engine
 scene.cycles.device='CPU';print('Backend CPU',flush=True);return 'CPU'
def quality(scene,width,samples,blur=True):
 r=scene.render;r.resolution_x=width;r.resolution_y=width*9//16
 r.use_motion_blur=bool(blur);scene.cycles.samples=samples
 scene.cycles.adaptive_threshold=.065 if samples<16 else .034 if samples<46 else .021
 scene.cycles.adaptive_min_samples=max(2,min(samples//3,16))
 scene.cycles.use_denoising=True
 scene.cycles.max_bounces=3 if samples<16 else 5
 if scene.cycles.device=='GPU' and bpy.context.preferences.addons['cycles'].preferences.compute_device_type=='OPTIX':
  try:
   scene.cycles.denoiser='OPTIX';scene.cycles.denoising_use_gpu=True
  except (TypeError,AttributeError): pass
 else:
  scene.cycles.denoiser='OPENIMAGEDENOISE'
  if hasattr(scene.cycles,'denoising_use_gpu'):scene.cycles.denoising_use_gpu=False
def lamp(label,pos,kind,energy,col,**kwargs):
 light=bpy.data.lights.new(label,type=kind);light.energy=energy;light.color=rgb(col)[:3]
 o=linked(label,light);o.location=pos
 for k,v in kwargs.items():setattr(light,k,v)
 return o
def daylight(scene,solar=(-.74,-.19,.74),power=6.35,warmth=0xffe1b0,haze=2.4,fill=.55,spin=3.2,hdri='spruit_sunrise_2k.hdr'):
 w=bpy.data.worlds.new('天光');scene.world=w;w.use_nodes=True;nodes=w.node_tree.nodes;links=w.node_tree.links
 coord=nodes.new('ShaderNodeTexCoord');mapping=nodes.new('ShaderNodeMapping');mapping.inputs['Rotation'].default_value=(0,0,spin)
 env=nodes.new('ShaderNodeTexEnvironment');env.image=bpy.data.images.load(str(ASSETS/hdri),check_existing=True)
 links.new(coord.outputs['Generated'],mapping.inputs['Vector']);links.new(mapping.outputs[0],env.inputs['Vector'])
 tint=nodes.new('ShaderNodeMixRGB');tint.inputs[0].default_value=.28;tint.inputs[2].default_value=(.35,.51,.78,1)
 links.new(env.outputs['Color'],tint.inputs[1]);links.new(tint.outputs[0],nodes['Background'].inputs['Color']);nodes['Background'].inputs['Strength'].default_value=fill
 sun=lamp('日光',tuple(Vector(solar)*60),'SUN',power,warmth,angle=math.radians(haze))
 sun.rotation_euler=(-Vector(solar)).to_track_quat('-Z','Y').to_euler()
 return sun
def lens(scene,eye,aim,focus=None,mm=82,scale=85,fstop=4.6,shift=(0,0),name='高位长焦',end=None,track=None):
 # Equivalent entrance pupil on a scale model. A 1:85 set + 85 mm at f/4.6
 # translates to a virtual entrance pupil of 1.57 m in full-sized geometry.
 if scale<=0 or mm<=0 or fstop<0:raise ValueError('Invalid lens scale, mm or aperture')
 data=bpy.data.cameras.new(name);cam=linked(name,data);scene.camera=cam
 data.sensor_width=36;data.lens=mm;data.clip_start=.1;data.clip_end=500.
 data.shift_x,data.shift_y=shift
 data.dof.use_dof=bool(fstop);data.dof.aperture_fstop=max(.01,fstop/scale);data.dof.aperture_blades=8
 cam['model_scale']=scale;cam['physical_fstop']=fstop
 origin=linked(name+' · 焦点',None);origin.empty_display_type='SPHERE';origin.empty_display_size=.23
 data.dof.focus_object=origin;origin.location=focus or aim
 cam.location=eye;cam.rotation_euler=(Vector(aim)-Vector(eye)).to_track_quat('-Z','Y').to_euler()
 if track:
  # Frame, aim, focus and focal length in mm. Ease only at the selected beats.
  eyeKeys=[];angles=[];focusKeys=[]
  for point in track:
   f=point['f'];e=point.get('eye',eye);a=point.get('aim',aim)
   eyeKeys.append((f,e));angles.append((f,(Vector(a)-Vector(e)).to_track_quat('-Z','Y').to_euler()[:]))
   focusKeys.append((f,point.get('focus',focus or aim)))
   data.lens=point.get('mm',mm);data.keyframe_insert(data_path='lens',frame=f)
   data.dof.aperture_fstop=max(.01,point.get('fstop',fstop)/scale);data.dof.keyframe_insert(data_path='aperture_fstop',frame=f)
  keys_for(cam,eyeKeys,'location',method='BEZIER');keys_for(cam,angles,'rotation_euler',method='BEZIER');keys_for(origin,focusKeys,'location',method='BEZIER')
  for prop in [cam,origin,data]:
   for fc in prop.animation_data.action.fcurves:
    for k in fc.keyframe_points:k.handle_left_type='AUTO_CLAMPED';k.handle_right_type='AUTO_CLAMPED'
 elif end:
  start=scene.frame_start;stop=scene.frame_end
  e=end.get('eye',eye);a=end.get('aim',aim);f=end.get('focus',focus or aim)
  pairs=[(start,eye),(stop,e)]
  keys_for(cam,pairs,'location')
  keys_for(cam,[(start,cam.rotation_euler[:]),(stop,(Vector(a)-Vector(e)).to_track_quat('-Z','Y').to_euler()[:])],'rotation_euler')
  keys_for(origin,[(start,tuple(origin.location)),(stop,f)],'location')
 return cam
def save(scene,file):
 scene.frame_set(scene.frame_start)
 if bpy.context.screen:
  for area in bpy.context.screen.areas:
   if area.type=='VIEW_3D':
    area.spaces.active.region_3d.view_perspective='CAMERA'
    area.spaces.active.shading.color_type='MATERIAL';area.spaces.active.overlay.show_overlays=False
    area.spaces.active.clip_end=500
 bpy.context.preferences.filepaths.save_version=0
 bpy.ops.wm.save_as_mainfile(filepath=str(file),compress=True,relative_remap=True)

