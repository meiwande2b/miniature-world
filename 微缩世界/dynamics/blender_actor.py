"""Blender bridge for the miniature actor. All authored data survive append and re-open."""
from __future__ import annotations
import json,math,os
import numpy as np
import bpy
from mathutils import Vector,Matrix
from kit import collection,linked,make,Nodes,keys_for,rgb
from .math3 import *
from .human import generate, Human

from .detail import CONTROLS as CHANNELS
def texture(part,body,asset,tint=None,high=True):
    label=part.label;skin=label=='body';eye=label in ('high-poly','low-poly')
    cloth=label.startswith(('male_','female_'))
    m=bpy.data.materials.new(asset+' / '+label);m.use_nodes=True
    m.diffuse_color=rgb(0xdeab86 if skin else 0x30282c if part.opacity else 0x3e617e if cloth else 0x3e3b35)
    n=Nodes(m)
    tex=n.node('TexImage');tex.image=bpy.data.images.load(str(part.diffuse),check_existing=True)
    tex.interpolation='Linear';tex.label='底色'
    col=tex.outputs['Color']
    if tint:
        color=rgb(tint);col=n.mix(col,color,1.,'MULTIPLY')
        m['tint']=color[:3]
    if skin:
        color=(body.complexion,body.complexion*.965,body.complexion*.951,1.)
        col=n.mix(col,color,1.,'MULTIPLY');m['tint']=color[:3]
        n.bsdf(Roughness=.53,Specular_IOR_Level=.276)
        if high:
            n.bsdf(Subsurface_Weight=.075,Subsurface_Scale=.0026,Subsurface_Radius=(1.,.38,.22))
            noise=n.noise(197.12,3,n.node('TexCoord').outputs['UV'])
            n.bsdf(Roughness=n.ramp(noise,(.396,)*3,(.58,)*3),Normal=n.bump(noise,.211,.00039))
    elif eye:
        from .face import IRISES
        # Two irises share one UV atlas. Radial pigmentation applies only to the
        # annulus, preserving dark pupils, veins, and the transparent lens masks.
        uv=n.node('TexCoord').outputs['UV']
        def dist(x,y):
            a=n.node('VectorMath');a.operation='DISTANCE';n.set(a,0,uv);n.set(a,1,(x,y,0.))
            return a.outputs[1]
        radius=n.op('MINIMUM',dist(.292,.289),dist(.707,.702))
        def ramp(a,b):
            return n.op('MINIMUM',1.,n.op('MAXIMUM',0.,n.op('MULTIPLY',1/(b-a),n.op('SUBTRACT',radius,a))))
        iris=ramp(.035,.042);edge=ramp(.098,.119)
        mask=n.op('MULTIPLY',iris,n.op('SUBTRACT',1.,edge))
        red=n.node('SeparateXYZ');n.set(red,0,col)
        fibers=n.op('MINIMUM',1.52,n.op('ADD',.178,n.op('MULTIPLY',red.outputs[0],7.41)))
        pigment=n.mix((.003,.002,.002,1.),rgb(IRISES[body.iris][1]),fibers)
        col=n.mix(col,pigment,mask)
        n.bsdf(Roughness=.118,Specular_IOR_Level=.48,Coat_Weight=.82,Coat_Roughness=.061,Alpha=tex.outputs['Alpha'],
               Emission_Color=pigment,Emission_Strength=n.op('MULTIPLY',float(body.eye_light),mask))
    elif label=='teeth_shape01':
        n.bsdf(Roughness=.337,Specular_IOR_Level=.311,Subsurface_Weight=.146,Subsurface_Scale=.0012,
               Emission_Color=col,Emission_Strength=.064)
    else:
        normal=None
        if part.normal:
            bump=n.node('NormalMap');n.set(bump,'Strength',.728)
            n.set(bump,'Color',n.uvimg(part.normal,1,True));normal=bump.outputs['Normal']
        if cloth:
            if high:normal=n.bump(n.noise(597.,2,n.node('TexCoord').outputs['UV']),.245,.00045,normal)
            n.bsdf(Sheen_Weight=.247,Sheen_Roughness=.69,Roughness=.677,Specular_IOR_Level=.217)
        if part.opacity:
            # Keep alpha coverage while limiting stochastic noise in stacks of hair cards.
            n.bsdf(Alpha=n.op('POWER',tex.outputs['Alpha'],.84),Roughness=.48,Specular_IOR_Level=.254)
        if normal:n.bsdf(Normal=normal)
    n.bsdf(Base_Color=col)
    return m
