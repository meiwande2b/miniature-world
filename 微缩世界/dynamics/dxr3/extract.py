"""Headless Blender entry for a single evaluated studio3 still.

Called by the launcher with --disable-autoexec and a private JSON request.
Supports local trusted projects. Never saves or rewrites the scene.
"""
from __future__ import annotations
import hashlib
import json
import math
import os
from pathlib import Path
import sys
import tempfile

import bpy
import numpy as np

HERE=Path(__file__).resolve().parent
sys.path[:0]=[str(HERE),str(HERE.parents[2]/'DXR'/'adaptive')]
from calibration import VERT,save
from shading import Images,Surface,Graph,F,norm

def read_rows(collection,attr,size,dtype=F):
    a=np.empty((len(collection),size),dtype)
    if len(a):collection.foreach_get(attr,a.reshape(-1))
    return a

def camera(scene,graph,width,notes):
    if scene.camera is None:raise ValueError('工程没有启用摄影机')
    o=scene.camera.evaluated_get(graph)
    cam=o.data
    if cam.type!='PERSP':raise ValueError('当前 DXR 静帧仅支持透视摄影机')
    transform=np.asarray(o.matrix_world,np.float64)
    eye=transform[:3,3]
    front=-norm(transform[:3,2])
    side=np.cross(front,[0,0,1])
    if np.linalg.norm(side)<1e-5:
        raise ValueError('摄影机正对 Z 轴，请为俯拍镜头保留极小倾角')
    side=norm(side);up=np.cross(side,front)
    if side@norm(transform[:3,0])<.999997:
        notes.add('DXR 摄影机保持 Z 轴朝上，忽略绕拍摄方向的旋转')
    r=scene.render
    h=round(width*(r.resolution_y*r.pixel_aspect_y)/(r.resolution_x*r.pixel_aspect_x))
    if not 1<=h<=8192:raise ValueError('画幅比例超出 DXR 渲染范围')
    corners=np.asarray(cam.view_frame(scene=scene),np.float64)
    xy=corners[:,:2]/-corners[:,2,None]
    low,high=xy.min(0),xy.max(0)
    f=width/(high[0]-low[0])
    dx,dy=np.rint((high+low)*.5*f*[1,-1]).astype(int).tolist()
    W,H=width+2*abs(dx),h+2*abs(dy)
    if max(W,H)>8192:raise ValueError('偏移后的光追画幅超出 8192 像素')
    mm=36*f/W
    if mm<8:raise ValueError('水平视角超过 DXR 8 mm 等效镜头范围')
    x,y=abs(dx)+dx,abs(dy)+dy
    dof=cam.dof
    focus=float(dof.focus_distance)
    if dof.focus_object is not None:
        obj=dof.focus_object.evaluated_get(graph)
        point=obj.matrix_world.translation
        if dof.focus_subtarget and obj.pose:
            bone=obj.pose.bones.get(dof.focus_subtarget)
            if bone:point=obj.matrix_world @ bone.head
        focus=float((np.asarray(point)-eye)@front)
    if not math.isfinite(focus) or focus<=.001:
        notes.add('焦点在镜头后，沿视轴使用默认焦距目标')
        focus=max(.01,float(dof.focus_distance))
    aim=eye+front*focus
    aperture=int(round(500.*cam.lens/max(dof.aperture_fstop,.01))) if dof.use_dof else 0
    result={'camera':o.name,'lens_mm':float(cam.lens),'focus_m':focus,
            'eye':eye.tolist(),'aim':aim.tolist(),'equivalent_mm':mm,
            'width':width,'height':h,'raster':[W,H],'crop':[x,y,x+width,y+h],'aperture_um':aperture}
    axes=np.asarray([side,-up,front],F)
    return result,eye.astype(F),axes,float(f)

