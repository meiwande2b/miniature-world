'use strict';
// Source poses use metres and floor-relative boot centres. Rebuild the
// supporting ankle from the actual shoe and a chosen heel/toe pivot.
// A footstep is an event, while a plant is a time interval.
const Footwork4=(R=>{
 const {X,Y,Z,O,clamp,D,sides,sign,lerp,mix,len,vec,scale,sub,unit,dist,dot,mul,rotate,axis,euler,step,smooth}=R;
 const wrap=x=>Math.atan2(Math.sin(x),Math.cos(x));
 const turn=(a,b,t)=>a+wrap(b-a)*t;
 const normXY=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
 function sole(c,s,rot){
  const shoe=c.r.soles?.[s];
  let z=Infinity;
  if(!shoe?.length)return c.pad[s];
  for(const q of shoe)z=Math.min(z,rotate(rot,q)[2]);
  return -z
 }
 // The same weighted outsole the deformer and inspection pass use. The
 // floor is evaluated at the final bend, not on a rigid bounding box.
 function rollingSole(c,s,rot,bend){
  if(!bend||!c.r.toe_flex)return sole(c,s,rot);
  const h='foot_'+s,b='ball_'+s;
  const form={[h]:{p:O,R:rot},[b]:{p:rotate(rot,sub(c.r.head[b],c.r.head[h])),R:mul(rot,axis(Y,-bend))}};
  return -Math.min(...R.sole(c.r,form,s).map(q=>q[2]))
 }
 function boot(c,s,v){
  const {r,y}=c;
  const yaw=axis(Z,v.yaw),pitch=clamp(v.pitch||0,-.72,1.11);
  // Turning a toe-down shoe past vertical can reverse its projected
  // heading. An airborne capture uses a full 3D orientation instead.
  const w=v.release||0,base=mul(yaw,axis(Y,pitch));
  const q=w?R.blend(base,v.airRotation,w):base;
  const center=sub(r.head['ball_'+s],r.head['foot_'+s]);
  // Pin the ball of the shoe while the heel rolls up, or the heel cap
  // during a heel strike. The lowest sole sample sets the vertical offset.
  const pivot=v.pivot||[pitch>0?center[0]:-.045*c.H,0,-c.pad[s]];
  const pad=sole(c,s,q);
  let q0=vec(v.xy,rotate(yaw,sub(pivot,rotate(axis(Y,pitch),pivot))));
  q0[2]=pad+(v.z||0)+(v.floor||0);
  if(w){
   q0=mix(q0,v.ankle,w);q0[2]=Math.max(pad+(v.floor||0),q0[2])
  }
  return {target:c.local(q0),R:mul(y,q),marker:c.local([v.xy[0],v.xy[1],v.floor||0]),yaw:mul(y,yaw)}
 }
 // Optional rolling contact with confidence hysteresis and a travel gate.
 // Known support intervals authored as steps skip inference altogether.
 function detect(a,H){
  const n=a.length,spans=[];
  for(let i=0;i<n;i++){
   let q=a[i];
   const earlier=a[Math.max(0,i-1)],later=a[Math.min(n-1,i+1)];
   q.speed=Math.min(normXY(q.xy,earlier.xy),normXY(q.xy,later.xy))/H;
   const low=q.z<.023*H;
   const has=spans.at(-1),near=has?.end===i-1;
   const on=low&&q.speed<(near?.043:.028)&&(q.confidence>=(near?.27:.59)||q.speed<.004);
   q.plant=false;
   if(!on)continue;
   if(near)has.end=i;
   else spans.push({start:i,end:i})
  }
  // The network may mark two short steps as one contact. A large
  // displacement between quiet endpoints with a speed peak in the
  // middle is a swing. Never freeze the shoe behind a moving pelvis.
  const groups=[];
  function cut(i,j){
   if(j<i+1&&i!==0&&j!==n-1)return;
   if(j-i>9&&normXY(a[i].xy,a[j].xy)>.19*H){
    let best=-1,at=i;
    for(let q=i+3;q<=j-3;q++){
     const speed=normXY(a[q-2].xy,a[q+2].xy);
     if(speed>best){at=q;best=speed}
    }
    if(best>.06*H&&best>normXY(a[i].xy,a[i+2].xy)*1.47&&best>normXY(a[j].xy,a[j-2].xy)*1.47){
     const half=Math.max(2,Math.min(5,Math.floor((j-i)/4),at-i-1,j-at-1));
     cut(i,at-half);cut(at+half,j);return
    }
   }
   groups.push({start:i,end:j})
  }
  for(const s of spans)cut(s.start,s.end);
  return groups
 }
 // Walking has no flight phase. Resolve a short gap in the predicted
 // supports only if both feet are close to the floor and trading places.
 // Running, jump and unlabelled source data retain their flight phase.
 function walk(spans,boots,H){
  const all=sides.flatMap(s=>spans[s].map(q=>({s,q}))).sort((a,b)=>a.q.start-b.q.start);
  let prev;
  for(const e of all){
   if(!prev){prev=e;continue}
   const a=prev.q,b=e.q,n=b.start-a.end-1;
   if(n>0&&n<=4&&prev.s!==e.s){
    let ok=true,best=Infinity,at=a.end;
    for(let f=a.end+1;f<b.start;f++){
     if(Math.min(boots[e.s][f].z,boots[prev.s][f].z)>.052*H)ok=false
    }
    if(ok){
     for(let f=a.end;f<b.start;f++){
      const x=boots[prev.s][f],y=boots[e.s][f+1];
      const err=x.z+y.z+.005*Math.abs(a.end+b.start-2*f-1)+.009*(2-x.confidence-y.confidence);
      if(err<best){best=err;at=f}
     }
     a.end=at;b.start=at+1
    }
   }
   if(b.end>=a.end)prev=e
  }
 }
 function infer(a,H,lock=true,groups=detect(a,H),roll=false){
  const n=a.length;
  for(let k=0;k<groups.length;k++){
   const {start:i,end:j}=groups[k],l=j-i+1;
   let total=0,p=[0,0,0],u=0,v=0;
   for(let t=i;t<=j;t++){
    const q=a[t],w=Math.max(.15,q.confidence)/(1+q.speed*63);
    total+=w;p=vec(p,q.xy,w);
    u+=w*Math.sin(q.yaw);v+=w*Math.cos(q.yaw)
   }
   const anchor=scale(p,1/total),yaw=Math.atan2(u,v);
   // A short plant abutting an endpoint uses that authored pose.
   if(i===0&&j<n-1){anchor[0]=a[0].xy[0];anchor[1]=a[0].xy[1]}
   if(j===n-1&&i>0){anchor[0]=a[j].xy[0];anchor[1]=a[j].xy[1]}
   for(let t=i;t<=j;t++){
    const q=a[t];q.plant=true;q.id=k;
    if(lock){
     // A planted ball can carry a raised heel. Preserve this change
     // of support rather than requiring the ankle to stay horizontal.
     const rollOut=roll&&j<n-1?step(j-Math.min(6,l),j,t)*clamp(a[Math.min(n-1,j+2)].pitch,.045,.58):0;
     const rollIn=roll&&i>0?step(i+Math.min(3,l),i,t)*clamp(a[i-1].pitch,-.16,0):0;
     q.xy=anchor;q.yaw=yaw;q.z=0;q.pitch=rollOut+rollIn
    }
   }
  }
  for(let k=-1;k<groups.length;k++){
   let left=groups[k]?.end??-1,right=groups[k+1]?.start??n;
   if(right-left<=1)continue;
   const both=left>=0&&right<n;
   const travel=both?normXY(a[left].xy,a[right].xy):0;
   const stepHeight=clamp(travel*.158,.008*H,.112*H);
   for(let t=left+1;t<right;t++){
    if(!lock)continue;
    const q=a[t],u=(t-left)/(right-left);
    if(both){
     // For a low/shuffling foot, keep toe clearance through the swing.
     // Give the source room to describe the rest of the path.
     const arch=Math.sin(u*Math.PI)**1.42;
     q.z=Math.max(q.z,stepHeight*arch);
     const glide=mix(a[left].xy,a[right].xy,smooth(u));
     q.xy=mix(q.xy,glide,.41+.31*(1-arch));
     q.yaw=turn(q.yaw,turn(a[left].yaw,a[right].yaw,u),.37);
    }
    let settle=1;
    if(left>=0){
     const w=step(0,Math.min(4,(right-left)*.55),t-left);
     q.xy=mix(a[left].xy,q.xy,w);q.yaw=turn(a[left].yaw,q.yaw,w);settle=Math.min(settle,w)
    }
    if(right<n){
     const w=step(0,Math.min(4,(right-left)*.55),right-t);
     q.xy=mix(a[right].xy,q.xy,w);q.yaw=turn(a[right].yaw,q.yaw,w);settle=Math.min(settle,w)
    }
    if(!roll)q.pitch*=settle;
    else{
     if(left>=0)q.pitch=lerp(a[left].pitch,q.pitch,step(0,3,t-left));
     if(right<n)q.pitch=lerp(a[right].pitch,q.pitch,step(0,3,right-t))
    }
    q.z*=.54+.46*settle
   }
  }
  return groups
 }
 function sample(a,at){
  const i=Math.floor(at),p=a[i],q=a[Math.min(i+1,a.length-1)],u=at-i;
  if(u===0)return p;
  const pick=u<.5?p:q;
  const air=p.ankle&&q.ankle?{ankle:mix(p.ankle,q.ankle,u),knee:mix(p.knee,q.knee,u),
                  airRotation:R.blend(p.airRotation,q.airRotation,u),release:lerp(p.release,q.release,u)}:{};
  return {...air,xy:mix(p.xy,q.xy,u),z:lerp(p.z,q.z,u),yaw:turn(p.yaw,q.yaw,u),
    pitch:lerp(p.pitch,q.pitch,u),id:pick.id,plant:p.plant&&q.plant&&p.id===q.id}
 }
 function lowerBy(hip,target,reach){
  const horizontal=normXY(hip,target);
  return hip[2]-target[2]-Math.sqrt(Math.max(.01,reach**2-horizontal**2))
 }
 function fit(c,d){
  const {r,u,dim,previous}=c,{p}=d;
  let lower=0;
  const plan={};
  for(const s of sides){
   const a=d.steps[s],b=plan[s]=boot(c,s,a);
   const hip=p['thigh_'+s].p;
   const reach=(dim['thigh_'+s]+dim['calf_'+s])*.9987;
   const lift=lowerBy(hip,b.target,reach);
   lower=Math.max(lower,lift);
   if(a.plant){
    d.feet[s]={name:'step'+a.id,marker:b.marker,z:u.position[2]+(a.floor||0)};
    if(Math.abs(a.pitch||0)<.002)delete d.feet[s].marker
   }else d.feet[s]={groundOnly:true,z:u.position[2]+(a.floor||0)}
  }
  if(lower>0)R.shift(r,p,'pelvis',[0,0,-lower]);
  for(const s of sides){
   const q=plan[s],key='leg_'+s;
   const hip=p['thigh_'+s].p;
   if(d.capture&&!d.steps[s].plant){
    // In acrobatic captures an ankle may be much closer to the hip
    // than the destination knee permits. Free the unweighted shoe
    // horizontally, never push its sole through the floor.
    const a=dim['thigh_'+s],b=dim['calf_'+s],near=Math.sqrt(a*a+b*b+2*a*b*Math.cos(151*D));
    const radial=sub(q.target,hip),x=normXY(q.target,hip);
    const wanted=Math.sqrt(Math.max(0,near**2-radial[2]**2));
    if(x<wanted){
     const forward=rotate(q.yaw,X),delta=wanted-x;
     q.target=vec(q.target,unit([radial[0],radial[1],0],forward),delta);
     d.swingFit=Math.max(d.swingFit||0,delta)
    }
   }
   // Keep the knee in the turning plane between pelvis and toes.
   q.pole=d.steps[s].pole||vec(hip,rotate(R.blend(p.pelvis.R,q.yaw,.6),[.61,.072*sign(s),-.4]));
   if(d.capture&&d.steps[s].knee){
    // Estimate the bend plane from the captured knee, not the heading
    // of the toe. Keep the anatomical fallback through a straight leg.
    const source=rotate(c.y,d.steps[s].knee),dir=unit(sub(q.target,hip));
    const bend=R.project(source,dir),strength=step(.019*c.H,.077*c.H,len(bend));
    const ref=rotate(p.pelvis.R,[.58,.043*sign(s),0]);
    q.pole=vec(hip,mix(ref,scale(unit(bend,ref),.59),strength));
    q.transport=true
   }
   const x=previous[key]=R.limb(r,p,s,q,previous[key],true);
   p['ball_'+s].R=q.R;
   R.fk(r,p,'foot_'+s);
   d.shapes['bend_'+s]=clamp((x.angle-6)/94);
   d.shapes['hem_'+s]=clamp((x.angle-12)/84);
   if(x.miss>.0015)d.targets.push(x)
  }
  d.crouchAdjustment=lower
 }
 // Control point for paths on flat ground. Time is measured in source
 // frames so a sub-frame preview can reconstruct the same release points.
 function stepPath(keys,t){
  if(Math.abs(t-Math.round(t))<1e-8)t=Math.round(t);
  const k=keys.findLastIndex(x=>t>=x[0]),i=Math.max(0,k);
  const [from,x,y,yaw,out=0,clearance=.076,toe=.27]=keys[i],b=keys[i+1];
  const last=[x,y,0],offset=b?b[0]-out:1;
  if(!b||!out||t<=offset){
   const pitch=b&&out?step(offset-3,offset,t)*toe:0;
   const down=keys[i-1]?.[4]?-step(from+2,from,t)*.052:0;
   return {xy:last,yaw:yaw*D,z:0,id:i,plant:true,pitch:pitch+down}
  }
  const a=clamp((t-offset)/out),w=smooth(a);
  return {xy:mix(last,[b[1],b[2],0],w),yaw:turn(yaw*D,b[3]*D,w),
    z:Math.sin(Math.PI*a)**1.34*clearance,pitch:lerp(toe,-.052,w)+.213*Math.sin(2*a*Math.PI)*Math.min(1,toe/.21),
    id:i,plant:false}
 }
 // A landing consists of compression, support and recovery. Use the
 // incoming speed for the first phase, and the next intent only once the
 // same absorbing pose has been reached. Distances integrate the velocity.
 function recovery(elapsed,down,speed,exit){
  const follow=exit==='ride',compress=clamp(.071+.012*down,.082,.149);
  const dwell=follow?.044:.127,returnTime=follow?.331:.536,end=compress+dwell;
  const age=Math.max(0,elapsed),u=clamp((age-end)/returnTime);
  const load=step(0,compress,age)*step(end+returnTime,end,age);
  const amplitude=clamp(.065+.045*down,.095,.289);
  const spring=age<=end?0:.012*Math.sin((age-end)*17.1)*Math.exp(-(age-end)*4.11);
  const offset=amplitude*load+spring;
  const duration=follow?.391:.613,coast=follow?.89:0;
  const after=Math.max(0,age-compress),t=clamp(after/duration);
  const distance=speed*(age-(1-coast)*(duration*(t**3-.5*t**4)+Math.max(0,after-duration)));
  const current=speed*(1-(1-coast)*smooth(t));
  return {load,compress,dwell,end,distance,current,offset,follow,u,settle:step(end,end+returnTime*1.46,age)}
 }
 return {recovery,lowerBy,sole,rollingSole,boot,detect,walk,infer,sample,fit,stepPath,wrap,turn}
})(typeof Rig4!=='undefined'?Rig4:require('./rig.js'));
if(typeof module!=='undefined'&&module.exports)module.exports=Footwork4;

