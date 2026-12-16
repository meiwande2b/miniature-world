"""Read self-contained glTF 2.0 binary data. No resource resolver or importer plugins."""
import io,json,struct
from pathlib import Path
import numpy as np
from PIL import Image
from ..math3 import matrix,rigid

CODE={5121:'u1',5123:'<u2',5125:'<u4',5126:'<f4'}
DIMS={'SCALAR':1,'VEC2':2,'VEC3':3,'VEC4':4,'MAT4':16}
LIMIT=256*1024**2


def integer(n,lower=0,upper=LIMIT):
    if type(n) is not int or not lower<=n<=upper:raise ValueError('GLB 数据索引或数量越界')
    return n


def vector(values,n):
    a=np.asarray(values,float)
    if a.shape!=(n,) or not np.isfinite(a).all():raise ValueError('向量长度或数值无效')
    return a


def local(node):
    if 'matrix' in node:
        m=vector(node['matrix'],16).reshape(4,4).T
        if not np.allclose(m[3],(0,0,0,1)):raise ValueError('节点矩阵不是仿射变换')
        return m
    q=vector(node.get('rotation',[0,0,0,1]),4)
    if abs(np.linalg.norm(q)-1)>.001:raise ValueError('节点旋转四元数无效')
    s=vector(node.get('scale',[1,1,1]),3)
    return rigid(matrix(np.roll(q,1))*s,vector(node.get('translation',[0,0,0]),3))


