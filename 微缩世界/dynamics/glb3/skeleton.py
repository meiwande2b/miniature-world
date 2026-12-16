"""Infer the engine's metre-space humanoid from GLB deformation joints and bind poses."""
import numpy as np
from ..human import Rig
from ..math3 import X,Z,length,unit,torso,rigid,mul
from ..retarget import joints,plain
from ..fitting import contact_patch
from .document import integer

SIDES=('l','r')
DIGITS=('thumb','index','middle','ring','pinky')
SPINE=('pelvis','spine_01','spine_02','spine_03','neck_01','head')
LEG=('thigh','calf','foot','ball')
ARM=('clavicle','upperarm','lowerarm','hand')
TWIST=('upperarm','lowerarm','thigh')


def semantic(doc,ids,mapping):
    nodes=doc.doc['nodes']
    names={}
    for i in sorted(ids):
        key=nodes[i].get('name')
        if key:
            if not isinstance(key,str):raise ValueError('骨骼名称无效')
            names.setdefault(key,[]).append(i)
    try:
        by_name=joints(tuple(names),mapping)
    except ValueError as exc:
        if str(exc).startswith('required joints missing:'):
            missing=str(exc).split(':',1)[1].strip()
            raise ValueError('缺少人形关节 '+missing+'，可用 --joint 语义名=节点名 逐项指定') from exc
        raise
    alias={plain(k):k for k in names}
    def find(key,*labels):
        for label in (key,*labels):
            if plain(label) in alias:
                by_name.setdefault(key,alias[plain(label)])
                return
    find('Root','RootMotion')
    for s,side in zip(SIDES,('Left','Right')):
        find('eye_'+s,side+'Eye','J_Adj_'+s+'_FaceEye','J_Bip_'+s+'_Eye')
        for part in TWIST:find(part+'_'+s+'_twist')
        for digit in DIGITS:
            for i,label in enumerate(('Proximal','Intermediate','Distal'),1):
                options=[]
                for d in ([digit,'little'] if digit=='pinky' else [digit]):
                    options.extend([side+'Hand'+d+str(i),side+d+str(i),side+d+label,'J_Bip_'+s+'_'+d+str(i)])
                find(f'{digit}_0{i}_{s}',*options)
    for i in range(1,4):find('tail_'+str(i))
    out={}
    for key,name in by_name.items():
        if len(names[name])!=1:raise ValueError('关节重名，无法区分 '+name)
        out[key]=names[name][0]
    return out


