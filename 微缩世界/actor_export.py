"""Blender -> self-contained WebGL2 actor layer, bind mesh + dual quaternions + sparse expressions."""
import bpy,numpy as np,sys,json,math,time
from mathutils import Vector,Quaternion
from pathlib import Path
def array(group,attr,k,dtype='f'):
 m=np.empty((len(group),k),dtype=dtype);group.foreach_get(attr,m.ravel());return m
def srgb(a):
 a=a.clip(0,1);return np.where(a<=.0031308,12.92*a,1.055*a**(1/2.4)-.055)
def export(folder,scene,names,selection=None):
 folder=Path(folder).resolve();folder.mkdir(parents=True,exist_ok=True)
 meta={'names':names,'fps':scene.render.fps,'actors':[],'meshes':[],'morphs':[]}
 buf=bytearray()
 def push(a):
  while len(buf)%4:buf.append(0)
  seg=[len(buf),a.size];buf.extend(a.tobytes());return seg
 rigs=[scene.objects[name]for name in names]
 armatures=[];anim=[];matrix=[];boneDict={};slots=0
 for i,a in enumerate(rigs):
  start=len(armatures)
  for bn in a.data.bones:
   boneDict[(a.name,bn.name)]=len(armatures)
   armatures.append((a,bn.name,bn.matrix_local.inverted()))
  meta['actors'].append(dict(name=a.name,parent=[a.data.bones.find(n.parent.name) if n.parent else -1 for n in a.data.bones],names=[n.name for n in a.data.bones],base=start,count=len(armatures)-start))
  for obj in a.children:
   if obj.type!='MESH' or obj.hide_render:continue
   m=obj.data;vs=m.vertices;nv=len(vs)
   xyz=array(vs,'co',3);norm=array(vs,'normal',3)
   normals=np.rint(norm*32767).clip(-32767,32767).astype('<i2')
   link={g.index:boneDict.get((a.name,g.name),-1) for g in obj.vertex_groups}
   indices=np.zeros((nv,4),np.uint16);weights=np.zeros((nv,4),'f')
   for k,v in enumerate(vs):
    skin=sorted([(g.weight,link[g.group]) for g in v.groups if link[g.group]>=0 and g.weight>0],reverse=True)
    if not skin:raise ValueError((obj.name,k,'unbound vertex'))
    for j,(weight,bone) in enumerate(skin[:4]):
     weights[k,j]=weight;indices[k,j]=bone
   weights/=weights.sum(axis=1,keepdims=True)
   weights=np.rint(weights*255.).clip(0,255).astype('u1')
   m.calc_loop_triangles();idx=array(m.loop_triangles,'vertices',3,'i')
   mats=array(m.loop_triangles,'material_index',1,'i')
   ids=np.zeros(nv,dtype='i');ids[idx]=mats
   color=np.ones((nv,4),dtype='f')
   for n,mat in enumerate(m.materials):
    if mat is None:continue
    sel=ids==n
    bs=next((k for k in mat.node_tree.nodes if k.type=='BSDF_PRINCIPLED'),None)if mat.use_nodes else None
    base=bs.inputs['Base Color']if bs else None
    src=base.links[0].from_node if base and base.is_linked else None
    if src and src.type=='VERTEX_COLOR' and src.layer_name in m.color_attributes:
     c=array(m.color_attributes[src.layer_name].data,'color',4)[:,:3]
     color[sel,:3]=c[sel]
    else:color[sel,:3]=(base.default_value if base else mat.diffuse_color)[:3]
    strength=bs.inputs['Emission Strength'].default_value if bs else 0
    color[sel,3]=1 if '辐射晶纹' in mat.name else min(.9,strength*.255)
   color[:,:3]=srgb(color[:,:3]);color=np.rint(color*255).astype('u1')
   deltas=[];order=[]
   if m.shape_keys:
    for shape in list(m.shape_keys.key_blocks)[1:]:
     delta=array(shape.data,'co',3)-xyz
     ids=np.flatnonzero(np.max(np.abs(delta),axis=1)>.000001)
     if not len(ids):continue
     order.append(ids)
     a0=np.zeros((len(ids),4),dtype='f');a0[:,:3]=delta[ids];a0[:,3]=len(anim)
     deltas.append(a0);anim.append((m.shape_keys,shape.name))
     meta['morphs'].append([i,obj.name,shape.name])
   addresses=np.zeros(nv,dtype='<u4')
   if order:
    rows=np.concatenate(order);pattern=np.argsort(rows,kind='stable')
    uniq,start,ct=np.unique(rows[pattern],return_index=True,return_counts=True)
    assert ct.max()<16
    addresses[uniq]=start*16+ct
    delta=np.concatenate(deltas)[pattern].astype('<f4')
   else:delta=np.zeros((1,4),dtype='<f4')
   meta['meshes'].append(dict(name=obj.name,actor=i,positions=push(xyz),normals=push(normals),col=push(color),weights=push(weights),bones=push(indices),indices=push(idx.astype('<u4')),address=push(addresses),delta=push(delta)))
   slots+=nv
 # Pose data stay in world-space metres. Quaternion signs are made continuous.
 count=0
 sampleframes=list(selection or range(scene.frame_start,scene.frame_end+1))
 track=np.zeros((len(sampleframes),len(armatures),8),'f')
 shapes=np.zeros((len(sampleframes),len(anim)),'f')
 lenses=[];checks=[]
 for k,f in enumerate(sampleframes):
  scene.frame_set(f)
  for j,(a,key,inv) in enumerate(armatures):
   X=a.matrix_world@a.pose.bones[key].matrix@inv
   q=X.to_quaternion().normalized();t=X.translation;d=Quaternion((0,*t))@q
   stamp=np.array([q.x,q.y,q.z,q.w,d.x*.5,d.y*.5,d.z*.5,d.w*.5])
   if k and stamp[:4].dot(track[k-1,j,:4])<0:stamp*=-1
   track[k,j]=stamp
  shapes[k]=[owner.key_blocks[name].value for owner,name in anim]
  row=[]
  for a in rigs:
   mask=a.matrix_world@a.pose.bones['mask'].matrix
   cen=mask@Vector((.03,.139,0));hip=(a.matrix_world@a.pose.bones['hips'].matrix).translation
   row.extend([*cen,*hip,a.get('six_eyes',1.)])
  lenses.append(row)
 meta.update(frames=len(sampleframes),jointCount=len(armatures),vertices=slots,duals=push(track),morphKeys=push(shapes),tracking=push(np.array(lenses,'f')))
 (folder/'actor.dat').write_bytes(buf);(folder/'actor.json').write_text(json.dumps(meta,ensure_ascii=False),encoding='utf8')
 print('Actors',slots,'verts;',len(armatures),'bones;',len(anim),'channels;',len(buf),'bytes;',len(sampleframes),'frames;',np.max(shapes),flush=True)
if __name__=='__main__':
 args=sys.argv[sys.argv.index('--')+1:]
 export(args[0],bpy.context.scene,args[1:])

