"""Batched right-handed transforms. Matrices act on columns, quaternion order is WXYZ."""
from __future__ import annotations
import numpy as np
X,Y,Z=np.eye(3)
EPS=1.e-9
def length(x):
    return np.linalg.norm(x,axis=-1)
def unit(a,fallback=None):
    x=np.asarray(a,float)
    if fallback is None:fallback=(1.,0.,0.) if x.shape[-1]==3 else (1.,)+(0.,)*(x.shape[-1]-1)
    n=length(x)[...,None]
    return np.where(n>EPS,x/np.maximum(n,EPS),fallback)
def dot(a,b):
    return np.sum(a*b,axis=-1)
def mul(a,x):
    return np.einsum('...ij,...j->...i',a,x)
def transpose(a):
    return np.swapaxes(a,-2,-1)
def smooth(t):
    x=np.clip(t,0.,1.)
    return x*x*(3.-2.*x)
def step(a,b,t):
    return smooth((np.asarray(t)-a)/(b-a))
def lerp(a,b,u):
    return a+(b-a)*np.asarray(u)[...,None]
def project(x,n):
    return x-n*dot(x,n)[...,None]
def perpendicular(n):
    i=np.argmin(np.abs(n),axis=-1)
    return unit(np.cross(n,np.eye(3)[i]))
def cross(a,b):
    a=np.asarray(a);b=np.asarray(b)
    return np.stack((a[...,1]*b[...,2]-a[...,2]*b[...,1],
                     a[...,2]*b[...,0]-a[...,0]*b[...,2],
                     a[...,0]*b[...,1]-a[...,1]*b[...,0]),axis=-1)
def rot(axis,radians):
    """Axis may be a unit vector or the x/y/z axis index."""
    n=np.eye(3)[axis] if isinstance(axis,(int,np.integer)) else unit(axis)
    x,y,z=np.moveaxis(n,-1,0)
    c=np.cos(radians);s=np.sin(radians);v=1-c
    return np.stack([np.stack(row,axis=-1)for row in
        ((c+x*x*v,x*y*v-z*s,x*z*v+y*s),
         (x*y*v+z*s,c+y*y*v,y*z*v-x*s),
         (x*z*v-y*s,y*z*v+x*s,c+z*z*v))],axis=-2)
def basis(forward,up):
    """Orthonormal axes. The forward vector has priority."""
    a=unit(forward)
    b=unit(cross(np.asarray(up),a),perpendicular(a))
    return np.stack(np.broadcast_arrays(a,b,cross(a,b)),axis=-1)
def torso(left,up):
    z=unit(up,Z)
    x=unit(cross(left,z),perpendicular(z))
    return np.stack(np.broadcast_arrays(x,cross(z,x),z),axis=-1)
def rigid(R,t):
    shape=np.broadcast_shapes(R.shape[:-2],np.shape(t)[:-1])
    m=np.zeros((*shape,4,4),dtype=np.result_type(R,t if isinstance(t,np.ndarray)else float))
    m[...,:3,:3]=R;m[...,:3,3]=t;m[...,3,3]=1
    return m
def inverse(m):
    a=transpose(m[...,:3,:3])
    return rigid(a,-mul(a,m[...,:3,3]))
def quaternion(R):
    """Pick the largest component. Stable at pi without scipy or host dependencies."""
    a,b,c=R[...,0,0],R[...,1,1],R[...,2,2]
    diag=np.stack((1+a+b+c,1+a-b-c,1-a+b-c,1-a-b+c),axis=-1)
    wx=R[...,2,1]-R[...,1,2];wy=R[...,0,2]-R[...,2,0];wz=R[...,1,0]-R[...,0,1]
    xy=R[...,0,1]+R[...,1,0];xz=R[...,0,2]+R[...,2,0];yz=R[...,1,2]+R[...,2,1]
    rows=np.stack([np.stack(row,axis=-1) for row in
         ((diag[...,0],wx,wy,wz),(wx,diag[...,1],xy,xz),(wy,xy,diag[...,2],yz),(wz,xz,yz,diag[...,3]))],axis=-2)
    choice=np.argmax(diag,axis=-1)
    return unit(np.take_along_axis(rows,choice[...,None,None],axis=-2)[...,0,:],(1.,0.,0.,0.))
