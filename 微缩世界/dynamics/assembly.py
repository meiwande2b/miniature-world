"""Built-in Blender staging adapter. Called inside the existing headless runner."""
from __future__ import annotations
from pathlib import Path as FilePath
import json,math,struct
import bpy
import numpy as np
from mathutils import Vector
import optics
from kit import Batch,make,wall,collection,keys_for,rgb,Nodes
from dynamics.blender_actor import Actor
from dynamics.human import generate
from dynamics.retarget import Take
from dynamics import blender_stage,blender_fx
from dynamics.camera import body_bounds
from dynamics import staging
from dynamics.breakage import validate
from dynamics.cache import atomic,canonical

def studio(scene,centre=(0,0,1),span=1.,floor=0.,extent=1.):
    """A neutral studio with a large overhead softbox, two edge lights and a textured cyclorama."""
    scene.world=bpy.data.worlds.new('冷灰天幕');scene.world.use_nodes=True
    bg=scene.world.node_tree.nodes['Background']
    bg.inputs[0].default_value=(.138,.205,.282,1.);bg.inputs[1].default_value=.596
    scene.cycles.transparent_max_bounces=15;scene.cycles.volume_bounces=1
    scene.view_settings.exposure=-.491
    if floor is not None:
        layer=collection('台面')
        mat=wall('摄影棚 / 磨砂地坪',0x465362,1.54,.796,.0014,.612)
        # One continuous cyclorama avoids a horizon seam in long-lens facial tests.
        b=Batch();r=max(9.63,extent*1.24+4.34)
        u=np.arange(112)*(2*np.pi/112.)
        ring=np.column_stack([np.cos(u),np.sin(u),np.zeros_like(u)])
        base0=np.array([centre[0],centre[1],floor-.001])
        rows=[base0+ring*r]
        for a in np.linspace(0.,np.pi*.5,19)[1:]:
            rows.append(base0+ring*(r+4.13*np.sin(a))+[0,0,4.13*(1.-np.cos(a))])
        rows.append(rows[-1]+[0.,0.,46.])
        n=len(ring)
        faces=[tuple(range(n))]
        for j in range(len(rows)-1):
            for i in range(n):
                v=n*j+i;w=n*j+(i+1)%n
                faces.append((v,v+n,w+n,w))
        b.add(np.vstack(rows),faces,mat,True)
        b.emit('无缝地台',layer,False)
    base=Vector(centre);span=float(span)
    for name,position,power,color,width in [('柔光',(3.9,-3.61,3.54),602,0xffecd8,3.29),
            ('填充',(2.98,2.925,1.49),257,0xe0eeff,3.245),('轮廓',(-2.56,1.5,2.461),617,0xffdeb2,2.132),
            ('侧蓝',(-2.8,-2.76,1.82),246,0x90ccff,2.98)]:
        p=base+Vector(position)*span
        obj=optics.lamp(name,p,'AREA',power*span**2,color,shape='DISK',size=width*span)
        obj.rotation_euler=(base-p).to_track_quat('-Z','Y').to_euler()
    if extent>3.:
        for sign in (-1.,1.):
            p=base+Vector((sign*extent*.41,-1.6,3.03))
            obj=optics.lamp('条形补光',p,'AREA',396.,0xffefdf,shape='RECTANGLE',size=extent*.43,size_y=1.77)
            obj.rotation_euler=Vector((0,1.6,-2.846)).to_track_quat('-Z','Y').to_euler()

def packed_actor(actor,kind='MODEL'):
    actor.group.asset_mark()
    actor.group.asset_data.description='米制，Z 向上。原生骨架、服装和表情控制器。'
    actor.group.asset_data.tags.new('微缩世界')
    actor.arm['active_style']=actor.human.body.style
    action=actor.arm.animation_data.action if actor.arm.animation_data else None
    if action:
        action.use_fake_user=True
        action.asset_mark();action.asset_data.tags.new(actor.human.body.style)

