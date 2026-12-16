"""A small, read-only sampler for Blender's common linear-light material nodes.

Colours are evaluated at the corners of the projected surface tessellation. All
operations work on arrays of samples rather than iterating over Python objects.
A studio3 material holds one base colour and one scalar emission multiplier.
"""
import numpy as np

F=np.float32
LUMA=np.array([.2126,.7152,.0722],F)

def const(value):
    return np.asarray(value,F).reshape(1,-1)[:,:3]

def rgb(a):
    return a if a.shape[1]==3 else np.broadcast_to(a,(len(a),3))

def scalar(a):
    return a if a.shape[1]==1 else np.sum(a[:,:3]*LUMA,axis=1,keepdims=True)

def norm(x):
    return x/np.maximum(np.linalg.norm(x,axis=-1,keepdims=True),1e-12)

def packed_samples(image,uv,extension,nearest):
    """Sample a linear RGBA array. Blender images and UV both start bottom-left."""
    h,w,_=image.shape
    if extension=='MIRROR':
        uv=1-np.abs(uv%2-1)
    p=uv[:,:2]*np.array([w,h],F)-.5
    x0,y0=np.floor(p+.5 if nearest else p).astype(np.int32).T
    def fetch(x,y):
        if extension=='REPEAT':return image[y%h,x%w]
        c=image[y.clip(0,h-1),x.clip(0,w-1)]
        if extension=='CLIP':c[((x<0)|(x>=w)|(y<0)|(y>=h))]=0
        return c
    if nearest:return fetch(x0,y0)
    dx=p[:,0:1]-x0[:,None].astype(F)
    dy=p[:,1:2]-y0[:,None].astype(F)
    return (fetch(x0,y0)*(1-dx)+fetch(x0+1,y0)*dx)*(1-dy)+(fetch(x0,y0+1)*(1-dx)+fetch(x0+1,y0+1)*dx)*dy

class Images:
    def __init__(self,warnings):
        self.items={};self.warnings=warnings;self.names=set()
        self.used=0

    def get(self,image):
        if not image:return None
        key=image.as_pointer()
        if key in self.items:return self.items[key]
        w,h=image.size
        n=len(image.pixels)
        if w*h==0 or n!=w*h*4 or n>150000000:
            self.warnings.add('缺失或过大的贴图沿用材质默认值')
            self.items[key]=None
            return None
        # Limit resident colour data. Textures belonging to one actor may be 4K.
        if self.used+4*n>512*1024**2:
            self.used=0;self.items.clear()
        data=np.empty(n,F)
        image.pixels.foreach_get(data)
        # 8-bit Image.pixels exposes the stored colour values. Convert through
        # a LUT before bilinear interpolation, preserving alpha and data maps.
        if not image.is_float and image.colorspace_settings.name in ('sRGB','Display P3'):
            u=np.arange(256,dtype=F)/255.
            linear=np.where(u<=.04045,u/12.92,((u+.055)/1.055)**2.4)
            flat=data.reshape(-1,4)
            for offset in range(0,len(flat),262144):
                tile=flat[offset:offset+262144,:3]
                tile[:]=linear[(tile*255+.5).clip(0,255).astype(np.uint8)]
        self.items[key]=data.reshape(h,w,4)
        self.names.add(image.name)
        self.used+=4*n
        return self.items[key]

