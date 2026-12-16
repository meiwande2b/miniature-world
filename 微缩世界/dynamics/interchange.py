"""Non-destructive adapter for *deformation* armatures, including Mixamo and UE-style aliases.

Only plain data bones are targeted. Constraints and NLA are not removed or disabled. Bind a copy of
the final deformation skeleton for complex rigs. The default writes a new action in original rig space.
"""
from __future__ import annotations
from dataclasses import dataclass
from pathlib import Path
import numpy as np
from .human import Rig
from .retarget import joints,plain,read,SIDES
from .contact import solve
from .math3 import *

def geometry_points(arm,local):
    """Gather weighted rest vertices, ignoring helper spheres and detached scene furniture."""
    import bpy
    out=[]
    for ob in bpy.context.scene.objects:
        if ob.type!='MESH' or ob.find_armature()!=arm:continue
        if not len(ob.data.vertices):continue
        v=np.empty((len(ob.data.vertices),3),'f')
        ob.data.vertices.foreach_get('co',v.ravel())
        mat=local@np.array(arm.matrix_world.inverted()@ob.matrix_world)
        out.append(mul(mat[:3,:3],v)+mat[:3,3])
    return np.concatenate(out)if out else None

def canonical(arm,mapping=None,*,metres_per_unit=None,sole_height=None):
    """Infer +X forward and Z up, with origin between the feet, from the bind pose."""
    bones=arm.data.bones
    M=joints(tuple(bones.keys()),mapping)
    alias={plain(k):k for k in bones.keys()}
    for s in SIDES:
        side='Left'if s=='l'else 'Right'
        for digit in ('thumb','index','middle','ring','pinky'):
            for i in (1,2,3):
                key=f'{digit}_0{i}_'+s
                for possible in (key,side+'Hand'+digit+str(i),side+digit+str(i)):
                    if plain(possible) in alias:
                        M.setdefault(key,alias[plain(possible)]);break
    for name in ('Root','root','RootMotion'):
        if name in bones and name!=M['pelvis']:M.setdefault('Root',name);break
    # Recognise optional detail joints only when they form compatible sets.
    for part in ('upperarm','lowerarm','thigh'):
        for s in SIDES:
            semantic=part+'_'+s+'_twist'
            target=alias.get(plain(semantic))
            if target and (bones[target].head_local-bones[M[part+'_'+s]].head_local).length<.0005:
                M.setdefault(semantic,target)
    for family in [('eye_l','eye_r'),('tail_1','tail_2','tail_3')]:
        if all(k in M or plain(k)in alias for k in family):
            for k in family:
                if k not in M:M[k]=alias[plain(k)]
        else:
            for k in family:M.pop(k,None)
    world=np.array(arm.matrix_world)
    sizes=length(world[:3,:3].T)
    if np.ptp(sizes)>.001 or min(sizes)<=1.e-7 or np.linalg.det(world[:3,:3])<=0:
        raise ValueError('apply non-uniform or negative scale to a copy of the rig first')
    scale=float(np.mean(sizes)if metres_per_unit is None else metres_per_unit)
    if not np.isfinite(scale) or scale<=0:raise ValueError('invalid metre scale')
    def vec(k):return np.array(bones[M[k]].head_local)
    left=unit(vec('thigh_l')-vec('thigh_r'))+unit(vec('upperarm_l')-vec('upperarm_r'))
    feet=.5*(vec('foot_l')+vec('foot_r'))
    up=unit(vec('pelvis')-feet)
    for i in range(3):
        # Correct only a small bind lean. Keep axis-aligned model coordinates exact.
        d=float(dot(up,np.eye(3)[i]))
        if abs(d)>.989:up=np.eye(3)[i]*np.sign(d)
    R=torso(left,up).T
    centre=.5*(vec('thigh_l')+vec('thigh_r'))
    C=rigid(R*scale,-R@centre*scale)
    geometry=geometry_points(arm,C)
    ankle=(C[:3,:3]@feet+C[:3,3])[2]
    if sole_height is not None:ground=ankle-float(sole_height)
    elif geometry is not None:ground=geometry[:,2].min()
    else:ground=ankle-.086
    C[2,3]-=ground
    if geometry is not None:geometry[:,2]-=ground
    def point(v):return C[:3,:3]@np.array(v)+C[:3,3]
    body={k:point(bones[b].head_local)for k,b in M.items()}
    heights=[body['head'][2]+.142]
    if geometry is not None:heights.append(geometry[:,2].max())
    height=float(max(heights))
    if height<.35 or height>6.:raise ValueError('unexpected rig size, set metres_per_unit explicitly')
    root=body['pelvis'];shoulder=.5*(body['upperarm_l']+body['upperarm_r'])
    body.setdefault('Root',np.zeros(3))
    body.setdefault('neck_01',lerp(shoulder,body['head'],.384))
    for i,k in enumerate(['spine_01','spine_02','spine_03'],1):
        body.setdefault(k,lerp(root,body['neck_01'],i*.236))
    order=[];P={};H={};T={}
    def add(key,parent,tail=None):
        head=body[key]
        end=body[tail]if tail else point(bones[M[key]].tail_local)if key in M else head+.062*Z
        if length(end-head)<.0001:end=head+.041*Z
        order.append(key);P[key]=parent;H[key]=head;T[key]=end
    add('Root',None)
    spine=['pelvis','spine_01','spine_02','spine_03','neck_01','head']
    for i,k in enumerate(spine):add(k,spine[i-1]if i else 'Root',spine[i+1]if i<5 else None)
    sole={}
    for s,sgn in (('l',1),('r',-1)):
        q='_'+s
        foot=body['foot'+q]
        if 'ball'+q not in body:body['ball'+q]=foot+.073*height*X-.74*foot[2]*Z
        if 'clavicle'+q not in body:body['clavicle'+q]=lerp(shoulder,body['upperarm'+q],.146)
        for group,origin in [(['thigh','calf','foot','ball'],'pelvis'),(['clavicle','upperarm','lowerarm','hand'],'spine_03')]:
            for i,k in enumerate(group):add(k+q,origin if not i else group[i-1]+q,group[i+1]+q if i<3 else None)
        for digit in ('thumb','index','middle','ring','pinky'):
            for i in (1,2,3):
                key=f'{digit}_0{i}'+q
                if key not in M:break
                add(key,'hand'+q if i==1 else f'{digit}_0{i-1}'+q)
        if geometry is not None:
            band=geometry[(geometry[:,1]*sgn>0)&(geometry[:,2]<foot[2]+.017)&(length(geometry-foot)<height*.174)]
            if len(band)>=14:
                from .fitting import contact_patch
                sole[s]=contact_patch(band-foot)
                continue
        sole[s]=np.array([[x,y,-foot[2]]for x in height*np.linspace(-.031,.111,8)for y in (-.024*height,.024*height)])
    for side in SIDES:
        for part in ('upperarm','lowerarm','thigh'):
            target=part+'_'+side
            if target+'_twist'in M:add(target+'_twist',target)
        if 'eye_'+side in M:add('eye_'+side,'head')
    if 'tail_1'in M:
        for i in range(1,4):add('tail_'+str(i),'head' if i==1 else 'tail_'+str(i-1),'tail_'+str(i+1) if i<3 else None)
    rig=Rig(tuple(order),P,H,T,sole,height)
    return rig,{k:v for k,v in M.items() if k in H},C

