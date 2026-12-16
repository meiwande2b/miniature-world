"""Garment fit at bind time, before compiling the foot and pose envelopes."""
from __future__ import annotations
import numpy as np
from .math3 import *

def toe_weight(points,pivot):
    """Reduced influence at the arch. Model and contact solver share this hinge zone."""
    return step(.581,1.273,points[...,0]/max(.03,pivot[0]))

def bend_sole(points,pivot,angles):
    """Dual-quaternion blend for two bones meeting at the metatarsal head."""
    if pivot is None:return points
    half=angles[:,None]*.5
    gain=toe_weight(points,pivot)
    phi=2*np.arctan2(gain*np.sin(half),1.+gain*(np.cos(half)-1.))
    v=points-pivot
    x,y,z=v[...,0],v[...,1],v[...,2]
    c=np.cos(phi);s=np.sin(phi)
    return np.stack([c*x+s*z,np.broadcast_to(y,c.shape),c*z-s*x],axis=-1)+pivot

def shoe_fit(shoe,suit,heads,names):
    """Isolate the stiff outsole from calf blends, tuck socks into trousers and level the last."""
    index={k:i for i,k in enumerate(names)}
    report={}
    # A sock is a separate island. Flood from its top, not from a hard-coded vertex ID.
    coords=shoe.xyz
    edges=np.array([(f[i-1],f[i])for f in shoe.faces for i in range(len(f))])
    ankle_height=.5*(heads['foot_l'][2]+heads['foot_r'][2])
    shin=ankle_height-coords[:,2].min()
    sock=coords[:,2]>ankle_height+shin*1.05
    for _ in range(50):
        hit=sock[edges[:,0]]^sock[edges[:,1]]
        if not hit.any():break
        sock[edges[hit].ravel()]=True
    if sock.mean()>.51:sock[:]=False
    for j,sgn in (('l',1),('r',-1)):
        k='foot_'+j;shin='calf_'+j
        origin=heads[k]
        foot=coords[:,1]*sgn>0
        solid=foot&~sock
        pts=coords[solid]-origin
        front=unit(project(heads['ball_'+j]-origin,Z))
        # A stable plane through heel and both sides of the forefoot.
        t=pts@front
        side=pts@cross(Z,front)
        x0,x1=t.min(),t.max();low=x0+.334*(x1-x0);high=x0+.536*(x1-x0)
        sections=[t<low,(t>high)&(side<np.median(side)),(t>high)&(side>=np.median(side))]
        if not all(q.any() for q in sections):raise ValueError('not enough shoe support points')
        plane=Z.copy()
        for _ in range(5):
            a,b,c=[pts[q][np.argmin(pts[q]@plane)]for q in sections]
            new=unit(cross(b-a,c-a),Z)
            if new[2]<0:new=-new
            if new[2]<.955:break
            plane=new
        level=swing(plane,Z)
        coords[solid]=mul(level,pts)+origin
        # Reject any calf influence on rigid shoes. Ball rotation remains available for toe flex.
        toe=toe_weight(coords[solid]-origin,heads['ball_'+j]-origin)
        shoe.weights[solid]=0
        shoe.weights[solid,index[k]]=1.-toe
        shoe.weights[solid,index['ball_'+j]]=toe
        ankle_span=origin[2]-coords[solid,2].min()
        ids=np.flatnonzero(foot&sock)
        if len(ids):
            v=coords[ids]-origin
            v=lerp(mul(level,v),v,step(-.17,.5,v[:,2]/ankle_span))
            # Collar stays inside trousers. Interpolate the shin's actual centreline.
            calf=heads[shin]-origin
            axis=calf[None,:]*(v[:,2:3]/calf[2])
            leg=suit.xyz[suit.xyz[:,1]*sgn>0]
            hem=leg[:,2].min()-origin[2]
            if hem<v[:,2].max()-.025:
                u=step(hem-.008,hem+.038,v[:,2])
                v[:,:2]=lerp(v[:,:2],axis[:,:2],.53*u)
            coords[ids]=v+origin
            calf_weight=step(-.43,.64,v[:,2]/ankle_span)
            shoe.weights[ids]=0
            shoe.weights[ids,index[shin]]=calf_weight
            shoe.weights[ids,index[k]]=1.-calf_weight
        report[j]=dict(sole_vertices=int(solid.sum()),sock_vertices=len(ids),
                       tilt_degrees=round(float(np.rad2deg(np.arccos(np.clip(plane[2],-1,1)))),3))
    return report

def contact_patch(points,pivot=None):
    """Envelope of supporting vertices for heel strike, bank, and toe-off."""
    u,v=np.meshgrid(np.deg2rad(np.linspace(-70,84,39)),np.deg2rad(np.linspace(-40,40,11)))
    axes=(rot(1,u.ravel())@rot(0,v.ravel()))[:,2,:]
    support=np.argmin(points@axes.T,axis=0).tolist()
    if pivot is not None:
        bends=-np.deg2rad(np.linspace(5,53,13))
        points_flex=bend_sole(points,pivot,bends)
        for delta in (.006,.088,.161):
            axes=rot(1,delta-bends)[:,2,:]
            support.extend(np.argmin(np.einsum('tij,tj->ti',points_flex,axes),axis=1))
    # Retain medial/lateral midsole samples to sense narrow steps, not just the convex hull.
    x=points[:,0]
    bins=np.linspace(x.min(),x.max(),10)
    for a,b in zip(bins,bins[1:]):
        region=(x>=a)&(x<=b)
        if not region.any():continue
        mid=np.median(points[region,1])
        for half in (points[:,1]<=mid,points[:,1]>=mid):
            support.append(np.argmin(np.where(half&region,points[:,2],np.inf)))
    hull=points[np.unique(support)]
    return hull[np.argsort(hull[:,0])]

