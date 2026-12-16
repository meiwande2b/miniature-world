"""Permanent tread impressions from measured foot contact, coupled to a second pose solve."""
from __future__ import annotations
from dataclasses import dataclass
import copy
import numpy as np
from .math3 import *
from .contact import solve,sole_points,inspect
from .ground import Terrain

@dataclass
class Trail:
    take:object
    terrain:Terrain
    provisional:object
    def collider(self):
        """Use this as config['terrain'] in breakage.bake to replay all edits in Rapier."""
        out=copy.deepcopy(self.terrain.data)
        out['presses']=out.pop('stamps')
        return out

def grid(take,rig,*,spacing=.018,margin=(.606,1.067),base=0.,depth=.095,ground_color=0xc09765):
    if min(spacing,*margin,depth)<=0:raise ValueError('positive ground dimensions required')
    soles=np.concatenate([sole_points(take,rig,s)
                          for s in ('l','r')],axis=1)
    lo=soles[:,:,:2].min((0,1))-margin;hi=soles[:,:,:2].max((0,1))+margin
    nx,ny=np.maximum(5,1+np.ceil((hi-lo)/spacing).astype('int64'))
    if nx*ny>300000:raise ValueError('split a long path into patches, or use wider grid spacing')
    return Terrain(dict(id='sand',material='sand',size=(hi-lo).tolist(),center=((hi+lo)*.5).tolist(),
          spacing=spacing,nx=int(nx),ny=int(ny),base=base,depth=depth,color=ground_color,stamps=[]))

def imprint(surface,take,rig,*,offset=0.,sink=.024,lip=.129,body_mass=73.,payload=0.):
    """Build sparse pressure patches in world space. Apply once per support, including toe roll-off."""
    if not np.isfinite([sink,offset,lip,body_mass]).all()or sink<=0. or body_mass<=0 or not 0<=lip<=.55:
        raise ValueError('invalid shoe or surface properties')
    n=len(take);fps=take.fps
    nx=surface.nx;ny=surface.ny
    stride=np.asarray(surface.step);origin=np.asarray(surface.origin)
    clocks=surface.timeline(fps,offset)
    loads=np.broadcast_to(np.asarray(payload,float),(n,))
    if not np.isfinite(loads).all() or loads.min()<0:raise ValueError('invalid load mass')
    edits=[];root_speed=length(np.gradient(take.point('pelvis'),axis=0))*fps if n>1 else np.zeros(1)
    for side in ('l','r'):
        bone='foot_'+side
        soles=sole_points(take,rig,side)
        for a,b in runs(take.contacts[side]):
            if b-a<2:continue
            pts=soles[a:b].copy()
            pts[:,:,2]-=clocks.at_frames(pts[:,:,0],pts[:,:,1],np.arange(a,b))
            weights=step(.032,.004,pts[:,:,2]-pts[:,:,2].min(1)[:,None])
            touch=pts[weights>.042,:2]
            if not len(touch):continue
            start=np.maximum([1,1],np.floor((touch.min(0)-origin-.104)/stride).astype(int))
            end=np.minimum([nx-1,ny-1],np.ceil((touch.max(0)-origin+.104)/stride).astype(int))
            if (end<=start).any():continue
            x,y=np.meshgrid(np.arange(start[0],end[0]),np.arange(start[1],end[1]))
            ids=(y*nx+x).ravel()
            coords=np.column_stack([x.ravel(),y.ravel()])*stride+origin
            depth=sink*np.clip((body_mass+.82*np.mean(loads[a:b]))/74.,.44,1.67)
            depth*=np.clip(.88+.14*root_speed[a:b].mean(),.84,1.37)
            # Settle quickly, then press in the toe as the heel lifts. The pressure map
            # follows the rolling edge rather than stamping a complete flat shoe at entry.
            phases=sorted(set([0,min(b-a-1,max(1,round(.067*fps))),min(b-a-1,max(2,round(.121*fps))),b-a-1]))
            previous=np.zeros(len(coords));target=previous.copy();border=target.copy()
            sigma=max(.0225*rig.height/1.81,1.12*max(stride))
            last=0
            for j in phases:
                for f in range(last,j+1):
                    p=pts[f,:,:2]
                    d2=(coords[:,None,0]-p[:,0])**2+(coords[:,None,1]-p[:,1])**2
                    dist=np.min(d2+(1-weights[f])*.009,axis=1)
                    radius=np.sqrt(np.maximum(0,dist))/sigma
                    target=np.maximum(target,step(1.63,.443,radius))
                    border=np.maximum(border,step(2.76,1.51,radius))
                last=j+1
                center=take.point(bone)[a+j];axes=take.rotation(bone)[a+j]
                local=(coords-center[:2])@axes[:2,:2]
                lugs=.934+.066*np.sin(local[:,0]*168.+np.abs(local[:,1])*72.)
                settle=.28+.72*step(0.,min(b-a-1,.113*fps),j)
                dz=(-target*lugs+lip*(border-target))*depth*settle
                change=dz-previous
                mask=abs(change)>.000017
                if not mask.any():continue
                previous[mask]=dz[mask]
                entries=np.column_stack([ids[mask],change[mask]]).ravel().tolist()
                # JSON integer indices avoid accidental coercion in other runtimes.
                entries[::2]=[int(k)for k in entries[::2]]
                edits.append(dict(kind='shoe',side=side,second=float(offset+(a+j)/fps),position=center.tolist(),
                                  depth=float(-dz.min()),edits=entries))
    return sorted(edits,key=lambda e:e['second'])

def soft(rig,track,*,terrain=None,spacing=.018,sink=.024,lip=.129,offset=0.,body_mass=73.,**pose):
    """Fit a character, depress the ground from measured contacts, then refit the planted chain.

    Supply a Terrain for an existing sloped, stamped patch. Outside the patch the
    nearest boundary height is used for pose queries. Units are metres and seconds.
    """
    if terrain is None:
        initial=solve(rig,track,**pose)
        terrain=grid(initial,rig,spacing=spacing)
    else:initial=solve(rig,track,floor=terrain.timeline(track.fps,offset),**pose)
    load=pose.get('payload')
    edits=imprint(terrain,initial,rig,sink=sink,lip=lip,offset=offset,body_mass=body_mass,
                  payload=load.mass*np.asarray(load.weight)if load is not None else 0.)
    complete=dict(terrain.data)
    changes=sorted([*terrain.data['stamps'],*edits],key=lambda e:e['second'])
    bed=terrain.base.copy()
    records=[]
    for entry in changes:
        delta=np.array(entry['edits'],dtype=float).reshape(-1,2)
        ids=delta[:,0].astype(int)
        d=np.maximum(delta[:,1],complete['base']-complete['depth']-bed[ids])
        bed[ids]+=d
        v=list(entry['edits']);v[1::2]=d.tolist()
        records.append(dict(entry,edits=v))
    result=Terrain(dict(complete,stamps=records))
    tk=solve(rig,track,floor=result.timeline(track.fps,offset),**dict(pose,contacts=initial.contacts))
    for e in tk.events:
        if e['type']=='footstep':e['material']=complete.get('material','earth')
    tk.info['footprints']=dict(active_patches=len(edits),max_depth_mm=float(1000*np.max(terrain.base-bed)))
    if offset==0.:tk.terrain=result.data
    else:
        tk.terrain=dict(result.data,heights=result.at(offset-1.e-7).values.ravel().tolist(),
               stamps=[dict(e,second=max(0.,e['second']-offset))for e in records if e['second']>=offset-1.e-7])
    return Trail(tk,result,initial)