@dataclass
class Bound:
    arm:object
    rig:Rig
    names:dict
    stage:np.ndarray
    @classmethod
    def from_armature(cls,arm,mapping=None,**kwargs):
        if arm.type!='ARMATURE':raise TypeError('expected an armature object')
        return cls(arm,*canonical(arm,mapping,**kwargs))
    def write(self,take,*,place=False):
        """Write a new action. Preserve an existing action as a data-block with a fake user."""
        import bpy
        from mathutils import Matrix
        from .blender_actor import action_columns
        arm=self.arm
        if arm.animation_data and arm.animation_data.nla_tracks and any(not t.mute for t in arm.animation_data.nla_tracks):
            raise ValueError('mute or bake active NLA on a separate deformation rig')
        actual={key:k for k,key in self.names.items()}
        if len(actual)!=len(self.names):raise ValueError('two semantic joints refer to one bone')
        for b in actual:
            pb=arm.pose.bones[b]
            if any(not c.mute and c.influence>.001 for c in pb.constraints):
                raise ValueError('bake constraints on a copy of '+b+' before binding')
        C=self.stage;inv=np.linalg.inv(C)
        skin=inv@take.skin_matrices(self.rig)@C
        if place:
            # glTF/FBX skin modifiers may reference the armature without parenting to it.
            # Move these siblings in lockstep, without changing the rest proportions.
            def ancestry(ob):
                chain=[]
                while ob.parent is not None:
                    ob=ob.parent;chain.append(ob)
                return chain
            loose={ob:ob.matrix_world.copy()for ob in bpy.context.scene.objects
                   if ob.type=='MESH'and ob.find_armature()==arm and arm not in ancestry(ob)}
            transform=Matrix(C)@arm.matrix_world.inverted()
            arm.matrix_world=Matrix(C)
            for ob in sorted(loose,key=lambda o:len(ancestry(o))):
                ob.matrix_world=transform@loose[ob]
        if arm.animation_data and arm.animation_data.action:
            arm.animation_data.action.use_fake_user=True
            arm.animation_data.action=None
        for bone in arm.pose.bones:bone.matrix_basis=Matrix.Identity(4)
        # Traverse all bones, including intervening helpers, without renaming or changing their rolls.
        posed={};rest={b.name:np.array(b.matrix_local)for b in arm.data.bones}
        for b in arm.data.bones:
            name=b.name
            parent=b.parent.name if b.parent else None
            relative=np.linalg.inv(rest[parent])@rest[name]if parent else rest[name]
            current=posed[parent]@relative if parent else np.broadcast_to(relative,(len(take),4,4))
            if name not in actual:
                posed[name]=current;continue
            dest=skin[:,self.rig.index[actual[name]]]@rest[name]
            local=inverse(current)@dest
            pb=arm.pose.bones[name];pb.rotation_mode='QUATERNION'
            action_columns(arm,continuous(quaternion(local[:,:3,:3])),pb.path_from_id('rotation_quaternion'),name)
            if b.use_connect:
                dest[:,:3,3]=current[:,:3,3]
            else:action_columns(arm,local[:,:3,3],pb.path_from_id('location'),name)
            posed[name]=dest
        action=arm.animation_data.action
        action.name=arm.name+' · '+take.name
        bpy.context.scene.frame_set(bpy.context.scene.frame_current)
        return action
    def verify(self,take,count=16):
        """Meter-space reconstruction errors, including connected bones with fixed locations."""
        import bpy
        scene=bpy.context.scene;frame=scene.frame_current
        samples=np.unique(np.rint(np.linspace(0,len(take)-1,min(len(take),count))).astype(int))
        errors={}
        try:
            for i in samples:
                scene.frame_set(1+int(i))
                for name,target in self.names.items():
                    p=self.stage@np.array([*self.arm.pose.bones[target].head,1.])
                    residual=1000*float(length(p[:3]-take.point(name)[i]))
                    errors[name]=max(errors.get(name,0.),residual)
        finally:scene.frame_set(frame)
        return dict(frames=(samples+1).tolist(),max_mm=max(errors.values()),joints_mm=errors)
    def animate(self,clip,*,fps=30,place=False,solve_options=None,**read_options):
        track=read(clip,fps=fps,**read_options)
        result=solve(self.rig,track,**(solve_options or {}));self.write(result,place=place)
        return result