def matrix(q):
    w,x,y,z=np.moveaxis(unit(q,(1.,0.,0.,0.)),-1,0)
    return np.stack([np.stack(row,axis=-1) for row in (
        (1-2*(y*y+z*z),2*(x*y-w*z),2*(x*z+w*y)),
        (2*(x*y+w*z),1-2*(x*x+z*z),2*(y*z-w*x)),
        (2*(x*z-w*y),2*(y*z+w*x),1-2*(x*x+y*y)))],axis=-2)
def continuous(q):
    if len(q)<2:return q.copy()
    signs=np.where(dot(q[1:],q[:-1])<0,-1.,1.)
    ans=q.copy();ans[1:]*=np.cumprod(signs,axis=0)[...,None]
    return ans
def slerp(a,b,t):
    c=np.clip(dot(a,b),-1,1)
    h=np.arccos(np.abs(c))
    z=np.sinc(h/np.pi)
    fa=(1-t)*np.sinc((1-t)*h/np.pi)/z
    fb=t*np.sinc(t*h/np.pi)/z*np.where(c<0,-1.,1.)
    return unit(a*fa[...,None]+b*fb[...,None],(1.,0.,0.,0.))
def blend(a,b,t):
    return matrix(slerp(quaternion(a),quaternion(b),np.asarray(t)))
def swing(a,b):
    u=unit(a);v=unit(b)
    d=dot(u,v)
    c=cross(u,v)
    axis=unit(c,perpendicular(u))
    return rot(axis,np.arctan2(length(c),d))
def moving_mean(a,radius):
    """Triangular FIR with constant edge extension. No phase lag."""
    a=np.asarray(a)
    r=min(int(radius),max(0,len(a)-1))
    if r<=0:return a.copy()
    p=np.pad(a,((r,r),)+((0,0),)*(a.ndim-1),mode='edge')
    wt=np.r_[np.arange(1,r+1),np.arange(r+1,0,-1)].astype(float)
    return sum((k/wt.sum())*p[i:i+len(a)]for i,k in enumerate(wt))
def runs(mask):
    inside=np.r_[False,np.asarray(mask,bool),False]
    return list(zip(np.flatnonzero(~inside[:-1]&inside[1:]).tolist(),np.flatnonzero(inside[:-1]&~inside[1:]).tolist()))
def unwrap_directions(d,stable,limit=0.025):
    """Reuse the previous plane only when an almost straight limb loses its pole."""
    normal=unit(d,stable);invalid=length(d)<limit
    if invalid.any():
        ids=np.maximum.accumulate(np.where(invalid,-1,np.arange(len(invalid))))
        normal=np.where(invalid[:,None],np.where((ids<0)[:,None],stable,normal[ids]),normal)
    return normal
def solve_limb(a,goal,pole,upper,lower,max_angle=np.deg2rad(174.5),min_angle=np.deg2rad(23.)):
    """Two exact segment lengths and a geometric hinge plane, no stretch."""
    delta=goal-a;d=length(delta);t=unit(delta,-Z)
    direction=unit(project(pole,t),perpendicular(t))
    link=lambda alpha:np.sqrt(np.maximum(1.e-10,upper**2+lower**2-2.*upper*lower*np.cos(alpha)))
    r=np.clip(d,link(min_angle),link(max_angle))
    x=(upper*upper-lower*lower+r*r)/(2*r)
    off=np.sqrt(np.maximum(0.,upper*upper-x*x))
    return a+t*x[...,None]+direction*off[...,None],a+t*r[...,None]
def resample(values,count):
    if count<1:raise ValueError('at least one sample required')
    f=np.linspace(0,len(values)-1,count)
    i=np.minimum(np.floor(f).astype(int),len(values)-1)
    u=(f-i).reshape((-1,)+(1,)*(values.ndim-1))
    return values[i]*(1.-u)+values[np.minimum(i+1,len(values)-1)]*u

