"""Blender-side reader of an imported deformation rig and its original UV seams."""
from __future__ import annotations
from collections import defaultdict
from pathlib import Path
import io, json
import numpy as np
from .avatar import split_indices,sparse,srgb
from .cache import canonical,atomic
from .detail import CONTROLS
from .math3 import mul,unit,Z

def objects(bound):
    import bpy
    return [o for o in bpy.context.scene.objects if o.type=='MESH' and o.find_armature()==bound.arm and
            o.data.vertices and o.data.polygons and not o.hide_render]

def column(items,name,n,dtype='f'):
    a=np.empty(len(items)*n,dtype)
    if len(a):items.foreach_get(name,a)
    return a.reshape(-1,n) if n!=1 else a

def weights_for(bound,ob):
    """An unmapped helper follows its closest animated parent in Bound.write()."""
    arm=bound.arm
    semantic={v:k for k,v in bound.names.items()}
    def mapped(name):
        bone=arm.data.bones.get(name)
        while bone is not None:
            if bone.name in semantic:return bound.rig.index[semantic[bone.name]]
            bone=bone.parent
        return None
    ids={g.index:mapped(g.name) for g in ob.vertex_groups if g.name in arm.data.bones and arm.data.bones[g.name].use_deform}
    default=mapped(ob.parent_bone)if ob.parent_type=='BONE' else None
    n=len(ob.data.vertices);counts=0
    weights=np.zeros((n,4),'f');joints=np.zeros((n,4),'u1')
    for vertex in ob.data.vertices:
        row={}
        for item in vertex.groups:
            k=ids.get(item.group)
            if k is not None and item.weight>1.e-7:row[k]=row.get(k,0.)+item.weight
        if not row:
            if default is None:counts+=1
            row[default if default is not None else bound.rig.index['pelvis']]=1.
        best=sorted(row.items(),key=lambda k:-k[1])[:4]
        for j,(i,w)in enumerate(best):
            joints[vertex.index,j]=i
            weights[vertex.index,j]=w
    weights/=np.maximum(1.e-7,weights.sum(1,keepdims=True))
    quant=np.rint(weights*255).astype('i')
    quant[:,0]+=255-quant.sum(axis=1)
    return joints,quant.astype('u1'),counts

def matching(name):
    """Return the semantic channels used by common additive facial shape keys."""
    if name in CONTROLS:return (name,)
    tag=name.lower().replace('_','').replace('.','').replace('-','').replace(' ','')
    if tag in ('eyeblinkleft','blinkleft'):return ('blink','wink_l')
    if tag in ('eyeblinkright','blinkright'):return ('blink','wink_r')
    aliases={'jawopen':'jaw','mouthsmile':'smile','mouthfrown':'frown','eyewide':'wide',
             'eyesquint':'squint','browinnerup':'worried','browouterup':'brow','browdown':'focus',
             'mouthpucker':'purse','mouthpress':'lips','nosesneer':'sneer','blink':'blink','smile':'smile'}
    key=aliases.get(tag.removesuffix('left').removesuffix('right'))
    return (key,)if key else ()

def keys(mesh):
    block=mesh.shape_keys
    if block and block.use_relative:
        for shape in list(block.key_blocks)[1:]:
            ids=matching(shape.name)
            if ids:yield shape,ids

def expressions(bound,take):
    """Swap animation on matching shapes only in the imported copy. Keep original data-blocks."""
    from .blender_actor import action_columns
    counts={};seen=set()
    for obj in objects(bound):
        data=obj.data.shape_keys
        if data is None or data in seen:continue
        seen.add(data)
        matches=list(keys(obj.data))
        if not matches:continue
        anim=data.animation_data
        if anim and (anim.drivers or any(not t.mute for t in anim.nla_tracks)):continue
        if anim and anim.action:
            anim.action.use_fake_user=True
            anim.action=None
        for shape,channels in matches:
            value=np.zeros(len(take))
            for field in channels:
                value+=take.channels.get(field,0.)
                counts[field]=counts.get(field,0)+1
            action_columns(data,np.clip(value,0.,1.),shape.path_from_id('value'),'表情与衣料')
        if data.animation_data and data.animation_data.action:
            data.animation_data.action.name=obj.name+' · '+take.name
    return counts

