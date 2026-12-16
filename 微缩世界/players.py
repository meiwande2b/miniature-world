"""Blender backend for rigged traffic and rigid props. Instances are shared by mesh key."""
from kit import *
import json
import fleet,two_wheels,market
from pathlib import Path
def transform_track(o,keys):
 if not keys:return o
 quad=len(keys[0])==8
 field='rotation_quaternion' if quad else 'rotation_euler'
 if quad:o.rotation_mode='QUATERNION'
 o.location=keys[0][1:4];setattr(o,field,keys[0][4:])
 if len(keys)>1:
  if any(k[1:4]!=keys[0][1:4] for k in keys[1:]):keys_for(o,[(k[0],k[1:4]) for k in keys],'location')
  if any(k[4:]!=keys[0][4:] for k in keys[1:]):keys_for(o,[(k[0],k[4:]) for k in keys],field)
 return o
def chassis(kind,col,group):
 b=Batch()
 if kind in ['auto','cab']:axles=fleet.auto(b,col,kind=='cab')
 elif kind in ['truck','van']:axles=fleet.freight(b,col,kind=='van')
 else:axles=two_wheels.twowheel(b,col,kind=='delivery',kind=='bike')
 return b.emit(kind,group,False),axles
def vehicle(kind,col,group,keys=(),spin=None,name=None):
 o,axles=chassis(kind,col,group)
 if name:o.name=name
 tire=None
 for x,y,z,r,w in axles:
  if tire is None:
   b=Batch()
   if kind=='bike':two_wheels.bicyclewheel(b,r,w)
   else:fleet.tire(b,r,w,kind in ['moped','delivery'],22 if r<.25 else 28)
   tire=b.emit('轮毂',group,False);unit=tire
  else:unit=duplicate(tire,'轮毂',group)
  unit.parent=o;unit.location=(x,y,z)
  if spin:
   keys_for(unit,[(k[0],(0,k[1]/r,k[2] if x>0 else 0)) for k in spin],'rotation_euler')
 return transform_track(o,keys)
def prop(group,kind,parameters,cache):
 s=(kind,json.dumps(parameters,sort_keys=True))
 if s in cache:return duplicate(cache[s],kind,group)
 b=Batch()
 if kind=='crate':
  dims=parameters.get('size',(.568,.562,.318))
  market.tray(b,(0,0,-dims[2]*.5),dims,parameters.get('col',0xc78e46),parameters.get('full',-1),seed=parameters.get('seed',541))
  for d in [-1,1]:b.label((0,d*(dims[1]*.5+.001),0),dims[0]*.68,dims[2]*.452,market.printmat('box'),0 if d<0 else pi)
 elif kind=='orange':
  r=parameters.get('r',.082);c=parameters.get('col',0xff7604)
  b.ell((0,0,0),(r,r,r*.941),c,10,6)
  b.ell((0,0,r*.901),(.014,.014,.007),0x596923,7,3)
  if parameters.get('leaf'):b.ell((.024,.009,r*.944),(.029,.013,.007),0x69922d,7,3,(0,-.23,.2))
 elif kind=='bag':
  c=enamel(parameters['col'],.02,.482)
  b.zloft([(-.401,0,0,.089,.069),(-.38,0,0,.133,.106),(-.214,0,0,.118,.115),(-.156,0,0,.093,.085),(-.141,0,0,.061,.072)],c,10,.693)
  for j in [-1,1]:
   b.path([(-.072,j*.061,-.185),(-.052,j*.022,-.048),(-.018,j*.016,0),(.022,j*.019,0),(.072,j*.044,-.165)],.014,c,6)
   b.ell((.019,j*.019,-.157),(.055,.056,.048),0xd18c12,8,4)
   b.ell((-.059,j*.007,-.132),(.03,.032,.085),0x94ae3d,7,4,(0,-.379,.127))
 elif kind=='umbrella':market.umbrella(b,(0,0,0),**parameters)
 elif kind in ['bike','moped']:return two_wheels.parked_mesh(group,parameters['col'],kind=='bike')
 elif kind=='stool':market.stool(b,(0,0,0),parameters['col'])
 else:raise ValueError('Unknown prop '+kind)
 o=b.emit(kind,group,False);cache[s]=o;return o
def cast(data):
 veh=collection('06 · 车流 / 转向与车轮');boxes=collection('07 · 活动物件与散落水果')
 objects={};cache={}
 for t in data:
  name=t['name'];kind=t['kind'];p=t.get('args',{})
  if t.get('vehicle'):
   o=vehicle(kind,p['col'],veh,t['keys'],t.get('spin'),name)
  else:
   o=prop(boxes,kind,p,cache);o.name=name;transform_track(o,t['keys'])
  if t.get('parent'):o.parent=objects[t['parent']]
  objects[name]=o
 return objects
def load(folder):
 return cast(json.loads((Path(folder)/'tracks.json').read_text('utf8')))