def sunlight(o,mat,target):
    l=o.data
    sun=l.type=='SUN';direction=mat[:3,2] if sun else mat[:3,3]-target
    d2=max(float(direction@direction),.05)
    if sun:
        rad=math.tan(l.angle*.5)
        weight=l.energy
    elif l.type=='AREA':
        rad=.5*l.size/math.sqrt(d2)
        weight=l.energy/(math.pi*d2)
    else:
        rad=l.shadow_soft_size/math.sqrt(d2)
        weight=l.energy/(4*math.pi*d2)
    disk=l.type=='AREA' and l.shape in {'DISK','ELLIPSE'}
    sx=l.size if l.type=='AREA' else 0.
    sy=l.size_y if l.type=='AREA' and l.shape in {'RECTANGLE','ELLIPSE'} else sx
    return dict(name=o.name,sun=sun,area=l.type=='AREA',pos=mat[:3,3],axis=norm(mat[:3,2]),energy=l.energy,
                edge_x=mat[:3,0]*sx*.5,edge_y=mat[:3,1]*sy*.5,disk=disk,
                dir=norm(direction),intensity=weight,
                rgb=np.array(l.color,F),radius=max(.002,min(.7,rad)))

def lighting(scene,lights,notes):
    # The studio pipeline currently exposes one finite source and an environment.
    # Prefer an explicit sun or key. Other sources inform ambient fill.
    gain=2.**np.clip(scene.view_settings.exposure,-6.,6.)
    if not lights:
        notes.add('未找到可见光源，采用光追摄影棚默认照明')
        return {},{'light':'studio','lights':0}
    def rank(x):
        return (x['sun'],any(k in x['name'].lower() for k in ('主光','柔光','key')),x['intensity'])
    key=max(lights,key=rank)
    others=[i for i in lights if i is not key]
    if others:notes.add('按方向和角宽保留主光，其他光源近似为环境补光和画外发光面')
    tint=np.array([.28,.38,.46])
    world=scene.world
    if world and world.use_nodes:
        bg=next((x for x in world.node_tree.nodes if x.type=='BACKGROUND'),None)
        if bg:
            # Sample the world shader for diffuse rays, not the camera-only
            # horizon. z=sqrt(u) integrates the cosine-weighted hemisphere.
            xyz=np.zeros((24,21),F)
            xyz[:,17]=np.sqrt((np.arange(len(xyz))+.5)/len(xyz))
            sample=Graph(Surface(None,Images(notes)),xyz,(1,1,1),np.zeros(3))
            sample.camera_ray=False
            tint=(sample.input(bg.inputs['Color'])*sample.input(bg.inputs['Strength'])).mean(0)
    base=np.minimum(tint*1.34,1.2)+np.array([.13,.10,.065])
    fill=sum((i['rgb']*min(i['intensity'],3.) for i in others),np.zeros(3))
    sky=gain*np.clip(base+np.minimum(fill*(.083 if key['sun'] else .13),.7),.1,1.95)
    power=gain*key['rgb']*np.clip(key['intensity'],.0,24.)
    return dict(sun=key['dir'],power=power,sky=sky,radius=key['radius']),{
        'light':key['name'],'lights':len(lights),'key_rgb':power.tolist(),'sky_rgb':sky.tolist()}

def mesh_rows(mesh,matrix):
    # Rows are indexed by corner, avoiding UV and shading seams on shared vertices.
    ids=read_rows(mesh.loops,'vertex_index',1,np.int32).ravel()
    xyz=read_rows(mesh.vertices,'co',3)
    x=np.zeros((len(ids),21),F)
    transform=matrix[:3,:3]
    x[:,:3]=(xyz@transform.T+matrix[:3,3])[ids]
    x[:,12:15]=xyz[ids]
    lo=xyz.min(axis=0)
    x[:,15:18]=(x[:,12:15]-lo)/np.maximum(xyz.max(axis=0)-lo,1e-8)
    n=read_rows(mesh.corner_normals,'vector',3)
    if len(n)!=len(ids):n=read_rows(mesh.vertices,'normal',3)[ids]
    x[:,3:6]=norm(n@np.linalg.inv(transform))
    uv=mesh.uv_layers.active
    if uv:x[:,6:8]=read_rows(uv.data,'uv',2)
    attr=mesh.color_attributes.get('mw_paint') or mesh.color_attributes.active_color
    x[:,8:12]=1.
    if attr and attr.domain in {'POINT','CORNER'}:
        col=read_rows(attr.data,'color',4)
        x[:,8:12]=col[ids] if attr.domain=='POINT' else col
    x[:,18:21]=1.
    edge=mesh.attributes.get('mw_edge')
    if edge and edge.domain=='CORNER' and edge.data_type=='FLOAT_VECTOR':
        x[:,18:21]=read_rows(edge.data,'vector',3)
    return x

