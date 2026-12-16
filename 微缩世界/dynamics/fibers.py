"""Optional close-up hair. The card mesh supplies colour, volume and a 3-D support surface."""
import numpy as np
from .math3 import *

def follow_surface(model,count=8500,seed=18):
    from mathutils.bvhtree import BVHTree
    from mathutils import Vector
    hair=model.parts[3]
    h=model.rig.height/1.803
    xyz=hair.xyz
    tri=np.array([(f[0],f[i-1],f[i])for f in hair.faces for i in range(2,len(f))])
    scalp=model.rig.head['head']+h*(-.021*X+.057*Z)
    tri=tri[(xyz[tri].mean(axis=1)[:,2]>scalp[2]-.092*h)]
    a,b,c=np.moveaxis(xyz[tri],1,0)
    area=length(cross(b-a,c-a))
    if not len(area)or area.sum()<=0:return None
    rng=np.random.default_rng(seed)
    idx=rng.choice(len(tri),size=count,p=area/area.sum())
    u,v=rng.random((2,count));u=np.sqrt(u)
    surface=(1-u[:,None])*a[idx]+u[:,None]*lerp(b[idx],c[idx],v)
    # Surface normals on individual cards have opposite winding. Orient them to the outside.
    normal=unit(cross(b[idx]-a[idx],c[idx]-a[idx]))
    radial=unit(surface-scalp)
    normal=np.where((dot(normal,radial)<0)[:,None],-normal,normal)
    normal=unit(lerp(normal,radial,.45))
    # Side part and rearward fall. Wind at the temples is kept short.
    side=np.tanh((surface[:,1]-scalp[1]+.015)/.013)
    root=surface
    growth=-X+.247*side[:,None]*Y-(.6-2.55*(root[:,0:1]-scalp[0]))*Z
    if hair.label in ('short03','braid01'):growth+=-.55*Y+.71*X
    direction=unit(project(growth+rng.normal(0,.152,root.shape),normal))
    wild=rng.random(count)<.052
    strand=h*(.012+.018*rng.random(count)+.018*wild)*step(-.109,-.023,root[:,2]-scalp[2])
    lift=h*(.00054+.00188*rng.random(count)+.0032*wild)
    bend=rng.normal(0,.00144,(count,1))*unit(cross(direction,normal))
    # For each guide, stay on the nearest part of the groom while preserving tangent continuity.
    tree=BVHTree.FromPolygons(xyz.tolist(),tri.tolist(),all_triangles=True)
    result=[];n=7
    for i,u in enumerate(np.linspace(0.,1.,n)):
        q=root+direction*(strand*u)[:,None]+bend*(u*u)-.002*h*(u*u)*Z
        if i:
            near=np.array([tuple(tree.find_nearest(Vector(p))[0])for p in q])
            q=lerp(q,near,.926)
        height=(np.sin(u*np.pi)*.73+.45*u)*lift-.00134*h*(1-u)**3
        result.append(q+normal*height[:,None])
    data=np.stack(result,axis=1)
    valid=(length(np.diff(data,axis=1)).max(axis=1)<.012*h)&(strand>.006*h)
    radii=h*(.000039+rng.random((len(data),1))*.000047)*(1.-.931*np.linspace(0.,1.,n)[None,:]**2)
    return np.ascontiguousarray(data[valid],'f'),np.ascontiguousarray(radii[valid],'f')

def groom(actor,*,count=8500,seed=18,melanin=.724):
    import bpy
    from mathutils import Matrix
    from kit import linked
    model=actor.human
    result=follow_surface(model,count,seed)
    if not result:return
    co,rad=result
    data=bpy.data.hair_curves.new(actor.arm.name+' / 发丝')
    data.add_curves([co.shape[1]]*len(co))
    data.position_data.foreach_set('vector',co.ravel())
    data.attributes.new('radius','FLOAT','POINT').data.foreach_set('value',rad.ravel())
    ob=linked(data.name,data,actor.group)
    ob.parent=actor.arm;ob.parent_type='BONE';ob.parent_bone='head'
    bone=actor.arm.data.bones['head']
    ob.matrix_parent_inverse=(bone.matrix_local@Matrix.Translation((0,bone.length,0))).inverted()
    mat=bpy.data.materials.new(data.name);mat.use_nodes=True
    tree=mat.node_tree
    surf=tree.nodes.new('ShaderNodeBsdfHairPrincipled')
    surf.parametrization='MELANIN'
    surf.inputs['Melanin'].default_value=melanin
    surf.inputs['Roughness'].default_value=.427
    surf.inputs['Random Roughness'].default_value=.117
    surf.inputs['Random Color'].default_value=.174
    tree.links.new(surf.outputs[0],tree.nodes.get('Material Output').inputs[0])
    data.materials.append(mat)
    return ob

