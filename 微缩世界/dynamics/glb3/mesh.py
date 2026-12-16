"""Pack static bind-space vertices, material slots, skin weights and named blend shapes."""
import io
import numpy as np
from ..avatar import compile_avatar,sparse,srgb
from ..blender_avatar import matching  # Pure alias table. No bpy import or Blender process.
from ..cache import canonical
from ..clearance import radius_profile
from ..detail import CONTROLS
from ..math3 import Z,mul,unit
from .document import integer,vector


class Surfaces:
    def __init__(self,doc):
        self.doc=doc
        self.slots={}
        self.materials=[]
        self.images={}

    def get(self,index):
        doc=self.doc
        if index is not None:integer(index)
        if index in self.slots:return self.slots[index]
        slot=len(self.slots)
        if slot>=32:raise ValueError('预演最多 32 种材质，请先合并贴图')
        material=doc.item('materials',index) if index is not None else {}
        pbr=material.get('pbrMetallicRoughness',{})
        factor=vector(pbr.get('baseColorFactor',[1,1,1,1]),4)
        p=vector([pbr.get('roughnessFactor',1),pbr.get('metallicFactor',1)],2)
        if np.any((factor<0)|(factor>1)) or np.any((p<0)|(p>1)):raise ValueError('基础色或材质系数超出 0 到 1')
        mode=material.get('alphaMode','OPAQUE')
        if mode not in ('BLEND','MASK','OPAQUE'):raise ValueError('不支持该透明模式')
        if mode=='OPAQUE':factor[3]=1.
        if mode=='BLEND':doc.notes.add('半透明材质在预演里近似为透明裁切')
        if ('metallicRoughnessTexture' in pbr or material.get('extensions') or
                any(k in material for k in ('normalTexture','occlusionTexture','emissiveTexture'))):
            doc.notes.add('材质保留基础色、粗糙度和金属度常量，未转换高级着色及辅助贴图')
        name=material.get('name') or 'material-'+str(slot)
        if not isinstance(name,str):raise ValueError('材质名称无效')
        surface=dict(name=name[:96],factor=factor.tolist(),alpha=mode!='OPAQUE',surface=p.tolist())
        info=pbr.get('baseColorTexture')
        if info is not None:
            texture=doc.item('textures',info['index'])
            src=texture.get('extensions',{}).get('EXT_texture_webp',texture)['source']
            integer(src)
            image='image'+str(src)
            if image not in self.images:self.images[image]=doc.image(src)
            surface['image']=image
        self.materials.append(surface)
        self.slots[index]=(slot,info)
        return slot,info


def attributes(doc,idx,kinds,count):
    x=doc.array(idx,kinds,(5126,5121,5123),count=count)
    if x.dtype.kind!='f':raise ValueError('整数型 UV、颜色或权重需要设置 normalized')
    return x


def uv_map(doc,attrs,info,n):
    info=info or {}
    transform=info.get('extensions',{}).get('KHR_texture_transform',{})
    tex=integer(transform.get('texCoord',info.get('texCoord',0)))
    key='TEXCOORD_'+str(tex)
    if key not in attrs:
        if info:raise ValueError('基础色贴图缺少 '+key)
        return np.zeros((n,2),'f')
    uv=attributes(doc,attrs[key],('VEC2',),n).copy()
    if transform:
        angle=float(transform.get('rotation',0))
        c,s=np.cos(angle),np.sin(angle)
        uv=uv*vector(transform.get('scale',[1,1]),2)@np.array([[c,s],[-s,c]])
        uv+=vector(transform.get('offset',[0,0]),2)
    # GLB maps v=0 to the first image row. The engine follows OBJ/Blender.
    uv[:,1]=1-uv[:,1]
    return uv.astype('f')


