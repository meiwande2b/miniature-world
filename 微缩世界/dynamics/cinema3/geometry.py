"""Import rigid WebGL2 geometry, vertex paint and sampled object transforms into Blender.

Topology: little-endian xyz/normal/rgb/material/node/uv in 13 floats per vertex,
triangles of uint32 indices. Node IDs are zero-based and animation starts at 1.
"""
from __future__ import annotations
import base64
from collections.abc import Mapping
import numpy as np

from . import _Graph


def _buffer(blob,dtype,stride):
    if not isinstance(blob,(str,bytes)):
        raise ValueError('geometry stream must use base64')
    data=base64.b64decode(blob,validate=True)
    if len(data)%(np.dtype(dtype).itemsize*stride):
        raise ValueError('geometry buffer ends inside a record')
    return np.frombuffer(data,dtype=dtype).reshape(-1,stride)


def _poses(values):
    p=np.array(values,dtype=np.float64,copy=True)
    if p.ndim!=2 or p.shape[1]!=7 or not len(p) or not np.isfinite(p).all():
        raise ValueError('each rigid pose needs position xyz and rotation wxyz')
    q=p[:,3:]
    norm=np.linalg.norm(q,axis=1)
    if np.min(norm)<1.e-8:
        raise ValueError('zero length object rotation')
    q/=norm[:,None]
    # Consecutive q and -q describe one orientation. Keep interpolated frames on
    # the short arc, including exported samples following a full turn.
    if len(q)>1:
        signs=np.where(np.einsum('ij,ij->i',q[1:],q[:-1])<0.,-1.,1.)
        q[1:]*=np.cumprod(signs)[:,None]
    return p


def _entry(table,index):
    if isinstance(table,Mapping):
        return table.get(str(index),table.get(index))
    if table is not None and index<len(table):
        return table[index]
    return None


def decode(entry):
    """Validate the entire packet before allocating any Blender objects."""
    v=_buffer(entry['vertices'],'<f4',13)
    f=_buffer(entry['indices'],'<u4',3)
    if not len(f):return []
    if not len(v) or f.max()>=len(v) or not np.isfinite(v).all():
        raise ValueError('invalid geometry vertex or face index')
    poses=_poses(entry['nodes'])
    raw=v[:,9:11]
    if not np.all(raw==np.trunc(raw)) or np.min(raw)<0 or raw[:,0].max()>15 or raw[:,1].max()>=len(poses):
        raise ValueError('invalid material category or node number')
    node=raw[:,1].astype(np.int32)[f]
    if not np.all(node==node[:,:1]):
        raise ValueError('a rigid face cannot span multiple nodes')
    root=str(entry.get('name') or '场景几何')
    result=[]
    labels=np.unique(node[:,0])
    for i in labels:
        label=_entry(entry.get('names'),int(i))
        if not label:
            label=root if len(labels)==1 else root+' · %03d'%i
        keys=_entry(entry.get('keys'),int(i))
        animated=keys is not None and len(keys)>0
        chain=_poses(keys) if animated else poses[i:i+1]
        faces=f[node[:,0]==i]
        ids,remap=np.unique(faces.ravel(),return_inverse=True)
        local=v[ids]
        tris=remap.reshape(-1,3).astype(np.int32)
        points=local[:,:3][tris]
        normals=np.cross(points[:,1]-points[:,0],points[:,2]-points[:,0])
        # Spheres and tapered rods can have coincident pole vertices. Keep all
        # visible triangles, remove only the zero-area triangles at those poles.
        real=np.einsum('ij,ij->i',normals,normals)>1.e-22
        if not np.any(real):continue
        tris=tris[real]
        average=local[:,3:6][tris].mean(1)
        flip=np.einsum('ij,ij->i',normals[real],average)<0
        tris[flip]=tris[flip][:,[1,0,2]]
        result.append((int(i),str(label),local,tris,chain,animated))
    return result


def _edge_distance(vertices,triangles):
    """Analytic object-space corner distances for smooth sub-mm edge highlights.

    Only hard/open edges contribute. An internal triangulation diagonal or a
    duplicated UV seam with matching normals is invisible to this mask.
    """
    _,shared=np.unique(np.round(vertices[:,:6],decimals=5),axis=0,return_inverse=True)
    index=shared.reshape(-1)[triangles].astype(np.uint64)
    a=index[:,[1,2,0]]
    b=index[:,[2,0,1]]
    edge=np.minimum(a,b)*(np.uint64(len(vertices))+1)+np.maximum(a,b)
    _,inverse,counts=np.unique(edge.ravel(),return_inverse=True,return_counts=True)
    exposed=counts[inverse].reshape(-1,3)==1
    p=vertices[:,:3][triangles]
    sides=p[:,[1,2,0]]-p[:,[2,0,1]]
    area=np.linalg.norm(np.cross(sides[:,0],sides[:,1]),axis=1)
    height=area[:,None]/np.maximum(np.linalg.norm(sides,axis=-1),1.e-9)
    values=height[:,None,:]*np.eye(3,dtype=np.float32)[None,:,:]
    values=np.where(exposed[:,None,:],values,1.).astype('f')
    return values.reshape(-1,3)


