'use strict';
// A project contains only editable, JSON-safe values. GPU resources and replay
// caches belong to a Stage. One source frame is 1/30 second.
const Studio3=(()=>{
 const FPS=30, rad=Math.PI/180, copy=v=>structuredClone(v);
 const {add,sub,scale,mix,turn,unit,clamp}=Dynamics;
 const length=p=>Math.hypot(...p);
 const ease=x=>{x=clamp(x,0,1);return x*x*(3-2*x)};
 const rgb=n=>'#'+Number(n).toString(16).padStart(6,'0');
 const id=prefix=>prefix+'_'+crypto.getRandomValues(new Uint32Array(1))[0].toString(36);
 const yaw=t=>[Math.cos(t*rad/2),0,0,Math.sin(t*rad/2)];
 const objects={
  human:['角色','user',0x46b99c,[.46,.36,1.8]], box:['金属方块','cube',0x7896ab,[.52,.46,.48]],
  crate:['周转箱','cargo',0xe7a349,[.58,.41,.41]], ball:['浮球','ball',0xe3ac54,[.4,.4,.4]],
  barrier:['工程围栏','gate',0xe99236,[1.64,.28,.83]], lamp:['场地照明','light',0xffcb83,[.32,.32,2.42]],
  post:['系缆桩','post',0xed913b,[.33,.33,.38]], rack:['堆垛货架','rack',0x287a83,[2.12,.9,2.48]],
  wall:['可碎墙板','wall',0xa96049,[.12,2.25,1.57]], keg:['油桶','barrel',0x267880,[.55,.55,.85]],
  flag:['风中旗帜','flag',0xda6937,[1.18,.024,2.37]], light:['点光源','light',0xffbd66,[.12,.12,.12]],
  vfx:['粒子发射器','spark',0xfec874,[.18,.18,.18]],platform:['台阶','step',0x8ea0a2,[1.62,1.76,.19]]
 };
 const presets={
  pier:['栈桥巡检','deck','行走 · 支撑失效 · 恢复',183],
  tower:['层间传力','tower','楼层承重 · 连锁坍塌',120],
  tank:['回流水池','water','入水 · 水面反馈 · 漂浮',162],
  sail:['风中横幅','flag','布料约束 · 风 · 软碰撞',150],
  soil:['软土试验场','soil','鞋印与坑缘 · 地形变形 · 二次接触',183],
  route:['步态与台阶','step','迈上平台 · 调整脚步',183],
  ice:['湿滑地面','drop','重心偏移 · 恢复平衡',183],
  duo:['协作搬运','team','双人动作 · 四个握点',223],
  relay:['踏水触球','ball','足部碰撞 · 水花 · 受力回弹',99],
  portrait:['表情工作室','face','眼神 · 表情关键帧',169],
  blank:['空白舞台','cube','自由摆放 · 动作拼接',180]
 };
 const params={
  soil:typeof Terrain3==='undefined'?{}:Terrain3.params,
  pier:{x:['桥板中心','m',-.8,7,.01,2.33],length:['板面长度','m',.6,2.9,.01,1.25],load:['载荷倍率','×',0,1.6,.05,1],strength:['承重强度','×',.4,2,.05,1],drop:['下方落差','m',.18,.48,.01,.3]},
  tower:{floors:['楼层','层',1,5,1,3],mass:['滚动体质量','kg',5,170,1,90],speed:['初速度','m/s',2,8,.1,4.9],strength:['支承强度','×',.4,2.5,.05,1],delay:['释放时间','s',0,1,.01,.35],side:['横向位置','m',-.6,.6,.01,-.06]},
  tank:{height:['离水高度','m',.52,2.4,.01,1.65],mass:['球体质量','kg',5,110,1,28],depth:['水深','m',.31,.82,.01,.55],returnFlow:['水的反馈','×',0,1,.05,1]},
  sail:{wind:['风速','m/s',0,8,.1,4.2],feedback:['布面对球反馈','×',0,1,.05,1],tension:['织物张力','×',.5,1.7,.05,1],mass:['布面质量','kg',.16,1.2,.01,.42]},
  ice:{grip:['打滑幅度','×',0,1.5,.05,1],at:['开始打滑','s',.45,3.8,.01,1.55]},
  route:{x:['台阶中心','m',1.4,5.4,.01,2.8],length:['平台长度','m',.82,3.8,.01,1.68],rise:['台阶高度','m',.03,.31,.005,.17]},
  relay:{ball:['试验球质量','kg',.2,4,.1,1.2],line:['球的横向偏移','m',-.8,.8,.01,0],response:['身体响应','×',0,2,.05,1],strength:['接缝强度','×',.15,3,.05,1]}
 };
 const lens=(yaw=-65,pitch=17,dist=6,pan=[0,0,.94],mm=45,anchor='world')=>({yaw:yaw*rad,pitch:pitch*rad,dist,pan,mm,anchor,fstop:4.8,scale:5.4,focus:0,keys:[],tracking:1,framing:'off'});
 const makeShot=(action,at=0)=>({id:id('shot'),action,at,from:0,speed:1,frames:LIB.actions.find(x=>x.id===action)?.count||90,blend:9,turn:0,plant:true});
 const actor=(model='crew',action='walk',position=[0,0,0],name='新角色')=>({
   id:id('a'),kind:'human',name,model,position,yaw:0,visible:true,shots:[makeShot(action)],reaction:'off',articulation:0,power:1,second:1.6,iris:'brown',glow:0,
   face:'source',expression:.87,faces:[],arms:[],hat:'none',accent:0xf5b53c,garment:0xffffff,hidden:false
 });
 function unitFor(kind,pos=[0,0,0],name=null){
  if(kind==='human')return actor('crew','walk',pos,name||'新角色');
  const [label,,color,s]=objects[kind];
  const position=add(pos,[0,0,s[2]*.5]);
  if(kind==='vfx')position[2]=pos[2]+.32;
  if(kind==='light')position[2]=pos[2]+2;
  return {id:id('o'),kind,name:name||label,position,size:[...s],yaw:0,color,visible:true,keys:[],
    mode:kind==='vfx'?'spark':kind==='wall'?'brick':'static',material:kind==='box'?3:4,
    mass:14,velocity:[0,0,0],release:0,bond:1,brightness:kind==='lamp'?1.28:2.3,
    range:5.2,wind:4.3,start:0,end:74,amount:148,spread:1.1,burst:2.7,lifetime:1.18}
 }
 const defaultLook=look=>typeof Cinema3!=='undefined'?Cinema3.defaults(look):{look,azimuth:-32,elevation:48,key:1,fill:1,rim:1,ground:'concrete',fog:.032,bloom:.2,grain:0,exposure:0};
 function preset(key=LIB.major===4?'salute':'pier'){
  if(LIB.major===4&&Studio4.owns(key))return Studio4.preset(key);
  const [title,,,frames]=presets[key], stage=Object.fromEntries(Object.entries(params[key]||{}).map(([k,v])=>[k,v[5]]));
  if(key==='pier')stage.water=false;
  const doc={format:'MiniatureStudio',version:LIB.major||3,name:title,fps:FPS,frames,preset:key,stage,units:[],camera:lens(),
    look:defaultLook(key==='ice'?'blue':key==='portrait'||key==='blank'?'studio':'sunset'),
    scenery:['blank','portrait'].includes(key)?'studio':'dock',environment:true,
    effects:{water:true,dust:true,mist:.22,ao:1,dof:.85,shutter:.36,trail:1,grain:0},
    sound:{level:.91,foley:.9,ambience:.26,fx:.87,reverb:.13,space:.8},
    tempo:null,frame:key==='pier'?34:key==='tower'?28:key==='duo'?104:key==='tank'?38:22};
  let primary;
  const addActor=(model,action,name)=>{
   primary=actor(model,action,[0,0,0],name);primary.id='actor1';doc.units.push(primary);return primary
  };
  const put=(kind,x,y,name,color)=>{
   const o=unitFor(kind,[x,y,key==='pier'?-.3:0],name);if(color!=null)o.color=color;doc.units.push(o);return o
  };
  switch(key){
   case 'pier':
    Object.assign(addActor('crew','walk','巡检员'),{hat:'safety',reaction:'auto'});
    doc.camera=lens(-61,18,6.25,[.43,0,.85],47,'actor1');
    doc.camera.scale=9;doc.camera.fstop=3.6;
    put('crate',1.08,1.36,'转运箱 A',0xe19735);put('keg',4.38,1.62,'蓝色油桶');
    put('lamp',3.7,1.37,'桥面照明');put('barrier',-.37,1.61,'入口围栏');
    break;
   case 'soil':Terrain3.preset(doc);break;
   case 'tower':
    doc.camera=lens(-112,18,10.47,[-.34,0,1.32],48);
    put('lamp',2.63,1.95,'场地灯');break;
   case 'tank':
    doc.camera=lens(-59,25,6.85,[0,0,.67],46);doc.camera.scale=4;break;
   case 'sail':
    doc.camera=lens(-60,15,6.13,[0,.2,1.08],49);break;
   case 'duo':
    addActor('crew','team','搬运组');doc.camera=lens(-69,16,5.75,[.06,0,.89],46,'actor1');
    put('rack',1.3,2.9,'工具架');put('lamp',-1.55,2.46,'货台灯');
    break;
   case 'relay':
    Object.assign(addActor('crew','brake','试跑员'),{hat:'safety'});doc.camera=lens(-107,19,8.6,[1.02,0,.82],47,'actor1');
    doc.camera.tracking=.93;break;
   case 'portrait':
    addActor('track','portrait','演员');
    doc.camera=lens(-17,5,1.55,[0,0,1.43],66,'actor1');doc.camera.scale=1.96;doc.camera.pan[2]=1.49;doc.camera.framing='portrait';break;
   case 'route':case 'ice':
    Object.assign(addActor(key==='ice'?'winter':'crew','walk','步态参考'),{reaction:key==='ice'?'ice':'step'});
    doc.camera=lens(-79,15,6.1,[.18,0,.88],48,'actor1');
    if(key==='ice')doc.look.ground='wet';
    break;
  }
  return doc
 }
 const titleAction=k=>LIB.actions.find(a=>a.id===k)?.title||k;
 const subject=(d,id)=>d.units.find(o=>o.id===id);
 const poseOf=c=>({yaw:c.yaw,pitch:c.pitch,dist:c.dist,pan:[...c.pan],mm:c.mm,focus:c.focus});
 const idTitle={scene:'场景',look:'光照',camera:'摄影机',fx:'效果',sound:'声音'};
 const isProp=o=>['box','ball','crate'].includes(o?.kind);
 const clipsTogether=o=>o.shots.length===1&&['carry','team','haul'].includes(o.shots[0].action);
 const locked=(d,o)=>d.preset==='relay'&&o?.id==='actor1';
 const selTitle=(d,id)=>subject(d,id)?.name||idTitle[id]||'项目';
 const bounds=(x,lo,hi,name='数值')=>{if(typeof x!=='number'||!Number.isFinite(x)||x<lo-1.e-7||x>hi+1.e-7)throw Error(name+'越界');return x};
 const vec=(v,min,max)=>{if(!Array.isArray(v)||v.length!==3)throw Error('需三维坐标');return v.map(x=>bounds(x,min,max))};
 const label=s=>{if(typeof s!=='string'||s.length>96)throw Error('名称无效');return s};
 function validate(d){
  if(!d||(d.version!==3&&d.version!==(LIB.major||3))||d.format!=='MiniatureStudio'||d.fps!==FPS||!Object.hasOwn(presets,d.preset))throw Error('请选择微缩世界 '+(LIB.major||3)+'.0 工程');
  if(!Number.isInteger(d.frames)||!Array.isArray(d.units)||d.units.length>128)throw Error('工程长度或对象数量无效');
  bounds(d.frames,15,1800,'工程帧数');label(d.name);
  const seen=new Set([...Object.keys(idTitle),'world']);
  const checkKeys=(obj,limits)=>{for(const [key,[lo,hi]] of Object.entries(limits))bounds(obj?.[key],lo,hi,key)};
  const bool=v=>{if(typeof v!=='boolean')throw Error('开关值无效')};
  bool(d.environment);bool(d.effects?.water);bool(d.effects?.dust);
  if(d.preset==='pier')bool(d.stage?.water);
  if(!['studio','sunset','blue','cloud'].includes(d.look?.look)||!['concrete','wet','dark','grid'].includes(d.look?.ground))throw Error('光照或地面类型无效');
  checkKeys(d.look,{exposure:[-3,3],key:[0,3],fill:[0,3],rim:[0,3],azimuth:[-360,360],elevation:[3,89],fog:[0,.18],bloom:[0,1],grain:[0,1],softness:[.05,2.5],contrast:[.5,1.6],saturation:[0,2],vignette:[0,1]});
  checkKeys(d.effects,{mist:[0,1],ao:[0,2],dof:[0,2],shutter:[0,2]});
  if(d.sound)d.sound.space??=0;
  checkKeys(d.sound,{space:[0,1],level:[0,1.5],foley:[0,1.5],ambience:[0,1.5],fx:[0,1.5],reverb:[0,.6]});
  bounds(d.frame??0,0,8*d.frames,'播放头');
  label(d.camera?.anchor);bounds(d.camera.tracking,0,1);
  d.camera.framing??='off';
  if(!['off','body','portrait'].includes(d.camera.framing))throw Error('跟拍方式无效');
  if(d.tempo&&Object.keys(d.tempo).some(k=>!['center','width','rate','fade','audio'].includes(k)))throw Error('慢放参数无效');
  if(d.tempo?.audio&&!['events','tape'].includes(d.tempo.audio))throw Error('声音变速方式无效');
  let people=0,particles=0,dynamic=0;
  for(const [k,v] of Object.entries(params[d.preset]||{}))bounds(d.stage[k],v[2],v[3],v[0]);
  function safeId(x){
   if(typeof x!=='string'||!/^[a-z][\w-]{0,44}$/i.test(x)||seen.has(x)||Object.hasOwn(Object.prototype,x))throw Error('对象编号无效');
   seen.add(x)
  }
  const knownExpression=k=>k==='source'||Object.hasOwn(LIB.face.presets,k);
  const list=(v,n)=>{if(!Array.isArray(v)||v.length>n)throw Error('关键帧或片段数量过多')};
  function camera(c){
   vec(c.pan,-500,500);bounds(c.yaw,-1.e5,1.e5);bounds(c.pitch,-1.47,1.53);bounds(c.dist,.12,140);bounds(c.mm,12,200);bounds(c.focus,0,150)
  }
  camera(d.camera);list(d.camera.keys,360);bounds(d.camera.fstop,.65,48);bounds(d.camera.scale,.1,100);
  for(const k of d.camera.keys){camera(k);bounds(k.frame,0,1800)}
  for(const u of d.units){
   safeId(u.id);label(u.name);bool(u.visible);
   if(!Object.hasOwn(objects,u.kind))throw Error('未知物体');
   vec(u.position,-220,220);bounds(u.yaw,-36000,36000);
   if(u.kind==='human'){
    const actor=LIB.actors.find(a=>a.id===u.model);
    if(!actor)throw Error('当前编辑器未包含该角色，请使用相同的角色包');
    list(u.shots,90);list(u.faces,150);list(u.arms,512);
    if(!u.shots.length)throw Error('至少保留一个动作片段');
    if(!knownExpression(u.face)||!Object.hasOwn(LIB.face.irises,u.iris))throw Error('表情或眼睛设置无效');
    if(!['off','auto','fall','stumble','ice','step','gap'].includes(u.reaction))throw Error('无法识别身体响应');
    if(!['none','safety','cap'].includes(u.hat)||!['','feet','hands'].includes(u.contact??''))throw Error('角色配件或碰撞设置无效');
    checkKeys(u,{expression:[0,1],accent:[0,0xffffff],garment:[0,0xffffff],glow:[0,3]});
    u.articulation??=0;bounds(u.articulation,0,1,'关节联动');bounds(u.power,0,2);bounds(u.second,0,60);
    for(const k of u.faces){bounds(k.frame,0,1800);bounds(k.amount,0,1);if(!knownExpression(k.face))throw Error('表情无效')}
    if(u.arms.length)ArmLayer.validate(u.arms,d.frames,FPS);
    for(const s of u.shots){
     s.plant=s.plant!==false;
     safeId(s.id);
     if(!actor.clips[s.action]&&s.action!=='team'||s.action==='team'&&!actor.team||!LIB.actions.some(a=>a.id===s.action))throw Error('该人物缺少动作');
     for(const k of ['at','frames','blend'])if(!Number.isInteger(s[k])||s[k]<0||s[k]>3600)throw Error('动作时间无效');
     bounds(s.from,0,10800);bounds(s.frames,1,1800);bounds(s.speed,.1,4);bounds(s.turn,-3600,3600);
     if(['team','haul','carry'].includes(s.action)&&u.shots.length>1)throw Error('握持动作使用独立轨道')
    }
    if(clipsTogether(u)&&u.arms.length)throw Error('握持时由把手控制腕部');
    people+=u.shots[0].action==='team'?2:1
   }else{
    vec(u.size,.005,64);vec(u.velocity,-55,55);bounds(u.color,0,0xffffff);
    bounds(u.mass,.01,5000);bounds(u.release,0,60);bounds(u.bond,.1,4);
    bounds(u.amount,1,2500);bounds(u.spread,0,10);bounds(u.lifetime,.05,10);bounds(u.burst,0,32);
    bounds(u.range,.1,80);bounds(u.brightness,0,20);bounds(u.wind,0,20);
    bounds(u.start,0,1800);bounds(u.end,0,1800);
    list(u.keys,360);
    for(const k of u.keys){vec(k.position,-220,220);bounds(k.yaw,-36000,36000);bounds(k.frame,0,1800)}
    if(!Number.isInteger(u.amount)||!Number.isInteger(u.material)||u.material<0||u.material>13)throw Error('材质编号或粒子数无效');
    const modes=u.kind==='vfx'?['spark','rain','mist','dust','spray']:u.kind==='wall'?['brick','timber','glass']:isProp(u)?['static','dynamic']:['static'];
    if(!modes.includes(u.mode))throw Error('不支持此对象的运动或材质类型');
    if(u.kind==='vfx')particles+=u.amount;
    if(u.kind==='wall'||u.mode==='dynamic'||u.kind==='flag')dynamic++
   }
  }
  if(people>6||particles>6000||dynamic>24)throw Error('单镜头最多 6 人、6000 个自设粒子、24 个物理组件');
  if(!['dock','studio','yard'].includes(d.scenery))throw Error('未知布景');
  if(d.tempo)new ShotClock(d.frames,FPS,d.tempo);
  if(LIB.major===4){Studio4.validate(d);d.version=4}
  return d
 }
 return {FPS,rad,copy,add,sub,scale,mix,turn,unit,clamp,length,ease,rgb,id,yaw,objects,presets,params,actor,makeShot,unitFor,preset,defaultLook,titleAction,subject,poseOf,isProp,clipsTogether,locked,selTitle,validate}
})();

