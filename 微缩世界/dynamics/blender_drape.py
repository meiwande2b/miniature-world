"""Non-destructive garment offsets after skeletal skinning. Store the sampled
control points inside the .blend, independent of the lifetime of a job folder.
The renderer may further subdivide the result. Imported single-surface assets
without a garment grid do not enter this path.
"""
from __future__ import annotations
import base64
import numpy as np
import bpy
from kit import linked


def _cache(packet,clock,group,label):
    n=packet['controls']
    if (packet.get('version')!=1 or packet['frames']!=clock.n or
            not isinstance(n,int) or not 0<n<65535):
        raise ValueError('衣物与工程时钟不匹配')
    source=np.frombuffer(base64.b64decode(packet['offsets'],validate=True),'<i2').reshape(clock.n,n,3)
    frames=len(clock.samples)
    # Keep the cache on the display clock. The shared time remapper handles
    # rig keys and PC2 files only, so these values are never retimed twice.
    table=np.empty((frames,n,3),'f')
    for i,f in enumerate(clock.samples):
        a=int(f);b=min(a+1,clock.n-1)
        table[i]=source[a]*(1-(f-a))*.00001+source[b]*(f-a)*.00001
    mesh=bpy.data.meshes.new(label+' · 布料采样')
    mesh.vertices.add(n*frames)
    mesh.vertices.foreach_set('co',table.ravel());mesh.update()
    ob=linked(mesh.name,mesh,group)
    ob.hide_render=True;ob.hide_select=True;ob.hide_set(True)
    ob['mw4_cache']=True;ob['samples']=frames;ob['controls']=n
    return ob


def apply(obj,packet,clock,group,*,source,links=None):
    if not packet:return
    n=packet['controls']
    if packet['source']!=source:
        raise ValueError('布料缓存与服装不一致')
    if links is None:
        if n!=len(obj.data.vertices):raise ValueError('布料控制点数与基础网格不一致')
    else:
        ids,gain=links
        if (ids.shape!=gain.shape or ids.shape!=(len(obj.data.vertices),4) or
                ids.max()>=n or not np.all(gain.sum(1)==16)):
            raise ValueError('布料细分映射不一致')
    cache=_cache(packet,clock,group,obj.name)
    obj['mw4_material']=packet['preset']
    tree=bpy.data.node_groups.new('MW4 · 独立布料','GeometryNodeTree')
    tree.interface.new_socket(name='Geometry',in_out='INPUT',socket_type='NodeSocketGeometry')
    tree.interface.new_socket(name='Geometry',in_out='OUTPUT',socket_type='NodeSocketGeometry')
    stacks={}
    def make(kind,col):
        node=tree.nodes.new(kind)
        i=stacks.get(col,0);stacks[col]=i+1
        node.location=(col*217,230-i*213)
        return node
    def link(v,socket):
        if isinstance(v,(float,int)):socket.default_value=v
        else:tree.links.new(v,socket)
    def math(op,v,w=None,*,col=1,integer=False):
        node=make('FunctionNodeIntegerMath' if integer else 'ShaderNodeMath',col)
        node.operation=op
        link(v,node.inputs[0])
        if w is not None:link(w,node.inputs[1])
        return node.outputs[0]
    def vec(op,v,w,col):
        node=make('ShaderNodeVectorMath',col);node.operation=op
        link(v,node.inputs[0])
        link(w,node.inputs['Scale'] if op=='SCALE' else node.inputs[1])
        return node.outputs[0]
    def attr(name,kind,values):
        field=obj.data.attributes.new(name,kind,'POINT')
        field.data.foreach_set('value',np.ascontiguousarray(values,'i' if kind=='INT' else 'f'))
        node=make('GeometryNodeInputNamedAttribute',6)
        node.data_type=kind;node.inputs['Name'].default_value=field.name
        return node.outputs['Attribute']
    src=make('NodeGroupInput',13)
    objinfo=make('GeometryNodeObjectInfo',6);objinfo.inputs['Object'].default_value=cache
    at=make('GeometryNodeInputPosition',6).outputs['Position']
    frame=make('GeometryNodeInputSceneTime',0).outputs['Frame']
    f=math('SUBTRACT',frame,1.,col=1)
    f=math('MINIMUM',math('MAXIMUM',f,0.,col=2),float(clock.frames-1),col=3)
    u=math('FRACT',f,col=4);complement=math('SUBTRACT',1.,u,col=5)
    row=math('FLOOR',f,col=4);next_row=math('CEIL',f,col=4)
    top=math('MULTIPLY',row,n,col=5,integer=True)
    bottom=math('MULTIPLY',next_row,n,col=5,integer=True)
    def read(start,index):
        k=math('ADD',start,index,col=7,integer=True)
        node=make('GeometryNodeSampleIndex',8);node.data_type='FLOAT_VECTOR';node.domain='POINT'
        link(objinfo.outputs['Geometry'],node.inputs['Geometry'])
        link(at,node.inputs['Value']);link(k,node.inputs['Index'])
        return node.outputs['Value']
    def blend(k):
        a=vec('SCALE',read(top,k),complement,9)
        b=vec('SCALE',read(bottom,k),u,9)
        return vec('ADD',a,b,10)
    if links is None:
        shift=blend(make('GeometryNodeInputIndex',6).outputs['Index'])
    else:
        shift=None
        for j in range(4):
            if not gain[:,j].any():continue
            k=attr('mw4_index_'+str(j),'INT',ids[:,j])
            w=attr('mw4_weight_'+str(j),'FLOAT',gain[:,j]/16.)
            point=vec('SCALE',blend(k),w,11)
            shift=point if shift is None else vec('ADD',shift,point,12)
    add=make('GeometryNodeSetPosition',14)
    link(src.outputs['Geometry'],add.inputs['Geometry']);link(shift,add.inputs['Offset'])
    link(add.outputs['Geometry'],make('NodeGroupOutput',15).inputs['Geometry'])
    slot=next((i for i,m in enumerate(obj.modifiers) if m.type=='SUBSURF'),None)
    mod=obj.modifiers.new('布料 · '+packet['preset'],'NODES');mod.node_group=tree
    if slot is not None:obj.modifiers.move(len(obj.modifiers)-1,slot)
    return mod
