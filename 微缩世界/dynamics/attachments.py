"""Reusable rigid sockets and deformable markings on a skinned garment, inside Blender."""
import numpy as np
from .math3 import *
from .blender_actor import add_weight,driver
from kit import linked
import bpy
from mathutils import Matrix,Vector
from mathutils.bvhtree import BVHTree

def bind_prop(ob,arm,bone,*,relative=None):
    """Bind a prop authored in rig rest space. Optional offset is bone-local."""
    b=arm.data.bones[bone]
    rest=b.matrix_local@Matrix.Translation((0,b.length,0))
    world=ob.matrix_basis.copy()
    ob.parent=arm;ob.parent_type='BONE';ob.parent_bone=bone
    ob.matrix_parent_inverse=rest.inverted()
    if relative is not None:world=b.matrix_local@Matrix(relative)@world
    ob.matrix_basis=world
    return ob

def patch(actor,name,centre,right,up,width,height,material,*,part=0,rows=5,cols=11,relief=.0023):
    """Ray-project a flexible insignia onto the rest garment. Carry over continuous skin
    weights and shape deltas from the underlying triangle instead of parenting a flat billboard."""
    m=actor.human.parts[part]
    verts=m.xyz
    if min(rows,cols)<1:raise ValueError('empty patch')
    tri=np.array([(f[0],f[j-1],f[j])for f in m.faces for j in range(2,len(f))],dtype=int)
    tree=BVHTree.FromPolygons(verts.tolist(),tri.tolist(),all_triangles=True)
    r=unit(right);u=unit(project(np.asarray(up),r));normal=unit(cross(r,u))
    points=[];indices=[];bary=[];tex=[];faces=[]
    for j in range(rows+1):
        for i in range(cols+1):
            start=np.asarray(centre)+r*width*(i/cols-.5)+u*height*(j/rows-.5)
            loc,nrm,k,_=tree.ray_cast(Vector(start),Vector(-normal),.5)
            if loc is None:raise ValueError('patch misses garment '+name)
            index=tri[k];a,b,c=verts[index]
            weights=np.linalg.lstsq(np.stack((b-a,c-a),axis=1),np.asarray(loc)-a,rcond=None)[0]
            weights=np.maximum(0.,np.r_[1-weights.sum(),weights])
            bary.append(weights/weights.sum());indices.append(index)
            points.append(np.asarray(loc)+relief*normal)
            if i and j:
                x=len(points)-1
                faces.append((x-cols-2,x-cols-1,x,x-1))
                tex.extend([((i-1)/cols,(j-1)/rows),(i/cols,(j-1)/rows),(i/cols,j/rows),((i-1)/cols,j/rows)])
    xyz=np.asarray(points);data=bpy.data.meshes.new(name)
    data.from_pydata(xyz.tolist(),[],faces)
    data.uv_layers.new(name='图案').data.foreach_set('uv',np.asarray(tex,'f').ravel())
    data.polygons.foreach_set('use_smooth',np.ones(len(data.polygons),bool));data.materials.append(material);data.update()
    obj=linked(name,data,actor.group);obj.parent=actor.arm
    interp=lambda a:np.einsum('ijp,ij->ip',a[np.asarray(indices)],np.asarray(bary))
    add_weight(obj,interp(m.weights),actor.rig.names)
    obj.shape_key_add(name='参考',from_mix=False)
    for k,v in m.targets.items():
        delta=interp(v)
        if length(delta).max()<1.e-5:continue
        key=obj.shape_key_add(name=k,from_mix=False)
        key.data.foreach_set('co',np.ascontiguousarray(xyz+delta,'f').ravel());driver(key,actor.arm,k)
    mod=obj.modifiers.new('服装蒙皮','ARMATURE');mod.object=actor.arm;mod.use_deform_preserve_volume=True
    return obj

def capsule_contact(ob,prop,capsules,*,clearance=.00032,name='接触 / 软组织'):
    """Post-skin contact field for round handles, rails or a helmet band (unit scale).

    Each capsule is (centre, axis, half-length, radius) in prop-local metres.
    The editable node graph follows the prop. Use for small skin-pad residuals after hand
    IK, not a substitute for collision-free skeletal motion.
    """
    if not capsules or not 0<=clearance<.02:raise ValueError('invalid contact skin')
    if any(abs(float(x)-1.)>1e-5 for o in (ob,prop)for x in o.matrix_world.to_scale()):
        raise ValueError('apply object scale before fitting a contact field')
    graph=bpy.data.node_groups.new(name,'GeometryNodeTree')
    for mode in ('INPUT','OUTPUT'):
        graph.interface.new_socket(name='Geometry',in_out=mode,socket_type='NodeSocketGeometry')
    def node(kind,x,y):
        n=graph.nodes.new(kind);n.location=(x*200.,y*205.);return n
    def connect(n,key,value):
        if isinstance(value,bpy.types.NodeSocket):graph.links.new(value,n.inputs[key])
        else:n.inputs[key].default_value=value
    def vec(x,y,op,a,b=None):
        n=node('ShaderNodeVectorMath',x,y);n.operation=op
        connect(n,0,a)
        if b is not None:connect(n,'Scale' if op=='SCALE'else 1,b)
        return n.outputs['Value'if op in ('DOT_PRODUCT','LENGTH')else 'Vector']
    def num(x,y,op,a,b):
        n=node('ShaderNodeMath',x,y);n.operation=op
        connect(n,0,a);connect(n,1,b)
        return n.outputs[0]
    start=node('NodeGroupInput',0,2).outputs[0]
    obj=node('GeometryNodeObjectInfo',0,-1)
    obj.transform_space='RELATIVE';connect(obj,'Object',prop)
    pos=node('GeometryNodeInputPosition',1,0).outputs[0]
    def rotate(x,y,v):
        n=node('ShaderNodeVectorRotate',x,y);n.rotation_type='EULER_XYZ'
        connect(n,'Vector',tuple(map(float,v)))
        connect(n,'Rotation',obj.outputs['Rotation'])
        return n.outputs[0]
    for k,(centre,axis,half,radius)in enumerate(capsules):
        if radius<=0 or half<0 or length(axis)<1.e-6:raise ValueError('invalid contact capsule')
        y=-k*6
        c=vec(3,y-1,'ADD',rotate(2,y-1,centre),obj.outputs['Location'])
        a=rotate(2,y-3,unit(axis))
        relative=vec(4,y,'SUBTRACT',pos,c)
        u=vec(5,y-1,'DOT_PRODUCT',relative,a)
        bounded=num(7,y-1,'MINIMUM',num(6,y-1,'MAXIMUM',u,-float(half)),float(half))
        d=vec(9,y,'SUBTRACT',relative,vec(8,y-2,'SCALE',a,bounded))
        dist=vec(10,y-1,'LENGTH',d)
        scalar=num(11,y-1,'SUBTRACT',float(radius+clearance),dist)
        direction=vec(10,y+1,'NORMALIZE',d)
        delta=vec(12,y,'SCALE',direction,scalar)
        n=node('GeometryNodeSetPosition',13+k,2)
        connect(n,'Geometry',start)
        connect(n,'Selection',num(12,y-2,'GREATER_THAN',scalar,0.))
        connect(n,'Offset',delta)
        start=n.outputs['Geometry']
    connect(node('NodeGroupOutput',14+len(capsules),2),0,start)
    mod=ob.modifiers.new(name,'NODES');mod.node_group=graph
    return mod