def as_hair(data,mat,eye):
    """Turn evaluated native Blender curves into view-aligned tapered ribbons."""
    if not len(data.curves):return
    coords=read_rows(data.position_data,'vector',3)
    p=coords@mat[:3,:3].T+mat[:3,3]
    radius=data.attributes.get('radius')
    r=read_rows(radius.data,'value',1) if radius and radius.domain=='POINT' else np.full((len(p),1),.001,F)
    r*=abs(np.linalg.det(mat[:3,:3]))**(1/3)
    starts=np.fromiter((c.first_point_index for c in data.curves),np.int32,count=len(data.curves))
    ends=np.r_[starts[1:],len(p)]
    valid=np.ones(len(p),bool);valid[ends-1]=False
    links=np.flatnonzero(valid)
    if not len(links):return
    tangents=np.zeros_like(p)
    ds=p[links+1]-p[links]
    tangents[links]=ds;tangents[links+1]+=ds
    view=norm(eye-p)
    offset=norm(np.cross(tangents,view))*r
    rows=np.zeros((len(p)*2,21),F)
    rows[::2,:3]=p-offset;rows[1::2,:3]=p+offset
    rows[::2,3:6]=view;rows[1::2,3:6]=view
    rows[:,8:12]=1.
    rows[1::2,6]=1.
    ids=np.repeat(np.arange(len(starts)),ends-starts)
    rows[:,7]=np.repeat((np.arange(len(p))-starts[ids])/np.maximum(1,ends[ids]-starts[ids]-1),2)
    triangles=(links[:,None,None]*2+np.array([[0,1,2],[1,3,2]],np.int32)).reshape(-1,3)
    yield rows,triangles