def load_box(scene,file,colors=(0xe27725,0x27323b),skin=None):
    if str(file).endswith('.json'):
        params=json.loads(FilePath(file).read_bytes())
        pos=np.asarray(params['position']);rotation=np.asarray(params['rotation']);x,y,z=params['size'];rail=params.get('rail')
    else:
        with np.load(file,allow_pickle=False)as f:
            pos=f['position'];rotation=f['rotation'];x,y,z=f['size']
            rail=json.loads(str(f['rail']))if 'rail'in f else None
    b=Batch();metal=make('箱扣 · 石墨',colors[1],.37,.391);paint=make('箱壁 · 釉面',colors[0],.461,.165,coat=.21)
    if rail:
        b.box((0,0,0),(x,y-.108,z-.024),paint)
        axes=rail.get('axes',[rail['axis']]*len(rail['centres']))
        for sign in (1.,-1.):
            b.box((sign*(x*.5-.02),0,0),(.041,y,z-.026),paint)
            b.box((0,sign*(y*.5-.052),0),(x-.093,.009,z-.077),metal)
            b.box((0,0,sign*(z*.5-.043)),(x-.036,y,.033),paint)
        if len(axes)>2:
            brass=make('铝扣 / 标牌',0xbec8c5,.322,.713)
            for sign in (-1.,1.):
                b.box((0,sign*(y*.5-.025),.0),(x*.353,.057,z-.078),paint)
                b.box((0.,sign*(y*.5+.006),.0),(x*.177,.008,.108),metal)
                for n in range(4):
                    b.box((-.068+.044*n,sign*(y*.5+.011),.0),(.021,.006,.052),0xf2b046,(0.,.376,0.))
                for u in (-1.,1.):
                    b.box((u*x*.186,sign*y*.5,0.),(.038,.049,z-.044),metal)
                    b.box((u*x*.186,sign*(y*.5+.024),.096),(.036,.012,.073),brass)
            for u in (-1.,1.):b.box((u*x*.186,0.,z*.5),(.038,y+.031,.011),metal)
        for axis,origin in zip(axes,rail['centres']):
            sign=np.sign(origin[1]);v=np.asarray(axis)*rail['half']
            b.rod(origin-v,origin+v,rail['radius'],metal,24)
            for end in [origin-v,origin+v]:
                reach=max(.061,abs(origin[1])-y/2+.063)
                b.rod(end,end-[0.,sign*reach,0.],rail['radius']*.93,metal,16)
                b.rod(end-.127*v,end+.127*v,rail['radius']*1.163,paint,18)
    else:b.box((0,0,0),(x,y,z-.024),paint)
    for sign in (-1.,1.):
        b.box((0,0,sign*(z/2-.017)),(x+.013,y+.013,.033),metal)
        if not rail:b.box((0,sign*(y/2+.007),z*.14),(.168,.014,.045),metal)
        b.box((sign*(x/2+.001),0,.026),(.003,.136,.065),0xf2e7d0)
    box=b.emit('握持物 · 试验箱',collection('载荷'),True,.0036)
    box.rotation_mode='QUATERNION'
    keys_for(box,list(enumerate(pos.tolist(),1)),'location')
    keys_for(box,list(enumerate(rotation.tolist(),1)),'rotation_quaternion')
    if rail and skin:
        from dynamics.attachments import capsule_contact
        for i,mesh in enumerate(skin if isinstance(skin,list)else [skin]):
            indices=slice(i*2,i*2+2)
            capsule_contact(mesh,box,[(c,a,rail['half'],rail['radius'])for c,a in zip(rail['centres'][indices],axes[indices])])
    return box

def export_glb(scene,actor,dest,animated=True):
    """Simplify only the export material copies. The studio shader remains in the .blend."""
    materials=[];rest=[]
    previous=bpy.context.view_layer.objects.active
    selected=bpy.context.selected_objects[:]
    try:
        bpy.ops.object.select_all(action='DESELECT')
        actor.arm.select_set(True);bpy.context.view_layer.objects.active=actor.arm
        for part in actor.human.parts:
            ob=actor.objects[part.label];ob.select_set(True)
            m=bpy.data.materials.new('PBR · '+part.label);m.use_nodes=True
            materials.append(m)
            g=Nodes(m);diff=g.node('TexImage');diff.image=bpy.data.images.load(str(part.diffuse),check_existing=True)
            g.bsdf(Base_Color=diff.outputs[0],Roughness=.562)
            if part.opacity or part.label=='high-poly':
                g.bsdf(Alpha=diff.outputs[1])
                if hasattr(m,'surface_render_method'):m.surface_render_method='DITHERED'
            rest.append((ob,ob.data.materials[0]));ob.data.materials[0]=m
        absolute=FilePath(dest).resolve();stage=absolute.with_suffix('.partial.glb')
        scene.frame_set(scene.frame_start)
        result=bpy.ops.export_scene.gltf(filepath=str(stage),export_format='GLB',use_selection=True,
            export_animations=animated,export_animation_mode='ACTIVE_ACTIONS',export_frame_range=True,export_anim_slide_to_zero=True,
            export_force_sampling=True,export_skins=True,export_morph=True,export_morph_animation=animated,
            export_optimize_animation_size=True,export_yup=True,export_apply=False,export_extras=False)
        if 'FINISHED'not in result or not stage.exists():raise RuntimeError('GLB export did not finish')
        # Retain the host basis for round-trips without changing the standard glTF axes.
        payload=stage.read_bytes()
        length=struct.unpack_from('<I',payload,12)[0]
        info=json.loads(payload[20:20+length])
        info['asset'].setdefault('extras',{})['miniatureSpace']='BLENDER_Z_UP'
        credit=absolute.parent/'credits.txt'
        if credit.is_file():info['asset']['copyright']=credit.read_text('utf8')
        text=canonical(info);text+=b' '*((-len(text))%4)
        binary=payload[20+length:]
        stage.write_bytes(struct.pack('<4sIII4s',b'glTF',2,20+len(text)+len(binary),len(text),b'JSON')+text+binary)
        stage.replace(absolute)
    finally:
        for ob,material in rest:ob.data.materials[0]=material
        for m in materials:
            if not m.users:bpy.data.materials.remove(m)
        bpy.ops.object.select_all(action='DESELECT')
        for ob in selected:ob.select_set(True)
        bpy.context.view_layer.objects.active=previous