def texture(node):
    if node is None:return None
    image=node.image
    if image is None:return None
    if image.packed_file:return np.frombuffer(image.packed_file.data,'u1')
    import bpy
    p=Path(bpy.path.abspath(image.filepath))
    if p.is_file():return np.frombuffer(p.read_bytes(),'u1')
    if not image.has_data or not min(image.size):return None
    f=np.empty(len(image.pixels),'f')
    image.pixels.foreach_get(f)
    cols=f.reshape(image.size[1],image.size[0],4)[::-1]
    cols[:,:,:3]=srgb(cols[:,:,:3])
    return np.rint(np.clip(cols,0.,1.)*255).astype('u1')

def surface(mat,store,id):
    """Read ordinary base-colour textures or constants. Complex procedural nodes stay in Blender."""
    active=mat and mat.use_nodes
    bs=next((n for n in mat.node_tree.nodes if n.type=='BSDF_PRINCIPLED'),None) if active else None
    tint=list(mat.diffuse_color) if mat else [.531,.554,.58,1.]
    rough,metal,alpha,vc=.58,.0,False,False
    tex=None
    if bs:
        rough=bs.inputs['Roughness'].default_value;metal=bs.inputs['Metallic'].default_value
        base=bs.inputs['Base Color'];alpha=bs.inputs['Alpha'].is_linked
        tint=[*base.default_value[:3],bs.inputs['Alpha'].default_value]
        if base.is_linked:
            # Traverse only the base colour path, ignoring normal, opacity, gloss and AO maps.
            todo=[base.links[0].from_node];visited=set();constant=None
            while todo:
                node=todo.pop(0)
                if node in visited:continue
                visited.add(node)
                if node.type=='TEX_IMAGE'and node.image and tex is None:tex=texture(node)
                if node.type=='VERTEX_COLOR':vc=True
                if node.type in ('MIX','MIX_RGB')and node.blend_type=='MULTIPLY':
                    for pin in node.inputs:
                        if pin.type=='RGBA'and pin.enabled and not pin.is_linked:constant=list(pin.default_value)
                todo.extend(pin.links[0].from_node for pin in node.inputs if pin.is_linked and pin.type in ('RGBA','SHADER'))
            if tex is not None or vc or constant:tint=[*(constant or [1.,1.,1.])[:3],tint[3]]
    data=dict(name=mat.name if mat else 'default',factor=np.clip(tint,0,1).tolist(),alpha=bool(alpha),color=vc,
              surface=[float(np.clip(rough,.12,1.)),float(np.clip(metal,0.,1.))])
    if tex is not None:
        k='image'+str(id)
        data['image']=k;store[k]=tex
    return data

def local(bound,obj):
    return bound.stage@np.asarray(bound.arm.matrix_world.inverted()@obj.matrix_world)

def metadata(bound):
    """Estimate contact cross-sections using only vertices around mapped right-side limbs."""
    from .clearance import radius_profile
    parts=objects(bound)
    samples=defaultdict(list)
    for o in parts:
        mesh=o.data;M=local(bound,o)
        points=mul(M[:3,:3],column(mesh.vertices,'co',3))+M[:3,3]
        targets={o.vertex_groups[name].index:key.split('_')[0] for key,name in bound.names.items()
                   if name in o.vertex_groups and key.split('_')[0]in ('upperarm','lowerarm','thigh','calf')and '_r'in key}
        idx=defaultdict(list)
        for v in mesh.vertices:
            for g in v.groups:
                if g.group in targets and g.weight>.18:idx[targets[g.group]].append(v.index)
        for k,i in idx.items():samples[k].append(points[i])
    if samples:
        bound.rig.envelope=radius_profile(bound.rig,lambda bone:np.concatenate(samples[bone])if samples[bone] else np.empty((0,3)))
    return bound