def _mesh(verts,faces,name,materials):
    import bpy
    geo=bpy.data.meshes.new(name)
    geo.from_pydata(verts[:,:3].tolist(),[],faces.tolist())
    geo.update()
    if len(geo.polygons)!=len(faces):
        raise ValueError('geometry topology changed during Blender import')
    normals=np.array(verts[:,3:6],dtype='f',copy=True)
    normals/=np.maximum(1.e-9,np.linalg.norm(normals,axis=1)[:,None])
    geo.polygons.foreach_set('use_smooth',np.ones(len(faces),bool))
    geo.normals_split_custom_set_from_vertices(normals.tolist())
    uvs=geo.uv_layers.new(name='UVMap')
    uvs.data.foreach_set('uv',verts[:,11:13][faces].astype('f').ravel())
    colors=geo.color_attributes.new(name='mw_paint',type='FLOAT_COLOR',domain='POINT')
    rgba=np.empty((len(verts),4),'f')
    srgb=np.maximum(0.,verts[:,6:9])
    rgba[:,:3]=np.where(srgb<=.04045,srgb/12.92,((srgb+.055)/1.055)**2.4)
    rgba[:,3]=1.
    colors.data.foreach_set('color',rgba.ravel())
    kinds=verts[faces[:,2],9].astype(np.int32)
    slots,index=np.unique(kinds,return_inverse=True)
    if {0,3,4,6,7,8}.intersection(slots):
        edge=geo.attributes.new(name='mw_edge',type='FLOAT_VECTOR',domain='CORNER')
        edge.data.foreach_set('vector',np.ascontiguousarray(_edge_distance(verts,faces)).ravel())
    for k in slots:
        if k not in materials:materials[k]=_surface(int(k))
        geo.materials.append(materials[k])
    geo.polygons.foreach_set('material_index',index.astype('i').ravel())
    geo.update()
    return geo