_marker_seconds={}
def label_events(scene,events):
    labels={'footstep':'脚步','impact':'碰撞','crack':'开裂','detach':'脱离','splash':'入水','grasp':'握紧','release':'松手','free':'释放','dent':'地面沉陷','lift':'离地','settle':'落稳'}
    placed=set()
    for e in events:
        if e['type']not in labels:continue
        f=round(e['second']*scene.render.fps)+1
        tag=labels[e['type']]
        if (tag,f)in placed or not 1<=f<=scene.frame_end:continue
        marker=scene.timeline_markers.new(tag+' / '+str(e.get('id',e.get('side',''))),frame=f)
        _marker_seconds[marker.as_pointer()]=float(e['second'])
        placed.add((tag,f))

def footing(take):
    if take.terrain is None:return 0.
    from dynamics.ground import Terrain
    field=Terrain(take.terrain)
    field.install(collection('地形 / 足迹'),take.fps)
    return take.terrain['base']-take.terrain['depth']-.014

def load_motion_prop(job,opt):
    if opt.get('load') or opt['type']=='team':
        with np.load(job/'prop.npz',allow_pickle=False)as f:
            return {k:f[k] for k in ['size','position','rotation']}

def install_world(scene,job,opt,data,take):
    if round(data['duration']*data['fps'])!=len(take) or data['fps']!=take.fps:raise ValueError('interaction time mismatch')
    blender_stage.install(data,relief=opt.get('relief',1.))
    if data.get('cloths'):
        from dynamics.blender_textile import install as textile
        textile(data,job/'cache')
    if opt.get('effects',True):blender_fx.install(data,job/'cache',**opt.get('fx',{}))
    label_events(scene,data['events'])
    return next((s['position'][2]+s['size'][2]*.5 for s in data['statics'] if s['id']=='__ground__'),None)

def body_scene(scene,job,opt):
    take=Take.load(job/'motion.npz')
    actor=Actor(opt['actor'],name=opt.get('name','动力学角色'),detail=opt.get('detail',1))
    actor.animate(take)
    packed_actor(actor)
    scene.frame_end=len(take)
    points=body_bounds(take,actor.rig)
    if opt.get('load'):load_box(scene,job/'prop.npz',skin=actor.objects['body'])
    stage=load_motion_prop(job,opt)
    camera=staging.actor_camera(opt,[take],[actor.rig],load=stage)
    low,high=points.min((0,1)),points.max((0,1))
    if opt.get('world'):
        data=validate(json.loads((job/'replay.json').read_bytes()))
        ground=install_world(scene,job,opt,data,take)
    else:ground=footing(take)
    studio(scene,(low+high)/2,1.03,extent=float(np.max(high-low)),floor=ground)
    camera.install(scene,**staging.lens(opt))
    label_events(scene,take.events)
    if opt.get('glb'):export_glb(scene,actor,job/'actor.glb')
    bpy.context.view_layer.objects.active=actor.arm
    actor.arm.select_set(True)
    return actor