class Stage:
    def __init__(self,cam,eye,axes,f,notes):
        self.notes=notes;self.images=Images(notes)
        self.cam=cam;self.eye=eye;self.axes=axes;self.f=f
        self.vertices=[];self.colours=[];self.lookup={}
        self.stats=dict(objects=0,source_triangles=0,triangles=0,alpha_cut=0,hair=0,water=0,glass=0,emissive=0)
        self.refine=1200000;self.lights=[]

    def reflectors(self,lighting,exposure):
        """An off-frame emissive disk allows the environment, wet metal and
        water surface to reflect Blender's real secondary light positions.
        Keep lamps outside the camera and avoid blocking the main direct light.
        """
        count=0
        for l in self.lights:
            if not l['area'] or not lighting:continue
            if l['dir']@lighting['sun']>math.cos(math.atan(l['radius'])+math.atan(lighting['radius'])+.09):continue
            centre=l['pos'];x,y=l['edge_x'],l['edge_y']
            area=4*np.linalg.norm(np.cross(x,y))
            if area<1e-5:continue
            if l['disk']:
                a=np.linspace(0,math.tau,41,dtype=F)[:,None]
                rim=centre+x*np.cos(a)+y*np.sin(a)
                area*=math.pi/4
            else:
                rim=centre+np.stack([x+y,y-x,-x-y,x-y,x+y])
            q=(rim-self.eye)@self.axes.T
            if q[:,2].max()>0.:
                # Reject any panel intersecting the padded field of view.
                margin=(q[:,2:3].clip(0)*np.array(self.cam['raster'])*.52/self.f+
                        2.4*self.cam['aperture_um']*1e-6)
                if not np.any((q[:,:2]>margin).all(0)|(-q[:,:2]>margin).all(0)):continue
            emit=float(np.clip(.43*2.**exposure*l['energy']/(math.pi*area),0.,30.))
            if emit<.02:continue
            v=np.empty((len(rim)-1,3),VERT)
            v['p'][:,0]=centre;v['p'][:,1]=rim[:-1];v['p'][:,2]=rim[1:]
            v['n']=-l['axis'];v['k']=self.lookup.setdefault((.9,0.,round(emit,3),5),len(self.lookup))
            self.vertices.append(v)
            self.colours.append(np.broadcast_to(l['rgb'],(len(v),3,3)))
            self.stats['triangles']+=len(v);self.stats['emissive']+=len(v)
            count+=1
        self.stats['reflectors']=count

    def add(self,o,mat,rows,ids):
        if not len(ids):return
        surf=Surface(mat,self.images)
        if surf.skip:return
        surf.sweep=o.name.startswith('无缝地台')
        for at in range(0,len(ids),10000):
            tri=rows[ids[at:at+10000]]
            if surf.sweep and self.refine>0:
                tri=self.subdivide(tri,58.)
            elif surf.pattern and self.refine>0:
                tri=self.subdivide(tri,1.6 if surf.masked else 2.35)
            for j in range(0,len(tri),20000):
                self.part(tri[j:j+20000],surf,o.color)

    def subdivide(self,x,limit):
        # Only visible texture spans warrant additional triangles. Midpoints are
        # affine in world space; studio3 then interpolates colour at ray hits.
        keep=[]
        for _ in range(5 if limit<=3 else 4):
            if self.refine<=0 or not len(x):break
            q=(x[:,:,:3]-self.eye)@self.axes.T
            screen=q[:,:,:2]*self.f/np.maximum(q[:,:,2:3],.05)
            lo=screen.min(1);hi=screen.max(1)
            extent=hi-lo
            visible=np.all((hi>=-.55*np.array(self.cam['raster'])) & (lo<=.55*np.array(self.cam['raster'])),axis=1)
            footprint=np.abs((screen[:,1,0]-screen[:,0,0])*(screen[:,2,1]-screen[:,0,1])-
                             (screen[:,1,1]-screen[:,0,1])*(screen[:,2,0]-screen[:,0,0]))
            select=visible & (q[:,:,2].max(1)>.01) & (extent.max(1)>limit) & (footprint>limit*.64)
            if select.sum()*3>min(160000,self.refine):
                budget=min(160000,self.refine)//3
                candidates=np.flatnonzero(select)
                k=candidates[np.argsort(-footprint[candidates])[:budget]]
                select[:]=False;select[k]=True
            if not select.any():break
            keep.append(x[~select]);tri=x[select]
            self.refine-=3*len(tri)
            a,b,c=tri.transpose(1,0,2)
            mid=np.stack([(a+b)*.5,(b+c)*.5,(c+a)*.5],1)
            x=np.concatenate((tri,mid),1)[:,[[0,3,5],[3,1,4],[5,4,2],[3,4,5]]].reshape(-1,3,x.shape[-1])
        if not keep:return x
        return np.concatenate(keep+[x],axis=0)

    def part(self,tri,surf,color):
        xyz=tri.reshape(-1,tri.shape[-1])
        if surf.sweep:
            # Approximate local area-light falloff on the cyclorama itself.
            # A distant sun alone would light the far wall as much as the floor.
            falloff=np.zeros((len(xyz),3),F)
            for l in self.lights:
                if not l['area']:continue
                dist=l['pos']-xyz[:,:3]
                d2=np.maximum((dist*dist).sum(1,keepdims=True),1e-3)
                cos=np.maximum(0.,(dist*l['axis']).sum(1,keepdims=True))
                irradiance=l['energy']*cos*np.maximum(dist[:,2:3],0.)/(math.pi*d2*d2)
                falloff+=irradiance*l['rgb']
        base,alpha,props,normals=surf.evaluate(xyz,color,self.eye)
        if surf.sweep and np.any(falloff):
            base=base*np.clip(falloff*.26+.025,.025,3.5)
        image=np.broadcast_to(base,(len(xyz),3)).reshape(-1,3,3)
        if len(alpha)>1 or alpha[0,0]<.999:
            mask=np.broadcast_to(alpha,(len(xyz),1)).reshape(-1,3).mean(1)>=.39
            self.stats['alpha_cut']+=int((~mask).sum())
            if not mask.any():return
            tri=tri[mask];image=image[mask]
            if normals is not None:normals=normals[mask]
        vertices=np.empty((len(tri),3),VERT)
        vertices['p']=tri[:,:,:3]
        vertices['n']=norm(normals if normals is not None else tri[:,:,3:6])
        style=self.lookup.setdefault(props,len(self.lookup))
        vertices['k']=style
        self.vertices.append(vertices)
        self.colours.append(image.astype(F,copy=False))
        self.stats['triangles']+=len(tri)
        if props[-1] in (2,3,5):self.stats[{2:'water',3:'glass',5:'emissive'}[props[-1]]]+=len(tri)
        if self.stats['triangles']>7500000:raise ValueError('场景过密，请减少细分或实例数量')

    def mesh(self,o,mesh,mat):
        if not len(mesh.loop_triangles):return
        rows=mesh_rows(mesh,mat)
        ids=read_rows(mesh.loop_triangles,'loops',3,np.int32)
        mid=read_rows(mesh.loop_triangles,'material_index',1,np.int32).ravel()
        self.stats['source_triangles']+=len(ids)
        self.stats['objects']+=1
        pts=rows[ids,:3]
        cross=np.cross(pts[:,1]-pts[:,0],pts[:,2]-pts[:,0])
        valid=(np.sum(cross*cross,axis=1)>1e-23)&np.isfinite(pts).all((1,2))
        # The procedural sweep behind our millimetre-scale studio encloses its
        # area lights. An infinite distant DXR light requires an open backdrop.
        if o.name.startswith('无缝地台'):
            extent=np.ptp(pts[:,:,0])
            valid &= pts[:,:,2].max(1)<pts[:,:,2].min()+.17*extent
            self.notes.add('摄影棚地台保留地面，移除会遮挡远处主光的封闭背景')
        for i in np.unique(mid[valid]):
            material=o.material_slots[i].material if i<len(o.material_slots) else mesh.materials[i] if i<len(mesh.materials) else None
            self.add(o,material,rows,ids[(mid==i)&valid])

    def pack(self):
        if self.stats['triangles']<3:raise ValueError('未提取到足够的有效三角面')
        v=np.concatenate(self.vertices);self.vertices.clear()
        c=np.concatenate(self.colours).reshape(-1,3);self.colours.clear()
        if not np.isfinite(v['p']).all():raise ValueError('几何包含非有限坐标')
        if not np.isfinite(v['n']).all():raise ValueError('几何包含非有限法线')
        if not np.isfinite(c).all():
            self.notes.add('非有限颜色被截断')
            c=np.nan_to_num(c)
        c=c.clip(0,32)
        # Palette quantisation is nonlinear so deep shadows retain detail. The
        # actual colour per bin is the mean in linear space, not the bin centre.
        q=(np.sqrt(c.clip(0,1))*255+.5).astype(np.uint32)
        rgb=(q[:,0]<<16)|(q[:,1]<<8)|q[:,2]
        style=v['k'].ravel().astype(np.uint64)<<24
        for bits in range(8,-1,-1):
            mask=((255<<(8-bits))&255)*0x010101
            keys,inverse=np.unique(style|(rgb&mask),return_inverse=True)
            if len(keys)<=65536:break
        if len(keys)>65536:raise ValueError('材质数量超过 65536')
        v['k']=inverse.reshape(-1,3)
        pal=np.zeros((len(keys),8),F)
        counts=np.bincount(inverse)
        for k in range(3):pal[:,k]=np.bincount(inverse,weights=c[:,k])/counts
        pal[:,3:7]=np.asarray(list(self.lookup),F)[(keys>>24).astype(int)]
        self.stats.update(palette=len(pal),palette_bits=bits,images=len(self.images.names))
        return v,pal

