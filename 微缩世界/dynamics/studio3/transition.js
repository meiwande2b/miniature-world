'use strict';
// Plant-aware joins. The timeline owns the action boundaries. Only the blend
// interval may expand into unused handles. No clip samples are dropped.
const Transition3=(()=>{
 const {add,sub,mix,turn,scale,yaw,length,clamp,ease,rad}=Studio3;
 const {norm,mul,swing,dot,unit,real}=ArmLayer;
 const legs=['l','r'],floor=.001;
 const flat=v=>[v[0],v[1],0];
 const cap=(v,max)=>scale(v,Math.min(1,max/Math.max(1e-8,length(v))));
 const quat=(a,b,t)=>norm(a.map((x,k)=>x*(1-t)+b[k]*t*(real(a,b)<0?-1:1)));
 function cub(p,q,left,right,t,duration){
  const a=t*(1-t);
  return add(mix(p,q,ease(t)),scale(sub(scale(left,1-t),scale(right,t)),duration*a))
 }
 function top(rig,s,foot,toe){
  let min=Infinity,boot=rig.head['foot_'+s],d=sub(rig.head['ball_'+s],boot),v=turn(foot,d);
  for(let p of rig.soles[s]){
   const z=p[0]>d[0]?v[2]+turn(toe,sub(p,d))[2]:turn(foot,p)[2];
   min=Math.min(min,z)
  }
  return floor-min
 }
 function snap(p,n,rig,map,dir){
  const x=map(p,n,rig),next=map(p,n+dir,rig),feet={};
  const velocity=k=>scale(sub(next[k].p,x[k].p),dir);
  for(const s of legs){
   const k='foot_'+s,ankle=x[k],toe=x['ball_'+s];
   const gap=Math.max(0,ankle.p[2]-top(rig,s,ankle.R,toe.R));
   const on=p.clip.info.support?.[s]?.some(([a,b])=>a<=p.src(n)&&p.src(n)<b)&&gap<.048;
   feet[s]={s,on:!!on,gap,thigh:sub(x['thigh_'+s].p,x.pelvis.p),ankle:ankle.p,R:ankle.R,toe:toe.R,v:velocity(k)}
  }
  return {n,feet,h:x.pelvis.p,v:velocity('pelvis'),direction:unit(flat(turn(x.pelvis.R,[1,0,0])))}
 }
 // Integrate rolling contact at the lowest support point. A stationary
 // ankle would drag the toe as the heel lifts, especially at heel-off.
 function rollPath(rig,s,a,b,T){
  const d=sub(rig.head['ball_'+s],rig.head['foot_'+s]),path=[[0,0,0]];
  const points=(t)=>{
   const R=quat(a.R,b.R,ease(t)),q=quat(a.toe,b.toe,ease(t)),v=turn(R,d);
   return rig.soles[s].map(p=>p[0]>d[0]?add(v,turn(q,sub(p,d))):turn(R,p))
  };
  let before=points(0);
  for(let i=1;i<=T;i++){
   const next=points(i/T);
   let j=0;
   for(let k=1;k<next.length;k++)if(before[k][2]+next[k][2]<before[j][2]+next[j][2])j=k;
   path.push(add(path.at(-1),flat(sub(before[j],next[j]))));before=next
  }
  return path
 }
 function prepare(a,b,rig,map){
  if(!a||b.transition<2||b.cfg.plant===false||a.clip.load||b.clip.load)return null;
  const preStart=Math.max(a.at,a.bridge?.end??a.at),cfg=b.cfg;
  function heading(p,n){
   const v=turn(map(p,n,rig).pelvis.R,[1,0,0]);return Math.atan2(v[1],v[0])
  }
  const turnBy=heading(a,b.at-1)-heading(b,b.at)+cfg.turn*rad;
  const delta=Math.atan2(Math.sin(turnBy),Math.cos(turnBy));
  // A large change of travel after an authored turn should not snap the actor
  // back to world +X. Keep the small pelvic oscillation of a regular step.
  if(Math.abs(delta)>.51){
   b.angle+=delta/rad;b.rotation=yaw(b.angle);
   b.origin=add(b.origin,sub(a.track(b.at),b.track(b.at)))
  }
  const minT=b.transition,ratio=clamp(rig.height/1.812,.4,2.5);
  const maxL=Math.min(b.at-preStart,Math.floor(a.cfg.frames*.49));
  const maxR=Math.min(Math.floor(b.cfg.frames*.49),b.end-b.at);
  if(maxL<1||maxR<1)return null;
  const sideOptions=(base,max)=>Array.from(new Set([0,2,4,6,8].map(i=>clamp(base+i,1,max))));
  const left=sideOptions(Math.floor(minT/2),maxL).map(n=>snap(a,b.at-n,rig,map,-1));
  const right=sideOptions(Math.ceil(minT/2),maxR).map(n=>snap(b,b.at+n,rig,map,1));
  let best=null;
  for(let A of left)for(let B of right){
   const T=B.n-A.n;
   // Match the integral of the entry/exit velocities and then choose a plant
   // using the smallest feasible horizontal offset.
   const travel=flat(add(scale(A.v,b.at-A.n),scale(B.v,B.n-b.at)));
   const shift=cap(flat(sub(add(A.h,travel),B.h)),.47*ratio);
   const offsets=[shift],roll={};
   const trip=flat(sub(add(B.h,shift),A.h));
   if(length(trip)>.48*ratio)offsets.push(sub(shift,cap(scale(trip,.27),.31*ratio)));
   for(let s of legs)if(A.feet[s].on&&B.feet[s].on){
    const same=flat(sub(A.feet[s].ankle,B.feet[s].ankle));
    if(length(sub(same,shift))>.82*ratio)continue;
    const pivot=roll[s]=rollPath(rig,s,A.feet[s],B.feet[s],T);
    const fixed=add(same,pivot[T]);
    if(length(sub(fixed,shift))<Math.min(.47,.17+.017*T)*ratio)offsets.push(fixed)
   }
   for(const offset of offsets){
    const dx=length(sub(offset,shift))/ratio;
    let cost=(T-minT)*.022+dx*.98;
    const setup={};
    let pinned=null,stepping=[],old=0,next=0;
    for(let s of legs){
     const l=A.feet[s],r=B.feet[s],target=add(r.ankle,offset);
     const d=length(flat(sub(target,l.ankle)))/ratio;
     const pivot=roll[s];
     const lock=!!pivot&&length(flat(sub(add(l.ankle,pivot[T]),target)))<.004;
     old+=+!!l.on;next+=+!!r.on;
     setup[s]={a:l,b:{...r,ankle:target},d,lock,pivot,off:0,land:T};
     if(lock)pinned=s;
     else {
      if(l.on&&r.on)stepping.push(s);
      cost+=.44*Math.max(0,d*30/T-2.56)+.068*d
     }
    }
    if(pinned)cost-=.29;
    if(!old)cost+=.116;if(!next)cost+=.116;
    if(stepping.length===2)cost+=.27+Math.max(0,15-T)*.21;
    if(stepping.length===1&&!pinned)cost+=.138;
    if(Math.abs(B.h[2]-A.h[2])>.185*ratio)cost+=Math.max(0,15-T)*.083;
    const center=add(B.h,offset);
    if(length(travel)>.02&&dot(flat(sub(center,A.h)),travel)<0)cost+=.52;
    const candidate={A,B,setup,T,cost,offset,center,pinned,stepping,ratio,axis:A.direction,start:A.n,end:B.n};
    schedule(candidate,rig);
    if(!best||candidate.cost<best.cost)best=candidate
   }
  }
  if(!best)return null;
  const {setup}=best;
  for(let s of legs){
   const h=setup[s];
   h.land=Math.max(h.off+1,h.land);
   h.events=[];
   const moved=length(sub(h.a.ankle,h.b.ankle));
   if(h.b.on&&!h.lock&&moved>.118*ratio&&h.land+h.a.gap*10>1){
    let frame=best.start+h.land;
    h.events.push({type:'footstep',side:s,second:frame/Studio3.FPS,frame,position:[...h.b.ankle.slice(0,2),0],
        speed:Math.min(5.7,moved*Studio3.FPS/(h.land-h.off)),strength:clamp(.247+.392*moved,.19,.63),source:'transition'})
   }
  }
  b.origin=add(b.origin,best.offset);b.start=best.start;b.transition=best.T;
  return best
 }
 // Evaluate successive support times against leg reach before solving the
 // knees. A fast running cut may contain flight, a walking splice may not.
 function schedule(q,rig){
  const {A,B,T,setup,pinned,stepping,ratio,center}=q;
  const running=Math.max(length(flat(A.v)),length(flat(B.v)))/ratio>.077;
  const order=legs.slice().sort((a,b)=>dot(sub(setup[a].a.ankle,setup[b].a.ankle),q.axis));
  const foot=order[0],back=order[1];
  let best=Infinity,choice=null;
  const centers=Array.from({length:T+1},(_,i)=>cub(A.h,center,A.v,B.v,i/T,T));
  const needed=legs.map(s=>{
   const h=rig.head;
   return length(sub(h['thigh_'+s],h['calf_'+s]))+length(sub(h['calf_'+s],h['foot_'+s]))-.002
  });
  const schedules=[];
  if(pinned)schedules.push([0,T]);
  else{
   let split=stepping.length===2?setup[foot].d/(setup[foot].d+setup[back].d||1):.5;
   if(stepping.length===1)split=setup[stepping[0]==='l'?'r':'l'].a.on?.68:.32;
   const middle=clamp(Math.round(T*split),1,T-1);
   for(const i of new Set([1,T-1,middle,Math.round(T*.32),Math.round(T*.68),Math.floor(T*.5),middle-1,middle+1])){
    if(i<1||i>=T)continue;
    schedules.push([i,i]);if(running)schedules.push([Math.max(i-2,0),Math.min(T,i+2)])
   }
  }
  for(const [off,land]of schedules){
   let cost=0;
   for(let s of legs){
    const h=setup[s],other=setup[s==='l'?'r':'l'];
    h.off=0;h.land=T;
    if(!h.lock&&!pinned){
     if(stepping.length===2){if(s===foot)h.land=land;else h.off=off}
     else if(stepping.length===1){
      if(h.a.on&&h.b.on){
       if(other.a.on)h.land=land;
       else if(other.b.on)h.off=off
      }else if(h.a.on)h.off=off;
      else if(h.b.on)h.land=land
     }else{
      if(h.a.on)h.off=off;
      if(h.b.on)h.land=land
     }
    }
    const distance=Math.hypot(h.d,(h.b.gap-h.a.gap)/ratio);
    cost+=.22*Math.max(0,distance*30/Math.max(1,h.land-h.off)-(running?4.75:3.3))**2;
    if(!h.lock&&distance>.095&&h.land-h.off<3)cost+=.97
   }
   let air=0,prev=0,deep=0,jerk=0;
   for(let i=1;i<T;i++){
    const t=i/T,u=ease(t),hip=centers[i];
    let lower=0,ground=false;
    for(let j=0;j<2;j++){
     const h=setup[legs[j]],start=h.a.on&&i<=h.off,end=h.b.on&&i>=h.land;
     if(!h.lock&&!start&&!end)continue;
     ground=true;
     const p=h.lock?add(h.a.ankle,h.pivot[i]):start?h.a.ankle:h.b.ankle;
     if(h.lock)p[2]+=(h.b.ankle[2]-h.a.ankle[2])*u;
     const d=sub(add(hip,mix(h.a.thigh,h.b.thigh,u)),p);
     const z=Math.sqrt(Math.max(0,needed[j]**2-d[0]**2-d[1]**2));
     lower=Math.max(lower,d[2]-z);
    }
    if(!ground)air++;
    deep=Math.max(deep,lower);jerk=Math.max(jerk,Math.abs(lower-prev));prev=lower
   }
   cost+=Math.max(0,air-(running?4:0))*.415+(running?.012:.09)*air;
   cost+=jerk*5.9+deep*3.86+Math.max(0,deep-.087)*37;
   if(cost<best){
    best=cost;choice=legs.map(k=>[setup[k].off,setup[k].land])
   }
  }
  q.cost+=best;
  legs.forEach((s,j)=>{[setup[s].off,setup[s].land]=choice[j]})
 }
 function legGoal(bridge,rig,leg,f){
  const {a,b,off,land,d,lock,pivot}=bridge.setup[leg],n=f-bridge.start,T=bridge.T;
  const t=lock?n/T:clamp((n-off)/(land-off),0,1),u=ease(t);
  const foot=quat(a.R,b.R,u),toe=quat(a.toe,b.toe,u);
  const on=lock||a.on&&n<=off||b.on&&n>=land;
  const v=[0,0,0],lim=(d+.062)/Math.max(1,land-off)*1.57;
  let goal=cub(a.ankle,b.ankle,a.on?v:cap(a.v,lim),b.on?v:cap(b.v,lim),t,land-off);
  if(lock)goal=add(goal,sub(pivot[n],scale(pivot[T],u)));
  const min=top(rig,leg,foot,toe);
  const rise=lock?0:16*t*t*(1-t)*(1-t)*bridge.ratio*clamp(.033+.084*d,.036,.167);
  const gap=(1-u)*a.gap+u*b.gap+rise;
  goal[2]=min+gap;
  return {goal,foot,toe,active:on,min}
 }
 function solveLeg(rig,leg,pose,target){
  const th='thigh_'+leg,ca='calf_'+leg,ft='foot_'+leg,ba='ball_'+leg;
  const {goal,foot,toe}=target;
  const a=pose[th],b=pose[ca],c=pose[ft],hip=a.p;
  const first=sub(b.p,hip),second=sub(c.p,b.p),L=length(first),M=length(second);
  const dxy=flat(sub(goal,hip)),dz=goal[2]-hip[2];
  const reach=L+M-.0001;
  if(length(dxy)**2+dz*dz>reach*reach){
   let xy=cap(dxy,Math.sqrt(Math.max(0,reach*reach-dz*dz)));
   goal[0]=hip[0]+xy[0];goal[1]=hip[1]+xy[1];goal[2]=Math.max(goal[2],hip[2]-reach)
  }
  const axis=unit(sub(goal,hip),[0,0,-1]),d=clamp(length(sub(goal,hip)),Math.abs(L-M)+.00001,reach);
  const along=(d*d+L*L-M*M)/(2*d);
  const forward=turn(a.R,[1,0,0]),old=unit(sub(c.p,hip));
  const pole=sub(first,scale(old,dot(first,old)));
  const stable=add(pole,scale(forward,Math.max(.0,.041-length(pole))));
  const v=unit(sub(stable,scale(axis,dot(stable,axis))),[1,0,0]);
  const knee=add(add(hip,scale(axis,along)),scale(v,Math.sqrt(Math.max(0,L*L-along*along))));
  const qa=swing(first,sub(knee,hip)),qb=swing(second,sub(goal,knee));
  a.R=norm(mul(qa,a.R));
  b.p=knee;b.R=norm(mul(qb,b.R));
  const twist=pose[th+'_twist'];if(twist){twist.p=hip.slice();twist.R=norm(mul(qa,twist.R))}
  c.p=goal;c.R=foot;
  pose[ba]={R:toe,p:add(goal,turn(foot,sub(rig.head[ba],rig.head[ft])))}
 }
 function apply(bridge,f,pose,rig){
  const {A,B,T,center}=bridge,n=f-bridge.start,t=n/T;
  const hip=cub(A.h,center,A.v,B.v,t,T),goals={};
  const shift=sub(hip,pose.pelvis.p);
  // Use the original height easing for deep squats. Clamp excessive lowering
  // if the requested positions cannot be reached by the actor's leg lengths.
  let lower=0;
  for(let leg of legs){
   const v=goals[leg]=legGoal(bridge,rig,leg,f);
   const h=add(pose['thigh_'+leg].p,shift),l=rig.head;
   const reach=length(sub(l['thigh_'+leg],l['calf_'+leg]))+length(sub(l['calf_'+leg],l['foot_'+leg]))-.00018;
   const x=length(flat(sub(v.goal,h)));
   const top=v.goal[2]+Math.sqrt(Math.max(.0001,reach*reach-x*x));
   if(v.active)lower=Math.max(lower,h[2]-top)
  }
  const dz=clamp(lower,0,.133*bridge.ratio);
  for(let k of rig.names){
   pose[k].p=add(pose[k].p,shift);
   pose[k].p[2]-=k==='Root'?shift[2]:dz
  }
  for(let leg of legs)solveLeg(rig,leg,pose,goals[leg]);
  return {mask:{l:goals.l.active,r:goals.r.active},shift:[shift[0],shift[1],shift[2]-dz]}
 }
 return {prepare,apply}
})();
