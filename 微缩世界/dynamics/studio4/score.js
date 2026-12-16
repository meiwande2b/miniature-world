'use strict';
// High-level staging shared by the editor and the no-browser CLI.
// A line is a succession of intentions. Timing, partners and spacing
// belong to the phrase, not the film camera or individual joint curves.
const Score4=(()=>{
 const director=typeof Arrange4==='undefined'?require('./arrange.js'):Arrange4;
 const arrange=q=>director.generate(q,table);
 const isBrief=a=>typeof a==='object'&&a&&['style','lead','seconds','seed'].some(k=>a[k]!=null);
 const table={
  watch:{title:'对峙',frames:22,travel:0,gap:1.54,alias:['试探','预备','停顿','停']},
  rush:{title:'进逼',frames:51,travel:1.75,gap:1.23,alias:['逼近','追打','进步连打','快进','压进','进攻','进退','进身连打']},
  flurry:{title:'连打',frames:44,travel:.62,gap:1.18,alias:['连击','短打','近身','近身拆招','抢进','接招','连环']},
  check:{title:'格挡反击',frames:36,travel:.36,gap:1.43,alias:['反打','反击','架开','回击']},
  weave:{title:'横移',frames:32,travel:.19,gap:1.48,alias:['换位','错步','侧移','闪身','斜进','横移闪身']},
  high:{title:'高踢',frames:46,travel:.12,gap:1.37,alias:['踢腿','起腿','高腿','起高腿','扫腿','鞭腿','回旋踢','高扫']},
  wheel:{title:'回身',frames:49,travel:.31,gap:1.40,alias:['转身','摆腿','转身摆腿','转身踢','旋身','旋踢','回身踢']},
  drive:{title:'侧踢',frames:53,travel:.82,gap:1.85,alias:['踢开','终结','侧身踢','重踢','踹开']},
  back:{title:'后撤',frames:32,travel:-.65,gap:1.65,alias:['退','退开','退让','撤步','后退','退步']},
  settle:{title:'退过线',frames:32,travel:-.47,gap:2.13,alias:['越线','退到线外','退过界','退到线后','退过红线','退到界外']},
  reset:{title:'收势',frames:24,travel:0,alias:['稳住','站稳','停稳','站定','收手','结束']}
 };
 const order=Object.keys(table);
 const response={watch:'观察',rush:'撤步应对',flurry:'拆招',check:'接招',weave:'跟进',high:'下潜',wheel:'避让',drive:'格挡后撤',back:'跟步',settle:'收步',reset:'还原'};
 // Half-open intervals in the editor's time base, shared by UI and automation.
 function tracks(request){
  const p=plan(request);
  return [0,1].map(actor=>p.seq.map((e,i)=>({
   title:actor===e.who?table[e.kind].title:response[e.kind],actor,initiative:e.who===actor,
   action:e.kind,first:e.start,stop:i===p.seq.length-1?p.frames:e.end
  })))
 }
 const defaultText='甲进逼，乙高踢，甲回身，乙连打，甲格挡反击，甲侧踢，乙退过线';
 function catalog(){
  return {format:'MiniatureActionCatalog',version:4,fps:30,actors:['甲','乙'],
   syntax:'用逗号分段，每段写角色、动作和可选的速度，如 乙横移×0.85。可传 text 或 beats，不可同时给。',
   example:defaultText,grounded:'设为 true 时使用前掌滚动、交替承重与错拍回应。未设置时保留旧工程节奏。',
   automatic:{example:'8秒，乙先手，步法为主，编号12',style:director.filmKeys,lead:['甲','乙'],seconds:[3,18],seed:[0,2147483647]},
   script:{beats:[{actor:1,action:'rush'},{actor:0,action:'weave',rate:.9},{actor:1,action:'reset'}]},
   ranges:{count:[1,32],frames:[15,1800],tempo:[.6,1.55],gap:[1.02,2.32],stride:[.62,1.32],lateral:[-1.2,1.2],
    origin:[-20,20],depth:[-8,8],angle:[-180,180],finish:[-12,12],beatRate:[.55,1.65],beatTravel:[-2.8,2.8]},
   actions:order.map(action=>({action,...table[action],partner:response[action]}))}
 }
 const byWord=new Map(order.flatMap(k=>[k,table[k].title,...table[k].alias].map(t=>[t,k])));
 const names={A:0,B:1,'甲':0,'乙':1,'左':0,'右':1,'沈青':0,'梁骁':1};
 const has=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
 const num=(v,min,max,name)=>{
  if(!Number.isFinite(v)||v<min||v>max)throw Error(name+' 范围为 '+min+' 到 '+max);
  return v
 };
 function parse(text){
  if(typeof text!=='string'||!text.trim()||text.length>640)throw Error('请写动作顺序');
  const blocks=text.trim().split(/[\s，,。、「」/；;→>+]+/).filter(Boolean);
  let who=0;
  return blocks.map((word,i)=>{
   const m=word.match(/^(甲|乙|左|右|A|B|沈青|梁骁)?(?:方|边)?(?:先|再|接着|随后)?(.+?)(?:[×x*](\d+(?:\.\d+)?))?$/);
   if(!m||!byWord.has(m[2]))throw Error('第 '+(i+1)+' 段无法识别「'+word+'」。可用 '+order.map(k=>table[k].title).join('、'));
   const action=byWord.get(m[2]);
   who=m[1]?names[m[1]]:action==='settle'?1-who:who;
   return {action,actor:who,rate:m[3]?Number(m[3]):1}
  })
 }
 function resolve(request){
  if(typeof request==='string')request={text:request};
  const brief=director.read(request?.text);
  if(!brief)return request;
  if(isBrief(request)||request.beats!=null)throw Error('请只写一组编排条件');
  return {...request,text:null,...brief}
 }
 function clean(request){
  request=resolve(request);
  if(!request||typeof request!=='object'||Array.isArray(request))throw Error('编排需要一行指令或参数');
  let a=request;
  if(isBrief(a)){
   if(a.text!=null||a.beats!=null)throw Error('自动编排与指定动作请分开使用');
   if(a.tempo!=null&&a.tempo!==1)throw Error('自动编排按秒分配节奏，请用 seconds 设置时长');
   a={...arrange(a),...a}
  }
  if(a.beats!=null&&a.text!=null)throw Error('请只指定一种输入，用 text 或 beats');
  const beats=a.beats??parse(a.text??defaultText);
  if(!Array.isArray(beats)||!beats.length||beats.length>32)throw Error('动作段数范围为 1 至 32');
  const cast=beats.map((b,i)=>{
   if(!b||typeof b!=='object'||!has(table,b.action))throw Error('第 '+(i+1)+' 段动作无效');
   const key=b.action,w=has(names,b.actor)?names[b.actor]:b.actor??0;
   if(w!==0&&w!==1)throw Error('表演者应选甲或乙');
   const entry={action:key,actor:w,rate:num(b.rate??1,.55,1.65,'分段速度')};
   if(b.travel!=null)entry.travel=num(b.travel,-2.8,2.8,'分段移动米数');
   return entry
  });
  const res={beats:cast,tempo:num(a.tempo??1,.6,1.55,'整体速度'),
   gap:num(a.gap??1.56,1.02,2.32,'起始间距'),stride:num(a.stride??1,.62,1.32,'步幅'),
   lateral:num(a.lateral??1,-1.2,1.2,'侧向幅度'),origin:num(a.origin??0,-20,20,'起始中心'),
   depth:num(a.depth??0,-8,8,'纵深'),angle:num(a.angle??0,-180,180,'方向')};
  if(a.origin==null){
   const phi=res.angle*Math.PI/180;
   let x=0,left=0,right=0;
   for(const v of cast){
    x+=(v.actor===1?-1:1)*(v.travel??table[v.action].travel*res.stride);
    left=Math.min(left,x);right=Math.max(right,x)
   }
   const center=(left+right)*.5;
   res.origin=num(-center*Math.cos(phi),-20,20,'起始中心');
   if(a.depth==null)res.depth=num(-center*Math.sin(phi),-8,8,'纵深')
  }
  if(a.finish!=null)res.finish=num(a.finish,-12,12,'结束中心');
  if(a.grounded!=null&&typeof a.grounded!=='boolean')throw Error('grounded 必须为布尔值');
  if(a.grounded)res.grounded=true;
  return res
 }
 const describe=plan=>plan.beats.map(b=>(b.actor?'乙':'甲')+table[b.action].title+(b.rate!==1?'×'+b.rate:'')).join('，');
 function plan(request){
  const data=clean(request),seq=[],p={f:0,x:0,y:0,g:data.gap};
  let signSide=1;
  for(const [index,b]of data.beats.entries()){
   const type=b.action,who=b.actor,s=who?-1:1,info=table[type];
   const n=Math.max(14,Math.round(info.frames/(data.tempo*b.rate)));
   const g=type==='settle'?Math.max(p.g+.26,info.gap):info.gap??p.g;
   // Free steps may reverse the drift. A captured turn has a marked
   // support side. A preceding sidestep must not invert its landing arc.
   const lateral=type==='wheel'||type==='high'?s*Math.abs(data.lateral):signSide*data.lateral;
   const delta=type==='weave'?.49:type==='rush'?.22:type==='high'?.19:type==='wheel'?.28:0;
   const next={f:p.f+n,g,x:p.x+(b.travel??info.travel*data.stride)*s,y:p.y+delta*lateral};
   if(type==='weave'||type==='wheel')signSide*=-1;
   seq.push({kind:type,index,who,start:p.f,end:next.f,n,a:{...p},b:{...next}});
   Object.assign(p,next)
  }
  if(data.finish!=null){
   const d=data.finish-p.x;
   if(Math.abs(d)>Math.min(3.5,seq.length*.57))throw Error('终点超出本段步数可覆盖的范围，请增加进退动作');
   for(const seg of seq)for(const v of [seg.a,seg.b])v.x+=d*v.f/p.f
  }
  if(p.f+1>1800)throw Error('编排超过 60 秒，请缩短动作或分段');
  return {...data,seq,frames:p.f+1,displayText:describe(data)}
 }
 function apply(doc,request,opts={}){
  request=resolve(request);
  const p=plan(request),cfg=clean(p),people=doc.units.filter(v=>v.kind==='human');
  if(people.length!==2||people.some(p=>p.visible===false))throw Error('请选择双人场景');
  if(people.some(actor=>actor.shots?.some(s=>s.action==='team')))throw Error('请先结束搬运片段或新建双人过招');
  const axis=p.angle*Math.PI/180,dx=Math.cos(axis),dy=Math.sin(axis);
  doc.frames=p.frames;
  for(const [i,actor]of people.entries()){
   const s=i?1:-1;
   actor.position=[p.origin+s*dx*p.gap*.5,p.depth+s*dy*p.gap*.5,0];
   actor.yaw=(p.angle+180*i+540)%360-180;
   actor.performance={mode:'duet',routine:cfg,lead:!i,side:'r',partner:people[1-i].id,
    autoHands:false,energy:1,start:0,rate:1,shoulder:1,body:1,hair:true,cloth:true};
   if(actor.shots?.length===1)actor.shots[0].frames=p.frames
  }
  doc.frame=Math.min(p.frames-1,opts.frame??Math.round(p.seq[0].n*.44));
  doc.tempo=null;doc.linePlan=cfg;
  if(isBrief(request))doc.direction=director.normalize(request);
  else delete doc.direction;
  if(opts.camera!==false)doc.camera=camera(p,doc.camera);
  return doc
 }
 function camera(p,base){
  const phi=p.angle*Math.PI/180,dx=Math.cos(phi),dy=Math.sin(phi);
  const samples=[...p.seq.map(v=>v.a),p.seq.at(-1).b];
  const keys=samples.map((f,i)=>{
   const extra=i===0?0:i===samples.length-1?2:Math.sin(i*1.31)*4;
   return {frame:f.f,yaw:phi+(-83+extra)*Math.PI/180,pitch:(5-i*.14)*Math.PI/180,dist:5.15+Math.max(0,f.g-1.35)*.39,mm:45,focus:0,
    pan:[p.origin+dx*f.x-dy*f.y,p.depth+dy*f.x+dx*f.y,.922]}
  });
  const {frame,...a}=keys[0];return {...base,...a,keys,anchor:'world',framing:'off',tracking:1,fstop:1.56,scale:2.28}
 }
 return {parse,plan,clean,apply,describe,camera,table,order,defaultText,tracks,response,catalog,arrange}
})();
if(typeof module!=='undefined'&&module.exports)module.exports=Score4;

