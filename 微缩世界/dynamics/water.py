"""A shallow surface grid coupled to the structural and motion event streams.
The solver advances height deviations and vertical speed in metres. Spray and white water are
secondary effects. This is not a three-dimensional free-surface fluid solver.
"""
from __future__ import annotations
from dataclasses import dataclass
import numpy as np
from .breakage import timeline
from .math3 import *

def shore(pool,x,y):
    """Normalised wet fraction. Same profile in the actor, Rapier and display layers."""
    u=2.*(x-pool['center'][0])/pool['size'][0]
    v=2.*(y-pool['center'][1])/pool['size'][1]
    mask=(np.abs(u)<=1.)&(np.abs(v)<=1.)
    if pool.get('shore')!='irregular':return mask*1.
    ripple=.053*np.sin(6.4*u-11.2*v)+.039*np.cos(17.42*u+5.33*v)+.022*np.cos(31.6*u-18.9*v)+.015*np.sin(45.2*u+31.4*v)
    return mask*step(0.,.163,.782-u*u-v*v+ripple)

def inside(pool,xy):
    a=np.asarray(xy,float)
    return shore(pool,a[...,0],a[...,1])>0.

@dataclass
class Waves:
    pool:dict
    hz:float
    height:np.ndarray     # Frame, Y, X. Height relative to water level in metres.
    foam:np.ndarray
    wet:np.ndarray|None=None
    @property
    def size(self):return self.height.shape[1:][::-1]
    def grid(self):
        x,y=self.pool['center'];w,h=self.pool['size']
        nx,ny=self.size
        X0,Y0=np.meshgrid(np.linspace(x-.5*w,x+.5*w,nx),np.linspace(y-.5*h,y+.5*h,ny))
        pts=np.stack((X0.ravel(),Y0.ravel(),np.full(X0.size,self.pool['level'])),axis=-1)
        i=np.arange(X0.size).reshape(ny,nx)[:-1,:-1].ravel()
        faces=np.stack([i,i+1,i+1+nx,i+nx],axis=-1)
        if self.pool.get('shore')=='irregular':
            gain=shore(self.pool,pts[:,0],pts[:,1])
            pts[:,2]-=(1.-gain)*float(self.pool.get('depth',.048))
        if self.wet is not None:
            mask=self.wet.ravel()
            faces=faces[np.any(mask[faces],axis=1)]
            pts[~mask,2]-=.028
        return np.ascontiguousarray(pts,'f'),faces
    def at(self,t):
        u=np.clip(t*self.hz,0,len(self.height)-1)
        a=int(u);b=min(a+1,len(self.height)-1)
        return self.height[a]+(u-a)*(self.height[b]-self.height[a])
    def packed(self,range_m=.128):
        # RG: signed height in 16 bits split into two bytes. B: turbulent foam density.
        value=np.rint(np.clip(.5+self.height/(2*range_m),0,1)*65535.).astype('<u2')
        return np.stack([(value>>8).astype('u1'),(value&255).astype('u1'),self.foam],axis=-1)

def wakes(pool,props,hz,duration):
    out=[]
    t=np.arange(int(np.ceil(duration*hz)))/hz
    for item in props:
        if not len(item.get('keys',[])):continue
        p=timeline(item['keys'],t,np.r_[item['position'],item['rotation']])
        R=matrix(p[:,3:]);p=p[:,:3]
        if item['shape']=='box':
            h=(np.abs(R[:,2,:])@np.asarray(item['size']))*.5
            r=np.mean(item['size'][:2])*.5
        else:
            h=r=item['radius']
        dt=np.gradient(p,axis=0)*hz if len(p)>1 else np.zeros_like(p)
        speed=length(dt[:,:2])
        dist=p[:,2]-pool['level']
        valid=inside(pool,p[:,:2])&(dist<h)&(dist> -h)&(speed>.178)
        for i in np.flatnonzero(valid):
            travel=unit(dt[i,:2],(1,0))
            d=1.-abs(dist[i]/np.broadcast_to(h,len(t))[i])
            strength=np.clip(.43*speed[i]*np.sqrt(d),.016,1.63)*22./hz
            pt=p[i,:2]-travel*.243*r
            out.append(dict(type='wake',second=float(t[i]),position=[*pt,pool['level']],radius=float(r*.534),
                       strength=float(strength),velocity=dt[i].tolist(),pool=pool['id']))
    return out

def water_events(events,pools):
    """Map shoes and explicitly marked surface contacts to their actual pool, avoiding dry footsteps."""
    out=[]
    for e in events:
        if e['type']in ('splash','wake','drip','ripple'):
            out.append(e)
        elif e['type']in ('footstep','surface')and 'position'in e:
            p=e['position']
            for q in pools:
                if inside(q,p[:2])and q['level']-.211<=p[2]<=q['level']+.012:
                    out.append(dict(type='splash',second=e['second'],frame=e.get('frame'),position=[*p[:2],q['level']],
                        radius=.083,velocity=e.get('velocity',[0,0,-.24]),speed=e.get('speed',.71),material='water',
                        pool=q['id'],strength=float(np.clip(e.get('strength',.49)*.644,.09,1.04)),source=e['type']))
    return out

