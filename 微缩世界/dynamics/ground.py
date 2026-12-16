"""Replayable terrain changes and local collision queries using the same diagonal as Rapier."""
import numpy as np
from .contact import Surface

class TriangleSurface(Surface):
    def __call__(self,x,y):
        h,w=self.values.shape
        a=np.clip((np.asarray(x)-self.origin[0])/self.step[0],0,w-1)
        b=np.clip((np.asarray(y)-self.origin[1])/self.step[1],0,h-1)
        col=np.minimum(np.asarray(a,int),w-2);row=np.minimum(np.asarray(b,int),h-2)
        u=a-col;v=b-row
        h00=self.values[row,col];h11=self.values[row+1,col+1]
        h10=self.values[row,col+1];h01=self.values[row+1,col]
        return h00*(1.-np.maximum(u,v))+h11*np.minimum(u,v)+np.maximum(u-v,0)*h10+np.maximum(v-u,0)*h01

class Terrain:
    def __init__(self,params):
        self.data=params
        self.time=[k['second']for k in params['stamps']]
        self.nx=nx=params['nx'];self.ny=ny=params['ny']
        w,h=params['size'];x,y=params['center']
        self.origin=(x-w/2,y-h/2);self.step=(w/(nx-1),h/(ny-1))
        self.base=np.full(nx*ny,params['base'],float)if 'heights'not in params else np.array(params['heights'],float).reshape(-1)
        if len(self.base)!=nx*ny or min(nx,ny)<2 or not np.isfinite(self.base).all() or min(self.step)<=0:
            raise ValueError('invalid terrain dimensions')
        if not np.isfinite(self.time).all()or np.any(np.diff(self.time)<0):raise ValueError('ground times must be sorted')
        self.edits=[]
        for e in params['stamps']:
            d=np.asarray(e['edits']).reshape(-1,2)
            ids=d[:,0].astype(int);delta=d[:,1]
            if not (np.isfinite(d).all() and (ids>=0).all()and(ids<len(self.base)).all() and (ids==d[:,0]).all() and len(np.unique(ids))==len(ids)):raise ValueError('invalid ground patch')
            self.edits.append((ids,delta))
    def at(self,second=np.inf):
        z=self.base.copy()
        for i in range(np.searchsorted(self.time,second,side='right')):
            ix,d=self.edits[i];z[ix]+=d
        return TriangleSurface(z.reshape(self.ny,self.nx),self.origin,self.step)
    def translated(self,offset):
        p=np.asarray(offset,float)
        if p.shape!=(3,)or not np.isfinite(p).all():raise ValueError('expected translation in metres')
        out=dict(self.data,center=(np.asarray(self.data['center'])+p[:2]).tolist(),base=float(self.data['base']+p[2]),
                 stamps=[dict(e,position=(np.asarray(e['position'])+p).tolist())for e in self.data['stamps']])
        if 'heights'in out:out['heights']=(self.base+p[2]).tolist()
        return Terrain(out)
    def timeline(self,fps,offset=0.):
        return MovingSurface(self,fps,offset)
    def mesh(self):
        X,Y=np.meshgrid(self.origin[0]+np.arange(self.nx)*self.step[0],self.origin[1]+np.arange(self.ny)*self.step[1])
        v=np.stack((X.ravel(),Y.ravel(),self.base),axis=1)
        ids=np.arange(len(v)).reshape(Y.shape)[:-1,:-1].ravel()
        faces=np.vstack((np.stack((ids,ids+1,ids+1+self.nx),axis=1),np.stack((ids,ids+1+self.nx,ids+self.nx),axis=1)))
        return v,faces
    def install(self,group,fps,offset=0.,material=None):
        import bpy
        from kit import linked,wall,keys_for
        init,faces=self.mesh()
        mesh=bpy.data.meshes.new('地形 · '+self.data['id'])
        mesh.from_pydata(init.tolist(),[],faces.tolist())
        mesh.polygons.foreach_set('use_smooth',np.ones(len(faces),bool));mesh.update()
        if material is None:
            material=wall('地形 / 砂土',self.data.get('color',0x987454),4.,.522,.022)
            if self.data.get('material')=='sand':
                from kit import Nodes
                attr=mesh.attributes.new('restHeight','FLOAT','POINT')
                attr.data.foreach_set('value',np.ascontiguousarray(self.base,'f'))
                material=material.copy();material.name='砂土 / 压痕'
                g=Nodes(material)
                rest=g.node('Attribute');rest.attribute_name='restHeight'
                position=g.node('SeparateXYZ');g.set(position,0,g.node('NewGeometry').outputs['Position'])
                depth=g.op('SUBTRACT',rest.outputs['Fac'],position.outputs['Z'])
                pressed=g.op('MINIMUM',.94,g.op('MAXIMUM',0.,g.op('MULTIPLY',32.,depth)))
                albedo=g.bs.inputs['Base Color'].links[0].from_socket
                g.bsdf(Base_Color=g.mix(albedo,(.369,.307,.256,1.),pressed,'MULTIPLY'),
                       Roughness=g.op('SUBTRACT',.871,g.op('MULTIPLY',.516,pressed)),
                       Normal=g.bump(g.noise(384.,2.3),.363,.00111))
        mesh.materials.append(material)
        ob=linked(mesh.name,mesh,group)
        # The rigid grid keeps its outer edge fixed. Extend that exact contour down
        # to the foundation so narrow strips do not float above the studio floor.
        if self.data.get('depth',0.)>0:
            from kit import Batch
            b=Batch()
            faces=np.arange(len(init)).reshape(self.ny,self.nx)
            border=np.r_[faces[0,:-1],faces[:-1,-1],faces[-1,:0:-1],faces[:0:-1,0]]
            points=init[border]
            z=self.data['base']-self.data['depth']-.067
            side=wall('砂土 / 边坡',0x8f6643,8.,.368,.013,.86)
            for a,c in zip(points,np.roll(points,-1,axis=0)):
                b.plane([a,(*a[:2],z),(*c[:2],z),c],side)
            b.emit('地形 / 边坡',group,True)
        if self.edits:
            ob.shape_key_add(name='初始标高',from_mix=False)
            for i,(ids,delta) in enumerate(self.edits):
                key=ob.shape_key_add(name='形变 %04d'%i,from_mix=False)
                coords=init.copy();coords[ids,2]+=delta
                key.data.foreach_set('co',np.ascontiguousarray(coords,'f').ravel())
                frame=1+(self.time[i]-offset)*fps
                frame=round(frame) if abs(round(frame)-frame)<.00005 else frame
                keys_for(mesh.shape_keys,[(frame-.31,[0]),(frame,[1])],key.path_from_id('value'),'沉陷')
        return ob