def skin(doc,rig,attrs,n,m,lookup):
    if 'JOINTS_2' in attrs or 'WEIGHTS_2' in attrs:raise ValueError('最多接受八个源权重，输出保留影响最大的四个')
    joints=np.zeros((n,4),'u1');weights=np.zeros((n,4),'u1')
    if isinstance(lookup,int):
        joints[:,0]=lookup;weights[:,0]=255
        return m,joints,weights
    ids=[];ws=[]
    for k in ('0','1'):
        j,w='JOINTS_'+k,'WEIGHTS_'+k
        if k=='1' and j not in attrs and w not in attrs:break
        if j not in attrs or w not in attrs:raise ValueError('缺少骨骼索引或蒙皮权重')
        ids.append(doc.array(attrs[j],('VEC4',),(5121,5123),count=n,normalized=False))
        ws.append(attributes(doc,attrs[w],('VEC4',),n))
    ids=np.concatenate(ids,axis=1);ws=np.concatenate(ws,axis=1)
    if ids.max()>=len(lookup) or ws.min()<0 or ws.max()>1.0001:raise ValueError('蒙皮索引或权重越界')
    total=ws.sum(1,keepdims=True)
    if total.min()<1.e-7:raise ValueError('存在没有蒙皮权重的顶点')
    ws/=total
    # If inverse binds are absent each vertex needs a distinct rest transform.
    if m.ndim==3:
        bind=np.zeros((n,3,4))
        for j in range(ws.shape[1]):bind+=ws[:,j,None,None]*m[ids[:,j],:3,:]
        m=bind
    targets=lookup[ids]
    if np.any((targets<0)&(ws>1.e-6)):raise ValueError('部分顶点绑定到缺少人形父骨骼的辅助节点')
    for start in range(0,n,16384):
        # Merge helper joints collapsed onto the same semantic parent before ranking.
        take=slice(start,start+16384);a=targets[take];rows=np.arange(len(a))[:,None]
        sums=np.zeros((len(a),len(rig.names)),'f')
        np.add.at(sums,(rows,np.maximum(0,a)),ws[take])
        pick=np.argsort(-sums,axis=1,kind='stable')[:,:4]
        value=sums[rows,pick]
        quant=np.rint(value*(255/value.sum(axis=1,keepdims=True))).astype('i')
        quant[:,0]+=255-quant.sum(axis=1)
        joints[take]=pick;weights[take]=quant
    return m,joints,weights


def morphs(doc,mesh,node,part,points,linear):
    targets=part.get('targets',[])
    if not targets:return {}
    if len(targets)>256:raise ValueError('单个图元最多支持 256 个变形目标')
    extras=mesh.get('extras',{})
    names=extras.get('targetNames',[]) if isinstance(extras,dict) else []
    initial=vector(node.get('weights',mesh.get('weights',[0.]*len(targets))),len(targets))
    result={}
    for i,t in enumerate(targets):
        if 'POSITION' not in t:continue
        name=names[i] if i<len(names) else ''
        channels=matching(name)
        if not channels:
            doc.notes.add('未匹配的变形目标仅保留默认形态')
            if not initial[i]:continue
        delta=doc.array(t['POSITION'],('VEC3',),count=len(points))
        d=mul(linear,delta)
        if initial[i]:points+=d*initial[i]
        for key in channels:
            if key not in result:
                if (len(result)+1)*len(points)>6000000:raise ValueError('变形目标过密，请拆分头部网格')
                result[key]=np.zeros_like(points)
            result[key]+=d*(1.-initial[i])
    return result