def simulate(pool,events,duration,hz=30,*,props=(),spacing=.044,depth=None,damping=1.27,
             wind=.45,absorbing=.287,obstacles=(),seed=39,gain=1.,limit=260_000_000):
    """Finite volume fluxes at wet cell faces, optional variable depth and reflecting obstacles."""
    if not np.isfinite([hz,spacing,duration,damping,wind,absorbing,gain]).all()or min(hz,spacing,duration)<=0 or min(damping,absorbing,gain)<0:
        raise ValueError('invalid wave solver settings')
    w,h=pool['size'];cx,cy=pool['center']
    if min(w,h)<=0:raise ValueError('invalid pool extent')
    nx=max(5,1+int(np.ceil(w/spacing)));ny=max(5,1+int(np.ceil(h/spacing)))
    count=int(np.ceil(duration*hz))+1
    if nx*ny*count>limit:raise ValueError('reduce wave density, shorten the simulation or split water patches')
    dx=w/(nx-1);dy=h/(ny-1)
    xx,yy=np.meshgrid(np.linspace(cx-.5*w,cx+.5*w,nx,dtype='f'),np.linspace(cy-.5*h,cy+.5*h,ny,dtype='f'))
    if callable(depth):depth=depth(xx,yy)
    d=np.broadcast_to(pool.get('depth',.148)if depth is None else depth,xx.shape).astype('f').copy()
    if not np.isfinite(d).all()or d.min()<0:raise ValueError('depth must be nonnegative')
    for ox,oy,sx,sy in obstacles:d[(abs(xx-ox)<=sx/2)&(abs(yy-oy)<=sy/2)]=0
    taper=shore(pool,xx,yy).astype('f') if pool.get('shore')=='irregular'else None
    if taper is not None:d*=taper
    wet=d>0.
    # Courant stability bound for the two axes with the actual deepest wet cell.
    sub=max(1,int(np.ceil(np.sqrt(9.81*float(d.max())*(1/dx**2+1/dy**2))/(hz*.784))))
    if sub>96:raise ValueError('water grid is too deep or dense for this time step')
    dt=1/(hz*sub)
    ax=9.81*dt*np.minimum(d[:,1:],d[:,:-1])/(dx*dx)
    ay=9.81*dt*np.minimum(d[1:],d[:-1])/(dy*dy)
    dist=np.minimum(w/2-np.abs(xx-cx),h/2-np.abs(yy-cy))
    sponge=step(absorbing,0.,dist)if absorbing>0 else 0.
    loss=np.asarray(np.exp(-(damping+sponge*6.31)*dt),dtype='f')
    heights=np.zeros((count,ny,nx),dtype='f');foam=np.zeros_like(heights,dtype='u1')
    u=np.zeros_like(xx);velocity=np.zeros_like(xx);foam0=np.zeros_like(xx)
    batch=[e for e in events if e.get('pool',pool['id'])==pool['id']and e['type']in ('splash','wake','drip','ripple')and inside(pool,e['position'][:2])]
    batch.extend(wakes(pool,props,hz,duration));batch.sort(key=lambda e:e['second']);k=0
    high=np.maximum(.005,np.minimum(d*.642,.16))
    def disturb(ev):
        x,y=ev['position'][:2];power=float(ev.get('strength',.76))*gain
        wake=ev['type']=='wake'
        radius=max(1.23*max(dx,dy),min(.42,float(ev.get('radius',.142))*.81))
        band=radius*2.8
        a=slice(max(0,int((y-yy[0,0]-band)/dy)),min(ny,2+int((y-yy[0,0]+band)/dy)))
        b=slice(max(0,int((x-xx[0,0]-band)/dx)),min(nx,2+int((x-xx[0,0]+band)/dx)))
        rx=(xx[a,b]-x)/radius;ry=(yy[a,b]-y)/radius
        r2=rx*rx+ry*ry
        mask=wet[a,b]
        if not mask.any():return
        gaussian=np.exp(-r2*1.226)*mask
        if wake:
            vx,vy=unit(np.asarray(ev['velocity'][:2]),(1,0))
            ripple=(rx*vx+ry*vy)*gaussian*.613
        else:ripple=(r2*1.226-1)*gaussian
        # Subtract a local weighted mean to avoid changing the entire tank's level.
        ripple-=gaussian*(ripple.sum()/max(.00001,gaussian.sum()))
        velocity[a,b]+=ripple*power*(.227 if wake else 1.23)
        foam0[a,b]+=gaussian*power*(.095 if wake else .723)
    # Weak band-limited wind waves, independent of the contact field and the camera.
    rng=np.random.default_rng(seed)
    modes=[]
    if wind:
        for i,(wavelength,power)in enumerate(((1.26,.0032),(.62,.00167),(.29,.00096),(.196,.00044))):
            angle=.46+rng.uniform(-.411,.831);k0=2*np.pi/wavelength
            phase=k0*(xx*np.cos(angle)+yy*np.sin(angle))+rng.uniform(0,6.28)
            modes.append((np.sin(phase).astype('f')*power*wind,np.cos(phase).astype('f')*power*wind,
                          np.sqrt(9.81*k0*np.tanh(k0*max(.001,float(d.mean()))))))
    for frame in range(count):
        for j in range(sub if frame else 0):
            now=(frame-1+(j+1)/sub)/hz
            while k<len(batch)and batch[k]['second']<=now+1.e-8:disturb(batch[k]);k+=1
            velocity*=loss
            fx=ax*(u[:,1:]-u[:,:-1]);fy=ay*(u[1:]-u[:-1])
            velocity[:,1:]-=fx;velocity[:,:-1]+=fx
            velocity[1:]-=fy;velocity[:-1]+=fy
            u+=velocity*dt
            np.clip(u,-high,high,out=u)
        foam0*=np.exp(-1.904/hz)
        foam0+=np.clip(abs(velocity)-.305,0.,.491)*(1.889/hz)
        np.minimum(foam0,1.,out=foam0)
        foam[frame]=(255*foam0).astype('u1')
        surface=heights[frame]
        surface[:]=u
        for a,b,omega in modes:surface+=a*float(np.cos(omega*frame/hz))-b*float(np.sin(omega*frame/hz))
        if taper is not None:surface*=taper
        surface[~wet]=0.
    return Waves(pool,hz,heights,foam,wet)