def import_model(source,*,mapping=None,include_scene=False,**options):
    """Data interchange inside Blender. Bind an existing armature with Bound.from_armature()."""
    import bpy
    p=Path(source).resolve(strict=True);ext=p.suffix.lower()
    previous=set(bpy.context.scene.objects)
    if ext in ('.glb','.gltf'):bpy.ops.import_scene.gltf(filepath=str(p))
    elif ext=='.fbx':bpy.ops.import_scene.fbx(filepath=str(p),use_anim=False,ignore_leaf_bones=False)
    else:raise ValueError('select FBX or glTF, or pass a native Blender armature to Bound')
    arms=[o for o in bpy.context.scene.objects if o not in previous and o.type=='ARMATURE']
    if len(arms)!=1:raise ValueError('expected exactly one imported armature, got '+str(len(arms)))
    # A scene file can bring in its own lights or a camera. Imported helpers stay
    # available to the artist, while the preview retains its own lighting and exposure.
    linked=set(arms[0].children_recursive)
    for obj in set(bpy.context.scene.objects)-previous:
        if obj.type in ('LIGHT','CAMERA'):obj.hide_render=True
        if not include_scene and obj.type=='MESH' and obj not in linked and obj.find_armature()!=arms[0]:
            # Some exchange files also contain unbound collision guides, camera targets and sets.
            # Retain these objects in the Blender file but omit them from the isolated character.
            obj.hide_render=True
            obj.hide_set(True)
            obj['unbound_import']=True
    return Bound.from_armature(arms[0],mapping,**options)

