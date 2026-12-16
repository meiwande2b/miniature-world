'use strict';
(()=>{
const $=id=>document.getElementById(id);
const {World,Body,Clip,add,sub,scale,clamp,mix,unit,decode}=Dynamics;
const svgMap={
 path:'<circle cx="5" cy="17" r="2.25"/><circle cx="19" cy="6" r="2.25"/><path d="M7 17h4a3.5 3.5 0 0 0 0-7H8a2 2 0 0 1 0-4h8"/>',
 sound:'<path d="M3 9h4l5-4v14l-5-4H3zM16 8q4 4 0 8M19 5q7 7 0 14"/>',mute:'<path d="M3 9h4l5-4v14l-5-4H3zM16 9l6 6m-6 0 6-6"/>',
 walk:'<circle cx="14" cy="4" r="2"/><path d="M4 14l3-5 5-1 3 5 5-1M12 8l-2 6 5 3 1 5M10 14l-3 5-5 1"/>',
 impact:'<path d="M3 4h8l-3 7 4 1-3 8H3zM15 4h6v16h-8l4-10-4-1z"/>',
 water:'<path d="M2 7q2.5-3 5 0t5 0 5 0 5 0M2 12q2.5-3 5 0t5 0 5 0 5 0M2 17q2.5-3 5 0t5 0 5 0 5 0"/>',
 shot:'<path d="M3 7h4l2-3h6l2 3h4v13H3z"/><circle cx="12" cy="13" r="4"/>',
 help:'<circle cx="12" cy="12" r="9"/><path d="M9.4 9a2.7 2.7 0 1 1 4.4 2.1c-1.3 1-1.8 1.3-1.8 2.5M12 17h.01"/>',
 prev:'<path d="M5 5v14M18 5L8 12l10 7V5Z" fill="currentColor"/>',
 next:'<path d="M19 5v14M6 5l10 7-10 7V5Z" fill="currentColor"/>',
 play:'<path d="M7 4l13 8-13 8z" fill="currentColor"/>',
 pause:'<path d="M8.3 5v14m7.4-14v14" stroke-width="4"/>',
 loop:'<path d="M3 11V9a3 3 0 0 1 3-3h14l-3-3m3 3-3 3M21 13v2a3 3 0 0 1-3 3H4l3 3m-3-3 3-3"/>',
 camera:'<rect x="2" y="6" width="14" height="12" rx="2"/><path d="m16 10 6-3v10l-6-3"/>',
 orbit:'<circle cx="12" cy="12" r="4"/><path d="M4.5 6.7a9 9 0 1 1-.9 9M3.8 3.5v4.1H8"/>',
 expand:'<path d="M3 9V3h6M15 3h6v6M21 15v6h-6M9 21H3v-6"/>',
 drag:'<rect x="6" y="2" width="12" height="20" rx="6"/><path d="M12 6v4"/>',
 refresh:'<path d="M3 5v5h5M3.5 9A9 9 0 1 1 4 16"/>',
 graph:'<path d="M2 12h5l3-8 4 16 3-8h5"/>',
 layers:'<path d="m12 3 10 5-10 5L2 8zM2 12l10 5 10-5M2 16l10 5 10-5"/>',
 run:'<path d="M3 12h5m-3-5h3M3 17h5m4-13 10 8-10 8z"/>',
 load:'<path d="M3 7v-3h7l2 3h9v13H3V7ZM3 10h18"/>',
 export:'<path d="M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5"/>',close:'<path d="M5 5l14 14M5 19 19 5"/>'
};
const icon=k=>`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.73" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${svgMap[k]}</svg>`;
document.querySelectorAll('[data-icon]').forEach(e=>e.insertAdjacentHTML('afterbegin',icon(e.dataset.icon)));
const audio=new EventAudio();
const canvas=$('scene'),overlay=$('overlay'),pen=overlay.getContext('2d'),bar=$('time');
const cfg={
 impact:[
  ['brick','砖墙 · 滚动碰撞'],['slab','架空板 · 落箱'],['glass','玻璃 · 碎裂'],['timber','木墙 · 接缝'],['collapse','砖墙 · 支撑失效'],['pillar','实体 · 承重石柱']
 ],
 ground:[['pool','浅池 · 入水与浮力'],['soil','松地 · 塑性沉陷'],['bank','临水墙 · 碎片入水'],...(ASSETS.relay?[['relay','联动 · 踏水与触球']]:[])]
};
const settings={
 mass:['物体质量','kg',5,180,1,89],
 ball:['试验球质量','kg',.2,4,.1,1.2],
 response:['身体响应','×',0,2,.05,1],
 line:['球的横向偏移','m',-.8,.8,.01,0],
 pieces:['分块数量','块',12,128,1,46],
 speed:['初始速度','m/s',1.8,8,.1,4.9],
 height:['下落高度','m',1.1,4,.05,2.24],
 strength:['接缝强度','×',.15,3,.05,1.05],
 side:['横向偏移','m',-.98,.98,.02,.18],
 level:['水深','m',.085,.46,.005,.27],
 softness:['形变系数','×',.05,1.7,.05,.72],
 intensity:['载荷倍率','×',.25,1.7,.05,1.]
};
const params={
 relay:['ball','line','response','strength'],brick:['mass','speed','strength','side'],glass:['mass','speed','strength','side'],
 slab:['mass','height','strength','side'],timber:['mass','speed','strength','side'],
 pillar:['mass','speed','strength','pieces'],collapse:['intensity','strength'],bank:['mass','speed','strength','level'],
 soil:['mass','height','softness','side'],pool:['mass','height','level','side']
};
const defaults={
 pillar:{mass:89,strength:1.5,pieces:46},relay:{strength:1},glass:{strength:1.8,mass:46},slab:{mass:81,height:2.75,strength:1.07},timber:{strength:.74},collapse:{strength:.93},
 bank:{mass:103,strength:.7,level:.155},soil:{mass:53,height:2.0,side:.12},pool:{mass:37,height:1.68,level:.315,side:.32}
};
function sceneConfig(id,V){
 if(id==='relay'){
  const input=structuredClone(ASSETS.relay.simulation);
  input.props[0].mass=V.ball;input.props[0].position[1]+=V.line;
  input.panels[0].strength=V.strength;return input
 }
 const size=[3.6,1.875];
 const panel={id:'wall',material:id==='collapse'||id==='bank'?'brick':id,size,center:[0,0,.942],strength:V.strength,depth:.096,block:[.331,.16],seed:419};
 const prop={id:'roller',shape:'ball',radius:.388,mass:V.mass,material:'rubber',position:[-2.46,V.side,.394],
    velocity:[V.speed,0,0],omega:[0,V.speed/.388,0],color:0xf0a042};
 let scene={fps:30,duration:3.72,sub:5,panels:[panel],props:[prop],statics:[],water:[]};
 function tray(x,y,w,h,z){
  for(let sign of [-1,1]){
   scene.statics.push({position:[x,y+sign*(h*.5+.048),z*.5-.009],size:[w+.18,.096,z+.019],color:0x697d84,round:.011});
   scene.statics.push({position:[x+sign*(w*.5+.048),y,z*.5-.009],size:[.096,h,z+.019],color:0x697d84,round:.011})
  }
 }
 if(id==='bank'){
   prop.position[1]=.152;scene.water=[{id:'pool',level:V.level,center:[1.56,0],size:[2.91,4.04]}];
   for(let sign of [-1,1])scene.statics.push({position:[1.59,sign*2.07,V.level*.5],size:[3.09,.095,V.level+.024],color:0x687b82});
   scene.statics.push({position:[3.06,0,V.level*.5],size:[.095,4.1,V.level+.024],color:0x687b82})
 }
 if(id==='glass'){
   Object.assign(panel,{depth:.019,pieces:120,focus:[-V.side,-.516],anchors:['bottom','left','right']})
 }
 if(id==='timber'){panel.block=[.902,.222];panel.stagger=false}
 if(id==='pillar'){
   const planes=Array.from({length:8},(_,i)=>[Math.cos(i*Math.PI/4),.024,Math.sin(i*Math.PI/4),.329]);
   scene.duration=3.73;scene.sub=6;prop.position[1]=.058;
   scene.panels=[{id:'pillar',layout:'solid',material:'plaster',pieces:V.pieces,size:[.72,1.48],depth:.72,
    center:[.15,0,.742],planes,seed:64,density:497,color:0xd2c4ae,pinStrength:2.81,strength:V.strength,
    band:[.27,.413,0x248581]}];
   scene.props.push({id:'case',position:[.15,.0,1.676],size:[.574,.52,.386],mass:18.,material:'resin',color:0x317d80,round:.012})
 }
 if(id==='collapse'){
   scene.props=[];scene.duration=4.163;
   scene.impulses=[-1.28,-.53,.21,1.14].map((y,i)=>({second:.51+.236*i,
     position:[0,y,.136],panel:'wall',impulse:[247*V.intensity,0,0],radius:.432}))
 }
 if(id==='slab'){
   Object.assign(panel,{material:'plaster',u:[1,0,0],v:[0,1,0],center:[0,0,.882],depth:.088,pieces:93,
      size:[3.63,2.58],anchors:['left','right','top','bottom']});
   scene.props=[{id:'crate',shape:'box',size:[.552,.673,.496],position:[V.side,.14,Math.max(1.196,V.height)],mass:V.mass,round:.012,material:'resin'}];
   for(let x of [-1.71,1.71])for(let y of [-1.16,1.16])scene.statics.push({position:[x,y,.411],size:[.151,.151,.824],color:0x81919a,round:.01})
 }
 if(id==='soil'||id==='pool'){
   scene.panels=[];prop.position=[-.642,V.side,V.height];prop.radius=.316;prop.velocity=[1.024,-V.side*.314,0];prop.omega=[-1.34,3.2,.4];scene.duration=3.933;
   if(id==='soil'){
     scene.terrain={id:'bed',size:[4.36,3.7],depth:.538,spacing:.05,compliance:V.softness*.00089,resistance:13};
     scene.statics.push({position:[0,0,-.614],size:[4.42,3.76,.145],color:0x444c51});
     for(let sign of [-1,1]){
       scene.statics.push({position:[0,sign*1.878,-.262],size:[4.42,.06,.531],color:0x956441});
       scene.statics.push({position:[sign*2.209,0,-.262],size:[.06,3.82,.531],color:0x956441})
     }
   }else{
     scene.water=[{id:'pool',level:V.level,center:[0,0],size:[4.21,3.442]}];tray(0,0,4.21,3.442,V.level+.054)
   }
 }
 return scene
}
const state={
 mode:'motion',preset:'brick',playing:false,loop:true,time:0,total:1,fps:30,raw:false,rate:1,follow:true,
 pan:[0,0,0],yaw:-1.18,pitch:.213,dist:5.35,events:[],loading:false,clip:null,file:null,fields:[],
 worker:null,token:0,activeActor:null,model:ASSETS.actors[0].id,action:'brake',lastMotion:null,lastPhysical:null,dirty:true,
 frameTimes:[],camera:'follow',metrics:[],physical:null
};
let world,film=null,lastTime=0,lastPos=null,lastLabel=0,rebuild=0,toastTimer=0,ready=false,workerURL='';
const fitTime=()=>Math.max(0,(state.total-1)/state.fps);
const ts=t=>[String(Math.floor(t/60)).padStart(2,'0'),(t%60).toFixed(2).padStart(5,'0')].join(':');
function message(text,delay=2460){
 clearTimeout(toastTimer);$('toast').textContent=text;$('toast').hidden=false;
 if(delay)toastTimer=setTimeout(()=>$('toast').hidden=true,delay)
}
const icons=active=>{$('play').innerHTML=icon(active?'pause':'play');$('play').setAttribute('aria-label',active?'暂停':'播放')};
function play(flag){
 state.playing=!!flag&&!state.loading;
 if(!state.playing)audio.cancel();
 if(state.playing&&canvas.clientWidth<625)tempoPanel(false);
 if(state.playing&&state.time>=fitTime()-.00001)state.time=0;
 lastTime=performance.now();icons(state.playing);state.dirty=true
}
function loading(text){
 play(false);state.loading=!!text;
 $('busy').hidden=!text;$('status').textContent=text||'';
 for(let id of ['play','next','prev','jump','save','export','load','time'])$(id).disabled=!!text
}
function fail(error){
 console.error(error?.stack||error);loading('');play(false);
 message(error?.message||String(error),0)
}
function fillSelect(id,pairs){
 $(id).replaceChildren(...pairs.map(([v,t])=>{let opt=document.createElement('option');opt.value=v;opt.textContent=t;return opt}))
}
function slide(el){
 let t=(+el.value- +el.min)/(+el.max- +el.min||1);
 el.style.setProperty('--value',100*t+'%')
}
function seek(t){
 state.time=clamp(t,0,fitTime());state.dirty=true
}
const times=new Map();
let clock=new ShotClock(1,30);
const armEditor=new ArmEditor({$,state,play,seek,slide,pen,canvas,camera,clock:()=>clock,renderer:()=>world});
function timeId(){
 return [state.mode,state.mode==='motion'?state.model+'-'+state.action:state.preset,state.total,state.fps].join('|')
}
function tempoUI(){
 const spec=times.get(timeId())||null;
 clock=new ShotClock(state.total,state.fps,spec);
 $('tempo').classList.toggle('on',!!spec);
 $('tempoBand').hidden=!spec;
 const width=spec?.width??.36;
 $('slowWidth').value=width;slide($('slowWidth'));
 $('widthRead').textContent=width.toFixed(2)+' 秒';
 $('tempoDuration').textContent=(state.total/state.fps).toFixed(2)+' → '+(clock.frames/state.fps).toFixed(2)+' s';
 $('tempoInfo').textContent=spec?'紫色标出慢放区间。动作和机位一起变速，碰撞声对齐接触点。':'跳到触地或碰撞的时刻，再选慢放倍速。导出数据会保留设置。';
 for(let b of $('rateList').children){
   const active=+(b.dataset.rate)===(spec?.rate??1);
   b.classList.toggle('active',active);b.setAttribute('aria-pressed',active)
 }
 if(spec){
   const span=spec.width*.5+spec.fade;
   const lo=clock.display(Math.max(spec.center-span,0)),hi=clock.display(Math.min(fitTime(),spec.center+span));
   const stripe=$('tempoBand').firstElementChild;
   stripe.style.left=100*lo/clock.end+'%';stripe.style.width=100*(hi-lo)/clock.end+'%';
   $('atRead').textContent='中心 · '+clock.display(spec.center).toFixed(2)+' 秒'
 }else $('atRead').textContent='按当前时刻设置'
}
function tempoPanel(on){
 $('tempoPanel').hidden=!on;$('tempo').setAttribute('aria-expanded',on);
 if(on){openDirector(false);tempoUI()}
}
function wireTempo(){
 $('tempo').onclick=()=>{play(false);tempoPanel($('tempoPanel').hidden)};
 $('closeTempo').onclick=()=>tempoPanel(false);
 const change=(rate,focus=false)=>{
  if(!ready||state.loading)return;
  play(false);const key=timeId();
  const old=times.get(key);
  if(rate===1)times.delete(key);
  else{
   const center=focus||!old?state.time:old.center;
   const width=Number($('slowWidth').value);
   times.set(key,{rate:rate??old?.rate??.5,width,center,fade:Math.min(.21,.081+width*.203)})
  }
  trackUI();state.dirty=true
 };
 $('rateList').onclick=e=>{let b=e.target.closest('[data-rate]');if(b)change(+b.dataset.rate)};
 $('slowWidth').oninput=()=>change();
 $('focusTempo').onclick=()=>change(null,true);
 document.addEventListener('keydown',e=>{if(e.key==='Escape')tempoPanel(false)});
}
function trackUI(){
 tempoUI();
 bar.max=clock.end;bar.step=.0001;$('total').textContent=ts(clock.end);
 const marks=state.events;
 let rate=clock.end;
 const count=canvas.clientWidth>670?8:4;
 $('ticks').replaceChildren(...Array.from({length:count+1},(_,i)=>{
   let x=document.createElement('span');x.textContent=(rate*i/count).toFixed(1)+'s';return x
 }));
 let prev=-5;
 const list=[];
 for(let m of marks){
   const t=clock.display(m.second);
   if(t<0||t>rate||t-prev<Math.max(rate/42,rate*12/Math.max(100,canvas.clientWidth)))continue;prev=t;
   let b=document.createElement('button');b.style.left=t/rate*100+'%';b.title=m.name+' · '+ts(t);
   b.dataset.time=m.second;b.setAttribute('aria-label',b.title);
   b.onclick=()=>{if(!state.loading){play(false);seek(m.second)}};
   list.push(b)
 }
 $('flags').replaceChildren(...list);
 armEditor.ticks();
 viewUI();
 $('jump').disabled=!marks.length;
 $('jump').title=marks.length?'跳至下一事件':'此段没有离散接触事件';
 $('nextEvent').textContent=state.mode==='motion'?'下一接触点':'下一碰撞点'
}
function measurements(rows,note){
 const box=$('metrics');box.replaceChildren();
 for(let [label,value,unit='',style='']of rows){
   let node=document.createElement('div');node.className='metric';
   const l=document.createElement('span');l.textContent=label;
   const r=document.createElement('span');r.textContent=value;r.className=style;
   const small=document.createElement('small');small.textContent=unit;r.appendChild(small);node.append(l,r);
   box.append(node)
 }
 $('summary').textContent=note
}
function faceControls(){
 const active=state.mode==='motion'&&state.action==='portrait';
 const editable=active&&(!ASSETS.avatar||ASSETS.morphs.length>0);
 $('measurements').hidden=editable;
 $('feet').hidden=active||state.mode!=='motion';
 $('faceSettings').hidden=!editable;
 if(ASSETS.avatar)for(const node of [document.querySelector('[for=iris]'),$('iris').closest('.select'),document.querySelector('[for=luminous]'),$('luminous')])node.hidden=true;
 if(!world?.actor)return;
 if(!active){world.actor.setFace();return}
 const {presets,irises,morphs}=ASSETS.face;
 const key=$('expression').value||'source',mixInput=$('expressAmount'),light=$('luminous');
 const amount=Number(mixInput.value)/100,glow=Number(light.value);
 mixInput.disabled=key==='source'||state.raw;
 $('amountLabel').textContent=state.raw?'原始动作':key==='source'?'自动':mixInput.value+'%';
 $('lightLabel').textContent=glow.toFixed(1);
 slide(mixInput);slide(light);
 world.actor.setFace(presets[key]?.[1],amount,irises[$('iris').value||'brown'][1],glow,morphs);
 state.dirty=true
}
function motionStats(){
 if(!state.clip)return;
 const info=state.clip.info;const a=info.raw.stats,b=info.solved.stats,q=state.raw?a:b;
 if(info.team){
  const q2=state.raw?world.cast[0].clip.info.raw.stats:world.cast[0].clip.info.solved.stats;
  const k=info.team;
  const tips=state.raw?'直接迁移采用两段原始动作，共用同一箱体轨迹。':'两套骨架各自对齐把手，抬起和放回共用一条箱体轨迹。';
  const rows=state.raw?[['直接迁移','2','人'],['合计骨骼',String(info.bones+world.cast[0].clip.info.bones),'根']]:
    [['共同握持',String(k.shared_support),'帧','active'],['离地缺握',String(k.unsupported),'帧',k.unsupported?'hot':'']];
  measurements([['共同负重',String(k.kg),'kg'],...rows,['最深穿地',Math.max(q.penetration_mm,q2.penetration_mm).toFixed(2),'mm']],tips);
  return
 }
 const n=info.events.filter(e=>e.type==='footstep').length;
 const decrease=a.slip_cm_s>.1?100*(1-b.slip_cm_s/a.slip_cm_s):0;
 let note=state.raw?'显示按身材迁移后的动作，尚未约束脚底或手掌。':'支撑期滑速按脚底采样点估算。';
 if(!state.raw&&decrease>1)note='接触修正后，支撑期脚底滑速降低 '+decrease.toFixed(1)+'%。';
 if(state.action==='carry'&&!state.raw)note='10 kg 负重测试。肩背和手臂共同保持两侧握点。';
 if(state.action==='haul'&&!state.raw)note='13 kg 提箱。拇指先对位，再合拢其余手指。';
 if(info.details?.footprints)note='软地最深下沉 '+info.details.footprints.max_depth_mm.toFixed(1)+' 毫米。换到跟拍脚印可看鞋底和地表接触。';
 if(state.action==='look')note='双眼、眉、口鼻独立驱动。可用滚轮放大查看。';
 if(ASSETS.avatar&&(state.action==='look'||state.action==='portrait'))note=ASSETS.morphs.length?'使用外部角色已识别的表情通道。':'该模型没有匹配的表情通道，可检查头部和视线跟随。';
 measurements([['脚底滑速',q.slip_cm_s.toFixed(2),'cm/s',state.raw?'hot':'active'],
   ['最深穿地',q.penetration_mm.toFixed(2),'mm',q.penetration_mm>3?'hot':''],
   ['落脚次数',String(n),'次'],['骨骼数量',info.bones,'根']],note);
 $('source').textContent=state.raw?'动作捕捉 · 直接迁移':'动作捕捉 · 接触修正';
 $('raw').classList.toggle('selected',state.raw);$('fixed').classList.toggle('selected',!state.raw);
 $('raw').setAttribute('aria-pressed',String(state.raw));$('fixed').setAttribute('aria-pressed',String(!state.raw));
}


function physicsStats(){
 let scene=state.physical,q=scene.stats;
 let time=state.elapsed.toFixed(0);
 const hits=scene.events.filter(e=>e.type==='impact');
 let peak=Math.max(0,...hits.map(e=>e.impulse)).toFixed(1);
 const counts=scene.panels.reduce((n,p)=>n+p.cells.length,0);
 const splashes=scene.events.filter(e=>e.type==='splash').length;
 const rows=[];
 let text='';
 if(state.preset==='relay'){
  const contact=hits.find(e=>e.driver),wall=hits.find(e=>e.id==='blocks');
  rows.push(['鞋底触球',contact?contact.second.toFixed(3):'未接触',contact?'s':'','active'],
     ['球碰到试验墙',wall?wall.second.toFixed(3):'未接触',wall?'s':''],['脱落块数',q.released+' / '+counts,'块']);
  if(scene.response)rows.push(['躯干附加转角',scene.response.peak_deg.toFixed(2),'°']);
  text=contact?'停在触球后约 0.12 秒，拖动身体响应可对比腰背回弹。双脚沿用原轨迹。':'球放在了脚步路径外。把横向偏移调回零再看一次。'
 }else if(state.preset==='pillar'){
  const box=scene.props.find(p=>p.id==='case');
  const fall=Math.max(0,box.position[2]-box.keys.at(-1)[3]);
  rows.push(['柱体体积',scene.panels[0].volume.toFixed(3),'m³'],['脱落块数',q.released+' / '+counts,'块','active'],
    ['箱体下降',fall.toFixed(2),'m']);
  text='石柱沿内部多边形断面分离。箱子从柱顶自由放置，去掉支撑后由重力接管。'
 }else if(scene.terrain){
  const heights=new Float32Array(scene.terrain.nx*scene.terrain.ny);
  for(let e of scene.terrain.stamps)for(let i=0;i<e.edits.length;i+=2)heights[e.edits[i]]+=e.edits[i+1];
  const min=Math.min(...heights);
  rows.push(['最深沉陷',(-100*min).toFixed(1),'cm','active'],['地形变化',scene.terrain.stamps.length,'次']);
  text='冲击后同步改变地表和碰撞网格。后续滚动沿新地面继续。'
 }else if(counts){
  rows.push(['脱落块数',q.released+' / '+counts,'块','active'],['断裂接缝',q.failed,'处']);
  text=q.released?'失去支撑的部分会脱落，仍有连接的碎块会一起运动。':'支撑仍然有效。可调低接缝强度，再观察破坏范围。'
 }else{
  let p=scene.props[0],mass=p.mass;
  let waterMass=scene.water[0].density*(4*Math.PI*p.radius**3/3);
  rows.push(['入水次数',splashes,'次','active'],['物体平均密度',(mass*1000/waterMass).toFixed(0),'kg/m³']);
  text='浮力和阻力参与刚体运动，入水事件驱动浅水波纹。'
 }
 if(counts&&scene.water.length)rows.push(['入水次数',splashes,'次']);
 else rows.push(['峰值碰撞冲量',peak,'N·s']);
 rows.push(['本次模拟耗时',time,'ms']);
 measurements(rows,text)
}
function resetCamera(){
 let m=state.mode==='motion',id=state.preset;
 state.pan=[0,0,0];state.yaw=-1.07;state.pitch=.16;state.dist=5.14;
 if(!m){
   state.dist=8.11;state.yaw=-2.62;state.pitch=.341;
   if(id==='pillar'){state.yaw=-1.115;state.pitch=.314;state.dist=8.36}
   if(id==='slab'){state.yaw=-1.12;state.pitch=.493;state.dist=8.97}
   if(id==='pool'||id==='soil'){state.yaw=-1.06;state.pitch=.543;state.dist=10.48}
   if(id==='relay'){state.yaw=-1.835;state.pitch=Math.atan(.322);state.dist=8.237}
   if(id==='bank'){state.yaw=-.718;state.pitch=.42;state.dist=10.17}
   if(id==='collapse'){state.yaw=-.85;state.pitch=.407;state.dist=8.08}
 }else if(state.action==='portrait'){
   state.dist=1.04;state.pitch=.063;state.yaw=-.17;
 }else if(state.action==='team'){
   state.yaw=-1.38;state.pitch=.252;state.dist=5.57;
   if($('grip').checked){state.yaw=-1.22;state.pitch=.164;state.dist=1.47}
 }else if(state.action==='sand'){
   state.yaw=-1.99;state.pitch=.45;
   if($('trailCam').checked){state.dist=2.97;state.yaw=-1.74;state.pitch=.799}
 }else if(state.action==='look'){state.yaw=-.51;state.pitch=.057;state.dist=1.72}
 else if(state.action==='carry'||state.action==='haul'){
   state.yaw=-.87;state.pitch=.251;
   if($('grip').checked){state.yaw=-1.28;state.pitch=.158;state.dist=1.27}
 }
 state.dirty=true
}
function followMode(){
 $('camera').classList.toggle('on',state.follow);
 $('camera').title=state.follow?'当前跟拍，切换至固定机位':'当前为固定机位，切换至跟拍';
 $('camera').hidden=state.mode!=='motion'
}
function initTrack(clip){
 let points=clip.solved.track;
 if(clip.info.team){
   points=points.slice();const other=world.cast[0].clip.solved.track;
   for(let i=0;i<points.length;i+=9)for(let j=0;j<3;j++){
    points[i+j]=Math.min(points[i+j],other[i+j]);
    points[i+j+3]=Math.max(points[i+j+3],other[i+j+3])
   }
 }
 const n=clip.length,r=Math.round(clip.fps*.22);
 let xmin=Infinity,xmax=-Infinity,ymin=Infinity,ymax=-Infinity,zmin=Infinity,zmax=-Infinity;
 const points0=[];
 const portrait=state.action==='portrait',look=state.action==='look'||portrait;
 for(let j=0;j<n;j++){
   const start=j*9;
   xmin=Math.min(xmin,points[start]);xmax=Math.max(xmax,points[start+3]);
   ymin=Math.min(ymin,points[start+1]);ymax=Math.max(ymax,points[start+4]);
   zmin=Math.min(zmin,points[start+2]);zmax=Math.max(zmax,points[start+5]);
   points0.push([(points[start]+points[start+3])*.5,(points[start+1]+points[start+4])*.5,look?points[start+5]-(portrait ? .164:.191):(points[start+2]+points[start+5])*.5])
 }
 state.anchor=[(xmin+xmax)/2,(ymin+ymax)/2,look?zmax-(portrait ? .164 : .235):(zmin+zmax)/2];
 state.span=Math.max(3.66,xmax-xmin+.58,ymax-ymin+.58);
 state.tracking=points0.map((p,j)=>{
   let total=0,x=0,y=0,z=0;
   for(let k=-r;k<=r;k++){
    let q=points0[clamp(j+k,0,n-1)],weight=r+1-Math.abs(k);
    x+=q[0]*weight;y+=q[1]*weight;z+=q[2]*weight;total+=weight
   }
   return [x/total,y/total,look?z/total:.565*state.anchor[2]+.435*z/total]
 })
}
const views=new Map();
function cameraBank(){
 const space=state.mode==='motion'?[state.model,state.action,state.follow,$('grip').checked,$('trailCam').checked]:[state.preset];
 const id=[state.mode,...space,state.total,state.fps].join('|');
 if(!views.has(id))views.set(id,new CameraTrack());
 return views.get(id)
}
function manualCamera(){
 let path=cameraBank();
 if(path.preview){
  const p=path.get(state.time*state.fps);
  if(p)Object.assign(state,p);
  path.preview=false;viewUI()
 }
}
function directorLock(){
 let a=cameraBank(),f=Math.round(state.time*state.fps);
 for(const k of $('views').children)k.classList.toggle('at',+k.dataset.frame===f);
 if($('directorPanel').hidden)return;
 let here=a.points.some(p=>p.frame===f);
 $('dropView').disabled=!here;$('keyView').textContent=here?'更新机位':'记机位'
}
function viewUI(){
 let path=cameraBank(),n=path.points.length,peak=Math.round(path.peak(state.fps,clock));
 $('pathRead').textContent=n+' 点'+(n>1?' · 峰值 '+peak+'°/秒':'');
 $('pathHelp').textContent=n===0?'调整视角并记下机位，再拖到另一帧。':n===1?'再记一个机位可平滑转场。':peak>82?'转动较快，可把两个机位的时间拉开。':path.preview?'已启用。播放预览，导出数据会带上轨迹。':'轨迹暂停。点启用后可预览和导出。';
 $('useTrack').classList.toggle('on',path.preview);
 $('useTrack').disabled=!n;$('undoView').disabled=!path.history.length;
 $('useTrack').textContent=path.preview?'已启用':'启用';$('useTrack').setAttribute('aria-pressed',path.preview);
 $('director').classList.toggle('on',path.preview||!$('directorPanel').hidden);
 $('views').replaceChildren(...path.points.map(p=>{
  const b=document.createElement('button');
  const t=clock.display(p.frame/state.fps);
  b.title='机位 · 第 '+(Math.round(t*state.fps)+1)+' 帧';b.setAttribute('aria-label',b.title);b.dataset.frame=p.frame;
  b.style.left=100*t/Math.max(.001,clock.end)+'%';
  b.onclick=()=>{
   if(state.loading)return;
   play(false);seek(p.frame/state.fps);Object.assign(state,path.get(p.frame));openDirector(true)
  };
  return b
 }));
 directorLock();state.dirty=true
}
function openDirector(show){
 if(show)tempoPanel(false);
 $('directorPanel').hidden=!show;
 $('director').setAttribute('aria-expanded',show);viewUI()
}
function wireDirector(){
 $('wide').onchange=()=>{resize();state.dirty=true};
 $('film').onchange=()=>{state.dirty=true};
 $('director').onclick=()=>openDirector($('directorPanel').hidden);
 $('closeTrack').onclick=()=>openDirector(false);
 $('keyView').onclick=()=>{
  if(state.loading)return;
  play(false);let f=Math.round(state.time*state.fps),path=cameraBank();
  const pose=path.preview?path.get(f):state;
  seek(f/state.fps);path.set(f,pose);path.preview=true;viewUI()
 };
 $('dropView').onclick=()=>{
  if(state.loading)return;
  play(false);const path=cameraBank();path.remove(Math.round(state.time*state.fps));viewUI()
 };
 $('undoView').onclick=()=>{play(false);cameraBank().undo();viewUI()};
 $('useTrack').onclick=()=>{
  const p=cameraBank();
  if(p.preview)manualCamera();else{p.preview=!!p.points.length;viewUI()}
 }
}
function camera(time=state.time,pose=null,wide=false){
 if(!pose){
  const path=cameraBank();
  pose=path.preview?path.get(time*state.fps):state
 }
 const motion=state.mode==='motion';
 const size=wide||$('wide').checked?16/9:canvas.clientWidth/canvas.clientHeight;
 let d=pose.dist,yaw=pose.yaw,pitch=pose.pitch,mm=51.5,span=6.723,at;
 if(motion){
  const f=state.clip.state(time*state.fps);
  at=state.follow?mix(state.tracking[f.a],state.tracking[f.b],f.u):state.anchor;
  d*=Math.max(.796,size/1.515)*world.actor.info.model.height/1.812;
  if(state.action==='jump'||state.action==='crouch')d*=1.128;
  if(!state.follow&&!['look','portrait'].includes(state.action))d=Math.max(d,state.span*1.55*pose.dist/5.14);
  span=state.action==='portrait'?1.163:state.follow?3.74:Math.max(state.span*1.326,4.52);
  if($('trailCam').checked&&state.clip.info.terrain){
   at=[at[0]-.44,at[1],.165];span=2.99
  }
  if($('grip').checked&&f.load&&f.rail){
   at=add(f.load.slice(0,3),Dynamics.turn(f.load.slice(3),f.rail.centres[1]));
   span=1.722;
  }
 }else{
  d*=Math.max(1.,size/1.77);
  const high=state.file.props[0]?.position[2]||1;
  at=state.preset==='bank'?[.302,0,.719]:[0,0,.822];
  if(state.preset==='relay'){
   const a=ASSETS.relay.camera.frames,k=clamp(time*state.fps,0,a.length-1),i=Math.floor(k);
   const s=a[i].map((x,j)=>x+(a[Math.min(a.length-1,i+1)][j]-x)*(k-i));
   at=s.slice(3,6);mm=s[6];
   const u=s[0]-at[0],v=s[1]-at[1],z=s[2]-at[2];
   yaw+=Math.atan2(v,u)+1.835;d*=Math.hypot(u,v,z)/8.237;span=7.192
  }
  if(['slab','soil','pool'].includes(state.preset)){
   at=[0,0,.583+Math.max(0,high-1.68)*.338];d+=Math.max(0,high-2.04)*1.1
  }
 }
 const aim=add(at,pose.pan),h=Math.cos(pitch);
 const eye=add(aim,scale([h*Math.cos(yaw),h*Math.sin(yaw),Math.sin(pitch)],d));
 return {eye,aim,mm,span,shadow:at}
}
async function loadMotion(opts={}){
 const token=++state.token,id=$('model').value,action=$('action').value;
 const item=ASSETS.actors.find(a=>a.id===id),spec=ASSETS.actions.find(a=>a.id===action);
 loading('载入骨骼与动作');$('toast').hidden=true;
 try{
  const swap=state.activeActor!==id||!world.actor;
  const team=action==='team'?item.team:null,partner=team&&ASSETS.actors.find(x=>x.id===team.partner);
  const cast=[];
  const clip=new Clip(await decode(team?team.primary:item.clips[action]));
  if(token!==state.token)return;
  const body=swap?await decode(item.mesh).then(buf=>Body.create(world.g,buf)):null;
  try{
   if(team){
    const second=new Clip(await decode(team.secondary));
    const other=await Body.create(world.g,await decode(partner.mesh));
    cast.push({body:other,clip:second});
    clip.events=clip.info.events=team.events;
    clip.info.team=team.stats;
    clip.info.pair=[id,partner.id]
   }
   if(token!==state.token){body?.close();for(const a of cast)a.body.close();return}
   if(body)world.attachBody(body);
   world.showClip(clip,cast)
  }catch(e){
   if(body&&world.actor!==body)body.close();
   for(const a of cast)if(!world.cast.includes(a))a.body.close();
   throw e
  }
  state.activeActor=id;state.model=id;state.action=action;state.clip=clip;
  $('showGrip').hidden=!clip.load?.rail;
  $('showTrail').hidden=!clip.info.terrain;
  if(!clip.info.terrain||!opts.preserve)$('trailCam').checked=false;
  if(!clip.load?.rail||!opts.preserve)$('grip').checked=false;
  state.total=clip.length;state.fps=clip.fps;state.time=opts.preserve?Math.min(state.time,fitTime()):spec.start/state.fps;
  state.events=clip.events.map(e=>({...e,name:e.type==='footstep'?(e.side==='l'?'左脚触地':'右脚触地'):(e.actor===0?'左侧':e.actor===1?'右侧':'')+(e.type==='release'?'松手':'握持道具')}));
  audio.set(clip.events);initTrack(clip);
  armEditor.bind(clip,opts.restore);
  $('subject').textContent=spec.title;
  $('caption').textContent=(team?item.title+' × '+partner.title:item.title+' · '+Math.round(item.height*100)+' cm')+'   /   '+clip.fps+' fps';
  loading('');motionStats();faceControls();resize();trackUI();followMode();
  if(!opts.preserve)resetCamera();
  ready=true;state.dirty=true;
  if(opts.restore)finishRestore(opts.restore);
  else if(opts.play)play(true)
 }catch(e){if(token===state.token)fail(e)}
}
function paramControls(){
 state.feedback=null;
 let box=$('params');box.replaceChildren();
 let id=$('preset').value;state.preset=id;
 for(let key of params[id]){
  let [text,unit,min,max,step,init]=settings[key];let v=defaults[id]?.[key]??init;
  init=Math.round((init-min)/step)*step+min;
  let label=document.createElement('label');label.className='range-label';label.textContent=text;
  let out=document.createElement('output');let range=document.createElement('input');
  range.type='range';range.id='ctrl-'+key;range.min=min;range.max=max;range.step=step;range.value=v;
  label.htmlFor=range.id;label.append(out);
  const update=()=>{slide(range);out.textContent=Number(range.value).toFixed(step===1?0:step===.1?1:step<.01?3:2)+' '+unit};
  update();range.oninput=()=>{update();$('run').classList.add('changed')};
  range.onchange=()=>{clearTimeout(rebuild);rebuild=setTimeout(()=>physical({play:true,preserve:true}),165)};
  if(key==='response'){
   range.onchange=null;
   range.oninput=()=>{
    update();
    if(!state.feedback||state.loading)return;
    state.physical.response=state.feedback.apply(+range.value);
    physicsStats();state.dirty=true
   }
  }
  box.append(label,range)
 }
}
async function physical({play:auto=false,preserve=false,restore=null}={}){
 clearTimeout(rebuild);
 if(state.mode==='motion')return;
 const token=++state.token;
 const id=state.preset;
 const V=Object.fromEntries(Object.entries(settings).map(([k,v])=>[k,Number($('ctrl-'+k)?.value??v.at(-1))]));
 const input=sceneConfig(id,V);
 loading('计算接触与结构变化');$('toast').hidden=true;$('run').disabled=true;
 try{
  if(!workerURL){
    const raw=await decode(WORKER_SOURCE);
    if(state.token!==token)return;
    workerURL=URL.createObjectURL(new Blob([raw],{type:'application/javascript'}))
  }
  if(!state.worker){
   const worker=state.worker=new Worker(workerURL);
   worker.onerror=e=>{if(state.mode!=='motion')fail(Error(e.message));worker.terminate();state.worker=null;$('run').disabled=false}
  }
  state.worker.onmessage=async e=>{
    if(e.data.token!==token||state.token!==token)return;
    $('run').disabled=false;
    if(e.data.error){fail(Error(e.data.error));return}
    try{
     const {scene,fields,elapsed}=e.data;
     let performer=null;
     if(id==='relay'){
       const who=ASSETS.actors.find(p=>p.id===ASSETS.relay.actor);
       performer=new Clip(await decode(who.clips[ASSETS.relay.action]));
       if(state.token!==token)return;
       if(state.activeActor!==who.id||!world.actor){
         const body=await Body.create(world.g,await decode(who.mesh));
         if(state.token!==token){body.close();return}
         world.attachBody(body);state.activeActor=who.id
       }
       world.actor.setFace();
       state.feedback=new ResponseTrack(performer,world.actor.rig,scene.events);
       scene.response=state.feedback.apply(+$('ctrl-response').value)
     }
     state.physical=scene;state.file=input;state.elapsed=elapsed;
     state.total=Math.round(scene.duration*scene.fps);state.fps=scene.fps;
     state.events=[];
     const labels={impact:'碰撞',detach:'脱落',splash:'入水',dent:'地形变化',impulse:'载荷',crack:'开裂'};
     for(let k of scene.events)if(labels[k.type]&&k.second-(state.events.at(-1)?.second??-1)>.058)state.events.push({...k,name:labels[k.type]});
     state.time=auto?0:Math.min(fitTime(),(state.events[0]?.second??0)+.316);
     armEditor.bind(null);
     world.showScene(scene,fields);
     if(performer)world.setPerformer(performer);
     audio.set(performer?[...performer.events,...scene.events].sort((a,b)=>a.second-b.second):scene.events);
     $('subject').textContent=$('preset').selectedOptions[0].textContent;
     $('caption').textContent=scene.fps*input.sub+' Hz   /   '+scene.fps+' fps';
     $('source').textContent=state.mode==='impact'?'刚体模拟 · 结构':'刚体模拟 · 环境';
     loading('');physicsStats();resize();trackUI();followMode();
     $('run').classList.remove('changed');
     if(!preserve)resetCamera();state.dirty=true;ready=true;
     if(restore)finishRestore(restore);
     else play(auto)
    }catch(err){fail(err)}
  };
  state.worker.postMessage({token,config:input})
 }catch(e){$('run').disabled=false;fail(e)}
}
function mode(key,force=false,restore=null){
 if(state.mode===key&&!force)return;
 state.mode=key;state.feedback=null;clearTimeout(rebuild);document.querySelector('aside').scrollTop=0;
 const isBody=key==='motion';
 $('measurements').hidden=false;$('faceSettings').hidden=true;
 for(let q of document.querySelectorAll('nav button')){
   q.classList.toggle('current',key===q.dataset.mode);q.setAttribute('aria-pressed',String(key===q.dataset.mode))
 }
 for(let k of ['motionSettings','motionAids','feet'])$(k).hidden=!isBody;
 for(let k of ['physSettings','physAids'])$(k).hidden=isBody;
 $('settingsTitle').textContent=isBody?'角色与动作':key==='impact'?'结构参数':'环境参数';
 $('metricTitle').textContent=isBody?'动作测量':'模拟结果';
 $('metrics').replaceChildren();$('summary').textContent='';
 if(isBody)loadMotion({play:!ready,restore});
 else{
  fillSelect('preset',cfg[key]);
  if(restore)$('preset').value=restore.preset;
  paramControls();
  if(restore){
   for(let k of params[restore.preset]){
    let input=$('ctrl-'+k);input.value=restore.params[k];input.dispatchEvent(new Event('input'))
   }
  }
  physical({play:!restore,restore})
 }
}


function overlayDraw(t){
 const g=pen,w=canvas.clientWidth,h=canvas.clientHeight;
 g.clearRect(0,0,w,h);
 const point=p=>world.project(p,w,h);
 const dot=(pt,r,color,fill='#12202f')=>{
   if(pt){g.beginPath();g.arc(pt[0],pt[1],r,0,2*Math.PI);if(fill){g.fillStyle=fill;g.fill()}g.strokeStyle=color;g.lineWidth=1.64;g.stroke()}
 };
 if(state.mode==='motion'){
  if($('bones').checked)for(const a of [world.actor,...world.cast.map(x=>x.body)]){
    const bones=['pelvis','spine_01','spine_02','spine_03','neck_01','head'];
    for(let side of ['l','r'])for(let name of ['clavicle','upperarm','lowerarm','hand','thigh','calf','foot','ball'])bones.push(name+'_'+side);
    let dots=[];
    function joint(k){return point(a.point(k))}
    for(let k of bones){
     let end=joint(k),par=a.rig.parents[k];if(!end)continue;
     let start=joint(par);dots.push(end);
     if(start&&bones.includes(par)){
       g.beginPath();g.moveTo(...start.slice(0,2));g.lineTo(...end.slice(0,2));
       g.lineWidth=4.81;g.strokeStyle='#0b1e26aa';g.stroke();
       g.lineWidth=2.;g.strokeStyle=k.endsWith('_l')?'#ffc479':'#7ef1d3';g.stroke()
     }
    }
    for(let p of dots)dot(p,3.74,'#e2fcfb','#103842')
  }
  if($('trails').checked)for(const track of [state.clip,...world.cast.map(x=>x.clip)]){
    const data=state.raw?track.raw:track.solved;
    const tr=data.track,end=clamp(Math.floor(t*state.fps+1e-5),0,track.length-1);
    if(data.area){
     const {offsets,vertices}=data.area,lo=offsets[end],hi=offsets[end+1];
     const shape=[];
     let z=0;
     for(let i=lo;i<hi;i++){
       const q=point(vertices.subarray(i*3,i*3+3));
       if(q)shape.push(q);
       z+=vertices[i*3+2]
     }
     if(hi>lo&&shape.length===hi-lo){
       g.beginPath();g.moveTo(shape[0][0],shape[0][1]);
       for(let p of shape.slice(1))g.lineTo(p[0],p[1]);
       g.closePath();g.fillStyle='#51f5c74d';g.strokeStyle='#73ffdd';g.lineWidth=1.7;
       if(shape.length===1)dot(shape[0],3,'#73ffdd');else{g.fill();g.stroke()}
       let position=tr.subarray(end*9+6,end*9+9);
       let from=point(position),to=point([position[0],position[1],z/(hi-lo)]);
       if(from&&to){
        g.save();g.setLineDash([4,4]);g.lineWidth=1.6;g.strokeStyle='#ffdd9d';
        g.beginPath();g.moveTo(from[0],from[1]);g.lineTo(to[0],to[1]);g.stroke();g.restore();
        dot(to,3.8,'#ffd69b','#9c522a')
       }
     }
    }
    g.beginPath();let last=null;
    for(let i=Math.max(0,end-Math.round(state.fps*1.25));i<=end;i++){
     let p=point(tr.subarray(i*9+6,i*9+9));if(!p)continue;
     if(last)g.lineTo(p[0],p[1]);else g.moveTo(p[0],p[1]);last=p
    }
    g.strokeStyle='#ffc774';g.lineWidth=2.61;g.stroke();
    if(last)dot(last,5,'#fff0cf','#ffab44')
  }
 }else if($('hits').checked){
   for(let e of state.events){
    let age=t-e.second;if(age<0||age>.689)continue;
    let p=point(e.position);if(!p)continue;
    g.globalAlpha=clamp(1.-age/.689,0,1);
    let c=e.type==='splash'?'#70e9ed':'#ffca80';dot(p,7+age*45,c,null);dot(p,3,'#fff',c);
    g.font='bold 12px "Microsoft YaHei UI"';g.fillStyle='#111c26db';g.fillRect(p[0]+8,p[1]-22,93,20);
    g.fillStyle=c;g.fillText(e.name+(e.impulse?' '+Math.round(e.impulse)+' N·s':''),p[0]+12,p[1]-8)
   }
   g.globalAlpha=1
 }
}
function resize(){
 const wide=$('wide').checked;
 const view=$('viewport');
 view.classList.toggle('framed',wide);
 const displayWidth=Math.min(view.clientWidth,view.clientHeight*16/9);
 for(let el of [canvas,overlay]){
   el.style.width=wide?displayWidth+'px':'';
   el.style.height=wide?displayWidth*9/16+'px':''
 }
 let goal=state.mode==='motion'&&state.action==='portrait'?1.53:1.;
 let r=Math.min(2,Math.max(goal,devicePixelRatio||1),2360/Math.max(1,canvas.clientWidth));
 let w=Math.max(2,Math.round(canvas.clientWidth*r)),h=Math.max(2,Math.round(canvas.clientHeight*r));
 if(wide){w=16*Math.max(1,Math.round(w/16));h=w*9/16}
 if(canvas.width===w&&canvas.height===h)return;
 canvas.width=overlay.width=w;canvas.height=overlay.height=h;
 pen.setTransform(w/Math.max(1,canvas.clientWidth),0,0,h/Math.max(1,canvas.clientHeight),0,0);state.dirty=true;
 if(ready)trackUI()
}
function draw(){
 if(!ready||state.loading)return;
 const f=state.time*state.fps;
 if(state.mode==='motion'){
   world.seekClip(f,state.raw);
   for(let [side,el]of [['l',$('leftFoot')],['r',$('rightFoot')]]){
    let active=state.clip.info.support[side]?.some(([a,b])=>f>=a&&f<b);
    el.classList.toggle('planted',active);
    el.title=active?'支撑相':'摆动相'
   }
 }else world.seekScene(state.time);
 const view=camera(),options={effects:$('dust').checked};
 if($('film').checked){
  try{
   if(!film)film=new DynamicsFilm(world);
   film.render(()=>({...view,scale:1.52,fstop:5.6}),options)
  }catch(err){
   $('film').checked=false;film?.close();film=null;
   world.draw(view,options);message('当前显卡使用基础预演。'+err.message)
  }
 }else world.draw(view,options);
 if(state.playing)audio.update(state.time,state.rate*clock.speed(state.time),p=>((world.project(p)?.[0]??canvas.width*.5)/canvas.width-.5)*1.86);
 overlayDraw(state.time);
 armEditor.paint();
 const display=clock.display(state.time);
 bar.value=display;slide(bar);directorLock();
 $('now').textContent=ts(display);$('frame').textContent=(Math.round(display*state.fps)+1)+' / '+clock.frames+' 帧';
 for(let b of $('flags').children){
   let d=display-clock.display(Number(b.dataset.time));
   b.classList.toggle('at',Math.abs(d)<clock.end*8/Math.max(60,bar.offsetWidth));b.classList.toggle('passed',d>0)
 }
 state.dirty=false
}
function animate(now){
 if(state.playing&&ready&&!state.loading&&!document.hidden){
  let dt=Math.max(0,Math.min((now-lastTime)*.001,.133));
  let next=clock.display(state.time)+dt*state.rate;
  if(next>clock.end){
    if(state.loop)next=next%Math.max(.001,clock.end);
    else{next=clock.end;play(false)}
  }
  seek(clock.physical(next));state.frameTimes.push(now);
  while(state.frameTimes.length&&state.frameTimes[0]<now-1000)state.frameTimes.shift();
  if(now-lastLabel>793){
    let frames=state.frameTimes;
    $('fps').textContent=frames.length>4?Math.round((frames.length-1)*1000/(now-frames[0]))+' FPS':'WEBGL 2';
    lastLabel=now
  }
 }else if(state.frameTimes.length){state.frameTimes=[];$('fps').textContent='WEBGL 2'}
 lastTime=now;
 if(state.dirty&&ready&&!state.loading){
  try{draw()}catch(e){ready=false;fail(e)}
 }
 requestAnimationFrame(animate)
}
function saveAs(blob,name){
 if(!blob){message('导出文件为空');return}
 let a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=name;a.click();
 setTimeout(()=>URL.revokeObjectURL(a.href),2200)
}
function compare(raw){
 state.raw=raw;motionStats();faceControls();armEditor.toggle();state.dirty=true
}
function step(d){play(false);seek(clock.physical((Math.round(clock.display(state.time)*state.fps)+d)/state.fps))}
function snapshotView(){
 const frame=Math.round(state.time*state.fps),path=cameraBank();
 const pose=path.preview?path.get(frame):state;
 const params=Object.fromEntries(Array.from(document.querySelectorAll('#params input'),a=>[a.id.slice(5),Number(a.value)]));
 return {version:1,mode:state.mode,model:state.model,action:state.action,preset:state.preset,params,frame,at:state.time,arm_open:armEditor.active,arm_side:armEditor.side,
    pose:{yaw:pose.yaw,pitch:pose.pitch,dist:pose.dist,pan:pose.pan},follow:state.follow,raw:state.raw,
    expression:$('expression').value,amount:+$('expressAmount').value,iris:$('iris').value,light:+$('luminous').value,
    grip:$('grip').checked,trailCam:$('trailCam').checked,bones:$('bones').checked,trails:$('trails').checked,
    hits:$('hits').checked,dust:$('dust').checked,wide:$('wide').checked,film:$('film').checked,rate:state.rate}
}
function finishRestore(s){
 if(s.tempo)times.set(timeId(),new ShotClock(state.total,state.fps,s.tempo).spec);
 else times.delete(timeId());
 trackUI();
 $('wide').checked=s.wide===true;$('film').checked=s.film===true;resize();
 state.follow=s.follow;
 for(let k of ['bones','trails','hits','dust','grip','trailCam'])$(k).checked=s[k];
 if(state.mode==='motion'){
  $('grip').checked&&=!!state.clip.load?.rail;
  $('trailCam').checked&&=!!state.clip.info.terrain;
  $('expression').value=Object.hasOwn(ASSETS.face.presets,s.expression)?s.expression:'source';
  $('expressAmount').value=Number.isFinite(s.amount)?s.amount:78;
  $('iris').value=Object.hasOwn(ASSETS.face.irises,s.iris)?s.iris:'brown';
  $('luminous').value=Number.isFinite(s.light)?s.light:0;
  compare(s.raw)
 }
 if(Array.from($('speed').options).some(x=>+x.value===s.rate)){
  state.rate=s.rate;for(let x of $('speed').options)if(+x.value===s.rate)x.selected=true
 }
 Object.assign(state,s.pose);
 const path=new CameraTrack();
 for(let key of s.keys)if(key.frame<state.total)path.set(key.frame,key);
 path.history=[];path.preview=!!(s.enabled&&path.points.length);
 // Restore only this mode's camera bank. Other experiments stay intact.
 const old=cameraBank();
 for(const [id,current]of views)if(current===old)views.set(id,path);
 play(false);seek(Number.isFinite(s.at)?s.at:s.frame/state.fps);followMode();viewUI();
 message('已恢复 '+$('subject').textContent+(path.points.length?' · '+path.points.length+' 个机位':''),2400)
}
function restoreData(data){
 const s=data?.lab;
 const reject=()=>{throw Error('请选择本版动力学实验室导出的 JSON 文件')};
 if(s?.version!==1||!['motion','impact','ground'].includes(s.mode)||!Number.isInteger(s.frame))reject();
 if(!ASSETS.actors.some(x=>x.id===s.model)||!ASSETS.actions.some(x=>x.id===s.action))reject();
 if(s.mode!=='motion'){
  if(!cfg[s.mode].some(([id])=>id===s.preset))reject();
  if(s.preset==='relay'&&s.params&&!Object.hasOwn(s.params,'response'))s.params.response=0;
  for(const k of params[s.preset]){
   const n=s.params?.[k],row=settings[k];
   if(!Number.isFinite(n)||n<row[2]-.00001||n>row[3]+.00001)reject()
  }
 }
 function pose(p){
   if(!p||!Array.isArray(p.pan)||p.pan.length!==3||![p.yaw,p.pitch,p.dist,...p.pan].every(Number.isFinite)
         ||p.pitch<.01||p.pitch>1.56||p.dist<.2||p.dist>100||Math.abs(p.yaw)>1e5||p.pan.some(v=>Math.abs(v)>1000))reject();
   return {yaw:p.yaw,pitch:p.pitch,dist:p.dist,pan:p.pan.slice()}
 }
 const keys=data.camera_path?.keys??[];
 if(!Array.isArray(keys)||keys.length>2000)reject();
 if(data.pose_keys&&(!Number.isInteger(data.frames)||!Number.isFinite(data.fps)))reject();
 const restored={...s,pose_keys:data.pose_keys?ArmLayer.validate(data.pose_keys,data.frames,data.fps):[],
   arm_side:s.arm_side==='l'?'l':'r',tempo:data.tempo||null,pose:pose(s.pose),enabled:data.camera_path?.enabled&&!data.camera_path?.manual,
   keys:keys.map(k=>{if(!Number.isInteger(k.frame)||k.frame<0||k.frame>100000)reject();return {...pose(k),frame:k.frame}})};
 for(let key of ['follow','raw','grip','trailCam','trails','bones','dust','hits'])if(typeof s[key]!=='boolean')reject();
 $('model').value=s.model;$('action').value=s.action;
 mode(s.mode,true,restored)
}
function wire(){
 wireDirector();wireTempo();
 const expressions=Object.entries(ASSETS.face.presets).filter(([key,a])=>!ASSETS.avatar||ASSETS.morphs.some(k=>a[1][k]));
 fillSelect('expression',[['source','跟随动作'],...expressions.map(([key,a])=>[key,a[0]])]);
 fillSelect('iris',Object.entries(ASSETS.face.irises).map(([key,a])=>[key,a[0]]));
 for(let k of ['expression','expressAmount','iris','luminous'])$(k).oninput=faceControls;
 $('load').onclick=()=>$('readFile').click();
 $('readFile').onchange=async e=>{
  const file=e.target.files[0];e.target.value='';if(!file)return;
  try{
   if(file.size>32*1024*1024)throw Error('实验文件超过 32 MB');
   const data=JSON.parse((await file.text()).replace(/^\uFEFF/,''));
   restoreData(data)
  }catch(err){message(err instanceof SyntaxError?'无法读取 JSON 文件':err.message)}
 };
 if(ASSETS.avatar){
   $('model').disabled=true;
   $('model').title=ASSETS.avatar;
   const alert=document.createElement('p');
   alert.textContent='此页使用外部角色包 '+ASSETS.avatar+'。导出 JSON 后，在 scene 命令中用 --avatar 指定该文件。外部角色仅使用模型已有的表情和材质。模型授权与原始文件相同。';
   $('dialog').querySelector('article').prepend(alert)
 }
 fillSelect('model',ASSETS.actors.map(a=>[a.id,a.title+'　'+Math.round(a.height*100)+' cm']));
 fillSelect('action',ASSETS.actions.map(a=>[a.id,a.title]));
 $('model').onchange=()=>loadMotion({preserve:true,play:state.playing});
 $('action').onchange=()=>loadMotion({play:state.playing});
 $('preset').onchange=()=>{paramControls();physical({play:true})};
 $('run').onclick=()=>physical({play:true,preserve:true});
 $('defaults').onclick=()=>{
  times.delete(timeId());tempoPanel(false);
  if(state.mode==='motion'&&armEditor.track&&armEditor.markers.length){armEditor.backup();armEditor.update([])}
  $('expression').value='source';$('expressAmount').value=78;$('iris').value='brown';$('luminous').value=0;
  state.follow=true;state.raw=false;state.rate=1;$('speed').value='1';
  $('bones').checked=$('trails').checked=$('hits').checked=false;$('dust').checked=true;
  $('model').selectedIndex=0;$('action').selectedIndex=0;
  $('wide').checked=$('film').checked=false;resize();
  mode(state.mode,true)
 };
 $('modes').onclick=e=>{let el=e.target.closest('[data-mode]');if(el)mode(el.dataset.mode)};
 $('fixed').onclick=()=>compare(false);$('raw').onclick=()=>compare(true);
 $('prev').onclick=()=>step(-1);$('next').onclick=()=>step(1);
 $('play').onclick=()=>play(!state.playing);
 $('loop').onclick=e=>{
   e.currentTarget.classList.toggle('on',state.loop=!state.loop);
   e.currentTarget.setAttribute('aria-pressed',String(state.loop))
 };
 $('jump').onclick=()=>{
  play(false);let k=state.events.find(e=>e.second>state.time+.021)||state.events[0];
  if(k){seek(k.second);message(k.name+' · '+ts(clock.display(k.second)),800)}
 };
 $('speed').onchange=e=>{audio.cancel();state.rate=Number(e.target.value)};
 $('volume').onclick=async()=>{
  let button=$('volume');button.disabled=true;
  try{
   if(audio.active)audio.mute();else await audio.enable(SAMPLES);
   button.innerHTML=icon(audio.active?'sound':'mute');
   button.classList.toggle('on',audio.active);button.setAttribute('aria-pressed',String(audio.active));
   button.title=audio.active?'关闭声音':'启用碰撞和动作声音';
   if(audio.active&&!state.playing)play(true)
  }catch(e){message('声音载入失败，画面仍可使用');console.error(e.message)}
  finally{button.disabled=false}
 };
 $('reset').onclick=()=>{manualCamera();resetCamera()};
 $('trailCam').onchange=$('grip').onchange=()=>{
   if($('grip').checked||$('trailCam').checked)state.follow=true;
   resetCamera();followMode();viewUI()
 };
 $('camera').onclick=()=>{
   if($('grip').checked||$('trailCam').checked){$('trailCam').checked=$('grip').checked=false;resetCamera()}
  state.follow=!state.follow;state.pan=[0,0,0];followMode();viewUI();state.dirty=true;
  message(state.follow?'已切换为跟拍':'已切换为全程固定机位')
 };
 $('expand').onclick=async()=>{
  try{if(document.fullscreenElement)await document.exitFullscreen();else await document.querySelector('.screen').requestFullscreen()}
  catch{message('当前窗口不支持全屏')}
 };
 for(let k of ['bones','trails','hits','dust'])$(k).onchange=()=>state.dirty=true;
 bar.oninput=()=>{play(false);seek(clock.physical(Number(bar.value)))};
 canvas.oncontextmenu=e=>e.preventDefault();
 canvas.onpointerdown=e=>{canvas.setPointerCapture(e.pointerId);if(armEditor.start(e)){lastPos=null;return}lastPos=[e.clientX,e.clientY,e.button===2||e.shiftKey]};
 canvas.onpointermove=e=>{
   if(armEditor.move(e)||!lastPos||state.loading)return;
   manualCamera();
   let dx=e.clientX-lastPos[0],dy=e.clientY-lastPos[1];lastPos[0]=e.clientX;lastPos[1]=e.clientY;
   if(lastPos[2]){
    let rate=state.dist*36/(51.5*canvas.clientWidth);
    state.pan=add(state.pan,scale([Math.sin(state.yaw)*dx,-Math.cos(state.yaw)*dx,dy],rate))
   }else{
    state.yaw-=dx*.0081;state.pitch=clamp(state.pitch+dy*.0068,.053,1.483)
   }
   state.dirty=true
 };
 canvas.onpointerup=canvas.onpointercancel=canvas.onlostpointercapture=e=>{armEditor.end(e);lastPos=null};
 canvas.addEventListener('wheel',e=>{
   e.preventDefault();manualCamera();state.dist=clamp(state.dist*Math.exp(clamp(e.deltaY,-224,224)*.00114),$('grip').checked||state.action==='portrait' ? .47 : 1.15,23.);
   state.dirty=true
 },{passive:false});
 $('about').onclick=$('credits').onclick=()=>{play(false);$('dialog').showModal()};
 $('dismiss').onclick=()=>$('dialog').close();
 window.addEventListener('keydown',e=>{
    if(e.ctrlKey||e.altKey||e.metaKey||$('dialog').open||state.loading||['SELECT','INPUT'].includes(e.target.tagName))return;
    if(e.key===' '){e.preventDefault();play(!state.playing)}
    if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();step(e.key==='ArrowLeft'?-1:1)}
    if(e.key==='Home'){e.preventDefault();play(false);seek(0)}
 });
 document.addEventListener('visibilitychange',()=>{lastTime=performance.now();audio.cancel()});
 $('save').onclick=()=>{
   draw();
   const c=document.createElement('canvas');c.width=canvas.width;c.height=canvas.height;
   let g=c.getContext('2d');g.drawImage(canvas,0,0);g.drawImage(overlay,0,0);
   c.toBlob(b=>saveAs(b,$('subject').textContent+'-'+(1+Math.round(clock.display(state.time)*state.fps))+'.png'))
 };
 $('export').onclick=()=>{
  let info=state.clip?.info;
  const meta=state.mode==='motion'?{
   version:2,actor:world.actor.info.model,action:state.action,clip:ASSETS.actions.find(a=>a.id===state.action).clip,
   fps:state.fps,frames:state.total,events:info.events,details:info.details,support:info.support,
   solved:info.solved.stats,raw:info.raw.stats,terrain:info.terrain,pair:info.pair,kg:info.team?.kg,team:info.team,
   attribution:'ACCAD, The Ohio State University, Open Motion Project, https://accad.osu.edu/research/motion-lab/mocap-system-and-data CC BY 3.0 https://creativecommons.org/licenses/by/3.0/ (resampled and retargeted)'
  }:{...state.physical,config:state.file};
  if(state.mode!=='motion'&&state.preset==='relay'){
    const procedure=structuredClone(ASSETS.relay.params);
    procedure.props[0]=state.file.props[0];procedure.panels=state.file.panels;
    procedure.response={gain:state.physical.response.gain};
    meta.world=procedure;meta.action=ASSETS.relay.action;meta.actor=world.actor.info.model;
    meta.attribution='ACCAD, The Ohio State University, Open Motion Project. https://accad.osu.edu/research/motion-lab/mocap-system-and-data CC BY 3.0 https://creativecommons.org/licenses/by/3.0/ (retargeted and contact-edited)'
  }
  if(state.mode!=='motion'&&$('run').classList.contains('changed')){
   message('先重新模拟，再导出这组参数');return
  }
  meta.lab=snapshotView();
  if(armEditor.markers.length)meta.pose_keys=armEditor.markers;
  if(clock.spec)meta.tempo=clock.spec;
  if(ASSETS.avatar&&meta.actor){
    meta.avatar=ASSETS.avatar;meta.avatar_key=ASSETS.avatar_key
  }
  if(state.mode==='motion'&&state.action==='portrait'){
    meta.actor={...meta.actor,iris:meta.lab.iris,eye_light:meta.lab.light};
    meta.face_override={preset:meta.lab.expression,amount:meta.lab.amount/100}
  }
  const path=cameraBank(),route=path.samples(state.fps,state.total,(t,v)=>camera(t,v,true));
  if(route?.enabled)meta.camera_path=route;
  else{
   // A hand-positioned view is also a valid camera. Keep inactive keys available for editing.
   const frames=[];
   for(let i=0;i<state.total;i++){
    const view=camera(i/state.fps,state,true);
    frames.push([...view.eye,...view.aim,view.mm].map(v=>Number(v.toFixed(7))))
   }
   meta.camera_path={version:1,enabled:true,fps:state.fps,frames,keys:route?.keys??[],manual:true}
  }
  saveAs(new Blob([JSON.stringify(meta)],{type:'application/json'}),$('subject').textContent+'.json')
 };
 canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();ready=false;play(false);message('显卡上下文中断，等待恢复',0)});
 canvas.addEventListener('webglcontextrestored',()=>{world=new World(canvas);film=null;state.activeActor=null;mode(state.mode,true)});
 new ResizeObserver(resize).observe($('viewport'))
}
try{
 world=new World(canvas);
 wire();resize();
 const initial=location.hash.slice(1);
 if(ASSETS.actions.some(a=>a.id===initial))$('action').value=initial;
 const experiment=Object.keys(cfg).find(mode=>cfg[mode].some(([id])=>id===initial));
 if(experiment){
   const group=cfg[experiment];cfg[experiment]=[group.find(a=>a[0]===initial),...group.filter(a=>a[0]!==initial)];
   mode(experiment,true);cfg[experiment]=group
 }else mode('motion',true);
 requestAnimationFrame(animate);
 window.lab={
  get state(){return {mode:state.mode,displayTime:clock.display(state.time),displayFrames:clock.frames,ready:ready&&!state.loading,frames:state.total,
    time:state.time,fps:state.fps,playing:state.playing,actor:state.model,action:state.action,raw:state.raw,preset:state.preset}},
  get renderer(){return world},
  get replay(){return state.mode==='motion'?state.clip.info:state.physical},
  seek(t){play(false);seek(t);draw()},
  play:()=>play(true),pause:()=>play(false),reset:resetCamera
 }
}catch(e){fail(e)}
})();