class Surface:
    def __init__(self,material,images):
        self.images=images
        self.warnings=images.warnings
        self.name=material.name if material else ''
        self.diffuse=const(material.diffuse_color if material else (.51,.51,.51))
        self.alpha=float(material.diffuse_color[3]) if material else 1.
        self.rough=float(material.roughness) if material else .52
        self.metal=float(material.metallic) if material else 0.
        self.skip=False;self.pattern=False;self.masked=False;self.shader=None;self.sweep=False
        if not material or not material.use_nodes:return
        nodes=material.node_tree.nodes
        out=next((n for n in nodes if n.type=='OUTPUT_MATERIAL' and n.is_active_output),None)
        if not out:return
        if not out.inputs['Surface'].is_linked:
            self.skip=True
            if out.inputs['Volume'].is_linked:self.warnings.add('忽略纯体积材质')
            return
        n=out.inputs['Surface'].links[0].from_node
        if n.type=='BSDF_TRANSPARENT':
            self.skip=True;return
        if n.type not in ('BSDF_PRINCIPLED','BSDF_DIFFUSE','BSDF_GLASS','BSDF_GLOSSY','BSDF_ANISOTROPIC','EMISSION'):
            self.warnings.add('未支持的着色器按基础颜色处理 · '+n.type);return
        self.shader=n
        self.masked='Alpha' in n.inputs and n.inputs['Alpha'].is_linked
        self.pattern=any(i.type=='TEX_IMAGE' for i in nodes) or (
            any(i.type in ('SEPXYZ','SEPARATE_XYZ')for i in nodes) and not any(i.type=='ATTRIBUTE' for i in nodes))
        if any(i.type=='TEX_NOISE' for i in nodes):
            self.warnings.add('噪声和凹凸使用近似采样')

    def evaluate(self,xyz,object_color,eye):
        graph=Graph(self,xyz,object_color,eye)
        s=self.shader
        def get(name,default):
            if s is None or name not in s.inputs:return const(default)
            return graph.input(s.inputs[name])
        def prop(name,default):
            return float(np.mean(scalar(get(name,default))))
        a=rgb(get('Base Color',self.diffuse) if s and s.type=='BSDF_PRINCIPLED' else get('Color',self.diffuse))
        alpha=scalar(get('Alpha',self.alpha))
        metal=prop('Metallic',self.metal)
        rough=prop('Roughness',self.rough)
        trans=prop('Transmission Weight',0.)
        luminous=s and s.type=='EMISSION'
        glow=prop('Strength',1.) if luminous else prop('Emission Strength',0.)
        if glow>.0001 and not luminous:
            a=(a+rgb(get('Emission Color',a))*glow)/(1+glow)
        if trans>.5 or (s and s.type=='BSDF_GLASS'):
            water='水' in self.name or 'water' in self.name.lower() or abs(prop('IOR',1.5)-1.333)<.025
            kind=2 if water else 3
        else:
            kind=5 if glow>.4 else 1 if metal>.48 else 0
        surface=(round(np.clip(rough,.04,1.),2),round(np.clip(metal,0.,1.),2),round(np.clip(glow,0.,128.),3),kind)
        return a,alpha,surface,graph.normal_map(s)

