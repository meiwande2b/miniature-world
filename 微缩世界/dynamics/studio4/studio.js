'use strict';
// Studio adapter. One immutable clip per actor. Exactly the same pose sampling
// path feeds editing, WebGL preview, transform feedback and native DXR packets.
const Studio4=((R,P,A)=>{
 const {sub,vec,len,scale,dist,rotate,mix,center,compile,clamp,D,unit,blend,inv,mul}=R;
 const {FPS}=Studio3;
 const demos={
  act:['双人过招','team','中文编排 · 全身步法',312],
  duet:['错步','team','双人排练 · 进退与换重心',186],
  salute:['抬手致意','user','锁骨跟随 · 额侧定位',84],
  console:['双手握持','cargo','掌机 · 拇指操作 · 单手松开',96],
  button:['第二位玩家','ball','指尖接触 · 下压 · 回弹',84],
  meet:['默契','team','邀请 · 视线 · 双掌相合',93],
  rail:['轨道失重','step','滑行 · 支撑中断 · 落地缓冲',108],
  flow:['转身出发','walk','30 关节 · 足底接触 · 转向',71],
  landmark:['轨迹重定向','layers','60 帧轨迹 · 按绑定骨长修复',72]
 };
 Object.assign(Studio3.presets,demos);
 Studio3.presets={...demos,...Studio3.presets};
 const owns=k=>Object.hasOwn(demos,k);
 const num=(v,a,b,label)=>{if(!Number.isFinite(v)||v<a||v>b)throw Error(label+'超出范围')};
 const v3=v=>{if(!R.isVec(v))throw Error('三维目标坐标无效')};
 const testList=(l,n)=>{if(!Array.isArray(l)||l.length<1||l.length>n)throw Error('目标关键帧数量无效')};
 function validate(doc){
  if(doc.closeup!=null&&typeof doc.closeup!=='boolean')throw Error('模型精度字段无效');
  if(LIB.closeup?.length)doc.closeup=true;
  if(doc.parkedPad!=null&&typeof doc.parkedPad!=='boolean')throw Error('掌机陈设开关无效');
  if(doc.clockOffset!=null)num(doc.clockOffset,-86400,86400,'工坊时钟');
  if(doc.bayLight!=null)num(doc.bayLight,0,2,'工坊灯光');
  if(doc.studioSet!=null&&!['plain','workshop','pavilion','track'].includes(doc.studioSet))throw Error('未知摄影棚');
  for(let u of doc.units){
   if(u.kind!=='human'||u.performance==null)continue;
   const a=u.performance;
   if(a.fabric!=null)Fabric4.material(a.fabric);
   for(const [k,v]of Object.entries(motion(a.mode)))a[k]??=v;
   if(a.mode==='stride'){
    num(a.cadence??180,155,205,'步频');num(a.stepLength??1.55,1.25,1.84,'步长');num(a.runPhase??0,0,20,'初始步相');
    if(a.runSlow!=null&&typeof a.runSlow!=='boolean')throw Error('跑步慢放参数无效')
   }
   if(a.mode==='rail'){a.drop??=.69;a.breakAt??=1.64;a.speed??=1.72;
    a.exit??='legacy';if(!['legacy','ride','brake'].includes(a.exit))throw Error('接续方式无效')
   }
   if(a.mode==='console'){a.release??=true;a.greet??=false}
   if(a.mode==='flow'){
    a.footLock??=true;
    a.gait??=(a.source??BODY4).gait||'auto';
    if(!['auto','walk'].includes(a.gait))throw Error('支撑方式无效');
    if(a.recipe)Path4.normalize(a.recipe);
    Flow4.validate(a.source??BODY4)
   }
   for(const tr of [...Object.values(a.targets||{}),a.gaze])if(Array.isArray(tr?.keys)){
    for(const k of tr.keys)if(k&&typeof k==='object'){k.weight??=1;k.curl??=.18;k.spread??=.034}
   }
   if(!Object.hasOwn(P.labels,a.mode)||a.side!=null&&!R.sides.includes(a.side))throw Error('未知表演类型或左右侧');
   for(let [k,x,y]of [['start',0,1799],['rate',.1,4],['shoulder',0,1.5],['body',0,1.5],['drop',.19,1.21],['breakAt',.49,10],['speed',.05,6]])if(a[k]!=null)num(a[k],x,y,k);
   if(a.gesture){
    a.gesture.kind??='salute';
    if(!['salute','wave'].includes(a.gesture.kind)||!['source','keys','flow'].includes(a.mode)||!R.sides.includes(a.gesture.side))throw Error('叠加手势需要动作轨道和有效侧别');
    num(a.gesture.at,0,1799,'叠加起点');num(a.gesture.rate??1,.35,2.5,'叠加速度')
   }
   if(a.stabilize)a.elbowLimit??=28;
   num(a.elbowLimit??28,12,38,'肘部角度限制');
   for(let k of ['lead','hair','release','cloth','stabilize','autoHands','footLock','greet','continuity','response'])if(a[k]!=null&&typeof a[k]!=='boolean')throw Error('表演开关无效');
   if(a.stiffness!=null)num(a.stiffness,.05,20,'支撑强度');
   for(let k of ['offset','position'])if(a[k]!=null)v3(a[k]);
   if(a.mode==='landmark')A.landmarkSource(a.source||SALUTE4);
   if(a.mode==='duet'){
    a.energy??=1;num(a.energy,.3,1.2,'动作幅度');
    if(a.routine)Score4.plan(a.routine);
    if(a.sequence)Duet4.validate(a.sequence);
    if(a.timing)Duet4.rhythm(a.timing)
   }
   if(['meet','duet'].includes(a.mode)&&(typeof a.partner!=='string'||a.partner===u.id))throw Error('双人动作需要另一个角色');
   if(Studio3.clipsTogether(u)&&P.roles.includes(a.mode))throw Error('搬运时可叠加视线和手部目标。切换完整表演前请先替换搬运片段');
   for(let [name,tr]of Object.entries({...a.targets,...(a.gaze?{gaze:a.gaze}:{})})){
    if(!['l','r','gaze'].includes(name)||!tr||!['actor','world','head','motion','chest','load'].includes(tr.space??'actor'))throw Error('手部或视线目标空间无效');
    if(tr.space==='motion'&&(name==='gaze'||P.roles.includes(a.mode)))throw Error('相对原动作的目标仅用于动捕的左右手');
    if(tr.space==='load'&&!Studio3.clipsTogether(u))throw Error('道具空间需要搬运动作');
    if(tr.which&&!['palm','wrist',...R.tips].includes(tr.which))throw Error('接触点无效');
    if(tr.contact&&!['reach','grip','tap','meet'].includes(tr.contact))throw Error('接触类型无效');
    if(tr.free!=null&&typeof tr.free!=='boolean')throw Error('目标类型无效');
    if(tr.basis&&!Casting4.valid(tr.basis))throw Error('动作底模缺少有效的身体尺寸');
    if(tr.followBody!=null&&typeof tr.followBody!=='boolean')throw Error('换角方式无效');
    if(tr.soft!=null)num(tr.soft,0,.4,'关节缓冲');
    if(tr.surface||tr.hold){
     if(name==='gaze'||a.mode==='stride'||a.continuity===false)throw Error('受力约束需要连续手部目标');
     R.compliance().check(tr)
     if(tr.surface?.plate&&!['actor','world'].includes(tr.space??'actor'))throw Error('固定接触面需要场地或角色坐标')
    }
    if(tr.forward||tr.inward){
     v3(tr.forward);v3(tr.inward);
     if(len(R.cross(tr.forward,tr.inward))<1e-6)throw Error('手掌朝向与手指方向不可共线')
    }
    if(tr.fingers)for(const [digit,value]of Object.entries(tr.fingers)){
     if(!R.tips.includes(digit))throw Error('手指通道名无效');
     if(Array.isArray(value)&&value.length===3)value.forEach(v=>num(v,-.42,1.67,'指关节'));
     else num(value,-.15,1.1,'手指')
    }
    testList(tr.keys,512);
    let prev=-1;
    for(let k of tr.keys){
     num(k.frame,0,1799,'目标帧号');
     if(k.frame<=prev)throw Error('目标时间必须严格递增');
     prev=k.frame;
     v3(k.position);
     if(k.force){if(!tr.hold)throw Error('载荷需要抓握目标');v3(k.force)}
     if(k.pole)v3(k.pole);
     if(Boolean(k.pole)!==Boolean(tr.keys[0].pole))throw Error('同一目标的肘向须保持完整');
     num(k.weight??1,0,1,'目标权重');num(k.curl??0,-.15,1.1,'握拳');num(k.spread??0,-.07,.45,'张指')
    }
   }
  }
  return doc
 }
 function motion(mode,extra={}){
  return {mode,side:'r',start:0,rate:1,shoulder:1,body:1,hair:true,cloth:true,...extra}
 }
 function preset(key){
  if(key==='act')return Score4.apply(structuredClone(CAST4),{origin:-1.42},{frame:74});
  const doc=Studio3.preset('blank'),[name,,,n]=demos[key];
  Object.assign(doc,{preset:key,name,frames:n,frame:36,studioSet:key==='landmark'?'plain':'workshop'});
  Object.assign(doc.effects,{water:false,dust:false,mist:0,ao:1.24,dof:key==='landmark'?.41:.93,shutter:.27});
  Object.assign(doc.sound,{level:.96,ambience:.245,foley:1.005,reverb:.172});
  Object.assign(doc.look,{grain:0,bloom:.168,fog:.012,contrast:1.136,saturation:1.048,vignette:.31,softness:1.53,azimuth:-58,elevation:36,key:1.03,fill:.614,rim:.843,exposure:-.28});
  function member(id,model,name,position,yaw,extra={}){
   const actor=Studio3.actor(model,'portrait',position,name);
   Object.assign(actor,{id,yaw,performance:motion(key,extra)});
   actor.shots[0].frames=n;
   doc.units.push(actor);return actor
  }
  const camera=(x,y,z,angle,pitch,distance,mm)=>{
   Object.assign(doc.camera,{yaw:angle*D,pitch:pitch*D,dist:distance,pan:[x,y,z],mm,scale:key==='rail'?3.83:2.35,fstop:2.84})
  };
  let a;
  if(key==='duet'){
   member('actor1','crew','阿远',[-.715,0,0],0,{lead:true,partner:'actor2',side:'r',autoHands:false,energy:1});
   member('actor2','atelier','嘉宁',[.715,0,0],180,{lead:false,partner:'actor1',side:'l',autoHands:false,energy:1});
   camera(0,0,.903,-83,4.7,4.83,46);doc.frame=63;
   Object.assign(doc.effects,{shutter:.17,dof:.61})
  }else if(key==='flow'){
   member('actor1','crew','阿远',[-.643,-.263,0],0,{footLock:true});
   camera(.05,.01,.907,-40,6.8,4.92,45);doc.frame=49
  }else if(key==='meet'){
   member('actor1','crew','阿远',[-.58,0,0],-8,{lead:true,partner:'actor2',side:'r',autoHands:true});
   member('actor2','atelier','嘉宁',[.58,0,0],188,{lead:false,partner:'actor1',side:'l',autoHands:true});
   camera(0,-.068,1.381,-81,4.1,3.042,53);doc.frame=42
  }else{
   const model=({salute:'crew',console:'atelier',button:'track',landmark:'crew',rail:'track'})[key];
   a=member('actor1',model,model==='crew'?'阿远':model==='atelier'?'嘉宁':'安禾',[0,0,0],0);
   if(key==='salute')camera(.045,-.106,1.477,-22,4.12,2.32,58);
   if(key==='landmark'){camera(.02,-.166,1.384,-17,4.42,2.59,55);doc.frame=27}
   if(key==='button'){camera(.217,-.113,1.223,-81,12,2.347,50);doc.frame=43}
   if(key==='console'){camera(.117,-.028,1.319,-41,8.64,2.325,54);doc.frame=25;a.performance.release=true}
   if(key==='rail'){
    camera(0,0,.963,-65,8,5.44,45);doc.camera.anchor='actor1';doc.frame=54;
    Object.assign(a.performance,{drop:.69,breakAt:1.64,speed:1.72,exit:'brake'})
   }
  }
  return doc
 }
 function read(rows,r,f){
  const get=rows.read(f),p=Object.create(null);
  for(const k of r.names)p[k]=get(k);
  return p
 }
 function encode(r,v,q,base,root){
  for(let i=0;i<r.names.length;i++){
   const k=r.names[i],a=v[k];
   Motion3.enc(q,base+8*i,a.R,r.head[k],root,a.p)
  }
 }
 function sampleRows(clip,r,rows,f){
  const i=Math.floor(f),v=read(rows,r,i);
  if(f-i<.0000001||i>=clip.length-1)return v;
  const pose=R.fractional(r,v,read(rows,r,i+1),f-i);
  // Re-evaluate stance and foot roll between editor frames. FK interpolation
  // alone moves the pivot during fast push-off. Retain authored arm edits.
  const ctx=clip.strideContext;
  if(ctx){
   const d={t:P.frameAt(ctx.u,f,ctx.fps),shapes:{},feet:{}};
   Stride4.pose(ctx,d);
   for(const k of r.names)if(/^(thigh|calf|foot|ball)_/.test(k))pose[k]=d.p[k];
   const off=R.sub(d.p.pelvis.p,pose.pelvis.p);
   for(const k of R.compile(r).tree.pelvis)if(!/^(thigh|calf|foot|ball)_/.test(k))pose[k].p=R.vec(pose[k].p,off);
   pose.pelvis.R=d.p.pelvis.R
  }
  return pose
 }
 function subframes(clip,r,rows){
  const base=Dynamics.Clip.prototype.state,dim=clip.solved.shapes.length/clip.length;
  let prev=-1,last;
  clip.state=function(frame,raw=false){
   if(this!==clip||raw||Number.isInteger(frame))return base.call(this,frame,raw);
   if(frame===prev)return last;
   const state=base.call(this,frame);
   const {a,b,u,set,root}=state;
   if(!u)return state;
   const p=sampleRows(clip,r,rows,a+u);
   const q=new Float32Array(r.names.length*8),shapes=new Float32Array(dim);
   encode(r,p,q,0,root);
   for(let i=0;i<dim;i++)shapes[i]=R.lerp(set.shapes[dim*a+i],set.shapes[dim*b+i],u);
   prev=frame;
   return last={...state,set:{...set,span:1,q,shapes},a:0,b:0,u:0}
  }
 }

 function timeline(c,a,events){
  const add=(t,type,strength=.64,k='hand_r',extra={})=>{
   const second=t/(c.spec.rate||1)+(c.spec.start||0)/FPS;
   if(second<0||second>(a.clip.length-1)/FPS)return;
   const frame=Math.round(second*FPS);
   const position=new PoseRows(a.clip,c.r).read(frame)(k).p;
   events.push({type,frame,second,strength,position,...extra})
  };
  if(c.spec.gesture){
   const g=c.spec.gesture;
   for(const at of (g.kind==='wave'?[.262,1.621]:[.306,1.81])){
    const offset=g.at/FPS+at/(g.rate??1);
    add((offset-(c.spec.start||0)/FPS)*(c.spec.rate||1),'sleeve',.51,'hand_'+g.side)
   }
  }
  switch(c.spec.mode){
   case 'source':case 'keys':break;
   case 'landmark':
   case 'salute':add(.306,'sleeve');add(1.81,'sleeve',.38);break;
   case 'button':add(.53,'sleeve',.37);add(1.314,'switch',1);add(1.702,'keyup',.69);add(1.925,'sleeve',.26);break;
   case 'console':add(.467,'switch',.47);add(.817,'switch',.53);add(1.189,'sleeve',.44);
     if(c.spec.release!==false){add(2.337,'sleeve',.33);add(2.76,'grasp',.3)}break;
   case 'meet':{
    const h='hand_'+(c.spec.side||'r');
    add(c.spec.lead?.37:.854,'sleeve',.47,h);
    if(c.spec.lead!==false&&a.motion4.touchAt!=null)add(a.motion4.touchAt,'highfive',.93,h);
    add(1.937,'sleeve',.32,h);break
   }
   case 'stride':
   case 'duet':
   case 'flow':{
    const aux=a.motion4;
    const rows=new PoseRows(a.clip,c.r),at=(f,k)=>rows.read(R.clamp(f,0,a.clip.length-1))(k).p;
    for(const side of R.sides)for(let f=1;f<aux.frames.length;f++){
     const here=aux.frames[f].feet[side],was=aux.frames[f-1].feet[side];
     if(!here?.groundOnly&&here&&was?.groundOnly){
      const k='foot_'+side,v=at(f-2,k),w=at(f,k);
      const speed=R.dist(v,w)*FPS/2;
      const impulse=Math.max(0,v[2]-w[2])*FPS/2+Math.max(0,at(f-2,'pelvis')[2]-at(f,'pelvis')[2])*FPS/3;
      add(P.frameAt(c.u,f,FPS),'footstep',R.clamp(.122+speed*.19+impulse*.33,.115,1.17),k,
       {side,stance4:true,phrase4:!!c.spec.routine,speed,boot:a.model==='crew'||a.model==='winter'})
     }
    }
    if(c.spec.routine)for(const e of Choreo4.events(c))add(e.t,e.type,e.power,e.k,
      {gesture4:e.phase,air4:!!e.air,...(c.spec.routine.grounded?{grounded4:true}:null)});
    if(c.spec.mode==='duet'){
     const h='hand_'+c.spec.side;
     // Peak wrist speed drives the timing and spectral weight of a swish.
     // Resolve peaks after posing, so retiming and manual edits follow.
     const candidates=[];
     for(let hand of ['hand_l','hand_r']){
      const peak=aux.frames.map((_,f)=>R.dist(at(f+1,hand),at(f-1,hand))*FPS*.5);
      for(let f=1;f<peak.length-1;f++){
       const v=peak[f];
       if(v>1.11&&v>peak[f-1]&&v>=peak[f+1])candidates.push({f,v,hand})
      }
     }
     const selected=[];
     for(const x of candidates.sort((a,b)=>b.v-a.v)){
      if(selected.some(b=>Math.abs(b.f-x.f)<7))continue;
      selected.push(x);
      add(P.frameAt(c.u,x.f,FPS),'sleeve',R.clamp(x.v*.164,.22,1.19),x.hand,{velocity4:x.v,phrase4:!!c.spec.routine})
     }
     if(c.spec.lead&&aux.touchAt!=null)add(aux.touchAt,'highfive',1,h)
    }else add(.28,'sleeve',.32);break
   }
   case 'rail':{
    const q=P.railState(c,0);
    add(.065,'glide',.8,'foot_r');add(.785,'glide',.54,'foot_l');add(q.at-.15,'sleeve',.42);
    add(q.at,'jointBreak',1,'foot_r');add(q.at+.069,'sleeve',.92);
    add(q.at+q.flight,'landing',1,'foot_r');add(q.at+q.flight+.121,'glide',c.spec.exit==='brake'?.47:.82,'foot_l');break
   }
  }
 }
 function allocate(a,c,n){
  const r=c.r,dim=a.body.info.morphs.length,src=a.clip;
  const native=!P.roles.includes(c.spec.mode);
  const s={...src.solved,span:1,area:null,root:new Float32Array(3*n),q:new Float32Array(8*n*r.names.length),track:new Float32Array(9*n),
     shapes:native?new Float32Array(src.solved.shapes):new Float32Array(dim*n)};
  const clip=a.clip=Motion3.clone(src);clip.solved=s;
  if(!native){
   clip.events=[];clip.info.events=clip.events;clip.load=null;
   clip.info.support={l:[],r:[]};clip.info.load=null
  }
  a.motion4={context:c,inputs:new PoseRows(src,r),native,dim,tools:[],frames:[],touched:false,hairMax:0,hairHits:0};
  c.actor=a;
  if(src.load){
   c.load=f=>src.state(f).load;
   c.hands=Object.fromEntries(R.sides.map(s=>{
    const marks=src.events.filter(e=>['grasp','release'].includes(e.type)&&(!e.side||e.side===s));
    return [s,marks]
   }))
  }
 }
 function append(c,d,f){
  const {r,actor:a}=c,clip=a.clip,aux=a.motion4,{p}=d,s=clip.solved;
  const root=p.Root.p;
  s.root.set(root,f*3);
  encode(r,p,s.q,8*f*r.names.length,root);
  Motion3.addBounds(s,f,p,r,center(r,p));
  for(let [key,v]of Object.entries(d.shapes)){
   const ix=a.body.info.morphs.indexOf(key);
   if(ix>=0)s.shapes[aux.dim*f+ix]=clamp(v)*255
  }
  if(!aux.native)for(let side of R.sides){
   if(!d.feet[side]||d.feet[side].groundOnly)continue;
   const timeline=clip.info.support[side],q=timeline.at(-1);
   if(!q||q[1]!==f)timeline.push([f,f+1]);else q[1]++
  }
  if(aux.native&&c.load)for(const s of R.sides){
   const marks=c.hands[s],prior=marks.findLast(k=>(k.frame??k.second*FPS)<=f);
   if(prior?.type!=='grasp'||d.arms[s])continue;
   const key='hand_'+s;
   const before=aux.inputs.read(f)(key).p;
   d.targets.push({type:'grip',part:key,desired:before,actual:p[key].p})
  }
  if(d.capture){
   aux.heightFit=Math.max(aux.heightFit||0,(d.heightFit||0)+(d.crouchAdjustment||0));
   aux.swingFit=Math.max(aux.swingFit||0,d.swingFit||0)
  }
  if(d.stabilized)aux.adjusted=(aux.adjusted||0)+d.stabilized;
  aux.hairMax=Math.max(aux.hairMax,d.hairLag||0);aux.hairHits+=d.hairHits||0;
  aux.tools.push(d.props);
  const arms={};
  for(let [s,b]of Object.entries(d.arms))arms[s]={goal:b.goal,pole:b.pole,angle:b.angle,miss:b.miss,pressure:b.pressure,
    tension:b.tension,adjusted:b.adjusted,unreachable:b.unreachable};
  aux.frames.push({observation:d.observation,screenFace:d.kind==='duet',feet:d.feet,targets:d.targets.map(t=>({type:t.type||'reach',part:t.part,desired:t.desired,actual:t.actual})),checks:d.checks,arms,meet:d.meet,contacts:d.contacts,response:d.response})
 }
 function drivers(doc,list){
  if(!list.some(a=>!a.partner&&a.person.performance&&(a.person.contact||P.roles.includes(a.person.performance.mode))))return list;
  // Body-only performances have no input from rigid simulation. Evaluate
  // those first. A native contact driver can be prepared in isolation too.
  const actors=list.filter(a=>!a.partner&&a.person.performance&&(P.roles.includes(a.person.performance.mode)||a.person.contact));
  const draft=actors.map(a=>({...a,clip:Motion3.clone(a.base)}));
  if(!draft.length)return list;
  solve(doc,draft,null);
  for(const a of draft){
   const original=actors.find(o=>o.person===a.person);
   if(!a.motion4.native)original.preSolved=a
  }
  return list.map(a=>{
   const q=draft.find(x=>x.person===a.person&&!a.partner);
   return q?{...a,base:q.clip}:a
  })
 }
 function solve(doc,list,scene){
  const contexts=[];
  for(const a of list){
   if(a.body.wardrobe)a.body.wardrobe.enabled=a.person.performance?.cloth!==false;
   if(a.partner||!a.person.performance||a.preSolved)continue;
   const c=P.context(a.body.rig,a.person,FPS);
   allocate(a,c,doc.frames);
   contexts.push(c)
  }
  if(!contexts.length)return;
  P.stagePair(contexts,doc.camera);
  for(let f=0;f<doc.frames;f++){
   const ds=P.run(contexts,f,c=>{
    const aux=c.actor.motion4;
    return aux.native?read(aux.inputs,c.r,f):null
   });
   for(const d of ds)append(d.context,d,f)
  }
  for(const c of contexts){
   const a=c.actor,{clip,body,person, motion4:aux}=a;
   aux.inputs=null;
   if(aux.native&&c.spec.gesture){
    timeline(c,a,clip.events);clip.events.sort((a,b)=>a.second-b.second);clip.info.events=clip.events
   }
   if(!aux.native){
    Motion3.expressions(clip,body,person);
    if(person.arms.length)new ArmTrack(clip,c.r,body.info.morphs).apply(person.arms)
   }
   const rows=new PoseRows(clip,c.r);
   if(c.spec.mode==='stride')Object.defineProperty(clip,'strideContext',{value:c});
   rows.continuous(clip.solved.q);subframes(clip,c.r,rows);
  }
  // Both participants must have their final arm edits before checking contact
  // or triggering Foley. Use their actual palm centres, including pad thickness.
  for(const c of contexts)if(['meet','duet'].includes(c.spec.mode)){
   const a=c.actor,aux=a.motion4,rows=new PoseRows(a.clip,c.r);
   for(let [f,m]of aux.frames.entries())if(m.meet){
    const {s,normal,offset}=m.meet,p=read(rows,c.r,f);
    m.meet.actual=vec(P.contact(c.r,p,s,'palm'),normal,offset);
    const side=rotate(p['hand_'+s].R,compile(c.r).hands[s].radial);
    const elbow=unit(sub(p['hand_'+s].p,p['lowerarm_'+s].p));
    for(const check of m.checks)if(check[0]==='wrist')check[2]=Math.asin(clamp(Math.abs(R.dot(elbow,side))))/D
   }
  }
  const partners=new Map(contexts.map(c=>[c.u.id,c.actor.motion4]));
  for(const c of contexts){
   const a=c.actor,aux=a.motion4,peer=partners.get(c.spec.partner);
   if(['meet','duet'].includes(c.spec.mode)&&peer)for(let [f,m]of aux.frames.entries()){
    const other=peer.frames[f]?.meet;
    if(!other||!m.meet)continue;
    for(let point of m.targets)if(point.type==='meet'){
     point.actual=m.meet.actual;point.desired=other.actual;
     if(dist(point.actual,point.desired)<A.defaults.meet){
      aux.touched=true;
      aux.touchAt??=P.frameAt(c.u,f,FPS)
     }
    }
   }
   if(!aux.native)timeline(c,a,a.clip.events);
   const record=report(a,true,scene);
   aux.report=record;
   a.metrics={...a.metrics,performance:{mode:c.spec.mode,issues:record.issues.length,metrics:record.metrics}}
  }
 }
 function report(a,verbose,scene){
  const {body,person,clip,motion4:aux}=a,r=body.rig,rows=new PoseRows(clip,r);
  const audit=new A.Audit(r,{actor:person.id+(a.partner?'-pair':''),name:person.name,fps:clip.fps});
  for(let f=0;f<clip.length;f++){
   const p=read(rows,r,f),meta=aux?.frames[f]||{};
   if(aux){
    for(const pin of meta.targets){
     const parts=pin.part.split('_'),s=parts.at(-1);
     if(parts[0]==='hand'&&pin.type!=='meet')pin.actual=p['hand_'+s].p;
     else if([...R.tips,'palm'].includes(parts[0]))pin.actual=P.contact(r,p,s,parts[0])
    }
   }
   if(!aux||aux.native){
    meta.feet={};
    for(const side of R.sides){
     if(clip.info.support?.[side]?.some(([a,b])=>a<=f&&f<b)){
      meta.feet[side]={mode:'roll',z:xyz=>scene&&typeof Environment3!=='undefined'?
         Environment3.surface(scene,xyz[0],xyz[1],f/FPS):person.position[2]}
     }
    }
   }
   audit.inspect(f,p,meta)
  }
  return {...audit.report(verbose),model:a.model,mode:aux?.context.spec.mode||'source',height:r.height,captureFit:aux?.context.track?.capture?{heightM:aux.heightFit,unweightedAnkleM:aux.swingFit}:null,elbowCorrections:aux?.adjusted||0,
    hair:aux&&r.head.tail_1?{maxDisplacement:aux.hairMax,corrections:aux.hairHits}:null}
 }
 function inspect(stage,verbose=false){
  const actors=stage.actors.map(a=>{
   const item=a.motion4?.report||report(a,verbose,stage.data.scene);
   if(verbose)return item;
   const {samples,...result}=item;return result
  });
  return {format:'MiniatureMotionAudit',version:4,title:stage.doc.name,units:'m',timeBase:'source',first:0,fps:FPS,frames:stage.doc.frames,actors,
    issues:actors.reduce((s,a)=>s+a.issues.length,0)}
 }
 function sample(a,f){
  const r=a.body.rig,rows=new PoseRows(a.clip,r),t=clamp(f,0,a.clip.length-1);
  return sampleRows(a.clip,r,rows,t)
 }
 function surface(stage,f){
  stage.seek(f);
  return stage.actors.map(a=>({id:a.person.id,name:a.person.name,data:a.body.wardrobe?.measure(DirectBody3.vertices(a.body,stage.world))||null}))
 }
 function api(app){
  return Object.assign(app,{sample:(id,f)=>sample(app.stage.nodes.get(id),f),
   garment:f=>MeshCheck4.garment(app.stage,f??app.state.source),
   garments:opts=>MeshCheck4.garments(app.stage,{restore:app.state.source,...opts}),
   profile:id=>Chart4.profile(app.stage.nodes.get(id)),
   measurements:(id,s='r')=>Casting4.measure(app.stage.nodes.get(id).body.rig,s),
   capturePerformance:id=>{
    const actor=app.stage.nodes.get(id);
    if(!actor||actor.partner)throw Error('请先选择独立的可见人物');
    return Casting4.capture(actor.person,actor.body.rig,app.doc.frames)
   },
   applyPerformance:async(ids,packet)=>{
    const doc=structuredClone(app.doc),selection=new Set(Array.isArray(ids)?ids:[ids]);
    if(!selection.size)throw Error('未选择人物');
    for(const id of selection){
     const u=Studio3.subject(doc,id);
     if(!u||u.kind!=='human'||Studio3.locked(doc,u)||Studio3.clipsTogether(u))throw Error('请选用未锁定的独立人物');
     u.performance=Casting4.apply(packet,u)
    }
    return app.open(validate(doc))
   },
   recast:async(id,model)=>{
    const doc=structuredClone(app.doc),u=Studio3.subject(doc,id),old=app.stage.nodes.get(id);
    const asset=LIB.actors.find(v=>v.id===model);
    if(!u||u.kind!=='human'||!old)throw Error('找不到原角色');
    if(Studio3.locked(doc,u))throw Error('当前角色已锁定');
    if(!asset||!u.shots.every(k=>k.action==='team'?asset.team:asset.clips[k.action]))throw Error('新角色缺少当前动作');
    Casting4.remember(u,old.body.rig);
    u.model=model;
    return app.open(validate(doc))
   },
   audit:verbose=>inspect(app.stage,verbose),scan:opts=>MeshCheck4.scan(app.stage,{restore:app.state.source,...opts}),surface:f=>surface(app.stage,f??app.state.source),
   probe:(id,source=SALUTE4)=>A.probe(app.stage.nodes.get(id).body.rig,source,{actor:id}),
   score:Score4,coverage:Coverage4, 
   choreograph:(request,doc=Studio3.preset('act'),options)=>app.open(Score4.apply(structuredClone(doc),request,options)),
   motion,templates:Object.keys(demos),renderPose:(id)=>app.stage.nodes.get(id)?.body?.duals?.slice(),
   setMotion:async(id,spec)=>{
    const doc=structuredClone(app.doc),actor=Studio3.subject(doc,id);
    if(!actor||actor.kind!=='human')throw Error('找不到角色');
    actor.performance=structuredClone(spec);
    return app.open(validate(doc))
   }})
 }
 return {owns,preset,validate,motion,drivers,solve,sample,report,inspect,surface,api,
   attach:stage=>{for(const a of stage.actors)Wardrobe4.prepare(a);Props4.attach(stage)},
   seek:(stage,f)=>{for(const a of stage.actors)Wardrobe4.seek(a,f);Props4.seek(stage,f)}}
})(Rig4,Perform4,Inspect4);