class Skeleton:
    def __init__(self,doc,scale,mapping):
        self.doc=doc
        nodes=doc.doc['nodes']
        self.skins={};self.ids={};ids=set()
        for i in doc.mesh_nodes:
            if 'skin' not in nodes[i]:continue
            sid=nodes[i]['skin']
            skin=doc.item('skins',sid)
            if sid in self.ids:continue
            js=[integer(j,0,len(nodes)-1) for j in skin['joints']]
            if not 1<=len(js)<=2048 or len(set(js))!=len(js) or not set(js)<=doc.active:
                raise ValueError('关节列表不合法、跨场景或每套骨架超过 2048 个关节')
            self.ids[sid]=js;ids.update(js)
        if not ids:raise ValueError('默认场景没有蒙皮人形，需先绑定变形骨架')
        if len(ids)>4096:raise ValueError('请先拆分为单个角色')
        self.mapped=semantic(doc,ids,mapping)
        self.bind={}
        # A model can have several skinned meshes sharing the same joints.
        # The node TRS may already be posed. Recover bind-space heads from
        # inverse binds and align each mesh at one common joint.
        for sid,js in sorted(self.ids.items(),key=lambda item:-len(item[1])):
            skin=doc.item('skins',sid)
            if 'inverseBindMatrices' in skin:
                ib=doc.array(skin['inverseBindMatrices'],('MAT4',),count=len(js)).astype(float).reshape(-1,4,4).transpose(0,2,1)
                if not np.allclose(ib[:,3],[0,0,0,1],atol=1e-5):raise ValueError('逆绑定矩阵不是仿射变换')
                pivot=next((j for j in js if j in self.bind),None)
                if pivot is None:
                    if self.bind:raise ValueError('多套独立骨架请按角色拆分')
                    pivot=self.mapped['pelvis'] if self.mapped['pelvis'] in js else js[0]
                a=self.bind.get(pivot,doc.world[pivot])@ib[js.index(pivot)]
                rest=a@np.linalg.inv(ib)
                self.skins[sid]=a
            else:
                # glTF's default is an identity inverse bind, i.e. vertices
                # are already joint-local and need the full weighted transform.
                rest=np.stack([doc.world[j] for j in js])
                self.skins[sid]=rest
            for j,r in zip(js,rest):
                if j in self.bind and not np.allclose(self.bind[j],r,rtol=2e-5,atol=2e-5):
                    raise ValueError('多块蒙皮的绑定姿态不一致')
                self.bind[j]=r
        def pos(k):return self.bind[self.mapped[k]][:3,3]
        left=unit(pos('thigh_l')-pos('thigh_r'))+unit(pos('upperarm_l')-pos('upperarm_r'))
        up=unit(pos('pelvis')-.5*(pos('foot_l')+pos('foot_r')))
        if length(np.cross(left,up))<.5:raise ValueError('左右或上下方向不明确，请检查骨骼映射')
        axis=int(np.argmax(abs(up)))
        if abs(up[axis])>.989:up=np.eye(3)[axis]*np.sign(up[axis])
        r=torso(left,up).T*scale
        center=.5*(pos('thigh_l')+pos('thigh_r'))
        self.stage=rigid(r,-r@center)
        self.body={k:r@(pos(k)-center) for k in self.mapped}
        if self.body['head'][2]<=self.body['pelvis'][2]:raise ValueError('需要直立的人形绑定姿态')
        self.build_names(mapping)

    def build_names(self,mapping):
        body=self.body
        self.parents={'Root':None}
        def chain(keys,parent):
            for key in keys:
                self.parents[key]=parent
                parent=key
        chain(SPINE,'Root')
        for s in SIDES:
            chain([k+'_'+s for k in LEG],'pelvis')
            chain([k+'_'+s for k in ARM],'spine_03')
            for digit in DIGITS:
                parent='hand_'+s
                for i in range(1,4):
                    k=f'{digit}_0{i}_{s}'
                    if k not in body:break
                    self.parents[k]=parent
                    parent=k
            for k in TWIST:
                limb=k+'_'+s;twist=limb+'_twist'
                if twist in body and length(body[twist]-body[limb])<.0005:self.parents[twist]=limb
        if all('eye_'+s in body for s in SIDES):
            for s in SIDES:self.parents['eye_'+s]='head'
        if all('tail_'+str(i) in body for i in range(1,4)):chain(['tail_1','tail_2','tail_3'],'head')
        unknown=set(mapping)-self.parents.keys()
        if unknown:raise ValueError('未识别或不完整的语义骨骼 '+', '.join(sorted(unknown)))
        used={k:v for k,v in self.mapped.items() if k in self.parents}
        if len(set(used.values()))!=len(used):raise ValueError('不能把两条语义骨骼映射到同一关节')
        self.names=tuple(self.parents)
        self.index={n:i for i,n in enumerate(self.names)}
        self.direct={j:self.index[k] for k,j in used.items()}
        self.bound={}
        for i in self.doc.order:
            self.bound[i]=self.direct.get(i,self.bound.get(self.doc.parent.get(i),-1))

    def mesh(self,i):
        node=self.doc.doc['nodes'][i]
        if 'skin' in node:
            sid=node['skin']
            return self.stage@self.skins[sid],np.asarray([self.bound[j] for j in self.ids[sid]])
        # A rigid accessory is valid only if explicitly parented to a joint.
        j=i
        while j is not None and j not in self.bind:j=self.doc.parent.get(j)
        if j is None or self.bound[j]<0:return None,None
        m=self.stage@self.bind[j]@np.linalg.inv(self.doc.world[j])@self.doc.world[i]
        return m,self.bound[j]

    def finish(self,points):
        b=self.body
        floor=float(points[:,2].min())
        points[:,2]-=floor
        for p in b.values():p[2]-=floor
        height=float(points[:,2].max())
        if not .35<=height<=6.:raise ValueError(f'模型高度 {height:.4g} m 超出范围，请用 --scale 设置每单位米数')
        if abs(b['head'][2]-height)>.4*height or any(abs(b['foot_'+s][2])>.26*height for s in SIDES):
            raise ValueError('网格与绑定骨架位置不匹配，请检查逆绑定矩阵或骨骼映射')
        b.setdefault('Root',np.zeros(3))
        mid=.5*(b['upperarm_l']+b['upperarm_r'])
        b.setdefault('neck_01',.616*mid+.384*b['head'])
        for i,k in enumerate(SPINE[1:4],1):
            if k not in b:
                j=next(j for j in range(i+1,5) if SPINE[j] in b)
                p=b[SPINE[i-1]]
                b[k]=p+(b[SPINE[j]]-p)/(j-i+1)
        end={'Root':b['Root']+.065*height*Z,'head':b.get('head_end',b['head']+.08*height*Z)}
        end.update({k:b[j] for k,j in zip(SPINE,SPINE[1:])})
        sole={}
        for s,sign in zip(SIDES,(1,-1)):
            q='_'+s
            foot=b['foot'+q];hand=b['hand'+q]
            b.setdefault('ball'+q,foot+.073*height*X-.74*foot[2]*Z)
            b.setdefault('clavicle'+q,mid+.146*(b['upperarm'+q]-mid))
            for group in (ARM,LEG):end.update({k+q:b[j+q] for k,j in zip(group,group[1:])})
            end['ball'+q]=b.get('toe_end'+q,b['ball'+q]+.035*height*X)
            end['hand'+q]=b.get('middle_01'+q,b.get('hand_end'+q,hand+.32*(hand-b['lowerarm'+q])))
            for digit in DIGITS:
                for i in range(1,4):
                    key=f'{digit}_0{i}'+q
                    if key not in self.parents:break
                    end[key]=b.get(f'{digit}_0{i+1}'+q,b[key]+.54*(b[key]-b[self.parents[key]]))
            for part in TWIST:end[part+q+'_twist']=end[part+q]
            if 'eye'+q in b:end['eye'+q]=b['eye'+q]+.016*height*X
            band=points[(points[:,1]*sign>0)&(points[:,2]<foot[2]+.017)&(length(points-foot)<height*.174)]
            if len(band)>=4:
                # Bound the temporary support matrix for very dense scans.
                if len(band)>8192:
                    use=np.r_[np.linspace(0,len(band)-1,8191,dtype=int),np.argmin(band[:,2])]
                    band=band[use]
                sole[s]=contact_patch(band-foot)
            else:sole[s]=np.array([[x,y,-foot[2]] for x in height*np.linspace(-.031,.111,8) for y in (-.024*height,.024*height)])
        for i in range(1,4):
            key='tail_'+str(i)
            if key in self.parents:end[key]=b.get('tail_'+str(i+1),b[key]+.7*(b[key]-b[self.parents[key]]))
        for key in self.names:
            if length(end[key]-b[key])<1.e-5:
                if key[:-2] in ('upperarm','lowerarm','thigh','calf'):raise ValueError('肢体长度为零 '+key)
                end[key]=b[key]+.024*height*Z
        heads={k:b[k] for k in self.names};tails={k:end[k] for k in self.names}
        return Rig(self.names,self.parents,heads,tails,sole,height)
