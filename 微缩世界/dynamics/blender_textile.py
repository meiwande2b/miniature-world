"""Transfer the numerical mesh cache to Blender, including pinned suspension lines."""
from pathlib import Path
import numpy as np
from kit import collection,make
from .environment3 import cloth
from .blender_fx import mesh_object,points_cache

def rope(p,radius,n=8):
    tangent=np.gradient(p,axis=1)
    def normalize(q):return q/np.maximum(1.e-12,np.linalg.norm(q,axis=-1,keepdims=True))
    t=normalize(tangent)
    mean=t[0].mean(0)
    up=np.eye(3)[np.argmin(abs(mean))]
    u=normalize(np.cross(t,up));v=normalize(np.cross(t,u))
    theta=np.arange(n)*np.pi*2/n
    vec=u[:,:,None,:]*np.cos(theta)[:,None]+v[:,:,None,:]*np.sin(theta)[:,None]
    return (p[:,:,None,:]+radius*vec).reshape(len(t),-1,3).astype('f')

def signal(mesh,mat,base,trim,nx,ny):
    """Sample printed stripes in pattern coordinates rather than painting entire quads."""
    import bpy
    from kit import rgb
    key='signal-%06x-%06x'%(base,trim)
    if key in bpy.data.materials:
        material=bpy.data.materials[key]
    else:
        material=mat.copy();material.name=key
        tree=material.node_tree
        image=bpy.data.images.new(key,width=1024,height=512,alpha=True)
        y,x=np.mgrid[0:512,0:1024];u=(x+.5)/1024;v=(y+.5)/512
        d=abs(.5-u+.323*(v-.5));color=np.empty((512,1024,4),'f');color[:]=rgb(base)
        color[(d<.11)|(abs(d-.301)<.025)]=rgb(0xf1e8c9)
        color[(d<.08)|(u<.03)|(u>.97)|(v<.05)|(v>.95)]=rgb(trim)
        image.colorspace_settings.name='Non-Color'
        image.pixels.foreach_set(color.ravel());image.update();image.pack()
        tex=tree.nodes.new('ShaderNodeTexImage');tex.image=image;tex.extension='EXTEND'
        bsdf=next(n for n in tree.nodes if n.type=='BSDF_PRINCIPLED')
        tree.links.new(tex.outputs['Color'],bsdf.inputs['Base Color'])
    mesh.materials[0]=material
    uv=mesh.uv_layers.new(name='印花')
    index=np.empty(len(mesh.loops),dtype='i');mesh.loops.foreach_get('vertex_index',index)
    coords=np.column_stack(((index%nx)/(nx-1),(index//nx)/(ny-1))).astype('f')
    uv.data.foreach_set('uv',coords.ravel())

def install(data,folder,count=None):
    if not data.get('cloths'):return []
    folder=Path(folder);folder.mkdir(exist_ok=True,parents=True)
    layer=collection('织物与悬索')
    objects=[]
    for i,c in enumerate(data['cloths']):
        frames=cloth(c);nx,ny=c['nx'],c['ny']
        take=round(data['duration']*data['fps'])if count is None else count
        if not (1<=take<=len(frames)):raise ValueError('布料和场景时间轴不一致')
        base=c.get('color',0x14777e);trim=c.get('trim',0xff9c39)
        material=make('织物 / %06x'%base,base,.76)
        if ny==1:
            pts=rope(frames[:take,0],c.get('radius',.012))
            a=np.arange((nx-1)*8);b=a+1-8*((a%8)==7)
            faces=np.stack((a,b,b+8,a+8),axis=-1)
            ob=mesh_object('悬索 / '+c['id'],pts[0],faces,material,layer)
        else:
            pts=frames[:take].reshape(take,-1,3)
            y,x=np.indices((ny-1,nx-1));a=(y*nx+x).flatten()
            faces=np.stack((a,a+nx,a+nx+1,a+1),axis=-1)
            ob=mesh_object('布面 / '+c['id'],pts[0],faces,material,layer)
            ob.data.materials.append(make('织物 / %06x'%trim,trim,.61))
            ob.data.materials.append(make('织物 / 高光条',0xf1e8c9,.51))
            if c.get('pattern')=='signal':signal(ob.data,material,base,trim,nx,ny)
            else:
                colors=(x==0)|(y==0)|(x==nx-2)|(y==ny-2)
                ob.data.polygons.foreach_set('material_index',np.asarray(colors,dtype='i').ravel())
        points_cache(folder/('cloth-%02d.pc2'%i),ob,take,iter(pts))
        if ny!=1:
            smooth=ob.modifiers.new('布面细分','SUBSURF');smooth.levels=1;smooth.render_levels=1
            edge=ob.modifiers.new('锁边','SOLIDIFY');edge.thickness=.0015
        objects.append(ob)
    return objects