class Graph:
    def __init__(self,mat,xyz,object_color,eye):
        self.mat=mat;self.xyz=xyz;self.obj=object_color;self.eye=eye
        self.cache={};self.sampled={};self.camera_ray=True
    def input(self,i):
        if not i.is_linked:return const(i.default_value)
        socket=i.links[0].from_socket
        sid=socket.as_pointer()
        if sid not in self.cache:
            self.cache[sid]=None
            value=self.output(socket.node,socket.name)
            if value is None:
                self.mat.warnings.add('未支持的节点使用插口默认值 · '+socket.node.type)
            self.cache[sid]=value
        a=self.cache[sid]
        return a if a is not None else const(i.default_value)
    def output(self,n,name):
        typ=n.type;X=self.xyz
        src=lambda k:self.input(n.inputs[k])
        val=lambda k:scalar(src(k))
        if typ=='REROUTE':return src(0)
        if typ in ('RGB','VALUE'):return const(n.outputs[0].default_value)
        if typ in ('VERTEX_COLOR','ATTRIBUTE'):
            if getattr(n,'attribute_name','')=='mw_edge':return X[:,18:21]
            return X[:,11:12] if name=='Alpha' else X[:,8:11]
        if typ=='OBJECT_INFO':
            return const(self.obj if name=='Color' else 0.)
        if typ=='LIGHT_PATH':return const(float(self.camera_ray and name=='Is Camera Ray'))
        if typ=='TEX_COORD' or typ=='UVMAP':
            if name=='UV':return np.pad(X[:,6:8],((0,0),(0,1)))
            if name=='Object':return X[:,12:15]
            if name=='Normal':return X[:,3:6]
            return X[:,15:18]
        if typ=='NEW_GEOMETRY':
            return X[:,:3] if name=='Position' else X[:,3:6]
        if typ=='LAYER_WEIGHT':
            c=abs(np.sum(norm(self.eye-X[:,:3])*X[:,3:6],axis=1,keepdims=True))
            return 1-c
        if typ in ('SEPXYZ','SEPARATE_XYZ','SEPARATE_COLOR'):
            k='XYZ'.find(name) if name in ('X','Y','Z') else ['Red','Green','Blue'].index(name)
            return rgb(src(0))[:,k:k+1]
        if typ=='TEX_IMAGE':
            key=n.as_pointer()
            if key not in self.sampled:
                img=self.mat.images.get(n.image)
                if img is None:return None
                uv=src(0)[:,:2] if n.inputs[0].is_linked else X[:,6:8]
                self.sampled[key]=packed_samples(img,uv,n.extension,n.interpolation=='Closest')
            c=self.sampled[key]
            return c[:,3:4] if name=='Alpha' else c[:,:3]
        if typ=='MATH':
            x=val(0);y=val(1)
            op=n.operation
            if op=='POWER':z=np.maximum(x,1e-9)**y
            elif op=='ADD':z=x+y
            elif op=='SUBTRACT':z=x-y
            elif op=='MULTIPLY':z=x*y
            elif op=='MULTIPLY_ADD':z=x*y+val(2)
            elif op=='DIVIDE':z=np.where(abs(y)>1e-8,x/np.where(abs(y)>1e-8,y,1),0.)
            elif op=='MAXIMUM':z=np.maximum(x,y)
            elif op=='MINIMUM':z=np.minimum(x,y)
            elif op=='ABSOLUTE':z=abs(x)
            elif op=='ARCTAN2':z=np.arctan2(x,y)
            elif op=='ARCTANGENT':z=np.arctan(x)
            elif op=='LESS_THAN':z=(x<y).astype(F)
            elif op=='GREATER_THAN':z=(x>y).astype(F)
            elif op=='PINGPONG':z=y-abs(x%np.maximum(2*y,1e-8)-y)
            else:return None
            return z.clip(0,1) if n.use_clamp else z
        if typ=='VECT_MATH':
            x=src(0);y=src(1)
            if n.operation=='SUBTRACT':return x-y
            if n.operation=='MULTIPLY':return x*y
            if n.operation=='ADD':return x+y
            if n.operation=='SCALE':return x*val('Scale')
            if n.operation in ('LENGTH','DISTANCE'):
                return np.linalg.norm(x if n.operation=='LENGTH' else x-y,axis=1,keepdims=True)
        if typ=='VALTORGB':
            elems=n.color_ramp.elements
            positions=[p.position for p in elems]
            c=np.asarray([p.color for p in elems],F)
            x=val(0)[:,0]
            cols=[3] if name=='Alpha' else range(3)
            if n.color_ramp.interpolation=='CONSTANT':
                return c[(np.searchsorted(positions,x,side='right')-1).clip(0,len(c)-1)][:,cols]
            return np.stack([np.interp(x,positions,c[:,k])for k in cols],axis=1).astype(F)
        if typ=='TEX_NOISE':
            p=rgb(src(0)) if n.inputs[0].is_linked else X[:,15:18]
            x,y,z=(p*val('Scale')).T
            a=np.sin(3.1*x+2.2*y-1.7*z)*np.cos(1.2*x-3.7*y+2.4*z)
            b=np.sin(7.2*x-6.1*y+4.8*z+2.1*a)
            return (.5+.194*a+.085*b)[:,None]
        if typ in ('MIX_RGB','MIX'):
            if typ=='MIX_RGB':t=val(0);a=src(1);b=src(2)
            else:
                idx={'FLOAT':2,'VECTOR':4,'RGBA':6}.get(n.data_type,2)
                t=val(0);a=src(idx);b=src(idx+1)
            t=t.clip(0,1)
            if n.blend_type=='MULTIPLY':b=b*a
            elif n.blend_type=='ADD':b=a+b
            elif n.blend_type=='SUBTRACT':b=a-b
            elif n.blend_type=='SCREEN':b=1-(1-a)*(1-b)
            z=a+(b-a)*t
            return z.clip(0,1) if getattr(n,'use_clamp',False) else z
        return None
    def normal_map(self,s):
        if not s or 'Normal' not in s.inputs:return None
        i=s.inputs['Normal']
        if not i.is_linked:return None
        n=i.links[0].from_node
        if n.type=='BUMP' and n.inputs['Normal'].is_linked:n=n.inputs['Normal'].links[0].from_node
        if n.type!='NORMAL_MAP' or n.space!='TANGENT':return None
        # Per-triangle derivatives reconstruct the tangent basis without mutating
        # Blender's mesh or requiring UV tangent layers on the source asset.
        p=self.xyz.reshape(-1,3,self.xyz.shape[-1])
        U=p[:,1]-p[:,0];V=p[:,2]-p[:,0]
        d=U[:,6]*V[:,7]-U[:,7]*V[:,6]
        T=norm(U[:,:3]*V[:,7,None]-V[:,:3]*U[:,7,None])*np.sign(d[:,None])
        B=norm(V[:,:3]*U[:,6,None]-U[:,:3]*V[:,6,None])*np.sign(d[:,None])
        nrm=p[:,:,3:6]
        t=norm(T[:,None,:]-np.sum(nrm*T[:,None,:],axis=2,keepdims=True)*nrm)
        b=np.cross(nrm,t)
        b=b*np.sign(np.sum(b*B[:,None,:],axis=2,keepdims=True))
        m=rgb(self.input(n.inputs['Color']))*2.-1
        m=np.broadcast_to(m,(len(self.xyz),3)).reshape(-1,3,3)
        wn=t*m[:,:,0,None]+b*m[:,:,1,None]+nrm*m[:,:,2,None]
        fac=scalar(self.input(n.inputs['Strength'])).reshape(-1,1,1) if not n.inputs['Strength'].is_linked else 1.
        good=(abs(d)>1e-10)[:,None,None]
        return np.where(good,norm(nrm+(wn-nrm)*fac),nrm)
