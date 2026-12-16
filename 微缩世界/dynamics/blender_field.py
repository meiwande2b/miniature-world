"""Subgrid disturbances on a varying-topology liquid, via an editable Blender field.

The PC2 stores height and whitewater in a vector for each fixed grid sample. Rebuild the
planar coordinates by index, then interpolate onto the liquid mesh. Cost is independent
of the number of spray droplets. The source grid never appears as another water surface.
"""
from pathlib import Path
import numpy as np
import bpy
from kit import linked
from .math3 import *

def install(ob,waves,folder,group,index,count,offset=0.,*,foam=True,gain=1.):
    from .blender_fx import points_cache
    xyz,faces=waves.grid()
    if not len(faces):return 0
    if not np.isfinite(gain):raise ValueError('invalid detail gain')
    bpy.context.view_layer.update()
    world=np.array(ob.matrix_world)
    if np.max(abs(world[:3,:3]-np.eye(3)))>.00001:raise ValueError('expected an unrotated liquid domain')
    nx,ny=waves.size
    vertices=np.zeros_like(xyz)
    base=xyz[0]-world[:3,3];level=waves.pool['level']-world[2,3]
    dx=waves.pool['size'][0]/(nx-1);dy=waves.pool['size'][1]/(ny-1)
    data=bpy.data.meshes.new('水面采样 / 位移与泡沫')
    data.from_pydata(xyz.tolist(),[],faces.tolist());data.update()
    src=linked(data.name,data,group)
    src.hide_render=True;src.hide_set(True)
    def values():
        for f in range(count):
            t=f+offset*waves.hz
            i=min(int(t),len(waves.height)-1);j=min(i+1,len(waves.height)-1)
            height=waves.at(t/waves.hz).ravel()
            vertices[:,0]=height*gain
            if foam:
                amount=waves.foam[i].ravel()*((1.-t+i)/255.)+waves.foam[j].ravel()*((t-i)/255.)
                vertices[:,1]=amount
            yield vertices
    size=points_cache(Path(folder)/f'field-{index:03d}.pc2',src,count,values())
    name='水面 / 二次波与泡沫'
    graph=bpy.data.node_groups.new(name,'GeometryNodeTree')
    for mode in ('INPUT','OUTPUT'):
        graph.interface.new_socket(name='Geometry',in_out=mode,socket_type='NodeSocketGeometry')
    def node(kind,x,y):
        n=graph.nodes.new(kind);n.location=(205.*x,206.*y);return n
    def link(n,key,v):
        if isinstance(v,bpy.types.NodeSocket):graph.links.new(v,n.inputs[key])
        else:n.inputs[key].default_value=v
    def num(x,y,op,a,b=None):
        n=node('ShaderNodeMath',x,y);n.operation=op;link(n,0,a)
        if b is not None:link(n,1,b)
        return n.outputs[0]
    def vector(x,y,a,b,c):
        n=node('ShaderNodeCombineXYZ',x,y)
        for k,v in enumerate((a,b,c)):link(n,k,v)
        return n.outputs[0]
    def store(x,y,k,mode,geom,value):
        node0=node('GeometryNodeStoreNamedAttribute',x,y)
        node0.data_type=mode;node0.domain='POINT'
        link(node0,'Name',k);link(node0,'Geometry',geom);link(node0,'Value',value)
        return node0.outputs[0]
    inputs=node('NodeGroupInput',7,5).outputs[0]
    info=node('GeometryNodeObjectInfo',0,4)
    info.transform_space='ORIGINAL';link(info,'Object',src);link(info,'As Instance',False)
    position=node('GeometryNodeInputPosition',0,1).outputs[0]
    packed=store(2,3,'fieldValues','FLOAT_VECTOR',info.outputs['Geometry'],position)
    i=node('GeometryNodeInputIndex',0,-1).outputs[0]
    xx=num(3,0,'ADD',num(2,0,'MULTIPLY',num(1,0,'MODULO',i,nx),dx),float(base[0]))
    row=num(2,-2,'FLOOR',num(1,-2,'DIVIDE',i,nx))
    yy=num(4,-2,'ADD',num(3,-2,'MULTIPLY',row,dy),float(base[1]))
    flatten=node('GeometryNodeSetPosition',6,3)
    link(flatten,'Geometry',packed);link(flatten,'Position',vector(5,0,xx,yy,float(level)))
    lookup=node('GeometryNodeInputNamedAttribute',6,1);lookup.data_type='FLOAT_VECTOR'
    link(lookup,'Name','fieldValues')
    sample=node('GeometryNodeSampleNearestSurface',7,3)
    sample.data_type='FLOAT_VECTOR'
    link(sample,'Mesh',flatten.outputs['Geometry']);link(sample,'Value',lookup.outputs['Attribute'])
    link(sample,'Sample Position',position)
    field=node('ShaderNodeSeparateXYZ',8,3);link(field,0,sample.outputs['Value'])
    split=node('ShaderNodeSeparateXYZ',6,-1);link(split,0,position)
    separation=num(8,-1,'ABSOLUTE',num(7,-1,'SUBTRACT',split.outputs['Z'],float(level)))
    # A narrow window avoids displacing the bottom, the crest of a jet, or separated drops.
    window=node('ShaderNodeMapRange',9,-1);window.interpolation_type='SMOOTHERSTEP'
    link(window,'Value',separation);link(window,'From Min',.019);link(window,'From Max',.096)
    link(window,'To Min',1.);link(window,'To Max',0.)
    tint=num(10,3,'MULTIPLY',field.outputs[1],window.outputs[0])
    shift=num(10,1,'MULTIPLY',field.outputs[0],window.outputs[0])
    annotated=store(11,5,'waveFoam','FLOAT',inputs,tint)
    move=node('GeometryNodeSetPosition',12,5)
    link(move,'Geometry',annotated);link(move,'Offset',vector(11,1,0.,0.,shift))
    link(node('NodeGroupOutput',13,5),0,move.outputs['Geometry'])
    mod=ob.modifiers.new(name,'NODES');mod.node_group=graph
    return size