class Document:
    def __init__(self,source):
        path=Path(source)
        if path.suffix.lower()!='.glb':raise ValueError('仅接受单文件 .glb')
        if not path.is_file():raise ValueError('找不到输入角色文件')
        if path.stat().st_size>LIMIT:raise ValueError('单个 GLB 限 256 MiB')
        with path.open('rb') as f:
            raw=f.read(LIMIT+1)
        if len(raw)>LIMIT or len(raw)<28 or struct.unpack_from('<4sII',raw)!=(b'glTF',2,len(raw)):
            raise ValueError('不是完整的 glTF 2.0 二进制文件')
        view=memoryview(raw)
        def chunk(at,kind):
            if at+8>len(raw):raise ValueError('GLB 缺少内嵌数据块')
            size,label=struct.unpack_from('<I4s',raw,at)
            if label!=kind or size%4 or at+8+size>len(raw):raise ValueError('GLB 数据块类型或长度无效')
            return view[at+8:at+8+size],at+8+size
        header,end=chunk(12,b'JSON')
        if len(header)>16*1024**2:raise ValueError('GLB JSON 头超过 16 MiB')
        binary,end=chunk(end,b'BIN\0')
        if end!=len(raw):raise ValueError('只支持一个 JSON 块和一个 BIN 块')
        d=self.doc=json.loads(header.tobytes())
        if d['asset']['version']!='2.0':raise ValueError('仅支持 glTF 2.0')
        for kind in ('buffers','images'):
            if any('uri' in a for a in d.get(kind,[])):
                raise ValueError('拒绝读取外链或 URI 资源，请将缓冲区和图片全部内嵌为 GLB 二进制块')
        if len(d['buffers'])!=1:raise ValueError('只支持一个内嵌缓冲区')
        size=integer(d['buffers'][0]['byteLength'],1)
        if not 0<=len(binary)-size<=3:raise ValueError('GLB 内嵌缓冲区长度不符')
        self.blob=binary[:size]
        needed=set(d.get('extensionsRequired',[]))-{'KHR_texture_transform','EXT_texture_webp'}
        if needed:raise ValueError('不支持所需扩展 '+', '.join(sorted(needed)))
        self.notes=set()
        self.pixels=0
        self.graph()

    def item(self,key,index):
        values=self.doc[key]
        return values[integer(index,0,len(values)-1)]

    def graph(self):
        nodes=self.doc['nodes']
        n=integer(len(nodes),1,16384)
        self.parent={}
        for i,node in enumerate(nodes):
            for j in node.get('children',[]):
                integer(j,0,n-1)
                if j in self.parent:raise ValueError('节点含多个父节点')
                self.parent[j]=i
        roots=[i for i in range(n) if i not in self.parent]
        stack=list(roots);self.world={};self.order=[]
        while stack:
            i=stack.pop()
            m=local(nodes[i])
            if i in self.parent:m=self.world[self.parent[i]]@m
            if not np.isfinite(m).all():raise ValueError('节点变换非有限值')
            self.world[i]=m;self.order.append(i)
            stack.extend(reversed(nodes[i].get('children',[])))
        if len(self.world)!=n:raise ValueError('节点层级含循环')
        if 'scenes' in self.doc:
            roots=self.item('scenes',self.doc.get('scene',0)).get('nodes',[])
            if any(integer(i,0,n-1) in self.parent for i in roots):raise ValueError('场景根节点层级无效')
        self.active=set(roots)
        for i in self.order:
            if self.parent.get(i) in self.active:self.active.add(i)
        self.mesh_nodes=[i for i,node in enumerate(nodes) if i in self.active and 'mesh' in node]

    def view(self,i):
        v=self.item('bufferViews',i)
        if v['buffer']!=0 or 'EXT_meshopt_compression' in v.get('extensions',{}):
            raise ValueError('仅支持未压缩的内嵌缓冲区')
        start=integer(v.get('byteOffset',0))
        end=start+integer(v['byteLength'],1)
        if end>len(self.blob):raise ValueError('bufferView 越过内嵌数据边界')
        return self.blob[start:end],v.get('byteStride')

    def array(self,i,kinds,codes=(5126,),*,count=None,limit=750000,normalized=None):
        a=self.item('accessors',i)
        kind,code=a['type'],a['componentType']
        if kind not in kinds or code not in codes:raise ValueError(f'访问器 {i} 的类型不支持该属性')
        norm=a.get('normalized',False)
        if type(norm) is not bool or (norm and code not in (5121,5123)) or (normalized is not None and norm!=normalized):
            raise ValueError(f'访问器 {i} 的归一化标志无效')
        n=integer(a['count'],1,limit)
        if count is not None and n!=count:raise ValueError(f'访问器 {i} 与网格顶点或关节数不符')
        dim=DIMS[kind]
        def rows(desc,length,width,fmt,packed=False):
            view,stride=self.view(desc['bufferView'])
            dt=np.dtype(CODE[fmt]);size=dt.itemsize
            if stride is not None and (packed or integer(stride,4,252)%4):raise ValueError('无效的交织布局')
            stride=stride or width*size
            at=integer(desc.get('byteOffset',0))
            if at%size or stride<width*size or at+(length-1)*stride+width*size>len(view):
                raise ValueError(f'访问器 {i} 超出 bufferView 范围')
            return np.ndarray((length,width),dt,view,at,(stride,size))
        if 'bufferView' in a:result=rows(a,n,dim,code)
        elif 'sparse' in a:result=np.zeros((n,dim),CODE[code])
        else:raise ValueError('无数据的访问器')
        if 'sparse' in a:
            sp=a['sparse'];m=integer(sp['count'],1,n)
            ids=sp['indices'];fmt=ids['componentType']
            if fmt not in (5121,5123,5125):raise ValueError('稀疏索引类型无效')
            idx=rows(ids,m,1,fmt,True).ravel()
            if idx[-1]>=n or np.any(idx[1:]<=idx[:-1]):raise ValueError('稀疏索引未递增或越界')
            if not result.flags.writeable:result=result.copy()
            result[idx]=rows(sp['values'],m,dim,code,True)
        if norm:result=result.astype('f')/np.iinfo(result.dtype).max
        if not np.isfinite(result).all():raise ValueError(f'访问器 {i} 含非有限值')
        return result

    def image(self,index):
        spec=self.item('images',index)
        fmt={'image/png':'PNG','image/jpeg':'JPEG','image/webp':'WEBP'}.get(spec.get('mimeType'))
        if not fmt or 'bufferView' not in spec:raise ValueError('基础色贴图须为内嵌 PNG、JPEG 或 WebP')
        view,stride=self.view(spec['bufferView'])
        if stride or len(view)>32*1024**2:raise ValueError('内嵌贴图数据不合法或超过 32 MiB')
        with Image.open(io.BytesIO(view),formats=[fmt]) as im:
            self.pixels+=im.width*im.height
            if max(im.size)>8192 or im.width*im.height>4096**2 or self.pixels>64*1024**2:
                raise ValueError('贴图过大，单张限 16 兆像素，合计限 64 兆像素')
            im.verify()
        return np.frombuffer(view,'u1')