def team_scene(scene,job,opt):
    takes=[];actors=[];bounds=[]
    for i,spec in enumerate(opt['cast']):
        take=Take.load(job/f'actor-{i}.npz')
        actor=Actor(spec,name=('左侧'if not i else '右侧')+' / 协同角色',detail=opt.get('detail',1))
        actor.animate(take)
        packed_actor(actor)
        takes.append(take);actors.append(actor);bounds.append(body_bounds(take,actor.rig))
    scene.frame_end=len(takes[0])
    load_box(scene,job/'prop.npz',skin=[a.objects['body'] for a in actors])
    lens=staging.actor_camera(opt,takes,[a.rig for a in actors],load=load_motion_prop(job,opt))
    studio(scene,(0.,0.,.94),1.182)
    lens.install(scene,**staging.lens(opt))
    for i,t in enumerate(takes):label_events(scene,[dict(e,id='左'if i==0 else '右')for e in t.events if e.get('side')!='r'])
    note=bpy.data.texts.new('协作说明')
    note.write('左侧和右侧演员共用一条刚体轨迹。接触事件是四个独立握点。\n'
               '测量值对应烘焙状态。重新编辑动作后请同步变更载荷与手部约束。\n'
               +(job/'credits.txt').read_text('utf8'))
    bpy.ops.object.select_all(action='DESELECT')
    bpy.context.view_layer.objects.active=actors[0].arm;actors[0].arm.select_set(True)

def external_scene(scene,job,opt):
    """Original asset stays on disk. Bind and pack the imported copy only."""
    from dynamics.interchange import import_model
    from dynamics import recipe
    from dynamics.acoustics import performance
    from dynamics.blender_avatar import metadata,extract,expressions
    bound=metadata(import_model(opt['model'],**opt['bind']))
    stream=extract(bound,opt['model'],job/'.cache'/'bind-input.npz')if opt.get('avatar') else None
    take,raw,load=recipe.evaluate(bound.rig,opt['recipe'])
    replay=None
    if opt.get('world'):
        from dynamics.coupling import coupled
        take,replay=coupled(bound.rig,take,opt['recipe']['world'],load=load,cache=job/'.cache')
    frames=opt.get('frames',())
    if not opt.get('tempo')and frames and not 1<=min(frames)<=max(frames)<=len(take):raise ValueError('frame outside motion')
    scene.frame_end=len(take)
    action=bound.write(take,place=True)
    action.use_fake_user=True;action.asset_mark()
    action.asset_data.description='已适配导入骨架，'+str(len(take))+' 帧'
    channels=expressions(bound,take)
    binding=bound.verify(take)
    binding['morph_channels']=channels
    if stream:binding['stream']=stream
    atomic(job/'mapping.json',canonical(bound.names))
    recipe.save(job,bound.rig,opt['recipe'],take,raw,load,model=opt['model'],extra=binding)
    if load is not None:load_box(scene,job/'prop.npz')
    points=body_bounds(take,bound.rig)
    low,high=points.min((0,1)),points.max((0,1))
    if replay is not None:
        atomic(job/'replay.json',canonical(replay))
        atomic(job/'events.json',canonical(sorted([*take.events,*replay['events']],key=lambda e:e['second'])))
        ground=install_world(scene,job,opt,replay,take)
    else:ground=footing(take)
    studio(scene,(low+high)/2,1.03,extent=float(np.max(high-low)),floor=ground)
    staging.actor_camera(opt,[take],[bound.rig],load=load_motion_prop(job,dict(opt,load=bool(load)))).install(scene,**staging.lens(opt))
    label_events(scene,take.events)
    if opt.get('audio'):performance(job/'mix.wav',opt,[take],[bound.rig],load,mass=take.info.get('load_kg',13.),stems=opt.get('stems',False),replay=replay)
    bpy.ops.object.select_all(action='DESELECT')
    bpy.context.view_layer.objects.active=bound.arm;bound.arm.select_set(True)
    note=bpy.data.texts.new('绑定说明')
    note.write((job/'credits.txt').read_text('utf8')+'\n'+json.dumps(bound.names,ensure_ascii=False,indent=2))