def add_weight(obj,matrix,names):
    # Group by quantised weight so a mesh of 40k vertices never needs 40k API round trips.
    wt=np.maximum(matrix,0)
    wt=wt/np.maximum(wt.sum(axis=1,keepdims=True),1.e-6)
    mat=np.rint(wt*1024.).astype('i')
    major=wt.argmax(1)
    mat[np.arange(len(wt)),major]+=1024-mat.sum(axis=1)
    for i in np.flatnonzero(mat.max(0)):
        col=mat[:,i];ids=np.flatnonzero(col)
        indices=ids[np.argsort(col[ids])]
        g=obj.vertex_groups.new(name=names[i])
        cuts=np.flatnonzero(np.diff(col[indices]))+1
        for ix in np.split(indices,cuts):g.add(ix.tolist(),float(col[ix[0]])/1024.,'REPLACE')
def action_columns(obj,values,path,group,eps=1.e-6):
    values=np.array(values,dtype=np.float32)
    if values.ndim==1:values=values[:,None]
    t=np.arange(1,len(values)+1)
    if len(values)>2 and np.max(np.abs(values[1:]-values[0]))<eps:t=np.array([1]);values=values[:1]
    keys_for(obj,list(zip(t,values.tolist())),path,group)
def driver(shape,owner,field):
    d=shape.driver_add('value').driver
    d.type='AVERAGE'
    v=d.variables.new();v.type='SINGLE_PROP';v.name='influence'
    v.targets[0].id=owner;v.targets[0].data_path='["'+field+'"]'
def skeleton(rig,group,name):
    data=bpy.data.armatures.new(name+' · 骨架')
    obj=linked(name,data,group);obj['skeletal_format']='miniature-humanoid-v2'
    obj['rig_spec']=json.dumps(rig.as_dict(),ensure_ascii=False,separators=(',',':'))
    view=bpy.context.view_layer
    if bpy.context.mode!='OBJECT':bpy.ops.object.mode_set(mode='OBJECT')
    view.objects.active=obj;obj.select_set(True);bpy.ops.object.mode_set(mode='EDIT')
    edit=data.edit_bones
    for n in rig.names:
        b=edit.new(n);b.head=rig.head[n];b.tail=rig.tail[n]
        v=b.tail-b.head
        b.align_roll(Vector((0,0,1) if abs(v.normalized().z)<.927 else (1,0,0)))
        if rig.parents[n]:b.parent=edit[rig.parents[n]]
        b.use_deform=n!='Root'
    bpy.ops.object.mode_set(mode='OBJECT');obj.select_set(False);data.display_type='STICK'
    return obj

def cover_for_render(obj,part):
    """Hide only covered polygons in the evaluated object. Retain base data
    and an upstream skinned surface for fitting and collision consumers."""
    return cover_mask(obj,part.hidden_faces())

def cover_mask(obj,mask):
    if len(mask)!=len(obj.data.polygons):raise ValueError('skin coverage count mismatch')
    attr=obj.data.attributes.new('mw4_cover','BOOLEAN','FACE')
    attr.data.foreach_set('value',np.ascontiguousarray(mask,bool))
    tree=bpy.data.node_groups.new('MW4 · 可逆遮挡','GeometryNodeTree')
    tree.interface.new_socket(name='Geometry',in_out='INPUT',socket_type='NodeSocketGeometry')
    tree.interface.new_socket(name='Geometry',in_out='OUTPUT',socket_type='NodeSocketGeometry')
    start=tree.nodes.new('NodeGroupInput');end=tree.nodes.new('NodeGroupOutput')
    flag=tree.nodes.new('GeometryNodeInputNamedAttribute');flag.data_type='BOOLEAN'
    flag.inputs['Name'].default_value=attr.name
    hide=tree.nodes.new('GeometryNodeDeleteGeometry');hide.domain='FACE'
    tree.links.new(start.outputs['Geometry'],hide.inputs['Geometry'])
    tree.links.new(flag.outputs['Attribute'],hide.inputs['Selection'])
    tree.links.new(hide.outputs['Geometry'],end.inputs['Geometry'])
    mod=obj.modifiers.new('仅隐藏衣物遮挡面','NODES');mod.node_group=tree
    return mod