def primitive(doc,rig,mats,mesh,node,part,m,lookup,start):
    if part.get('mode',4)!=4:raise ValueError('请先将蒙皮网格转换为三角面 TRIANGLES')
    if 'KHR_draco_mesh_compression' in part.get('extensions',{}):
        raise ValueError('请导出未压缩的 GLB，暂不支持 Draco')
    attrs=part['attributes']
    p=doc.array(attrs['POSITION'],('VEC3',))
    n=len(p)
    if start+n>750000:raise ValueError('角色超过 75 万个顶点，请先简化网格')
    if 'indices' in part:
        idx=doc.array(part['indices'],('SCALAR',),(5121,5123,5125),normalized=False,limit=4500000).astype('u4')
    else:idx=np.arange(n,dtype='u4')
    if idx.size%3 or idx.max()>=n:raise ValueError('三角形索引数量错误或越界')
    faces=idx.reshape(-1,3)
    m,joints,weights=skin(doc,rig,attrs,n,m,lookup)
    linear=m[...,:3,:3];translation=m[...,:3,3]
    det=np.linalg.det(linear)
    if np.any(det==0) or np.any(np.sign(det)!=np.sign(np.ravel(det)[0])):
        raise ValueError('存在奇异或方向不一致的蒙皮变换')
    if np.ravel(det)[0]<0:faces=faces[:,::-1]
    points=mul(linear,p)+translation
    deltas=morphs(doc,mesh,node,part,points,linear)
    if 'NORMAL' in attrs:
        source=doc.array(attrs['NORMAL'],('VEC3',),count=n)
        normal=mul(np.swapaxes(np.linalg.inv(linear),-1,-2),source)
    else:
        normal=np.zeros_like(points)
        a,b,c=points[faces].transpose(1,0,2)
        face=np.cross(b-a,c-a)
        for i in range(3):np.add.at(normal,faces[:,i],face)
    normals=np.rint(np.clip(unit(normal,Z),-1,1)*32767).astype('<i2')
    slot,info=mats.get(part.get('material'))
    uv=uv_map(doc,attrs,info,n)
    paint=np.full((n,3),255,'u1')
    if 'COLOR_0' in attrs:
        color=attributes(doc,attrs['COLOR_0'],('VEC3','VEC4'),n)
        paint[:]=np.rint(srgb(color[:,:3])*255)
        if color.shape[1]==4 and (color[:,3]<.9999).any():doc.notes.add('顶点色只保留 RGB')
    counts,delta,dn=sparse(deltas,points,np.arange(n),faces)
    if not (np.isfinite(uv).all() and np.isfinite(points).all() and np.isfinite(delta).all() and np.isfinite(dn).all()):
        raise ValueError('网格数值无效')
    return dict(p=points,n=normals,uv=uv,paint=paint,mat=np.full(n,slot,'u1'),joints=joints,weights=weights,
                amount=counts,delta=delta.astype('f2'),deltaN=dn.astype('f2'),index=faces.ravel()+start)


def compile_mesh(doc,rig,source,destination):
    mats=Surfaces(doc)
    parts=[];labels=[];n=total=morph_count=0
    for i in doc.mesh_nodes:
        node=doc.item('nodes',i)
        transform,lookup=rig.mesh(i)
        if transform is None:
            doc.notes.add('跳过与骨架无关的独立网格')
            continue
        mesh=doc.item('meshes',node['mesh'])
        labels.append(str(node.get('name') or mesh.get('name') or i)[:128])
        for prim in mesh['primitives']:
            if len(parts)>=1024:raise ValueError('角色包含过多分离图元')
            item=primitive(doc,rig,mats,mesh,node,prim,transform,lookup,n)
            n+=len(item['p']);total+=len(item['index']);morph_count+=len(item['delta'])
            if total>4500000 or morph_count>4000000:raise ValueError('角色网格或表情数据规模超限')
            parts.append(item)
    if not parts:raise ValueError('找不到可用的蒙皮三角网格')
    store={k:np.concatenate([p[k] for p in parts]) for k in parts[0]}
    counts=store.pop('amount')
    store['address']=((np.cumsum(counts,dtype='u4')-counts)<<5)|counts
    body=rig.finish(store['p'])
    def vertices(limb):
        k=body.index[limb+'_r']
        return store['p'][np.any((store['joints']==k)&(store['weights']>46),axis=1)]
    body.envelope=radius_profile(body,vertices)
    channels=[k for i,k in enumerate(CONTROLS) if np.any(store['delta'][:,3]==i)]
    if doc.doc.get('animations'):doc.notes.add('只导入静态绑定姿态，动作由编辑器重新指定')
    meta=dict(rig=body.as_dict(),surfaces=mats.materials,animated=channels,model=dict(style='imported',height=body.height),
              source=source.name,vertices=n,triangles=total//3,nodes=labels,unweighted=0,linear=True,
              imported_by='studio3.glb',notes=sorted(doc.notes))
    copyright=doc.doc['asset'].get('copyright')
    if isinstance(copyright,str):meta['copyright']=copyright
    raw=io.BytesIO()
    np.savez(raw,manifest=np.frombuffer(canonical(meta),'u1'),**store,**mats.images)
    raw.seek(0)
    return compile_avatar(raw,destination)