def _surface(kind):
    import bpy
    key='geometry3.%d'%kind
    existing=next((m for m in bpy.data.materials if m.get('miniature3_paint')==key),None)
    if existing is not None:return existing
    labels=['砂岩','铺装','玻璃','拉丝金属','工业烤漆','标志灯片','哑光涂层','木纹','釉面','织物','灯箱','橡胶','信号布','冰面']
    name=labels[kind] if kind<len(labels) else '不透明涂层'
    mat=bpy.data.materials.new('M3 · '+name)
    mat['miniature3_paint']=key
    mat.use_nodes=True
    g=_Graph(mat.node_tree)
    bs=g.new('ShaderNodeBsdfPrincipled',344,125)
    output=g.new('ShaderNodeOutputMaterial',656,125)
    g.socket(output,'Surface',bs.outputs[0])
    paint=g.new('ShaderNodeVertexColor',-1138,343,'物件底色')
    paint.layer_name='mw_paint'
    pigment=paint.outputs['Color']
    tex=g.new('ShaderNodeTexCoord',-1586,12)
    pos=tex.outputs['Object']

    def noise(scale,detail,x,y,coord=pos):
        v=g.new('ShaderNodeTexNoise',x,y)
        g.socket(v,'Vector',coord)
        g.socket(v,'Scale',scale)
        g.socket(v,'Detail',detail)
        g.socket(v,'Roughness',.592)
        return v.outputs['Fac']
    rough,metal,coat={
        0:(.808,0.,0.),2:(.09,0.,.25),3:(.312,.691,.026),
        4:(.366,.194,.272),6:(.68,.054,0.),7:(.682,0.,0.),
        8:(.427,.081,.304),9:(.79,0.,0.),10:(.266,0.,.19),
        11:(.734,0.,0.),12:(.79,0.,0.),13:(.171,0.,.554)
    }.get(kind,(.55,.06,0.))
    if kind==2:
        g.socket(bs,'Transmission Weight',.715)
        g.socket(bs,'IOR',1.487)
    if kind in (5,10):
        path=g.new('ShaderNodeLightPath',-866,-204)
        view=g.op('MAXIMUM',path.outputs['Is Camera Ray'],path.outputs['Is Glossy Ray'],-622,-167)
        emission=g.op('MULTIPLY_ADD',view,8.46 if kind==10 else 2.15,-406,-126)
        emission.node.inputs[2].default_value=.54 if kind==10 else .25
        g.socket(bs,'Emission Color',pigment)
        g.socket(bs,'Emission Strength',emission)
    if kind in (9,12):
        g.socket(bs,'Sheen Weight',.242)
        g.socket(bs,'Sheen Roughness',.648)
    if kind in (0,3,4,6,7,8):
        # The same surface follows node motion. Object-space noise avoids texture
        # drift when a lamp, cargo piece or helmet is moved after import.
        grain=noise(98.31,2.5,-1157,-54)
        macro=noise(3.18,3.1,-1380,346)
        if kind==7:
            stretch=g.new('ShaderNodeVectorMath',-1360,45)
            stretch.operation='MULTIPLY'
            g.socket(stretch,0,tex.outputs['UV'])
            g.socket(stretch,1,(3.12,83.52,1.))
            grain=noise(1.,3.,-1148,-370,stretch.outputs['Vector'])
        a,b=(.725,1.21) if kind in (0,7) else (.929,1.054)
        tint=g.ramp(grain,(.142,a),(.823,b),-846,198,'纹理')
        pigment=g.mix(pigment,tint,.86,-557,350,'MULTIPLY')
        variation=.087 if kind in (3,4,8) else .058
        rough=g.ramp(macro,(.137,rough-variation),(.879,rough+variation),-822,509,'反光分布')
        attr=g.new('ShaderNodeAttribute',-1318,-719,'边缘距离')
        attr.attribute_name='mw_edge'
        axes=g.new('ShaderNodeSeparateXYZ',-1067,-725)
        g.socket(axes,0,attr.outputs['Vector'])
        mn=g.op('MINIMUM',axes.outputs[0],axes.outputs[1],-870,-706)
        distance=g.op('MINIMUM',mn,axes.outputs[2],-687,-696)
        width=.00174 if kind in (0,7) else .00108
        band=g.ramp(distance,(0.,0.),(width,1.),-494,-612,'边缘微倒角')
        slope=g.op('MULTIPLY',grain,.13 if kind in (0,7) else .036,-628,-221)
        depth=g.op('ADD',band,slope,-209,-442)
        bump=g.new('ShaderNodeBump',55,-283,'表面微起伏')
        g.socket(bump,'Height',depth)
        g.socket(bump,'Strength',.417)
        g.socket(bump,'Distance',width)
        g.socket(bs,'Normal',bump.outputs['Normal'])
        if kind in (3,4):
            # Tiny finish wear, limited to genuinely exposed edges.
            scuff=g.op('SUBTRACT',1.,band,-211,-90)
            level=g.op('MULTIPLY',scuff,.063,-35,81)
            pigment=g.mix(pigment,(.593,.665,.718),level,122,312)
    for key,value in [('Base Color',pigment),('Roughness',rough),('Metallic',metal),
                      ('Coat Weight',coat),('Coat Roughness',.197)]:
        g.socket(bs,key,value)
    return mat


def import_geometry(entry,folder,group=None):
    """Import a single geometry packet. No extraction or external data required.

    Returns the visible mesh objects in ascending node order. Each exposes its
    original index as obj['miniature3_node'], including sparse maps with no node 0.
    """
    import bpy
    from kit import keys_for

    data=decode(entry)
    if not data:return []
    if group is None:
        group=bpy.context.scene.collection
    elif isinstance(group,str):
        col=bpy.data.collections.new(group)
        bpy.context.scene.collection.children.link(col)
        group=col
    result=[]
    materials={}
    for i,label,verts,faces,samples,animated in data:
        geo=_mesh(verts,faces,label,materials)
        obj=bpy.data.objects.new(label,geo)
        group.objects.link(obj)
        obj['miniature3_node']=i
        obj['miniature3_geometry']=str(entry.get('name',''))
        obj.rotation_mode='QUATERNION'
        obj.location=samples[0,:3]
        obj.rotation_quaternion=samples[0,3:]
        if animated:
            keys_for(obj,list(enumerate(samples[:,:3],start=1)),'location',group='物件位移')
            keys_for(obj,list(enumerate(samples[:,3:],start=1)),'rotation_quaternion',group='物件转动')
        result.append(obj)
    return result