def extract(bound,source,destination):
    """Capture at bind time, prior to replacing the pose. No dependency on the input file after packing."""
    materials=[];names={};store={};pieces=[];errors=0;vertices=0
    def slot(m):
        if m not in names:
            names[m]=len(materials)
            materials.append(surface(m,store,len(materials)))
        if len(materials)>32:raise ValueError('预演材质数量超过 32，请先合并贴图')
        return names[m]
    if len(bound.rig.names)>255:raise ValueError('too many skin joints')
    labels=[];volume=[]
    for obj in objects(bound):
        mesh=obj.data;mesh.calc_loop_triangles()
        if not mesh.loop_triangles:continue
        labels.append(obj.name)
        for mod in obj.modifiers:
            if mod.type=='ARMATURE':volume.append(bool(mod.use_deform_preserve_volume))
        matrix=local(bound,obj);A=matrix[:3,:3]
        src=column(mesh.vertices,'co',3)
        xyz=mul(A,src)+matrix[:3,3]
        face=column(mesh.loop_triangles,'loops',3,'i')
        if np.linalg.det(A)<0:face=face[:,::-1]
        corners=face.ravel()
        positions=column(mesh.loops,'vertex_index',1,'i')[corners]
        uv=column(mesh.uv_layers.active.data,'uv',2)[corners] if mesh.uv_layers.active else np.zeros((len(corners),2),'f')
        n=column(mesh.corner_normals,'vector',3)[corners]
        n=np.rint(np.clip(unit(mul(np.linalg.inv(A).T,n),Z),-1.,1.)*32767.).astype('<i2')
        assigned=column(mesh.loop_triangles,'material_index',1,'i')
        lookup=np.array([slot(m)for m in mesh.materials]or[slot(None)],'u1')
        mat=lookup[np.clip(assigned,0,len(lookup)-1)].repeat(3)
        vc=mesh.color_attributes.active_color
        paint=np.full((len(corners),3),255,'u1')
        if vc and vc.domain in ('POINT','CORNER') and any(m['color'] for m in materials):
            ids=positions if vc.domain=='POINT'else corners
            mult=np.array([m['color']for m in materials],bool)[mat]
            tint=column(vc.data,'color',4)[ids[mult],:3]
            paint[mult]=np.rint(srgb(tint)*255).astype('u1')
        unique,index=split_indices(positions,mat,n,uv,paint)
        joints,weights,missing=weights_for(bound,obj);errors+=missing
        selected=positions[unique]
        morph=defaultdict(lambda:np.zeros_like(xyz))
        for shape,targets in keys(mesh):
            d=column(shape.data,'co',3)-column(shape.relative_key.data,'co',3)
            for name in targets:morph[name]+=mul(A,d)
        counts,d,dn=sparse(morph,xyz,selected,positions.reshape(-1,3))
        pieces.append(dict(p=xyz[selected].astype('f'),n=n[unique],paint=paint[unique],mat=mat[unique],uv=uv[unique],
           joints=joints[selected],weights=weights[selected],amount=counts,delta=d.astype('f2'),deltaN=dn.astype('f2'),
           index=(index+vertices).astype('u4')))
        vertices+=len(selected)
    if not pieces:raise ValueError('没有能用于预演的蒙皮网格')
    for key in pieces[0]:store[key]=np.concatenate([p[key] for p in pieces])
    counts=store.pop('amount')
    if counts.max()>31 or len(store['delta'])>=2**27:raise ValueError('外部表情数据过多')
    store['address']=((np.cumsum(counts,dtype='u4')-counts)<<5)|counts
    channels=[key for i,key in enumerate(CONTROLS)if np.any(store['delta'][:,3]==i)]
    info=dict(rig=bound.rig.as_dict(),surfaces=materials,animated=channels,model=dict(style='imported',height=bound.rig.height),
              source=Path(source).name,vertices=vertices,triangles=len(store['index'])//3,
              nodes=labels,unweighted=errors,linear=not(volume and all(volume)))
    store['manifest']=np.frombuffer(canonical(info),'u1')
    buffer=io.BytesIO()
    np.savez(buffer,**store)
    atomic(destination,buffer.getvalue())
    return dict(vertices=vertices,materials=len(materials),unweighted=errors)

