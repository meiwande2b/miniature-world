"""Offline maintainer tool for the ACCAD 120 Hz clips listed in 来源.md.
The player and authoring tools use stage60.json directly. Regeneration
requires numpy, scipy and ezc3d in a separate environment.
"""
import argparse
import json
from pathlib import Path
import numpy as np
from scipy.interpolate import CubicSpline
from scipy.ndimage import gaussian_filter1d
from scipy.spatial.transform import Rotation

HERE=Path(__file__).resolve().parent

def markers(source):
 import ezc3d
 v=ezc3d.c3d(str(source))
 if v['header']['points']['frame_rate']!=120:raise ValueError('需要 120 Hz 的原始标记数据')
 names=[x.split(':')[-1]for x in v['parameters']['POINT']['LABELS']['value']]
 p=v['data']['points'][:3].transpose(2,1,0)*.001
 ok=np.isfinite(p.sum(axis=2))&(np.linalg.norm(p,axis=2)>1.e-4)
 idx=np.arange(len(p))
 for j,tag in enumerate(names):
  mask=ok[:,j]
  if mask.all():continue
  ids=idx[mask]
  if len(ids)<2:continue
  p[:,j]=CubicSpline(ids,p[mask,j])(idx.clip(ids[0],ids[-1]))
 return dict(zip(names,gaussian_filter1d(p,1.15,axis=0).transpose(1,0,2)))

def unit(v):return v/np.maximum(1e-10,np.linalg.norm(v,axis=-1,keepdims=True))
def avg(v):return np.mean(v,axis=0)
def frame(u,v):
 x=unit(u);z=unit(np.cross(x,v));y=unit(np.cross(z,x))
 return np.stack([x,y,z],axis=-1)
def vec(q,x):return np.einsum('nij,j->ni',q,np.asarray(x))
def yz(v,w):
 y=unit(v);x=unit(np.cross(y,w));z=unit(np.cross(x,y))
 return np.stack([x,y,z],axis=-1)
def rot(m):
 if np.min(np.linalg.det(m))<=.98:raise ValueError('标记点不能建立稳定的身体坐标系')
 return Rotation.from_matrix(m).as_quat()[:,[3,0,1,2]]
def decompose(data):
 P={k:q[:,[1,0,2]]*[1,-1,1]for k,q in data.items()}
 def mid(k):return avg([P[j] for j in k.split()])
 cen=mid('LFWT RFWT LBWT RBWT')
 hmat=frame(mid('LFWT RFWT')-mid('LBWT RBWT'),mid('LFWT LBWT')-mid('RFWT RBWT'))@Rotation.from_euler('y',-7.2,degrees=True).as_matrix()
 root=cen+vec(hmat,[-.014,0,-.081])
 trunk=mid('C7 CLAV')
 back=yz(P['LSHO']-P['RSHO'],.68*unit(trunk-root)+.32*unit(trunk-mid('STRN T10')))
 face=frame(mid('LFHD RFHD')-mid('LBHD RBHD'),mid('LFHD LBHD')-mid('RFHD RBHD'))@Rotation.from_euler('y',11.0,degrees=True).as_matrix()
 start=root[0]*[1,1,0]
 out=[root-start,rot(hmat),rot(back),rot(face)]
 for s,j in [('L',1),('R',-1)]:
  heel=P[s+'HEE'];toe=P[s+'TOE']
  shoemat=frame(toe-heel,j*(P[s+'MT5']-heel))@Rotation.from_euler('y',-1.9,degrees=True).as_matrix()
  ankle=heel+vec(shoemat,[.048,j*.003,.029])
  offset=np.percentile(ankle[:,2],4)-.071
  if abs(offset)<.023:ankle[:,2]-=offset
  pelvis=root+vec(hmat,[-.012,.099*j,-.004])
  lateral=vec(shoemat,[0.,1.,0.])
  knee=P[s+'KNE']-.039*j*unit(lateral*.55+hmat[:,:,1]*.45)
  armroot=P[s+'SHO']+vec(back,[.027,j*.027,-.066])
  elbow=P[s+'ELB']
  wrist=mid(s+'WRA '+s+'WRB')
  elbow=elbow+(armroot*.48+wrist*.52-elbow)*.117
  u=unit(elbow-armroot);l=unit(wrist-elbow)
  out.extend([ankle-start,rot(shoemat),unit(knee-pelvis),u,l])
 a=np.column_stack(out)
 if a.shape[1]!=47 or not np.isfinite(a).all():raise ValueError('运动通道无效')
 return a

def build(source,selection):
 bank={}
 for key,(file,first,last)in selection.items():
  f=(source/file).resolve(strict=True)
  if not f.is_relative_to(source) or f.suffix.lower()!='.c3d':
   raise ValueError('选择表中的源文件需在输入文件夹中')
  full=decompose(markers(f))
  data=full[first:last+1:2].copy()
  if first<0 or len(data)<2:raise ValueError('选择范围无效 '+key)
  shift=data[0,:2].copy()
  for col in [0,15,31]:data[:,col:col+2]-=shift
  bank[key]=[first,(data*10000).round().astype('i4').tolist()]
 return bank

def main():
 p=argparse.ArgumentParser(description='重新生成或核对微缩世界内置的 60 Hz 表演轨迹')
 p.add_argument('source',type=Path,help='已解压的 ACCAD 原始 C3D 目录')
 p.add_argument('--selection',type=Path,default=HERE/'selection.json')
 group=p.add_mutually_exclusive_group(required=True)
 group.add_argument('--out',type=Path,help='新建一个 JSON 文件')
 group.add_argument('--verify',action='store_true',help='与内置库比对，不写文件')
 a=p.parse_args()
 data=build(a.source.resolve(strict=True),json.loads(a.selection.read_bytes()))
 raw=json.dumps(data,separators=(',',':')).encode('ascii')
 if a.verify:
  if raw!=(HERE/'stage60.json').read_bytes():p.error('新轨迹与当前动作库不同')
  print('动作库一致',len(data),'段',sum(len(x[1])for x in data.values()),'个采样')
 else:
  if a.out.suffix.lower()!='.json' or a.out.exists():p.error('请指定新的 JSON 输出路径')
  a.out.parent.mkdir(exist_ok=True,parents=True)
  with a.out.open('xb')as target:target.write(raw)
  print(a.out,len(data))

if __name__=='__main__':main()