def motion_library(scene,job,opt):
    from dynamics.library import ACTORS,ACTIONS
    cast=[];report=[];cards=[]
    for index,ident in enumerate(opt['styles']):
        label,spec=ACTORS[ident]
        a=Actor(spec,name=label+' / '+ident,detail=opt.get('detail',1))
        a.arm.location=(0.,1.37-index*1.37,0.)
        # Actions are independently selectable. The rest-pose file opens on a neutral hold.
        for key in opt['motions']:
            take=Take.load(job/ident/(key+'.npz'))
            a.animate(take)
            action=a.arm.animation_data.action
            action.name=ident+' / '+ACTIONS[key]['title']
            action.use_fake_user=True;action.asset_mark();action.asset_data.tags.new(ident)
            action.asset_data.description='体型 '+ident+'，'+str(len(take))+' 帧。'+str(take.fps)+' fps。'
            action['rig_signature']=a.rig.signature();action['frames']=len(take)
            report.append([a.arm.name,action.name,len(take)])
            cards.append((a,action,take,key,int(ACTIONS[key]['start'])+1))
        take=Take.load(job/ident/'neutral.npz')
        a.animate(take);a.arm.animation_data.action.name=ident+' / 待机'
        packed_actor(a);cast.append(a)
        cards.append((a,a.arm.animation_data.action,take,'neutral',1))
    scene.frame_end=120;scene.frame_set(1)
    studio(scene,(0,0,1.),span=1.327)
    optics.lens(scene,(6.86,-1.63,1.48),(0.,0.,.978),mm=61,scale=1.,fstop=7.2)
    if opt.get('thumbnails'):
        from dynamics.thumbnails import render_cards
        render_cards(scene,job,cast,cards,load_box,opt.get('backend','AUTO'))
    for a in cast:a.arm.select_set(False)
    bpy.context.view_layer.objects.active=cast[0].arm
    cast[0].arm.select_set(True)
    note=bpy.data.texts.new('用法与来源')
    note.write('每个角色都在独立集合里。选择骨架，在动作编辑器切换同名前缀的动作。\n'
       '动作以 30 fps 烘焙。时间线末帧可以按下面列表修改。\n'
       '这份库保存角色和骨架动作。需要带道具或地形的自包含工程，可在动力学实验室导出对应场景再用 shoot.py scene 生成。\n'
       '动作数据来自 ACCAD, The Ohio State University, Open Motion Project. CC BY 3.0.\n'
       'https://accad.osu.edu/research/motion-lab/mocap-system-and-data\n'
       'https://creativecommons.org/licenses/by/3.0/\n'
       '动作已经过重采样、重定向、接触修正和姿态调整。模型为 MakeHuman CC0 数据衍生。\n\n'
       +'\n'.join(f'{who}    {name}    {count} 帧'for who,name,count in report))
    atomic(job/'actions.json',canonical(report))
def physics_scene(scene,job,opt):
    data=validate(json.loads((job/'replay.json').read_bytes()))
    scene.frame_end=round(data['duration']*data['fps'])
    blender_stage.install(data,relief=opt.get('relief',0.))
    if data.get('cloths'):
        from dynamics.blender_textile import install as textile
        textile(data,job/'cache')
    if opt.get('effects',True):blender_fx.install(data,job/'cache',**opt.get('fx',{}))
    level=next((item['position'][2]+item['size'][2]/2 for item in data['statics'] if item['id']=='__ground__'),None)
    at,span=staging.anchor(data)
    studio(scene,at,span=span*1.4,floor=level)
    staging.physics_camera(opt,data).install(scene,**staging.lens(opt))
    label_events(scene,data['events'])
def build(args):
    job=FilePath(args['work']);opts=args['options'];s=optics.blank()
    s.frame_start=1;s.render.fps=int(opts.get('fps',30))
    if opts['type']=='actor':body_scene(s,job,opts)
    elif opts['type']=='external':external_scene(s,job,opts)
    elif opts['type']=='team':team_scene(s,job,opts)
    elif opts['type']=='library':motion_library(s,job,opts)
    elif opts['type']=='physics':physics_scene(s,job,opts)
    else:raise ValueError('unknown stage type')
    if opts.get('tempo'):
        from dynamics.tempo import Clock,apply_output
        from dynamics.blender_tempo import bake
        clock=Clock(s.frame_end,s.render.fps,opts['tempo'])
        if args.get('frames')and not 1<=min(args['frames'])<=max(args['frames'])<=clock.frames:raise ValueError('frame outside retimed take')
        if opts['type']=='external':apply_output(job,clock,opts)
        bake(s,clock,marker_seconds=_marker_seconds)
    s.frame_set(1)
    if opts.get('audio')and(job/'mix.wav').exists():
        editor=s.sequence_editor_create()
        sound=editor.strips.new_sound('空间拟音',str(job/'mix.wav'),1,1)
        sound.sound.pack()
        if (job/'mix.cues.json').is_file():
            cues=json.loads((job/'mix.cues.json').read_bytes())
            label_events(s,[dict(type=e['event'],second=e['second'],id='箱体') for e in cues if e['event'] in ('lift','settle')])
    if opts['type']=='actor':
        note=bpy.data.texts.new('角色与动作来源')
        note.write((job/'credits.txt').read_text('utf8'))
    bpy.ops.file.pack_all()
    return s
