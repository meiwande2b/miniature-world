"""Paired brittle edges for close shots, in the local metric plane of a Voronoi panel.

Every edge is sampled in the same direction on the two neighbours. A bounded smooth
warp runs continuously across all cells, including triple junctions. Exposed edges have
an extra chipped lip. The Rapier hulls and all their mass properties remain untouched.
"""
from __future__ import annotations
from dataclasses import dataclass
import numpy as np
from .math3 import step,length,unit

@dataclass
class Section:
    vertices:np.ndarray
    faces:list
    uv:list

class Relief:
    def __init__(self,panel,scale=1.):
        self.panel=panel
        self.h=float(panel['depth'])
        self.width=float(np.clip(.32*self.h,.0045,.012))
        self.span=tuple(np.asarray(panel['size'],float)/2.)
        self.scale=float(scale)
        if not (0<scale<=1.5):raise ValueError('invalid fracture detail strength')
        self.phase=np.random.default_rng(int(panel['seed'])&0xffffffff).uniform(-np.pi,np.pi,16)
        self.edges={}
        self.lines={}
        for bond in panel['bonds']:
            if bond['j'] is None:continue
            a,b=np.array(bond['a']),np.array(bond['b'])
            for i in (bond['i'],bond['j']):self.edges.setdefault(i,[]).append((a,b,bond))
    def line(self,a,b):
        """Return the same samples on either side of a shared fracture line."""
        n=max(1,min(128,int(np.ceil(length(b-a)/self.width))))
        return np.linspace(a,b,n+1)
    def bend(self,xy,depth=0.):
        x,y=xy.T;px,py=self.span
        phase=self.phase
        k=.01/self.width;u=x*k;v=y*k
        t=depth*self.h*k
        bx=.0049*np.sin(36*u-16*v+phase[0]+t*11)+.00267*np.sin(57*v+54*u+phase[1]-t*23)+.00113*np.cos(121*v-93*u+phase[2]+t*34)
        by=.00579*np.sin(28*v+17*u+phase[3]-t*13)+.00278*np.sin(48*u-55*v+phase[4]+t*23)+.00124*np.cos(83*u+108*v+phase[5]-t*36)
        # Preserve the outer rectangle and avoid distorting its support-to-panel contacts.
        fade=step(0.,.047/k,np.minimum(px-abs(x),py-abs(y)))
        return xy+np.column_stack([bx,by])*(self.scale*fade/k)[:,None]
    def trace(self,bond,side=1):
        a,b=np.array(bond['a']),np.array(bond['b'])
        return self.bend(self.line(a,b),side*.5)
    def section(self,cell):
        orig=np.array(cell['center'],float)
        poly=np.array(cell['poly'])+orig[:2]
        starts=[];strength=[]
        for a0,b0 in zip(poly,np.roll(poly,-1,axis=0)):
            severity=0.
            a,b=a0,b0
            for u,v,bond in self.edges.get(cell['id'],()):
                if max(abs(a0-u))<.000005 and max(abs(b0-v))<.000005:a,b=u,v
                elif max(abs(a0-v))<.000005 and max(abs(b0-u))<.000005:a,b=v,u
                else:continue
                exposure=any(self.panel['cells'][bond[k]]['release'] is not None for k in ('i','j'))
                severity=1. if exposure else 0.
                break
            line=self.line(a,b)[:-1]
            starts.extend(line)
            strength.extend([severity]*len(line))
        src=np.array(starts);n=len(src)
        amount=np.array(strength)
        amount=np.minimum(amount,np.roll(amount,1))
        x,y=src.T
        angle=self.phase
        edge=min(.00548,self.h*.153,.033*np.sqrt(cell['area']))*self.scale
        grains=.51+.231*np.sin(92*x-89*y+angle[9])+.17*np.cos(142*y+angle[10])+.083*np.sin(262*x+225*y+angle[11])
        jagged=.47+.26*np.cos(122*x+61*y+angle[13])+.193*np.sin(136*y-74*x+angle[14])
        # Every depth layer has the same number of vertices. The lips end on the side
        # wall, forming closed manifold pieces even at the edge of an anchored island.
        layers=[]
        for j,z in enumerate((.5,.432,.18,-.169,-.436,-.5)):
            xy=self.bend(src,z)
            height=np.full(n,z*self.h)
            if j in (0,5):
                c=self.bend(orig[None,:2],z)[0]
                gain=grains if j==0 else jagged
                inset=np.minimum(edge*(.27+1.44*gain**2)*amount,length(c-xy)*.089)
                xy+=unit(c-xy)*inset[:,None]
            elif j in (1,4):
                # Vary the depth of exposed chips, while supported joins stay flush.
                height+=(1 if j==4 else -1)*edge*amount*(grains if j==1 else jagged)
            layers.append(np.column_stack([xy,height]))
        points=np.vstack(layers)
        faces=[tuple(range(n)),tuple(reversed(range(n*5,n*6)))]
        uv=[points[list(f),:2].tolist()for f in faces]
        d=np.r_[0.,np.cumsum(length(src-np.roll(src,-1,axis=0)))]
        for j in range(5):
            for i in range(n):
                q=j*n+i;r=j*n+(i+1)%n
                face=(q,q+n,r+n,r)
                tex=[(float(u),float(points[t,2]))for t,u in zip(face,[d[i],d[i],d[i+1],d[i+1]])]
                # Split non-planar caps on alternating diagonals for small aggregate facets.
                inds=((0,1,2),(0,2,3))if (i+j)%2 else ((0,1,3),(1,2,3))
                for tri in inds:
                    faces.append(tuple(face[k]for k in tri));uv.append([tex[k]for k in tri])
        return Section(points-orig,faces,uv)
    def add(self,batch,cell,main,inner,offset=(0,0,0)):
        mesh=self.section(cell)
        i=len(batch.mids)
        batch.add(mesh.vertices+offset,mesh.faces,main,False,mesh.uv)
        batch.mids[i+2:]=[batch.slot(inner)]*(len(mesh.faces)-2)