class Actor:
    def __init__(self,model=None,name='近景演员',*,detail=1,tint=None):
        human=self.human=model if isinstance(model,Human) else generate(model)
        self.rig=human.rig
        self.group=group=collection(name+' · 可复用')
        self.arm=arm=skeleton(human.rig,group,name)
        self.objects={}
        for field,title in CHANNELS.items():
            arm[field]=0.
            arm.id_properties_ui(field).update(min=0.,max=1.,description=title)
        for role,part in human.layers.items():
            data=bpy.data.meshes.new(name+' / '+part.label)
            data.from_pydata(part.xyz.tolist(),[],part.faces)
            data.polygons.foreach_set('use_smooth',np.ones(len(data.polygons),dtype=bool))
            data.uv_layers.new(name='UV0').data.foreach_set('uv',np.ascontiguousarray(part.uv,'f').ravel())
            if data.validate(verbose=True):raise ValueError('invalid surface '+part.label)
            data.update()
            obj=linked(data.name,data,group);obj.parent=arm
            self.objects[part.label]=obj;obj['mw4_layer']=role
            data.materials.append(texture(part,human.body,name,tint if part is human.parts[0] else None,detail>0))
            add_weight(obj,part.weights,human.rig.names)
            if part.opacity:obj.visible_shadow=False
            if part.targets:
                obj.shape_key_add(name='基础',from_mix=False)
                for k,d in part.targets.items():
                    shape=obj.shape_key_add(name=k,from_mix=False)
                    shape.data.foreach_set('co',np.ascontiguousarray(part.xyz+d,'f').ravel())
                    driver(shape,arm,k)
            mod=obj.modifiers.new('保体积蒙皮','ARMATURE');mod.object=arm;mod.use_deform_preserve_volume=True
            if part.coverage is not None:cover_for_render(obj,part)
            if detail and part.label not in ('high-poly','low-poly','teeth_shape01') and not part.opacity:
                sub=obj.modifiers.new('最终细分','SUBSURF');sub.levels=0;sub.render_levels=min(2,int(detail))
                sub.quality=3
        self.arm['model_spec']=json.dumps(vars(human.body))
        if detail>=2:
            from .fibers import groom
            self.groom=groom(self)
    def animate(self,take):
        write_action(self.arm,self.rig,take)
        return self.arm

def write_action(arm,rig,take):
    """Dense world-space skin transforms to native, editable local Blender channels."""
    if take.info.get('rig_signature',rig.signature())!=rig.signature():raise ValueError('take belongs to another rest pose')
    # Preserve user-authored actions when a new take is assigned to an existing rig.
    if arm.animation_data and arm.animation_data.action:
        arm.animation_data.action.use_fake_user=True
        arm.animation_data.action=None
    for pb in arm.pose.bones:pb.matrix_basis=Matrix.Identity(4)
    rest=np.array([arm.data.bones[n].matrix_local[:] for n in rig.names],dtype=float)
    inv=inverse(rest)
    idx=rig.index
    chunks=take.skin_matrices(rig)@rest
    for j,n in enumerate(rig.names):
        parent=rig.parents[n]
        if parent is None:v=inv[j]@chunks[:,j]
        else:
            i=idx[parent]
            v=(inv[j]@rest[i])@(inverse(chunks[:,i])@chunks[:,j])
        pb=arm.pose.bones[n];pb.rotation_mode='QUATERNION'
        q=continuous(quaternion(v[:,:3,:3]))
        action_columns(arm,q,pb.path_from_id('rotation_quaternion'),n)
        if np.max(np.abs(v[:,:3,3]))>1.e-6:action_columns(arm,v[:,:3,3],pb.path_from_id('location'),n)
    for k in CHANNELS:
        if k in arm:action_columns(arm,take.channels.get(k,np.zeros(1)),'["'+k+'"]','姿态与表情')
    if arm.animation_data and arm.animation_data.action:
        arm.animation_data.action.name=arm.name+' · '+take.name
    bpy.context.scene.frame_set(bpy.context.scene.frame_current)