class MovingSurface:
    """Sample the deforming triangle mesh in a vectorised batch.

    For an array of N frames, frame numbers are implicit on the leading axis. Supply
    frames explicitly for a contact interval or a scalar spatial query. Edits are sorted
    by vertex index then time, so walking backwards in the timeline is deterministic.
    """
    def __init__(self,terrain,fps,offset=0.):
        self.terrain=terrain;self.fps=float(fps);self.offset=float(offset)
        if not np.isfinite([fps,offset]).all()or fps<=0:raise ValueError('invalid surface clock')
        self.time=np.asarray(terrain.time,float)
        keys=[];values=[]
        for j,(ids,delta)in enumerate(terrain.edits):
            keys.append(ids.astype('int64')*(len(self.time)+1)+j+1)
            values.append(delta)
        self.keys=np.concatenate(keys)if keys else np.array([],dtype='int64')
        order=np.argsort(self.keys)
        self.keys=self.keys[order]
        if len(order):
            vals=np.cumsum(np.r_[0.,np.concatenate(values)[order]])
            owners=self.keys//(len(self.time)+1)
            starts=np.flatnonzero(np.r_[True,np.diff(owners)!=0])
            self.z=vals[1:]-np.repeat(vals[starts],np.diff(np.r_[starts,len(owners)]))
    def __call__(self,x,y):return self.at_frames(x,y)
    def at_frames(self,x,y,frames=None):
        t=self.terrain
        x,y=np.broadcast_arrays(x,y)
        if frames is None:frames=np.arange(len(x))if x.ndim else 0.
        index=np.asarray(frames,float)
        if index.ndim==1 and x.ndim>1:index=index.reshape((-1,)+(1,)*(x.ndim-1))
        sample,nx,ny=np.searchsorted(self.time,self.offset+index/self.fps+1.e-7,side='right'),t.nx,t.ny
        a=np.clip((x-t.origin[0])/t.step[0],0,nx-1);b=np.clip((y-t.origin[1])/t.step[1],0,ny-1)
        col=np.minimum(a.astype('int64'),nx-2);row=np.minimum(b.astype('int64'),ny-2)
        u=a-col;v=b-row
        def height(ids):
            base=t.base[ids]
            if not len(self.keys):return base+np.zeros_like(sample)
            address=ids*(len(self.time)+1)
            n=np.searchsorted(self.keys,address+sample,'right')-1
            return base+np.where((n>=0)&(self.keys[n]>=address),self.z[n],0.)
        i=row*nx+col
        first=height(i);last=height(i+nx+1);bridge=height(i+np.where(u>v,1,nx))
        return first*(1.-np.maximum(u,v))+last*np.minimum(u,v)+abs(u-v)*bridge

