'use strict';
// Paired movement phrases. A cue is in a performer's own frame (+X forward,
// +Y left). Locomotion and response are sampled on the same source clock.
// Input clips have been neutralised once from the credited optical markers.
const Choreo4=((R,F,A,S,raw)=>{
 const {O,X,Y,Z,I,D,axis,euler,mul,inv,rotate,blend,vec,mix,unit,scale,sub,len,dist,
  clamp,lerp,step,smooth,weight,dot,cross,sign,sides,bindPose,point,fk,limb,handFrame}=R;
 const turn=(y,p=0,r=0)=>euler(D*y,D*p,D*r);
 const pulse=(t,a,w)=>Math.exp(-(((t-a)/w)**2));
 const Q=(q,t,f=1)=>blend(q,t,clamp(f));
 const mirror=v=>v.length===4?[v[0],-v[1],v[2],-v[3]]:[v[0],-v[1],v[2]];
 const source=new Map();
 function sample(id,at,reflect=false){
  if(!source.has(id)){
   const [first,data]=raw[id];source.set(id,{first,data:data.map(a=>a.map(x=>x*.0001))})
  }
  const {first,data}=source.get(id),f=clamp((at-first)*.5,0,data.length-1);
  const i=Math.floor(f),a=data[i],b=data[Math.min(data.length-1,i+1)],w=f-i;
  const m=(j,k=3)=>{
   const l=a.slice(j,j+k),r=b.slice(j,j+k);
   const val=k===4?R.normalized(blend(l,r,w)):mix(l,r,w);
   return reflect?mirror(val):val
  };
  const out={root:m(0),pel:m(3,4),back:m(7,4),head:m(11,4)};
  for(const s of sides){
   const off=(s==='l')!==reflect?15:31;
   out[s]={ankle:m(off),shoe:m(off+3,4),knee:m(off+7),upper:m(off+10),lower:m(off+13)}
  }
  return out
 }
 const kicks={
  high:{clip:'g10',flip:true,knots:[[0,17],[.19,52],[.38,82],[.49,101],[.56,112],[.76,151],[1,209]],at:.49},
  wheel:{clip:'g20',flip:true,knots:[[0,22],[.18,47],[.32,71],[.45,99],[.519,115],[.68,140],[.84,164],[1,192]],at:.519},
  drive:{clip:'g2',flip:true,knots:[[0,45],[.21,88],[.391,121],[.474,139],[.56,154],[.72,186],[1,255]],at:.474}
 };
 // beat, character (0 initiator / 1 partner), side, vertical offset, arc, strength
 const trades={
  rush:[[.235,0,'r',.044,'jab',.69],[.42,0,'l',-.038,'cross',.82],[.623,1,'r',.086,'arc',.87],[.819,0,'r',-.122,'jab',1]],
  flurry:[[.164,0,'l',.025,'cross',.76],[.32,0,'r',-.125,'jab',.67],[.466,1,'r',.016,'arc',.86],[.639,0,'l',-.083,'cross',.89],[.814,0,'r',.073,'jab',1]],
  check:[[.24,1,'r',.068,'jab',.69],[.52,0,'l',-.12,'cross',.79],[.743,0,'r',.098,'arc',1.14]],
  weave:[[.414,1,'l',.071,'miss',.71]]
 };
 // Leave space after a pair of quick contacts. The partner has time
 // to change feet and the sound pass shares the displaced accents.
 const accents={rush:[.192,.36,.635,.847],flurry:[.147,.287,.519,.709,.846],
   check:[.199,.445,.756],weave:[.44]};
 const schedule=new WeakMap();
 function cueSheet(request){
  if(schedule.has(request))return schedule.get(request);
  const score=S.plan(request);
  score.cues=[];
  for(const v of score.seq){
   const st=v.kind;
   if(score.grounded)v.grounded=true;
   v.marks=(trades[st]||[]).map(([t,p,s,z,style,power],i)=>({
    t:v.grounded?accents[st][i]:t,who:p?v.who^1:v.who,s,z,style,
    power:v.grounded?power*(i===0?.77:i===1?.92:1):power}));
   if(Object.hasOwn(kicks,st)){
    v.kick=kicks[st];
    v.sample=A.trajectory(v.kick.knots);
    v.marks.push({t:v.kick.at,who:v.who,s:st==='wheel'?'l':'r',z:0,style:st,power:st==='drive'?1.29:1.02,leg:true})
   }
   for(const m of v.marks)score.cues.push({...m,frame:Math.round(v.start+m.t*v.n)})
  }
  schedule.set(request,score);return score
 }
 function find(score,f){
  const t=clamp(f,0,score.frames-1),v=score.seq.find(x=>x.end>=t)||score.seq.at(-1);
  return {v,u:clamp((t-v.start)/v.n)}
 }
 // Preview a raised arc against the partner's head centre in the solved
 // pose. Both bodies use their actual rig length and footwear. Only the
 // responding character's root is adjusted, before the vertical envelope
 // and IK are solved, so the planted foot remains in place.
 function anticipate(a,b){
  if(!a.spec.routine||!b.spec.routine)return;
  const continuous=a.spec.routine.grounded&&b.spec.routine.grounded;
  if(continuous)for(const c of [a,b]){
   c.intent=null;c.handPath=null;c.heightPath=null;c.avoidance={}
  }
  previewSpacing(a,b);
  if(continuous&&a.u.performance?.start===b.u.performance?.start&&a.u.performance?.rate===b.u.performance?.rate)
   prepareHands(a,b)
 }
 function previewSpacing(a,b){
  const spans=cueSheet(a.spec.routine).seq.filter(v=>v.kind==='high'||v.kind==='wheel');
  if(!spans.length)return;
  const live=[a,b],test=live.map(c=>({...c,previous:{},avoidance:{},heightPath:null}));
  for(const c of live)c.avoidance={};
  const frame=(c,f)=>{
   const d={t:f/30,shapes:{},feet:{},targets:[]};
   compose(c,d);legs(c,d);return d.p
  };
  function gap(a,b,p){
   const v=sub(b,a);
   return dist(p,vec(a,v,clamp(dot(sub(p,a),v)/Math.max(1e-8,dot(v,v)))))
  }
  for(const v of spans){
   const i=v.who,j=1-i,s=v.kind==='wheel'?'l':'r',r=test[j];
   const radius=.111*r.H+.08*test[i].H;
   let last,best=Infinity,at;
   for(let f=Math.floor(v.start+.31*v.n);f<=Math.ceil(v.start+.696*v.n);f++){
    const u=frame(test[i],f),q=frame(r,f);
    const x=[u['calf_'+s].p,u['foot_'+s].p,u['ball_'+s].p,point(q,'head',scale([.004,0,.099],r.H))];
    for(let t of (last?[.5,1]:[1])){
     const [k,h,z,p]=t===1?x:x.map((n,k)=>mix(last[k],n,t));
     const d=Math.min(gap(k,h,p),gap(h,z,p));
     if(d<best){best=d;at=f-1+t}
    }
    last=x
   }
   if(best<radius){
    const back=clamp(.015+1.41*(radius-best),.015,.154);
    live[j].avoidance[v.index]={at,back,down:Math.min(.102,back*.704)}
   }
  }
  for(let j=0;j<2;j++)if(!Object.keys(live[j].avoidance).length){
   live[j].heightPath=test[j].heightPath;
   live[j].intent=test[j].intent
  }
 }
 // Foot placement is planned in stage space, independent of screen motion.
 const STANCE={r:[.248,-.121,11],l:[-.263,.129,56]};
 function passingStep(v,s,key,b,ptr,stride,begin,end,distance,reverse,move){
  const [x,y,yaw]=STANCE[s],dir=sign(s),first=key?0:1;
  const t=move?2*b-first:0;
  // Load the rear shoe *before* the leading foot plants. The ball stays
  // put through takeoff, and the new foot has weight before the next lift.
  const amplitude=clamp(.38+distance*.91,.45,1);
  const off=key?.089:.043,down=key?.91:.895;
  const a=clamp((t-off)/(down-off)),f=smooth(a),arc=Math.sin(Math.PI*a);
  const lift=amplitude*(key?11:21)*weight(t,key?0:-.52,key?.19:.128,.225,.674);
  const seat=(reverse?9:key?-6:7)*amplitude*weight(t,.477,.828,.896,1);
  const pitch=(lift+seat)*D;
  const q=(ptr+f)/stride,pos=mix(begin,end,q);
  const outside=v.kind==='weave',height=(outside?.073:.039)+.064*distance;
  const raised=arc**1.4;
  const drift=dir*(outside?.092:.034+.014*distance)*raised;
  const angle=yaw+dir*(outside?-14:key?6:-8)*raised;
  // Two lead feet are on adjacent tracks. Give the moving trouser hems
  // their own lanes at mid-phrase, blending only during the free step.
  const lane=v.kind==='rush'&&s==='r'?v.clearance*(reverse?1.71:1)*Math.sin(Math.PI*q):0;
  const anchor=[pos[0]+x,pos[1]+y+drift-lane,0];
  return {base:anchor,rot:turnShoe(angle,pitch),pitch,
    z:raised*clamp(height,.033,.115)*(1+.16*Math.sin(2*Math.PI*a)),
    plant:t<=off||t>=down,index:ptr+Number(a>=.5),yaw,knee:null,
    bend:Math.max(0,pitch)*(.93-.51*raised),rolling:true}
 }
 function path(v,idx){
  const polarity=idx?-1:1,lead=v.who===idx;
  const begin=[polarity*v.a.x+(v.gap-v.a.g)/2,polarity*v.a.y,0];
  const end=[polarity*v.b.x+(v.gap-v.b.g)/2,polarity*v.b.y,0];
  const dv=sub(end,begin),length=len(dv),k=v.kind;
  const stride=length>1.54?3:length>.72?2:1;
  const reverse=dv[0]<0,inside=v.grounded&&k==='weave'&&Math.abs(dv[1])>Math.abs(dv[0])?
   (dv[1]>0?'l':'r'):reverse?'l':'r';
  const move=length>.012;
  let lo=.026,hi=.946;
  if(k==='rush'&&!lead)lo=.133;
  if(k==='drive'&&!lead)lo=.485;
  if(k==='settle'&&!lead)hi=.625;
  if(k==='check'&&!lead)lo=.457;
  if(k==='flurry')lo=lead?.045:.132;
  if(k==='high'&&!lead){lo=.11;hi=.837}
  if(k==='wheel'&&!lead){lo=.144;hi=.874}
  const phase=clamp((v.u-lo)/(hi-lo));
  const timing=v.grounded?phase-(lead?.039:.022)*Math.sin(phase*2*Math.PI):phase;
  const a=timing*stride,ptr=Math.min(stride-1,Math.floor(a)),b=a-ptr;
  const advance=x=>clamp(x/stride);
  const hip=move?(ptr+b-.044*Math.sin(4*b*Math.PI))/stride:0;
  const xy=mix(begin,end,hip);
  const feet={};
  for(const s of sides){
   const [x,y,yaw]=STANCE[s],key=s===inside;
   if(v.grounded){
    feet[s]=passingStep(v,s,key,b,ptr,stride,begin,end,length/stride,reverse,move);
    continue
   }
   const a=move?clamp((b-(key?0:.505))/.495):0;
   const q=advance(ptr+smooth(a)),h=Math.sin(a*Math.PI)**1.26;
   const h0=length/stride,turn=v.kind==='weave'?-10*sign(s):sign(s)*5;
   const p=mix(begin,end,q);
   const loaded=a<=.001||a>=.999;
   const toe=loaded?0:Math.sin(2*Math.PI*a)*.223+.097*h;
   feet[s]={base:[p[0]+x,p[1]+y+sign(s)*(.019+.012*h0)*h,0],
    rot:turnShoe(yaw+turn*h,toe),pitch:toe,z:h*clamp(.043+.061*h0,.04,.103),plant:loaded,
    index:Math.round(q*stride),yaw,knee:null}
  }
  const transfer=move?Math.sin(Math.PI*2*b)*(inside==='l'?-1:1)*step(0,.08,v.u)*step(1,.9,v.u):0;
  return {begin,end,dv,xy,feet,b,reverse,phase,transfer,lead,stride}
 }
 const turnShoe=(yaw,toe)=>euler(yaw*D,toe,0);
 const normZ=(q)=>Math.atan2(rotate(q,X)[1],rotate(q,X)[0]);
 const ready=(side,time)=>[.015+Math.sin(time*4.2)*.007,side*.016,.86+.012*Math.sin(time*6.83)];
 const w=(u,m,on,off)=>weight(u,m-on,m,m+.008,m+off);
 function stage(ctx,f){
  const info=ctx.sequence??=cueSheet(ctx.spec.routine);
  const {v:segment,u}=find(info,f),v={...segment,u,gap:info.gap};
  if(v.grounded){
   const cloth=ctx.r.envelope||{},rim=cloth.calf_r_rim||cloth.calf?.slice(2)||[];
   v.clearance=clamp(Math.max(.078,...rim)-.042*ctx.H,.032*ctx.H,.084*ctx.H)
  }
  const id=ctx.spec.lead===false?1:0;
  const m=path(v,id);return {v,u,id,m}
 }
 // The changeover is part of a phrase. Time-warp the real body attitude
 // and keep airborne foot orientation in 3D through a full turn.
 function legBeat(c,d,body){
  const {v,u,m}=d.flow,k=v.kick;
  const q=sample(k.clip,v.sample(u)[0],k.flip),pre=sample(k.clip,k.knots[0][1],k.flip),
   after=sample(k.clip,k.knots.at(-1)[1],k.flip);
  const active=weight(u,0,.155,.80,1),roll=weight(u,.058,.257,.76,.985),gear=v.kind;
  const orient=gear==='wheel'?-.037:gear==='high'?-.087:-.124;
  const adjust=axis(Z,orient);
  const point=(Q,foot=null)=>{
   const a=foot?Q[foot].ankle:Q.root;
   const x=rotate(adjust,sub(a,pre.root));
   return [x[0],x[1],a[2]]
  };
  const final=point(after),offset=[m.dv[0]-final[0],m.dv[1]-final[1],0];
  // Keep the incoming hip and timing of the recovery. Whole-floor
  // translation is absorbed by the last steps, not the supporting sole.
  const close=step(.57,.985,u);
  const hip=vec(vec(m.begin,point(q)),offset,close);
  hip[2]+=.008;
  if(gear==='drive')hip[0]-=.063*roll;
  if(gear==='high')hip[0]-=.085*roll;
  body.hip=mix(body.hip,hip,active);
  body.pel=Q(body.pel,mul(adjust,q.pel),active);
  body.back=Q(body.back,mul(adjust,q.back),active);
  body.face=Q(body.face,mul(adjust,q.head),active*(gear==='wheel'?1:.61));
  body.spin=gear==='wheel'?weight(u,.083,.218,.362,.532):0;
  body.natural={q,adjust,active};
  for(const s of sides){
   const toe=q[s],a=m.feet[s],b=point(q,s),start=point(pre,s),end=point(after,s);
   const [x,y]=STANCE[s];
   const extra=gear==='drive'?-.063:gear==='high'?-.085:0;
   const ramp=gear==='drive'?.30:gear==='high'?.237:.21;
   const fly=gear==='wheel'?s==='l':s==='r';
   const g=step(0,ramp,u),l=step(fly?.661:.714,.989,u);
   const pt=vec(m.begin,b);
   pt[0]+=(x-start[0])*(1-g)+extra*roll+(x+m.dv[0]-end[0])*l;
   pt[1]+=(y-start[1])*(1-g)+(y+m.dv[1]-end[1])*l;
   pt[2]=b[2];
   const fq=mul(adjust,toe.shoe);
   const sw=weight(u,.006,.15,.815,.986);
   const knee=rotate(adjust,toe.knee);
   const airborne=fly&&u>.31&&u<.684;
   const forward=rotate(fq,X),heel=rotate(fq,[-.04,0,-.071]),tip=rotate(fq,[.16,0,-.047]);
   const clearance=pt[2]+Math.min(heel[2],tip[2]);
   const on=(!airborne&&clearance<.034);
   const z0=on?0:Math.max(0,clearance-.010);
   a.capture={point:pt,rot:fq,amount:sw,clearance:z0,knee,fly,active};
   if(sw>.49)a.plant=on;
   a.index='k'+s
  }
 }
 // The clock spans the whole routine, including the anticipations at
 // phrase boundaries. Only the intended positions are conditioned here.
 // Contact, reach, joint limits, clearance and manual controls run later.
 const curves=()=>typeof Continuity4!=='undefined'?Continuity4:require('./continuity.js');
 function prepareBody(c,score){
  const {curve}=curves(),rows=[],feet={l:[],r:[]};
  for(let i=0;i<score.frames;i++){
   const d={t:i/30,shapes:{}};
   bodyFrame(c,d);
   rows.push(d.chest);
   for(const s of sides)feet[s].push(ankleGoal(c,d,s))
  }
  const paths={hip:curve(rows.map(r=>r.hip),{curvature:.041}),feet:{}};
  for(const k of ['pel','back','face'])paths[k]=curve(rows.map(r=>r[k]),{rotation:true,curvature:.036});
  for(const s of sides){
   const f=feet[s],pins=f.map(v=>v.on);
   // Condition height relative to the moving sole. A planted toe/heel
   // remains exact even while the other foot changes direction.
   paths.feet[s]={
    p:curve(f.map(({q,rot})=>[q[0],q[1],q[2]-F.sole(c,s,rot)]),{pins,curvature:.027}),
    q:curve(f.map(v=>v.rot),{pins,rotation:true,curvature:.031})
   }
  }
  c.intent=paths
 }
 function prepareHands(a,b){
  const actors=[a,b],{curve}=curves(),tracks=actors.map(()=>({l:[],r:[]}));
  const scores=actors.map(c=>c.sequence??=cueSheet(c.spec.routine));
  if(scores[0].frames!==scores[1].frames)return;
  for(let i=0;i<scores[0].frames;i++){
   const pair=actors.map(c=>{
    const d={context:c,t:i/30,shapes:{}};
    compose(c,d);
    R.shift(c.r,d.p,'pelvis',[0,0,c.heightPath[i]-d.p.pelvis.p[2]]);
    d.shoulders={l:d.p.upperarm_l.p,r:d.p.upperarm_r.p};
    return d
   });
   for(const [id,c] of actors.entries())for(const s of sides){
    const cmd={},d=pair[id];
    arm(c,d,s,cmd,pair[1-id]);
    const shoulder=d.shoulders[s];
    tracks[id][s].push({target:sub(cmd.target,shoulder),pole:sub(cmd.pole,shoulder)})
   }
  }
  for(const [id,c] of actors.entries()){
   c.handPath={};
   for(const s of sides){
    const rows=tracks[id][s],pins=[];
    for(const e of scores[id].cues)if(!e.leg&&(e.who===id?e.s===s:e.s!==s))pins[e.frame]=true;
    c.handPath[s]={target:curve(rows.map(v=>v.target),{pins,curvature:.034}),
     pole:curve(rows.map(v=>v.pole),{curvature:.04})}
   }
  }
 }
 function compose(c,d){
  if(!c.heightPath){
   const p=c.sequence??=cueSheet(c.spec.routine);
   if(p.grounded&&!c.intent)prepareBody(c,p);
   const heights=[];
   for(let i=0;i<p.frames;i++){
    const init={t:i/30,shapes:{}};
    bodyFrame(c,init);heights.push(legs(c,init,true))
   }
   // Anticipate a long step so the hip doesn't drop one frame before
   // contact. The vertical envelope never lengthens the supporting leg.
   for(let i=1;i<heights.length;i++)heights[i]=Math.min(heights[i],heights[i-1]+.036*c.H);
   for(let i=heights.length-2;i>=0;i--)heights[i]=Math.min(heights[i],heights[i+1]+.036*c.H);
   c.heightPath=c.intent?curves().below(heights):heights.map((h,i)=>Math.min(h,[-2,-1,0,1,2].reduce((v,o,j)=>v+heights[clamp(i+o,0,heights.length-1)]*[1,3,6,3,1][j]/14,0)))
  }
  bodyFrame(c,d)
 }
 function bodyFrame(c,d){
  const {r,u,y,H}=c,f=d.t*30;
  const pth=d.flow=stage(c,f),{v,u:t,id,m}=pth;
  const {lead,xy,transfer,feet}=m;
  const guard=ready(id?1:-1,d.t+id*.216),accent=weight(t,0,.15,.83,1);
  const moving=len(m.dv)>.012?1:0;
  const role=lead?1:-1,gear=v.kind;
  const body={hip:vec(xy,guard),pel:turn(34,5),back:turn(27,7),face:turn(1,6),spin:0};
  const gaitTime=(m.reverse?240:68)+(m.reverse?105:108)*m.phase;
  const walk=sample(m.reverse?'w6':'w4',gaitTime);
  const lateral=gear==='weave'?sample(m.dv[1]<0?'w10':'w9',61+t*138):null;
  const gait=lateral||walk;
  body.hip[1]+=(v.grounded?.052:-.032)*transfer;
  body.hip[2]+=(gait.root[2]-.865)*.68*accent*moving+.016*transfer*transfer-.016*accent;
  body.pel=mul(turn(transfer*6,1,transfer*3),Q(body.pel,gait.pel,.49*accent*moving));
  body.back=mul(turn(-transfer*8,2.5*accent,transfer*3),Q(body.back,gait.back,.304*accent*moving));
  body.face=turn(4+6*transfer,5+accent*2,-2.4*transfer);
  if(v.kick&&lead)legBeat(c,d,body);
  if(v.grounded&&!(v.kick&&lead)){
   const load=accent*moving*Math.sin(2*Math.PI*m.b);
   body.hip[2]-=accent*moving*.011*(1+Math.cos(4*Math.PI*m.b));
   body.pel=mul(turn(4*transfer,0,-3.5*load),body.pel);
   body.back=mul(turn(-3*transfer,1.6*load,2*load),body.back)
  }
  let tension=.18,hit=0,openness=0;
  const poses=d.moves=[];
  const scaleTime=v.n/30;
  if(v.kick&&!lead){
   const mid=v.kick.at;
   if(gear!=='drive'){
    const take=weight(t,mid-.296,mid-.085,mid+.149,mid+.412);
    const evade=sample('w21',clamp(135+(t-mid)*228,72,213));
    const waiver=gear==='high'?1:-1;
    const response=c.avoidance?.[v.index];
    body.hip[0]-=take*((gear==='wheel'?.126:.215)+(response?.back||0));
    body.hip[1]+=take*waiver*.079;
    body.hip[2]=lerp(body.hip[2],Math.min(.615,evade.root[2]-.099)-(response?.down||0)/H,take);
    if(response)body.tuck=response.back*take;
    body.pel=Q(body.pel,turn(33,17,waiver*13),take);
    body.back=Q(body.back,mul(turn(-12,gear==='high'?11:16,waiver*12),evade.back),take);
    body.face=Q(body.face,turn(5,-6,-waiver*13),take);
    body.duck=take;
    tension+=.63*take
   }else{
    const brace=weight(t,.199,.432,.587,.762),shock=pulse(t,.56,.069)+.36*pulse(t,.718,.105);
    body.hip[0]-=.382*step(.157,.482,t)*step(.703,.524,t);
    body.hip[2]-=.043*brace+.069*shock;
    body.back=mul(turn(-16*brace,-21*shock,7*shock),body.back);
    body.face=mul(turn(12*shock,-18*shock,4*shock),body.face);
    body.brace=brace;hit=shock*.87;
    tension+=.36*brace
   }
  }
  if(gear==='settle'){
   const fall=weight(t,.012,.301,.411,.897);
   if(lead){
    body.hip[2]-=.145*fall;
    body.pel=mul(turn(9*fall,13*fall),body.pel);
    body.back=mul(turn(5*fall,18*fall,9*fall),body.back);
    body.face=mul(turn(-6*fall,9*fall),body.face);
    tension+=.4*fall
   }
   body.drop=step(.47,.999,t)*(lead?.38:.45);
   if(v.grounded&&v.index===c.sequence.seq.length-1){
    const exhale=step(lead?.38:.52,.992,t);
    const glance=lead?weight(t,.19,.56,.77,1):0;
    body.drop=(lead?.77:.70)*exhale;
    body.hip[2]+=.038*exhale;
    body.pel=Q(body.pel,turn(24,3),exhale*.54);
    body.back=Q(body.back,turn(16,4),exhale*.73);
    body.face=mul(turn(-8*glance,23*glance,2.5*glance),body.face);
    body.glance=glance;
    tension-=.116*exhale
   }
  }
  for(const event of v.marks){
   if(event.leg)continue;
   const {t:at,s,style,power}=event;
   const action=event.who===id,far=style==='miss';
   const early=Math.min(.19,.231/scaleTime),late=Math.min(.19,.235/scaleTime);
   const peak=action?w(t,at,early*.79,late):w(t,at,early*.89,late);
   const wind=w(t,at-early*.71,early*.49,early*.71);
   const shock=v.grounded?pulse(t,at+1.65/v.n,2.22/v.n)*step(at-.041,at+.019,t)*(far?0:Math.min(1.16,power+.11)):pulse(t,at+.063,.067),decay=weight(t,at-.077,at,at+.037,at+late);
   const ease=weight(t,at-early,at-.033,at+.034,at+late);
   const z=event.z;
   const arm=action?s:(s==='r'?'l':'r');
   const track=action?(style==='arc'?'e6':s==='r'?'e2':'e3'):(arm==='l'?'w15':'w16');
   const src=sample(track,clamp((style==='arc'&&action?139:action?101:103)+(t-at)*scaleTime*210,51,159));
   const twist=(arm==='r'?1:-1);
   if(action){
    body.hip[0]+=.068*peak-.024*wind;
    body.hip[2]+=.021*peak-.046*wind;
    if(v.grounded){
     const push=w(t,at-1.75/v.n,early*.7,late*.93);
     body.hip[0]+=.029*push;
     body.hip[1]-=twist*.024*(push-wind*.65);
     body.pel=mul(turn(9*twist*(push-.77*wind),2*push),body.pel)
    }
    body.pel=Q(body.pel,src.pel,(s==='r'?.41:.51)*ease);
    body.back=Q(body.back,src.back,.27*ease);
    body.back=Q(body.back,turn(s==='r'?43:-26,10+4*wind,twist*4),ease*.63);
    body.back=mul(turn(twist*(-12*wind+5*peak),8*peak-5*wind,-twist*4*peak),body.back);
    body.face=mul(turn(6*twist*peak,3*peak,-twist*5*peak),body.face);
    tension+=.41*peak
   }else{
    body.pel=Q(body.pel,src.pel,.24*ease);
    body.back=Q(body.back,src.back,.27*ease);
    body.hip[0]-=.023*decay+.044*shock;
    body.hip[1]+=.045*shock*twist;
    body.hip[2]-=.042*peak+.022*shock;
    body.back=mul(turn(twist*12*shock,-9*shock,twist*6*shock),body.back);
    body.face=mul(turn(twist*(7*peak+17*shock),-10*shock,-twist*8*shock),body.face);
    if(far){
     const slip=v.grounded?weight(t,at-.307,at-.036,at+.068,at+.363):decay;
     const side=v.grounded?(m.dv[1]>0?1:-1):1;
     body.hip[1]+=(v.grounded?.078:.23)*side*slip;body.hip[2]-=.124*slip;
     body.back=mul(turn(-14*slip,8*slip,16*side*slip),body.back)
    }
    hit+=shock*power*.73
   }
   if(peak>.0001||wind>.0001||decay>.0001)poses.push({event,arm,action,peak,wind,shock,decay,src,far,early,late})
  }
  if(gear==='reset')body.drop=step(0,1,t)*.79;
  if(c.intent)for(const k of ['hip','pel','back','face'])body[k]=c.intent[k](f);
  d.directed=true;d.chest=body;d.phase=f;d.feet4=feet;
  const origin=c.local([body.hip[0],body.hip[1],0]);
  d.origin=origin;
  const p=d.p=bindPose(r,origin,y);
  p.pelvis.p=vec(origin,Z,body.hip[2]*H);
  p.pelvis.R=mul(y,body.pel);p.spine_03.R=mul(y,body.back);
  // Distribute the turn through the pelvis, lumbar region and sternum.
  p.spine_01.R=mul(y,Q(body.pel,body.back,.315));
  p.spine_02.R=mul(y,Q(body.pel,body.back,.654));
  p.head.R=mul(y,body.face);
  p.neck_01.R=Q(p.spine_03.R,p.head.R,.58);
  for(const s of sides){
   p['clavicle_'+s].R=mul(p.spine_03.R,turn(-sign(s)*5,0,sign(s)*(3.6+tension*4)));
   for(const name of ['upperarm_','lowerarm_','hand_'])p[name+s].R=p['clavicle_'+s].R;
   for(const name of ['thigh_','calf_','foot_','ball_'])p[name+s].R=p.pelvis.R
  }
  for(const k of r.names)if(k.startsWith('eye_')||k.startsWith('tail_'))p[k].R=p.head.R;
  fk(r,p);
  const active=v.kick&&lead?pulse(t,v.kick.at,.114):0;
  const blink=pulse(d.t%2.7,1.51+id*.64,.048)+.86*hit**2;
  Object.assign(d.shapes,{focus:clamp(.39+.32*tension+.19*active),squint:clamp(.16+.46*hit),
   blink:clamp(blink),strain:clamp(.05+.117*tension+.29*hit+.491*active),frown:.096+.157*hit,
   jaw:clamp(.031+.265*hit+.16*active),lips:.12+.22*accent,breath:.35+.24*Math.sin(d.t*7.18)+.22*hit,
   wide:.14*pulse(t,.11,.096),nostril:clamp(.25*tension+.123*active)});
  d.reaction=hit
 }

 // Rolled foot contact is anchored in world space at a pivot on the
 // shoe. Estimate the flight with capture, then preserve the plant until
 // the other foot has actually landed. The support foot may turn in place.
 function planted(c,d,s,vSpec){
  const {u,v,m}=d.flow,gear=v.kind,heel=vSpec.capture;
  const rotating=gear==='wheel',push=gear==='drive',fly=heel.fly;
  const [x,y,yaw]=STANCE[s],land=mix(m.begin,m.end,1);
  const home=vec(m.begin,[x,y,0]),away=vec(land,[x,y,0]);
  const baseRot=turn(yaw);
  const floor=q=>F.sole(c,s,q);
  const h=c.H;
  const rolling=v.grounded&&c.r.toe_flex;
  const ball=sub(c.r.head['ball_'+s],c.r.head['foot_'+s]);
  const pushAngle=rolling?(rotating?17:21):9;
  function anchor(local,q){return {p:[local[0],local[1],floor(q)],q}}
  const ground=(pos,q=baseRot)=>anchor(pos,q);
  function tween(a,b,t,up=0){
   let w=smooth(t),q=Q(a.q,b.q,w);
   const p=mix(a.p,b.p,w);
   p[2]=Math.max(floor(q),p[2])+up*Math.pow(Math.sin(Math.PI*clamp(t)),1.72);
   return {q,p,bend:lerp(a.bend||0,b.bend||0,w)}
  }
  function roll(pos,base,dest,angle=0){
   const pt=[rolling?ball[0]:.126*h,0,-c.pad[s]];
   const q=dest,spot=vec(pos,rotate(base,pt));
   const a=anchor(sub(spot,rotate(dest,pt)),q);
   if(rolling&&angle>0)a.bend=.93*c.r.toe_flex*angle*D;
   return a
  }
  const releaseAt=rotating?.319:push?.241:.217;
  const early=ground(home),late=ground(away);
  let boot=early,on=false,stage=0;
  if(fly){
   const leave=releaseAt,arrive=(rotating?.817:push?.812:.759);
   const meetAngle=rolling?(rotating?10:13):0;
   const meet=roll(away,baseRot,turn(yaw,meetAngle),meetAngle);
   if(u<=leave){
    const tilt=pushAngle*step(leave-(rolling?.143:.089),leave,u);
    on=true;boot=roll(home,baseRot,turn(yaw,tilt),tilt)
   }
   else if(u>=arrive){
    const tilt=meetAngle*step(arrive+.096,arrive,u);
    on=true;stage=1;boot=rolling?roll(away,baseRot,turn(yaw,tilt),tilt):late
   }
   else{
    const amount=weight(u,leave,rotating?.444:push?.366:.374,rotating?.661:.647,arrive);
    const datum=heel.point.slice();datum[2]=datum[2]*h+c.pad[s]-.071*h;
    // Approach the in-air markers on the body's own side. At a
    // crossing, the free shoe is in front of the grounded ankle.
    if(!rotating){
     const apart=Math.max(pulse(u,leave+.055,.086),pulse(u,arrive-.045,.079));
     datum[1]-=apart*.075;
     if(push)datum[1]+=.082*weight(u,.39,.474,.519,.625)
    }
    const qref=roll(home,baseRot,turn(yaw,pushAngle),pushAngle);
    const qbase=u<.53?qref:rolling?meet:late;
    boot=tween(qbase,{p:datum,q:heel.rot},amount,0);
    boot.p[2]=Math.max(boot.p[2],floor(boot.q)+weight(u,leave,leave+.063,arrive-.071,arrive)*.093);
    const t=step(leave,leave+.08,u);
    if(!rotating){
     boot.p[1]-=.101*weight(u,leave,leave+.046,leave+.077,leave+.119);
     boot.p[1]-=.125*weight(u,arrive-.13,arrive-.087,arrive-.047,arrive)
    }
   }
  }else{
   const lift=rotating?.094:push?.122:.078;
   const land=v.grounded&&!rotating?releaseAt-.017:rotating?.298:push?.331:.279;
   const release=rotating?.825:push?.823:.777;
   const end=rotating?.983:.971;
   // The crossing leg needs room *before* the other ankle leaves.
   // Separate the marks, never drag a supporting ankle through contact.
   const ease=push&&v.grounded?v.clearance:0;
   const mark=vec(m.begin,rotating?[.402,.178,0]:push?[.476-.63*ease,.146+1.3*ease,0]:[.196,.235,0]);
   const plantedAngle=rotating?171:push?121:104;
   const swing=rotating?step(.397,.723,u):step(.322,.55,u);
   const total=rotating?159:push?11:20;
   const tilt=rotating?(rolling?18:14)*weight(u,.352,.469,.666,.755):
     rolling?13*weight(u,.293,.458,.55,.742):4*swing*step(.773,.655,u);
   const dest=turn(plantedAngle+total*swing,tilt);
   const spin=roll(mark,turn(plantedAngle),dest,tilt);
   if(u<=lift){on=true;boot=early}
   else if(u<land){
    boot=tween(early,spin,(u-lift)/(land-lift),rotating?.109:.12);
    boot.p[1]+=(rotating?-.10:.084)*Math.sin(Math.PI*(u-lift)/(land-lift))
   }else if(u<=release){boot=spin;stage=1;on=true}
   else if(u<end){
    boot=tween(spin,late,(u-release)/(end-release),rotating?.062:.109);
    if(!rotating)boot.p[1]+=.164*Math.sin(Math.PI*(u-release)/(end-release))
   }else{on=true;boot=late;stage=2}
  }
  return {boot,on,stage}
 }



 function ankleGoal(c,d,s){
   const {r,H}=c,step4=d.feet4[s],a=step4.capture;
   let rot=step4.rot,on=step4.plant;
   const ground=F.sole(c,s,rot),pad=c.pad[s];
   const ball=step4.rolling?sub(r.head['ball_'+s],r.head['foot_'+s]):null;
   const pivot=step4.pitch>0?[ball?ball[0]:.146*H,0,-pad]:[-.041*H,0,-pad];
   const ankle=vec(step4.base,rotate(axis(Z,step4.yaw*D),sub(pivot,rotate(axis(Y,step4.pitch),pivot))));
   ankle[2]=ground+step4.z;
   let q=ankle,bend=(step4.bend||0)*(r.toe_flex||0);
   if(a){
    const fixed=planted(c,d,s,step4);
    q=fixed.boot.p;rot=fixed.boot.q;on=fixed.on;bend=fixed.boot.bend||0;step4.index='pivot_'+fixed.stage
   }
   return {q,rot,on,bend}
 }
 function legs(c,d,measure=false){
  const {r,H,y,u,dim}=c,{p,flow}=d;
  const plan={};let lower=0;
  for(const s of sides){
   const step4=d.feet4[s],pad=c.pad[s];
   let {q,rot,on,bend}=ankleGoal(c,d,s);
   if(c.intent&&!on){
    const path=c.intent.feet[s];
    q=path.p(d.phase);rot=path.q(d.phase);
    q[2]=Math.max(0,q[2])+F.sole(c,s,rot)
   }
   const floor=F.rollingSole(c,s,rot,bend);
   if(bend)q[2]+=floor-F.sole(c,s,rot);
   const target=c.local(q);
   const reach=dim['thigh_'+s]+dim['calf_'+s];
   const hip=p['thigh_'+s].p;
   const dd=F.lowerBy(hip,target,reach*.998);
   // A released ankle follows the pelvis, never the other way round.
   // Limit a long swing at the hip below, retaining actual ground contact.
   if(on||(!c.intent&&q[2]<pad+.13))lower=Math.max(lower,Math.min(.182,dd));
   plan[s]={target,R:mul(y,rot),on,reach,step4,bend,floor}
  }
  if(measure)return p.pelvis.p[2]-lower;
  if(c.heightPath){
   const f=clamp(d.t*30,0,c.heightPath.length-1),i=Math.floor(f);
   const value=lerp(c.heightPath[i],c.heightPath[Math.min(c.heightPath.length-1,i+1)],f-i);
   lower=Math.max(lower,p.pelvis.p[2]-value)
  }
  if(lower>.00005)R.shift(r,p,'pelvis',[0,0,-lower]);
  for(const s of sides){
   const q=plan[s],A=p['thigh_'+s].p,side=sign(s),spec=q.step4;
   const a=spec.capture,v=sub(q.target,A),forward=unit(v);
   const neutral=rotate(y,rotate(turn(s==='r'?9:51),[.648,.042*side,-.28]));
   let arrow=neutral;
   if(a){
    const proj=R.project(rotate(y,a.knee),forward);
    const fallback=rotate(p.pelvis.R,[.6,.052*side,-.28]);
    const expected=mix(fallback,scale(unit(proj,neutral),.71),step(.022,.107,len(proj)));
    arrow=mix(neutral,expected,a.amount);
    // Pole corrections are lateral in the performer's frame, independent of
    // camera orientation and which side of the stage the performer starts on.
    if(flow.v.kind==='wheel')arrow=vec(arrow,rotate(y,Y),side*-.212*weight(flow.u,.252,.32,.385,.467));
    if(flow.v.kind==='drive'){
     const room=flow.v.grounded?flow.v.clearance*2.15*weight(flow.u,.14,.218,.271,.36):0;
     arrow=vec(arrow,rotate(y,Y),side*(.133*weight(flow.u,.163,.237,.329,.411)+room))
    }
   }
   q.pole=vec(A,arrow);q.transport=true;
   const kg=dim['thigh_'+s],lowerLeg=dim['calf_'+s];
   const floor=u.position[2]+q.floor;
   if(!q.on&&len(v)>.998*q.reach){
    q.target=vec(A,forward,.998*q.reach);
    q.target[2]=Math.max(q.target[2],floor)
   }
   const k='leg_'+s,x=c.previous[k]=limb(r,p,s,q,c.previous[k],true);
   p['ball_'+s].R=q.bend?mul(q.R,axis(Y,-q.bend)):q.R;fk(r,p,'foot_'+s);
   d.shapes['bend_'+s]=clamp((x.angle-7)/96);
   d.shapes['hem_'+s]=clamp((x.angle-17)/89);
   if(q.on)d.feet[s]={z:u.position[2],name:'mark'+flow.v.index+'-'+spec.index,mode:a||spec.rolling?'roll':'plant'};
   else d.feet[s]={groundOnly:true,z:u.position[2]};
   if(x.miss>.002)d.targets.push(x)
  }
  d.crouchAdjustment=lower
 }
 function eyes(c,d,other,look){
  if(!other)return;
  const weight=(1-d.chest.spin)*(.786-.533*clamp(d.reaction)-.088*(d.chest.brace||0));
  let target=mix(other.eyes,other.p.spine_03.p,.075);
  if(d.chest.glance){
   const near=vec(d.p.pelvis.p,rotate(c.y,[.51,-.085,0]));near[2]=0;
   target=mix(target,near,d.chest.glance)
  }
  look(c,d,target,clamp(weight));
 }
 function arm(c,d,s,cmd,other){
  const a=sign(s),front=s==='r',{r,y,H}=c,{p,chest:body}=d;
  const U=p['upperarm_'+s].p,head=p.head.p;
  const arm=c.arm[s],L=c.dim['upperarm_'+s];
  const coord=(x,z,w)=>vec(head,rotate(y,[x*H,z*H,w*H]));
  const t=d.t,breath=Math.sin(9.2*t+(front?2:0)),lift=.018*breath;
  let rest=coord(front?.272+.017*breath:.177,a*(front?.168:.161),front?-.196+lift:-.107+lift);
  let pole=vec(U,rotate(y,[.115,a*.132,-.409]));
  let curl=front?1.246:1.296,track=0;
  if(body.duck){
   rest=mix(rest,coord(.16-(body.tuck||0)*.567,a*.18,front?-.175:-.215),body.duck);
   pole=mix(pole,vec(U,rotate(y,[.15,a*.096,-.365])),body.duck)
  }
  if(body.brace){
   const guard=vec(p.spine_03.p,rotate(y,[.298,a*.14,front?.252:.22]));
   if(d.flow.v.grounded&&!front)guard[2]+=.037;
   rest=mix(rest,guard,body.brace);
   pole=mix(pole,vec(U,rotate(y,[.24,a*.024,-.256])),body.brace);
   curl=lerp(curl,1.131,body.brace)
  }
  if(body.drop){
   rest=mix(rest,vec(U,rotate(y,[.128,a*.094,-.449])),body.drop);
   curl*=1-.8*body.drop
  }
  if(body.natural){
   const {q,adjust,active}=body.natural,datum=q[s];
   const elbow=vec(U,rotate(y,rotate(adjust,datum.upper)),L);
   const wrist=vec(elbow,rotate(y,rotate(adjust,datum.lower)),arm-L);
   const w=active;
   rest=mix(rest,wrist,w);pole=mix(pole,elbow,w);
   if(d.flow.v.kind==='drive'&&front)rest=vec(rest,rotate(y,[.033,-.027,.159]),weight(d.flow.u,.311,.421,.581,.711));
   curl=lerp(curl,1.025,w)
  }
  const acts=d.moves.filter(m=>m.arm===s);
  if((d.flow.v.grounded||!acts.length)&&d.moves.some(m=>m.action&&m.peak>.05)){
   const h=d.flow.v.grounded?Math.max(0,...d.moves.filter(m=>m.action&&m.arm!==s).map(m=>m.peak))*
    (1-Math.max(0,...acts.map(m=>Math.max(m.peak,m.wind,m.decay)))):Math.max(...d.moves.map(m=>m.peak));
   rest=mix(rest,coord(.159,a*.19,-.16),h)
  }
  for(const m of acts){
   const {event,peak,wind,action,shock,decay,src}=m;
   if(!other)continue;
   const dir=other.p.spine_03.p;
   const forward=rotate(y,X),left=rotate(y,Y);
   // The offer is built on the initiating shoulder and an arm-length
   // envelope. The partner intercepts, rather than extending symmetrically.
   const striker=action?d:other,shield=action?other:d;
   const st=event.s,op=st==='l'?'r':'l';
   const shoulder=striker.shoulders[st],wall=shield.shoulders[op];
   const dirA=rotate(striker.context.y,X),sideA=rotate(striker.context.y,Y);
   const z=lerp(shoulder[2],shield.p.head.p[2],.51)+event.z-.035;
   const zone=vec(shield.p.spine_03.p,sideA,sign(st)*(event.style==='arc'?.181:.085));
   zone[2]=z;
   const bend=unit(sub(zone,shoulder));
   const headPlane=dot(sub(shield.p.head.p,shoulder),dirA);
   const room=Math.min(headPlane-.383,dist(shoulder,wall)-.28);
   const half=clamp(room/(.975*striker.context.arm[st]),.524,1);
   const travel=striker.context.arm[st]*(event.style==='arc'?.891:.985)*half;
   const strikerGoal=vec(shoulder,bend,travel);
   const shieldGoal=vec(vec(strikerGoal,dirA,.167),Z,.034);
   const faceGap=dot(sub(shield.p.head.p,shieldGoal),dirA);
   if(faceGap<.198){
    const dx=.198-faceGap;
    for(let i=0;i<3;i++){shieldGoal[i]-=dirA[i]*dx;strikerGoal[i]-=dirA[i]*dx}
   }
   const rel=m.src[m.arm];
   const real=vec(U,rotate(y,rel.upper),L);
   const fromClip=vec(real,rotate(y,rel.lower),arm-L);
   if(action){
    const drawn=coord(.166,a*.205,-.232);
    rest=mix(rest,drawn,wind*.86);
    const w=peak*(c.spec.energy??1);
    const target=strikerGoal;
    if(event.style==='miss')target[2]+=.126;
    const arcing=event.style==='arc';
    const arc=peak*(1-peak)*4;
    rest=mix(rest,fromClip,.37*arc);
    rest=mix(rest,target,clamp(w));
    rest=vec(rest,left,(arcing?.19:.053)*a*arc);
    rest=vec(rest,Z,arc*(arcing?.064:-.047));
    const out=vec(U,rotate(y,[.178,a*(arcing?.292:.157),arcing?-.062:-.23]));
    pole=mix(pole,mix(real,out,.75),clamp(peak+arc*.6));
    curl=lerp(curl,1.31,peak);track=Math.max(track,peak)
   }else if(!m.far){
    const raised=shieldGoal;
    const arc=4*peak*(1-peak);
    const sw=clamp(peak*.77+decay*.28);
    rest=mix(rest,raised,sw);rest=vec(rest,forward,-.037*shock);
    rest=vec(rest,left,a*(.05*arc+.081*shock));
    rest=vec(rest,Z,.051*arc);
    pole=mix(pole,vec(U,rotate(y,[.212,a*.153,-.283])),sw);
    curl=lerp(curl,.776,sw)
   }
  }
  if(!body.natural&&other){
   const forward=rotate(y,X),left=rotate(y,Y);
   const near=dot(sub(rest,head),forward),sideGap=dot(sub(rest,head),left)*a;
   const fit=step(.338,.114,near)*step(-.316,-.113,rest[2]-head[2]);
   rest=vec(rest,left,Math.max(0,.17-sideGap)*fit*a);
   rest=vec(rest,forward,Math.max(0,.169-near)*fit)
  }
  const diff=sub(rest,U),clear=arm*.323;
  if(len(diff)<clear)rest=vec(U,unit(diff),clear);
  if(d.flow.v.grounded){
   cmd.seam=true;
   const side=rotate(p.spine_03.R,[0,a,0]);
   const close=step(.22,.069,dot(sub(pole,U),side));
   pole=vec(pole,side,.058*close*(1-track))
   if(c.handPath){
    const path=c.handPath[s];
    rest=vec(U,path.target(d.phase));pole=vec(U,path.pole(d.phase))
   }
  }
  Object.assign(cmd,{target:rest,pole,R:handFrame(r,s,unit(sub(rest,pole)),rotate(y,[0,-a,-.42])),
   transport:true,soft:.036,curl,spread:.019,thumb:d.flow.v.grounded?[.89-.59*(body.drop||0),.62,.95]:[.71,.74,.77],
   twist:.86,trackHand:1,extension:track,follow:body.natural?.13:.68})
 }
 function events(c){
  const p=c.sequence;if(!p)return [];
  const id=c.spec.lead===false?1:0,events=[];
  for(const e of p.cues){
   if(e.who!==id)continue;
   const t=e.frame/30;
   if(e.leg)events.push({t:t-.058,k:'foot_'+e.s,type:'legPass4',power:e.power,phase:e.style,air:true});
   if(e.style!=='miss'&&e.style!=='high'&&e.style!=='wheel')events.push({t,k:(e.leg?'foot_':'hand_')+e.s,type:'contact4',power:e.power,phase:e.style});
  }
  return events
 }
 return {cueSheet,find,stage,sample,compose,legs,arm,eyes,events,anticipate}
})(typeof Rig4==='undefined'?require('./rig.js'):Rig4,typeof Footwork4==='undefined'?require('./footwork.js'):Footwork4,typeof Inspect4==='undefined'?require('./inspect.js'):Inspect4,
 typeof Score4==='undefined'?require('./score.js'):Score4,typeof BANK4==='undefined'?require('./motions/stage60.json'):BANK4);
if(typeof module!=='undefined'&&module.exports)module.exports=Choreo4;

