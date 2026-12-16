"""Convex solid authoring and interchange checks in metre space."""
import numpy as np
from collections import Counter
from .math3 import length

def convex(vertices,faces,*,name='solid',tolerance=1.e-6,**material):
    """Build a convex body from an indexed, closed polygon mesh. Faces may be triangles.
    Input points are already in world space, Z up. The bottom anchor is local min Z.
    """
    xyz=np.asarray(vertices,dtype=float)
    if xyz.ndim!=2 or xyz.shape[1]!=3 or len(xyz)<4 or not np.isfinite(xyz).all():
        raise ValueError('expected finite world XYZ vertices')
    origin=(xyz.max(0)+xyz.min(0))*.5
    points=(xyz-origin)[:,[0,2,1]]*[1,1,-1]
    size=np.ptp(points,axis=0)
    if size.min()<.045 or size[2]>5:raise ValueError('solid is outside the supported metre scale')
    planes=[];inside=points.mean(0)
    count=Counter()
    for face in faces:
        ids=np.asarray(face)
        if ids.ndim!=1 or len(ids)<3 or not np.issubdtype(ids.dtype,np.integer)or ids.min()<0 or ids.max()>=len(points):
            raise ValueError('invalid mesh face')
        count.update(tuple(sorted((int(i),int(j)))) for i,j in zip(ids,np.roll(ids,1)))
        p=points[ids];q=p-p.mean(0)
        normal=np.cross(q,np.roll(q,-1,axis=0)).sum(0)
        if length(normal)<1.e-12:raise ValueError('degenerate mesh face')
        normal/=length(normal)
        if normal@(p[0]-inside)<0:normal=-normal
        d=normal@p[0]
        if np.max(abs(p@normal-d))>tolerance:raise ValueError('nonplanar polygon, triangulate source')
        if np.max(points@normal-d)>tolerance:raise ValueError('split nonconvex geometry into convex parts')
        if abs(.5*(abs(normal)@size)-d)<tolerance:continue
        plane=np.r_[normal,d]
        if not any(np.max(abs(plane-k))<tolerance for k in planes):planes.append(plane)
    if not count or set(count.values())!={2}:raise ValueError('solid requires closed manifold edges')
    if len(planes)>128:raise ValueError('use a reduced convex proxy with at most 128 clipping planes')
    output=dict(id=name,material='plaster',**{k:v for k,v in material.items()if k!='material'})
    output.update(layout='solid',size=size[:2].tolist(),depth=float(size[2]),center=origin.tolist(),
                  u=[1,0,0],v=[0,0,1],planes=[q.tolist()for q in planes],material=material.get('material','plaster'))
    return output

def from_object(object,*,metres_per_unit=1.,**settings):
    """Read a world-space convex Blender proxy without changing it or its source objects."""
    import bpy
    if object.type!='MESH':raise ValueError('expected a mesh object')
    mesh=object.evaluated_get(bpy.context.evaluated_depsgraph_get())
    positions=np.empty((len(mesh.data.vertices),3),'f')
    mesh.data.vertices.foreach_get('co',positions.ravel())
    matrix=np.asarray(mesh.matrix_world)
    points=(positions@matrix[:3,:3].T+matrix[:3,3])*metres_per_unit
    settings.setdefault('name',object.name)
    return convex(points,[tuple(p.vertices)for p in mesh.data.polygons],**settings)

def validate_solid(panel):
    total=0.;cells=panel['cells'];edges=set()
    for index,c in enumerate(cells):
        v=np.asarray(c['vertices'],float)
        if c['id']!=index or v.ndim!=2 or v.shape[1]!=3 or len(v)<4 or not np.isfinite(v).all():
            raise ValueError('bad solid cell coordinates')
        loops=c['faces'];adjacent=c['neighbours']
        if len(loops)!=len(adjacent):raise ValueError('solid face labels lost')
        sides=Counter();tri=[]
        for f,other in zip(loops,adjacent):
            if len(f)<3 or len(set(f))!=len(f)or min(f)<0 or max(f)>=len(v):raise ValueError('invalid solid face')
            sides.update((a,b) for a,b in zip(f,f[1:]+f[:1]))
            tri.extend((f[0],f[j-1],f[j])for j in range(2,len(f)))
            if other is not None:
                if other==index or not 0<=other<len(cells):raise ValueError('invalid neighbour')
                edges.add((index,other))
        if len(v)-len(sides)//2+len(loops)!=2 or any(n!=1 or (b,a)not in sides for (a,b),n in sides.items()):
            raise ValueError('open or nonmanifold fragment')
        a,b,d=v[np.asarray(tri)].transpose(1,0,2)
        t=np.einsum('ij,ij->i',a,np.cross(b,d))/6
        vol=float(t.sum())
        if t.min()< -1.e-7 or vol<=0. or abs(c['volume']-vol)>max(1.e-7,vol*1.e-5):
            raise ValueError('invalid fragment volume')
        total+=vol
    if any((b,a)not in edges for a,b in edges):raise ValueError('missing corresponding neighbour')
    if abs(total-panel['volume'])>max(.0000005,panel['volume']*.00002):raise ValueError('solid volume mismatch')
    return total