def dependencies():
    paths=set()
    for k in ('images','libraries','cache_files','movieclips','fonts','volumes'):
        for obj in getattr(bpy.data,k,()):
            p=getattr(obj,'filepath','')
            if not p or p.startswith('<') or getattr(obj,'packed_file',None):continue
            path=Path(bpy.path.abspath(p,library=getattr(obj,'library',None)))
            if path.is_absolute():paths.add(path)
    result=[]
    for p in sorted(paths):
        try:
            st=p.stat();result.append([str(p),st.st_size,st.st_mtime_ns])
        except OSError:
            result.append([str(p),-1,0])
    return result

def run(cfg):
    bpy.ops.wm.open_mainfile(filepath=cfg['source'],load_ui=False,use_scripts=False)
    scene=bpy.context.scene
    scene.frame_set(cfg['frame'])
    deps=bpy.context.evaluated_depsgraph_get()
    notes=set()
    cam,eye,axes,f=camera(scene,deps,cfg['width'],notes)
    stage=Stage(cam,eye,axes,f,notes)
    lights=[]
    for inst in deps.object_instances:
        o=inst.object
        if o.type=='LIGHT' and not o.hide_render and inst.show_self and o.data.energy>0:
            lights.append(sunlight(o,np.asarray(inst.matrix_world,F),np.asarray(cam['aim'])))
    stage.lights=lights
    for inst in deps.object_instances:
        o=inst.object
        if o.hide_render or not inst.show_self or o.type=='LIGHT':continue
        mat=np.asarray(inst.matrix_world,F)
        if not np.isfinite(mat).all() or abs(np.linalg.det(mat[:3,:3]))<1e-14:continue
        if not o.visible_camera:continue
        elif o.type=='CURVES':
            for rows,indices in as_hair(o.data,mat,eye):
                stage.stats['source_triangles']+=len(indices);stage.stats['hair']+=len(indices)
                stage.stats['objects']+=1
                stage.add(o,o.active_material,rows,indices)
        elif o.type in {'MESH','CURVE','SURFACE','FONT','META'}:
            mesh=o.to_mesh(preserve_all_data_layers=True,depsgraph=deps)
            if mesh is None:continue
            try:stage.mesh(o,mesh,mat)
            finally:o.to_mesh_clear()
    light,stats=lighting(scene,lights,notes)
    stage.reflectors(light,scene.view_settings.exposure)
    v,pal=stage.pack()
    path=Path(cfg['stage']);receipt=Path(cfg['report'])
    with tempfile.TemporaryDirectory(dir=path.parent,prefix='.geom-') as folder:
        tmp=Path(folder)/'scene.bin'
        save(tmp,v,pal,cam['eye'],cam['aim'],cam['equivalent_mm'],sweep=cam['focus_m'],**light)
        with tmp.open('rb') as f:
            sig=hashlib.file_digest(f,'sha256').hexdigest()
        info=dict(frame=cfg['frame'],**cam,**stage.stats,**stats,
                  dependencies=dependencies(),warnings=sorted(notes),size=tmp.stat().st_size,sha256=sig)
        record=Path(folder)/'scene.json'
        record.write_text(json.dumps(info,ensure_ascii=False,allow_nan=False),encoding='utf8')
        os.replace(tmp,path);os.replace(record,receipt)

if __name__=='__main__':
    run(json.loads(Path(sys.argv[sys.argv.index('--')+1]).read_bytes()))
