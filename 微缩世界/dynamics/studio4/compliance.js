'use strict';
// One-sided contact, load-limited constraints and the body's response.
// Inputs: metres, seconds, configurable forces in N, spring k in N/m^1.5.
// Compression belongs to the compliant drive behind the projected hand.
// The visible constrained point does not sink into the supporting surface.
// This is reduced-order animation, not a tissue, fracture or injury model.
const Compliance4=(R=>{
 const {X,Y,Z,I,O,step,clamp,lerp,scale,mix,sub,vec,dot,unit,project,len,dist,perp,cross,
  inv,rotate,axis,mul,finite3,reachBand,sign}=R;
 function number(n,lo,hi,label){
  if(!Number.isFinite(n)||n<lo||n>hi)throw Error('无效的接触参数 '+label);
  return n
 }
 function check(spec){
  const {surface:s,hold:h}=spec;
  if(s&&h)throw Error('同一肢体请只指定一个接触约束');
  if(s){
   if(!finite3(s.point)||!finite3(s.normal)||len(s.normal)<1.e-7)throw Error('接触平面无效');
   number(s.stiffness??11000,0,1e8,'stiffness');
   number(s.damping??.34,0,20,'damping');
   number(s.radius??0,0,10,'radius')
   if(s.passive!=null&&typeof s.passive!=='boolean')throw Error('接触方式无效')
   if(s.fixedWrist!=null&&typeof s.fixedWrist!=='boolean')throw Error('腕部方向无效')
  }
  if(h){
   if(!finite3(h.point)||!finite3(h.force??O))throw Error('抓握位置或载荷无效');
   number(h.capacity,.001,1e7,'capacity');
   number(h.grace??.08,.001,30,'grace');
   number(h.stiffness??2400,0,1e8,'stiffness');
   number(h.releaseTime??.18,.025,4,'releaseTime');
   if(h.id!=null&&typeof h.id!=='string')throw Error('抓握标识无效')
  }
 }
 function pad(x,speed,k,damping){
  // Hunt-Crossley normal response with a non-adhesive separation branch.
  x=Math.max(0,x);
  const elastic=k*x*Math.sqrt(x);
  return {force:elastic*Math.max(0,1+1.5*damping*speed),stored:.4*elastic*x}
 }
 function plane(q,prev){
  const {root,goal,surface:s}=q,n=unit(s.normal),plane=vec(s.point,n,s.radius||0);
  const height=dot(sub(plane,root),n),separation=dot(sub(goal,plane),n);
  const [lo,hi]=reachBand(q.a,q.b,q.limits);
  const reachable=vec(root,unit(sub(goal,root),n),clamp(dist(goal,root),lo,hi));
  const x=Math.max(0,-dot(sub(reachable,plane),n));
  // A distant plane cannot exert a force before the hand reaches it.
  const touching=height>=-hi-1e-9&&Math.min(separation,dot(sub(reachable,plane),n))<=1e-10;
  const id=s.id??'';
  const old=prev?.contact?.kind==='surface'&&prev.contact.id===id?prev.contact:null;
  const speed=old?(x-old.compression)/prev.dt:0;
  const {force,stored}=pad(touching?x:0,speed,s.stiffness??11000,s.damping??.34);
  const contact={kind:'surface',id,active:touching,force,stored,compression:touching?x:0,normal:n,plane,
    reaction:scale(n,force),phase:touching?(old?.active?'press':'touch'):old?.active?'leave':'free'};
  if(!touching)return {contact,goal,pin:q.pin};
  // Circle of feasible points in this plane. Preserve tangential freedom,
  // and report an impossible support instead of stretching either bone.
  const closest=vec(root,n,clamp(height,-hi,hi));
  const tangent=project(sub(goal,root),n);
  const minR=Math.sqrt(Math.max(0,lo*lo-height*height)),maxR=Math.sqrt(Math.max(0,hi*hi-height*height));
  const direction=unit(tangent,unit(project(sub(q.pole,root),n),perp(n)));
  const target=vec(closest,direction,clamp(len(tangent),minR,maxR));
  contact.blocked=Math.max(0,height-hi);
  contact.lateral=dist(target,vec(goal,n,-separation));
  return {contact,goal:target,pin:true}
 }
 function hold(q,prev){
  const h=q.hold,id=h.id??'',old=prev?.contact?.kind==='hold'&&prev.contact.id===id?prev.contact:null;
  const dt=old?prev.dt:0,[near,far]=reachBand(q.a,q.b,q.limits);
  const delta=sub(h.point,q.root),d=len(delta),strain=d-clamp(d,near,far);
  const reaction=vec(h.force||O,unit(delta),strain*(h.stiffness??2400));
  const force=len(reaction),ratio=force/h.capacity,grace=h.grace??.08;
  // Integrate excess load, not callback count. A short overload can recover.
  // Split a release inside this time step so a low FPS does not delay recoil.
  const was=old?.released===true,charge=old?.charge||0;
  const rate=ratio>1?(ratio-1)/grace:-(1-ratio)/(.12+grace);
  const next=was?1:clamp(charge+dt*rate);
  const released=was||next>=1-1.e-10;
  const elapsed=was?old.elapsed+dt:released?Math.max(0,dt-(1-charge)/Math.max(rate,1e-9)):0;
  const release=was?old.release:released?(old?.tip||h.point).slice():null;
  const contact={kind:'hold',id,charge:next,released,elapsed,release,active:!released,force:released?0:force,
   demand:force,reaction:released?O.slice():reaction,phase:was?'released':released?'release':ratio>1?'overload':'held'};
  if(!released)return {goal:h.point,pin:true,contact};
  const k=5*elapsed/(h.releaseTime??.18),remain=(1+k)*Math.exp(-k);
  return {goal:mix(q.goal,release,remain),pin:false,contact}
 }
 function constrain(q,prev){
  check(q);
  const v=q.surface?plane(q,prev):hold(q,prev);
  return {...q,...v}
 }
 function observe(contact,fit){
  if(!contact)return null;
  contact.tip=fit.tip.slice();
  if(contact.kind==='surface'){
   contact.gap=dot(sub(fit.tip,contact.plane),contact.normal);
   if(contact.gap>1.e-6){contact.force=0;contact.active=false;contact.reaction=O.slice()}
  }
  return contact
 }
 // Exact update of a critically damped scalar with a constant target, including
 // velocity. Timesteps in seconds give the same response under subdivision.
 function spring(x,v,target,omega,dt){
  const u=x-target,g=v+omega*u,k=Math.exp(-omega*dt);
  return [target+(u+g*dt)*k,(v-omega*g*dt)*k]
 }
 // Static supports are specified relative to the stage, never resized with
 // the arm. Derive a support step from the approach, intended duration of
 // contact and reachable radius of this actor. No per-actor keyframes.
 function stance(c,F){
  if(c.spec.mode!=='stance'||c.spec.response===false)return null;
  const {H,r,y,u,fps,arm}=c,events=[];
  for(const s of R.sides){
   const tr=c.goalTrack[s],wall=tr?.surface;
   if(!wall||wall.passive||!['actor','world'].includes(tr.space??'actor'))continue;
   const local=v=>tr.space==='world'?rotate(inv(y),sub(v,u.position)):v;
   const n=unit(tr.space==='world'?rotate(inv(y),wall.normal):wall.normal);
   const dir=unit([-n[0],-n[1],0],X);
   if(Math.hypot(n[0],n[1])<.38)continue;
   const plane=vec(local(wall.point),n,wall.radius||0),shoulder=r.head['upperarm_'+s];
   const at=f=>{
    const val=tr.at(f),p=local(val.slice(0,3)),gap=dot(sub(p,plane),n);
    return {p,gap,w:clamp(val[6])}
   };
   const last=Math.ceil(tr.keys.at(-1).frame);
   if(last>600*fps||!Number.isFinite(last))throw Error('受力轨迹太长');
   let first=null,end=-Infinity,peak=0,advance=0;
   for(let f=0;f<=last;f++){
    const {p,gap,w}=at(f);
    if(gap>.006*H||w<.45)continue;
    first??=f;end=f;peak=Math.max(peak,-gap*w);
    const to=sub(vec(p,n,-gap),shoulder);
    const forward=dot(to,dir),other2=Math.max(0,dot(to,to)-forward*forward);
    const capacity=Math.sqrt(Math.max(.014*H*H,(.90*arm[s])**2-other2));
    advance=Math.max(advance,forward-capacity)
   }
   if(first===null||peak<.002*H)continue;
   events.push({first,end,peak,dir,s,at,plane,advance:clamp(advance,0,.29*H)})
  }
  if(!events.length)return null;
  const main=events.sort((a,b)=>b.peak-a.peak)[0];
  const {dir,s,first,end,advance}=main;
  // Put support under the leading shoulder. The opposite foot is stationary
  // while the lead foot is off the floor. Provide clearance for the heel.
  const front=Math.abs(dir[1])>.52?(dir[1]>0?'l':'r'):s==='l'?'r':'l';
  const strong=clamp(main.peak/(.042*H)),stepLength=(.091+.078*strong)*H+advance*.91;
  const duration=Math.round(fps*(.275+.24*stepLength/H));
  const land=first-Math.round(fps*.097),take=land-duration;
  const leave=end+Math.round(fps*.24),back=leave+duration;
  const prepared=take<fps*.084,paths={};
  for(const side of R.sides){
   const sign=R.sign(side),isFront=side===front;
   const x=r.head['foot_'+side][0]+H*(isFront?.041:-.063);
   const b=sign*(Math.abs(r.head['thigh_'+side][1])+.055*H);
   const xy=vec([x,b,0],dir,stepLength),angle=sign*(isFront?5.5:10);
   if(isFront){
    paths[side]=[[0,x,b,angle,duration,.051*H,.115],[land,xy[0],xy[1],angle,duration,.042*H,.09],[back,x,b,angle]];
    if(prepared){paths[side].shift();paths[side][0][0]=0}
   }else paths[side]=[[0,x,b,angle]]
  }
  return function prepare(d){
   const {f,p}=d;
   d.steps={};
   for(const side of R.sides)d.steps[side]=F.stepPath(paths[side],f);
   const brace=(prepared?1:step(take,land+.07*fps,f))*step(back,leave-.06*fps,f);
   const transfer=(a,b)=>step(a-.11*fps,a+.014*fps,f)*step(b+.095*fps,b,f);
   const onOther=(prepared?0:transfer(take,land))+transfer(leave,back);
   const offset=vec(scale(dir,(advance*.81+.024*H)*brace),Y,R.sign(front)*H*(.016*brace-.056*onOther));
   offset[2]=-(.024*onOther+.013*brace)*H;
   R.shift(r,p,'pelvis',rotate(y,offset));
   let drive=O.slice();
   for(const q of events){
    const {gap,w}=q.at(f+.115*fps);
    const ready=step(.105*H,.0,gap);
    const effort=clamp(-gap/(.048*H));
    drive=vec(drive,q.dir,H*w*(.041*ready+.098*effort))
   }
   d.approach=drive;d.support={front,brace,offset,actorPoint:main.plane};
  }
 }
 function balance(c,d,history){
  const {r,H,y,spec}=c,{p}=d;
  if(d.native||d.kind==='stride'||spec.response===false)return;
  const last=history?.forces()||[],dt=history?.dt??0;
  const prior=dt&&c.response;
  if(!last.length&&!prior&&!d.approach)return;
  const total=last.reduce((sum,v)=>vec(sum,v.reaction),O);
  let load=rotate(inv(y),total);
  const demand=d.approach||O;
  if(d.support&&len(demand)>1e-7){
   // An active push recruits the trunk. The surface still reacts against
   // the hand; only the voluntary controller counters part of that reaction.
   const direction=unit(demand);
   load=vec(load,direction,-.83*Math.min(0,dot(load,direction))*step(0,.022*H,len(demand)))
  }
  const stiffness=(spec.stiffness??1)*Math.max(.4,H*H);
  const target=[
   .086*H*Math.tanh((load[0]/stiffness+920*demand[0]/H)/123),
   .065*H*Math.tanh((load[1]/stiffness+910*demand[1]/H)/120),
   .06*H*Math.tanh((load[2]-.13*Math.hypot(load[0],load[1]))/(125*stiffness))
  ];
  const next=target.map((t,i)=>prior?spring(...prior[i],t,17,dt):[t,0]);
  c.response=next;
  const [dx,dy,dz]=next.map(pair=>pair[0]);
  if(len([dx,dy,dz])<1.e-8)return;
  // Move proximal segments only. Legs have not solved yet; the original foot
  // contacts are refitted against the shifted pelvis in the same frame.
  const world=rotate(y,[dx*.46,dy*.52,Math.min(0,dz)*.83]);
  R.shift(r,p,'pelvis',world);
  const lean=mul(axis(rotate(y,Y),dx*1.9/H),axis(rotate(y,X),-dy*1.82/H));
  for(const [k,w] of [['spine_01',.26],['spine_02',.38],['spine_03',.36]]){
   R.spin(r,p,k,R.blend(I,lean,w))
  }
  d.response={force:total,shift:world,lean};
  d.shapes.strain=Math.max(d.shapes.strain||0,clamp(len(total)/225))
 }
 return {check,pad,constrain,observe,spring,stance,balance}
})(typeof Rig4!=='undefined'?Rig4:require('./rig.js'));
if(typeof module!=='undefined'&&module.exports)module.exports=Compliance4;
