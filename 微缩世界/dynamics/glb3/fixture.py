"""Generate an offline GLB test fixture from a newly fitted engine mannequin."""
from pathlib import Path
import io,struct
import numpy as np
from PIL import Image
from ..cache import canonical,atomic
from ..detail import CONTROLS
from ..human import Body,generate
from ..webpack import indexed


def fixture(path):
    model=generate(Body(style='casual',hair='short04',height=1.685,shoulders=.95,shape='oval',cheekbones=.15,arm_ratio=1.028))
    rig=model.rig
    data=bytearray()
    doc=dict(asset={'version':'2.0','generator':'Miniature Studio offline importer test'},
             scene=0,scenes=[{'nodes':[0]}],nodes=[],skins=[],meshes=[],materials=[],textures=[],
             images=[],accessors=[],bufferViews=[])
    def add(table,item):
        doc[table].append(item)
        return len(doc[table])-1
    def view(raw):
        data.extend(bytes((-len(data))%4))
        i=add('bufferViews',dict(buffer=0,byteOffset=len(data),byteLength=len(raw)))
        data.extend(raw)
        return i
    def acc(x,kind,code=5126,**kw):
        x=np.ascontiguousarray(x,{5126:'<f4',5125:'<u4',5123:'<u2',5121:'u1'}[code])
        return add('accessors',dict(bufferView=view(x.tobytes()),componentType=code,count=len(x),type=kind,**kw))
    def xyz(a):return a[..., [1,2,0]]
    def name(k):
        core=dict(pelvis='Hips',spine_01='Spine',spine_02='Spine1',spine_03='Spine2',neck_01='Neck',head='Head')
        aliases=dict(upperarm='Arm',lowerarm='ForeArm',clavicle='Shoulder',hand='Hand',
                     thigh='UpLeg',calf='Leg',foot='Foot',ball='ToeBase')
        if k in core:return 'mixamorig:'+core[k]
        if k[:-2] in aliases:return 'mixamorig:'+('Left' if k[-1]=='l' else 'Right')+aliases[k[:-2]]
        return k
    joints=list(range(1,1+len(rig.names)))
    root=add('nodes',dict(name='Scene',translation=[1.,0.,2.],rotation=[0,.6,0,.8],children=[1]))
    ibm=[]
    for k in rig.names:
        head=xyz(rig.head[k]);parent=rig.parents[k]
        v=head-xyz(rig.head[parent]) if parent else head
        children=[1+rig.index[j] for j in rig.names if rig.parents[j]==k]
        node={'name':name(k),'translation':v.tolist()}
        if children:node['children']=children
        add('nodes',node)
        m=np.eye(4);m[:3,3]=-head;ibm.append(m.T)
    add('skins',dict(joints=joints,skeleton=1,inverseBindMatrices=acc(ibm,'MAT4')))
    names=['fabric','footwear','eyes','hair','brows','lashes','teeth','skin']
    for label,part in zip(names,model.parts):
        layer=indexed(part,False)
        p=xyz(layer['p']);n=xyz(layer['n'])
        uv=layer['uv'].copy();uv[:,1]=1-uv[:,1]
        a=dict(POSITION=acc(p,'VEC3',min=p.min(0).tolist(),max=p.max(0).tolist()),
               NORMAL=acc(n,'VEC3'),TEXCOORD_0=acc(uv,'VEC2'),
               JOINTS_0=acc(layer['joints'],'VEC4',5121),WEIGHTS_0=acc(layer['weights'],'VEC4',5121,normalized=True))
        with Image.open(part.diffuse) as im:
            out=io.BytesIO();im.convert('RGBA').resize((512,512),Image.Resampling.LANCZOS).save(out,format='PNG')
        image=add('images',dict(bufferView=view(out.getvalue()),mimeType='image/png'))
        tex=add('textures',dict(source=image))
        mode='MASK' if part.opacity or label=='eyes' else 'OPAQUE'
        mat=add('materials',dict(name=label,alphaMode=mode,pbrMetallicRoughness=dict(
            baseColorTexture={'index':tex},roughnessFactor=.56,metallicFactor=0.)))
        prim=dict(attributes=a,indices=acc(layer['index'],'SCALAR',5125),material=mat)
        mesh=dict(name=label,primitives=[prim])
        delta=layer['delta'];ids=np.repeat(np.arange(len(p)),layer['amount'].astype(int))
        if len(delta):
            shapes=[];prim['targets']=[]
            for channel in np.unique(delta[:,3]).astype(int):
                take=delta[:,3]==channel
                idx=ids[take].astype('<u4')
                d=xyz(delta[take,:3]).astype('<f4')
                key=list(CONTROLS)[channel]
                shapes.append({'jaw':'jawOpen','smile':'mouthSmile'}.get(key,key))
                sparse=dict(count=len(idx),indices=dict(bufferView=view(idx.tobytes()),componentType=5125),
                            values=dict(bufferView=view(d.tobytes())))
                key=add('accessors',dict(type='VEC3',count=len(p),componentType=5126,sparse=sparse,
                                          min=np.minimum(0,d.min(0)).tolist(),max=np.maximum(0,d.max(0)).tolist()))
                prim['targets'].append(dict(POSITION=key))
            mesh['extras']=dict(targetNames=shapes)
        node=add('nodes',dict(name=label,mesh=add('meshes',mesh),skin=0))
        doc['nodes'][root]['children'].append(node)
    doc['buffers']=[dict(byteLength=len(data))]
    text=canonical(doc);text+=b' '*((-len(text))%4);data.extend(bytes((-len(data))%4))
    block=struct.pack('<4sIII4s',b'glTF',2,28+len(text)+len(data),len(text),b'JSON')+text
    atomic(path,block+struct.pack('<I4s',len(data),b'BIN\0')+data)
    return model


if __name__=='__main__':
    import argparse
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('out',type=Path)
    dest=parser.parse_args().out
    if dest.suffix.lower()!='.glb':parser.error('expected .glb')
    fixture(dest)
    print(dest)
