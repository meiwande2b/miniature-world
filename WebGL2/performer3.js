'use strict';
// Terrain-aware character motion for the miniature editor. World metres, +Z up.
// Resolves a whole clip once; playback, fractional scrubbing and export are stateless.
// Dependencies: pose-layer.js, arm-track.js, dynamics.js.
// articulate(clip, rig, {strength, morphs}) returns {clip, stats}; enabled separately.
// solve(clip, rig, {mode, surface(x,y,seconds), second, strength, side, morphs})
// returns {clip, events, stats}. The source may be reused. Read a changed pose
// from the returned clip.solved, not from the original packed descriptors.
const Performer3=(()=>{
 const {vec:add,sub,scale,mul,rotate:rot,unit,dot,cross,norm,real}=ArmLayer;
 const zero=[0,0,0],X=[1,0,0],Y=[0,1,0],Z=[0,0,1],I=[1,0,0,0],sides=['l','r'];
 const sign=s=>s==='l'?1:-1,other=s=>s==='l'?'r':'l';
 const len=v=>Math.hypot(...v),clamp=(x,a=0,b=1)=>Math.max(a,Math.min(x,b));
 const sq=x=>x*x,lerp=(a,b,x)=>a+x*(b-a),mix=(a,b,x)=>add(a,sub(b,a),x);
 const smooth=x=>x*x*(3-2*x),ease=(a,b,x)=>smooth(clamp((x-a)/(b-a)));
 const curve=(a,b,c,d,x)=>ease(a,b,x)*ease(d,c,x);
 const gainLimit=g=>g<=1.19?g:1.19+.389*Math.tanh((g-1.19)/.476);
 const deg=Math.PI/180,flat=a=>[a[0],a[1],0];
 const project=(a,axis)=>add(a,axis,-dot(a,axis));
 const axis=(n,a)=>[Math.cos(a*.5),...scale(n,Math.sin(a*.5))];
 const inv=q=>[q[0],-q[1],-q[2],-q[3]];
 const orient=(yaw,pitch,roll=0)=>mul(axis(Z,yaw),mul(axis(Y,pitch),axis(X,roll)));
 const delta=(q,r)=>mul(q,inv(r));
 function swing(a,b){
  a=unit(a);b=unit(b);
  let u=cross(a,b),d=dot(a,b);
  if(d<-.9999999)return axis(unit(cross(a,Math.abs(a[2])>.92?Y:Z)),Math.PI);
  return norm([1+d,...u])
 }
 function blend(a,b,w){
  const k=real(a,b)<0?-w:w;
  return norm(a.map((v,i)=>v*(1-w)+k*b[i]))
 }
 function align(from,to,reference,guide){
  const q=swing(from,to),d=unit(to),first=unit(project(rot(q,reference),d));
  const target=unit(project(guide,d),first);
  return mul(axis(d,Math.atan2(dot(cross(first,target),d),dot(first,target))),q)
 }
 // Interpolate each coordinate with a monotone Hermite curve: no overshooting a floor hold.
 function path(table,t){
  let last=table.length-1;
  if(t<=table[0][0])return table[0].slice(1);
  if(t>=table[last][0])return table[last].slice(1);
  let i=0;while(i<last-1&&table[i+1][0]<t)i++;
  let a=table[i],b=table[i+1],dt=b[0]-a[0],u=(t-a[0])/dt;
  const slope=(l,c,r,k)=>{
   if(!l||!r)return 0;
   let v=(c[k]-l[k])/(c[0]-l[0]),w=(r[k]-c[k])/(r[0]-c[0]);
   return v*w<=0?0:2*v*w/(v+w)
  };
  let value=[];for(let k=1;k<a.length;k++){
   let v=slope(table[i-1],a,b,k),w=slope(a,b,table[i+2],k);
   value.push(lerp(a[k],b[k],smooth(u))+u*(1-u)*dt*((1-u)*v-u*w))
  }
  return value
 }
 function twoBone(origin,target,pole,L,M){
  let v=sub(target,origin),d=len(v),along=unit(v,[0,0,-1]);
  const x=clamp(d,Math.abs(L-M)+.003,(L+M)*.99996);
  const a=.5*(x+(L*L-M*M)/x),h=Math.sqrt(Math.max(0,L*L-a*a));
  let out=unit(project(pole,along),unit(project(Math.abs(along[0])<.94?X:Z,along)));
  return [add(add(origin,along,a),out,h),add(origin,along,x)]
 }
 function contiguous(mask){
  const out=[];
  for(let a=0;a<mask.length;){
   if(!mask[a]){a++;continue}
   let b=a+1;while(b<mask.length&&mask[b])b++;out.push([a,b]);a=b
  }
  return out
 }
 function buildRig(rig){
  const H=rig.head,weights={pelvis:[.142,.35],spine_01:[.107,.5],spine_02:[.108,.58],spine_03:[.188,.818],neck_01:[.019,.64],head:[.074,.536]};
  const measures={};
  for(let s of sides){
   const thigh='thigh_'+s,calf='calf_'+s,foot='foot_'+s,ball='ball_'+s,upper='upperarm_'+s,lower='lowerarm_'+s,hand='hand_'+s;
   const L=len(sub(H[thigh],H[calf])),M=len(sub(H[calf],H[foot]));
   const A=len(sub(H[upper],H[lower])),B=len(sub(H[lower],H[hand]));
   const pivot=sub(H[ball],H[foot]),sole=rig.soles[s].map(p=>({p,g:rig.toe_flex?ease(.581,1.273,p[0]/Math.max(.03,pivot[0])):0}));
   const arm=sub(H[lower],H[upper]),fore=sub(H[hand],H[lower]);
   const ref=unit(cross(fore,arm),Y);
   const middle=sub(H['middle_01_'+s]||rig.tail[hand],H[hand]);
   const outer=sub(H['pinky_01_'+s]||H[hand],H['index_01_'+s]||rig.tail[hand]);
   measures[s]={L,M,A,B,pivot,sole,arm,fore,ref,middle,outer,
    leg:L+M,wrist:A+B,front:Math.max(...rig.soles[s].map(a=>a[0])),
    back:Math.min(...rig.soles[s].map(a=>a[0])),bottom:Math.min(...rig.soles[s].map(a=>a[2]))};
   for(let [name,m,u]of [['thigh',.102,.428],['calf',.048,.446],['foot',.016,.47],['upperarm',.028,.49],['lowerarm',.017,.43],['hand',.008,.8]])weights[name+'_'+s]=[m,u]
  }
  return {weights,measures}
 }
 function actor(source,rig,options){
  if(source.load||source.info.team||source.info.details?.handles)throw Error('先解除握持和双人动作约束，再做地面适应');
  let fps=source.fps,N=source.length;
  if(!Number.isInteger(N)||N<2||!Number.isFinite(fps)||fps<=0||!source.solved||source.solved.q.length!==8*rig.names.length*N)
   throw Error('地面适应需要完整的自由动作');
  const {weights,measures}=buildRig(rig);
  const ratio=.5*(measures.l.leg+measures.r.leg)/.87956;
  const rows=new PoseRows(source,rig),frames=Array.from({length:N},(_,i)=>{
   let read=rows.read(i),memo=Object.create(null);
   return name=>memo[name]??=read(name)
  });
  const rawLevel=typeof options.surface==='function'?options.surface:()=>0;
  const sample=(x,y,t)=>{let z=rawLevel(x,y,t);return Number.isFinite(z)?z:-Infinity};
  const masks={},holds={};
  for(let s of sides){
   let hits=source.info.support?.[s]||[];
   let mask=masks[s]=new Uint8Array(N);for(let [a,b]of hits)mask.fill(1,Math.max(0,a),Math.min(b,N));
   if(!hits.length){
    for(let f=0;f<N;f++){
     const k='foot_'+s,a=frames[f](k).p;
     mask[f]=+(a[2]<.155*ratio&&len(sub(a,frames[f+1<N?f+1:f-1](k).p))*fps<.86)
    }
   }
   holds[s]=contiguous(mask)
  }
  const gain=options.strength??1;
  if(!Number.isFinite(gain)||gain<0||gain>3)throw Error('身体响应强度应介于 0 和 3 之间');
  const second=options.second??0;
  if(!Number.isFinite(second))throw Error('起始时间需为有限秒数');
  return {source,N,fps,ratio,rig,H:rig.head,weights,measures,rows,frames,masks,holds,sample,options,
   gain,cue:Math.round(clamp(second*fps,0,N-1)),mode:options.mode||'auto',stats:{mode:'none',start:null,drop:0,side:null,movedSteps:0,peakStep:0,plantOffset:0,phases:[]}}
 }
 // Exact rolling metatarsal contacts for shoes bound with fitting.bend_sole.
 function shoePoints(ctx,s,R,toe){
  const {pivot,sole}=ctx.measures[s];
  let bend=rot(delta(inv(R),inv(toe)),Z);
  const phi=Math.atan2(bend[0],bend[2]),sn=Math.sin(phi*.5),cs=Math.cos(phi*.5);
  if(!ctx.rig.toe_flex||Math.abs(phi)<1e-6)return sole.map(({p})=>rot(R,p));
  return sole.map(({p,g})=>{
   if(!g)return rot(R,p);
   let u=sub(p,pivot),a=2*Math.atan2(g*sn,1+g*(cs-1)),c=Math.cos(a),si=Math.sin(a);
   return rot(R,add(pivot,[c*u[0]+si*u[2],u[1],c*u[2]-si*u[0]]))
  })
 }
 function shoeBase(ctx,s,xy,R,toe,t,points=shoePoints(ctx,s,R,toe)){
  let h=-Infinity;
  for(let p of points)h=Math.max(h,ctx.sample(xy[0]+p[0],xy[1]+p[1],t)-p[2]);
  return h+.0014
 }
 function footCenter(ctx,f,s){
  const u=ctx.frames[f]('foot_'+s);
  return add(u.p,rot(u.R,[.054*ctx.ratio,0,0]))
 }
 function supportLoss(ctx){
  let {N,fps,cue,mode,gain,frames,holds,masks,sample,ratio}=ctx;
  if(!gain||mode==='step'||mode==='gap'||mode==='none'||mode==='off')return null;
  const forced=mode!=='auto';
  let best=null;
  for(let s of sides){
   for(let [a,b]of holds[s]){
    if(b<cue-1)continue;
    if(forced){
     const f=clamp(cue,a,b-1);
     const score=Math.abs(f-cue)+(f<a?1:0)+.20*Math.abs(cue-a);
     if(!best||score<best.score)best={f:cue,s,score,a,b,mode};
     continue
    }
    // Compare elevations at the SAME x,y: crossing a static edge is not a collapse.
    let limit=Math.max(a,cue-1);
    for(let f=limit;f<b;f++){
     const p=footCenter(ctx,f,s),[x,y]=p,t=f/fps;
     const prev=sample(x,y,Math.max(0,Math.min(cue/fps,t-.35)));
     const current=sample(x,y,t),expected=sample(x,y,Math.min((N-1)/fps,t+.32));
     if(!Number.isFinite(prev))continue;
     const drop=Math.min(.72*ratio,prev-Math.min(current,expected));
     if(prev-current<.004*ratio||drop<.024*ratio)continue;
     const score=f+.26*(f-a)/Math.max(1,b-a);
     if(!best||score<best.score)best={f:Math.max(0,f-1),s,score,drop,a,b,base:prev,mode:drop*gain>.12*ratio?'fall':'stumble'};
     break
    }
   }
  }
  if(!best&&forced)best={f:cue,s:'l',a:cue,b:N,mode};
  if(best){
   let {f,s}=best;
   if(ctx.options.side==='l'||ctx.options.side==='r')best.s=s=ctx.options.side;
   let p=footCenter(ctx,f,s),z=sample(p[0],p[1],Math.max(0,f/fps-.29));
   best.base??=Number.isFinite(z)?z:0;
   best.drop??=0;
   Object.assign(ctx.stats,{mode:best.mode,start:f/fps,drop:best.drop,side:s})
  }
  return best
 }

 // Build a complete output pose by true forward kinematics, including helper bones.
 function child(ctx,out,k,R){
  const par=ctx.rig.parents[k],pose=out[par];
  if(!pose)return;
  out[k]={R:R||pose.R,p:add(pose.p,rot(pose.R,sub(ctx.H[k],ctx.H[par])))}
 }
 function boneTip(ctx,k,o,bias=1){
  return add(o.p,rot(o.R,sub(ctx.rig.tail[k],ctx.H[k])),bias)
 }
 function twist(ctx,out,k,near,amount){
  const name=k+'_twist';
  if(!ctx.H[name])return;
  const A=out[k],B=out[near],n=unit(sub(boneTip(ctx,k,A),A.p));
  const q=delta(B.R,A.R),v=dot(q.slice(1),n);
  const w=2*Math.atan2(v*Math.sign(q[0]||1),Math.abs(q[0]));
  const turn=clamp(w,-1.53,1.53)*amount*ease(.10,.54,Math.hypot(v,q[0]));
  out[name]={R:mul(axis(n,turn),A.R),p:A.p}
 }
 function leg(ctx,out,s,ankle,foot,ball,pole,source=null,weight=1){
  const th='thigh_'+s,ca='calf_'+s,ft='foot_'+s,ba='ball_'+s,H=ctx.H;
  const {L,M}=ctx.measures[s],hip=out[th].p;
  let [knee,end]=twoBone(hip,ankle,pole,L,M);
  const plane=unit(project(pole,unit(sub(hip,end))),X);
  function up(k,v,rest){
   if(source){
    const R=source(k).R,moved=mul(swing(rot(R,rest),v),R);
    if(weight<.0001)return moved;
    return blend(moved,align(rest,v,X,plane),weight)
   }
   return align(rest,v,X,plane)
  }
  out[th].R=up(th,sub(knee,hip),sub(H[ca],H[th]));
  out[ca]={p:knee,R:up(ca,sub(end,knee),sub(H[ft],H[ca]))};
  out[ft]={p:end,R:foot};
  child(ctx,out,ba,ball);
  twist(ctx,out,th,'pelvis',.497);
  return len(sub(end,ankle))
 }
 function forearm(ctx,out,s,wanted,pole,handR,grip,source,weight){
  const H=ctx.H,k='upperarm_'+s,b='lowerarm_'+s,h='hand_'+s;
  const shoulder=out[k].p,{A,B,ref,arm,fore,middle}=ctx.measures[s];
  const [elbow,wrist]=twoBone(shoulder,wanted,pole,A,B);
  const v=sub(elbow,shoulder),u=sub(wrist,elbow);
  const across=unit(cross(u,v),Y);
  const armR=align(arm,v,ref,across),elbowR=align(fore,u,ref,across);
  function join(k,q,oldDir,newDir){
   if(weight>.999)return q;
   const old=source(k).R;
   return blend(mul(swing(rot(old,oldDir),newDir),old),q,weight)
  }
  out[k].R=join(k,armR,arm,v);
  out[b]={p:elbow,R:join(b,elbowR,fore,u)};
  const natural=mul(swing(rot(out[b].R,middle),u),out[b].R);
  let R=handR?blend(natural,handR.q,handR.w):natural;
  if(weight<1)R=blend(mul(delta(out[b].R,source(b).R),source(h).R),R,weight);
  out[h]={p:wrist,R};
  twist(ctx,out,k,'clavicle_'+s,.615);
  twist(ctx,out,b,h,.85);
  const down=unit(project(scale(ref,-sign(s)),unit(middle)),[0,0,-1]);
  for(let digit of ['thumb','index','middle','ring','pinky']){
   for(let i=1;i<=3;i++){
    let name=digit+'_0'+i+'_'+s;
    if(!H[name])continue;
    const parent=ctx.rig.parents[name],bend=unit(cross(sub(ctx.rig.tail[name],H[name]),down));
    const local=axis(bend,grip*(digit==='thumb'?.49:1)*[.476,.951,.328][i-1]);
    const base=weight<1?blend(mul(inv(source(parent).R),source(name).R),local,weight):local;
    child(ctx,out,name,mul(out[parent].R,base))
   }
  }
  return len(sub(wrist,wanted))
 }
 function oldPose(ctx,f,shift=zero){
  const p={};
  for(let k of ctx.rig.names){let a=ctx.frames[f](k);p[k]={R:a.R,p:add(a.p,shift)}}
  return p
 }
 function rotateGroup(ctx,out,name,rotation){
  const center=out[name].p;
  for(let k of ctx.rig.names){
   let par=k;
   while(par&&par!==name)par=ctx.rig.parents[par];
   if(par)out[k]={R:mul(rotation,out[k].R),p:add(center,rot(rotation,sub(out[k].p,center)))}
  }
 }
 function relight(ctx,out,k,v){if(ctx.H[k])child(ctx,out,k,v)}
 function inertia(ctx,out,f,react,env){
  const relative=f/ctx.fps-(react?react.f/ctx.fps:0),slip=react?.mode==='ice';
  const scale=react?gainLimit(ctx.gain):0;
  const drift=scale*(curve(.015,.32,.409,1.086,relative)-.199*curve(.571,.935,1.167,1.554,relative));
  const lean=(slip?-.341:.367)*drift+clamp(env,-.143,.194);
  if(Math.abs(lean)+Math.abs(drift)<.00005)return;
  const side=react?sign(react.s):1;
  const forward=rot(out.pelvis.R,X),frame=axis(Z,Math.atan2(forward[1],forward[0]));
  const tilt=(a,b,c)=>mul(frame,mul(orient(a,b,c),inv(frame)));
  for(let [k,b]of [['spine_01',.48],['spine_02',.33],['spine_03',.19]])rotateGroup(ctx,out,k,tilt(.113*side*drift*b,lean*b,.123*side*b*drift));
  rotateGroup(ctx,out,'neck_01',tilt(-.081*side*drift,-lean*.46+.135*Math.abs(drift),0));
  if(!drift)return;
  for(let s of sides){
   const d=sign(s),op=d*side;
   let lift=.73+.24*(op>0?0:1);
   let a=scale*curve(.038,.354-.049*op,.429,1.163-.043*op,relative);
   rotateGroup(ctx,out,'clavicle_'+s,tilt(-d*a*.09,0,.139*d*a));
   rotateGroup(ctx,out,'upperarm_'+s,tilt(-d*a*.19,-a*(slip?.831:.617+.332*op),d*lift*a));
   rotateGroup(ctx,out,'lowerarm_'+s,tilt(-.261*d*a,-.213*a,-.105*d*a));
  }
 }
 function targets(ctx,f,s){
  const u=ctx.frames[f],k=u('foot_'+s),toe=u('ball_'+s);
  return {p:k.p,R:k.R,toe:toe.R}
 }
 function choosePlant(ctx,a,b,s){
  const {frames,ratio,fps,mode,sample}=ctx,mid=Math.floor((a+b-1)/2),t=mid/fps;
  const {p,R}=targets(ctx,mid,s),dir=unit(flat(rot(R,X)),X),side=cross(Z,dir);
  const scale=ctx.ratio;
  function test(dx){
   const center=add(p,dir,dx);
   const zsample=(x,y)=>{
    const v=add(add(center,dir,x*scale),side,y*scale);
    return sample(v[0],v[1],t)
   };
   const levels=[zsample(-.119,.017),zsample(-.041,.029),zsample(.054,0),zsample(.196,-.012),zsample(.249,.011),zsample(.131,.038)];
   const high=Math.max(...levels),low=Math.min(...levels),slope=high-low;
   // Include the back of the calf and the sock in the clearance test.
   const behind=zsample(-.244,0),backRise=behind>high+.04?.791:0;
   const penalty=backRise+(mode==='gap'?Math.max(0,-high-.024)*2.6:0);
   const score=Number.isFinite(slope)?Math.abs(dx)+Math.max(0,slope-.045)*4.9+penalty+(dx<0?.0035:0):Infinity;
   return {score,z:high,move:scaleVec(dir,dx)}
  }
  function scaleVec(a,u){return [a[0]*u,a[1]*u,0]}
  let best=test(0);
  if(best.score>.0001)for(let n=1;n<=19;n++){
   if(n*.0172*ratio>=best.score)break;
   for(let d of [1,-1]){
    let v=test(d*n*.0172*ratio);
    if(best.score>v.score)best=v
   }
  }
  if(!Number.isFinite(best.score)){best.z=0;ctx.stats.unsupported=(ctx.stats.unsupported||0)+1}
  if(len(best.move)>.001)ctx.stats.movedSteps++;
  ctx.stats.plantOffset=Math.max(ctx.stats.plantOffset,len(best.move));
  ctx.stats.peakStep=Math.max(ctx.stats.peakStep,Math.abs(best.z));
  return {a,b,mid,s,...best}
 }
 function between(plants,f){
  let b=plants.find(x=>x.b>f)||plants.at(-1),a=plants[plants.indexOf(b)-1];
  if(!a||f>=b.a)return b;
  const w=ease(a.b-1,b.a,f);
  return {move:mix(a.move,b.move,w),z:lerp(a.z,b.z,w),riser:b.z-a.z,span:[a.b-1,b.a],swing:b.swing}
 }
 function adapt(ctx,react){
  const {N,fps,holds,masks,ratio,stats}=ctx,prepared={},contacts=[];
  const ice=react?.mode==='ice',impact=react?.f??0;
  const gain=react?gainLimit(ctx.gain):0;
  // Clearance above the contact plane is editable. The plane itself is hard.
  const liftGain=gainLimit(ctx.gain),lateralGain=.35+.65*liftGain;
  const front=unit(flat(rot(ctx.frames[impact]('pelvis').R,X)),X),left=cross(Z,front);
  const offset3=(x,y,z)=>add(add(scale(front,x),left,y),Z,z);
  for(let s of sides){
   let plants=holds[s].map(([a,b])=>choosePlant(ctx,a,b,s));
   if(!plants.length)plants=[{a:0,b:N,mid:0,s,move:zero,z:0}];
   contacts.push(...plants);
   // A short platform can occupy the entire swing without either planted
   // foot resting on it. Inspect the path, and preserve fast airborne arcs.
   for(let j=1;j<plants.length;j++){
    const a=plants[j-1],b=plants[j],lo=a.b-1,hi=b.a;
    const speed=len(flat(sub(ctx.frames[hi]('pelvis').p,ctx.frames[lo]('pelvis').p)))*fps/Math.max(1,hi-lo);
    const step=1-ease(1.43,2.21,speed/ratio);
    let z=Math.max(a.z,b.z);
    for(let k=lo;k<=hi;k++){
     let u=(k-lo)/Math.max(1,hi-lo),center=add(footCenter(ctx,k,s),mix(a.move,b.move,smooth(u)));
     z=Math.max(z,ctx.sample(center[0],center[1],k/fps))
    }
    b.swing={z0:a.z,up:z-a.z,down:z-b.z,step}
   }
   const list=prepared[s]=[];
   for(let f=0;f<N;f++){
    let t=f/fps,r=(f-impact)/fps;
    const source=targets(ctx,f,s),goal=between(plants,f);
    let p=add(source.p,goal.move);
    const amp=gain*(react?.s===s?1:.48);
    let h=goal.z;
    if(goal.span&&goal.swing&&Math.max(goal.swing.up,goal.swing.down)>.021){
     const [a,b]=goal.span,u=(f-a)/(b-a),{up,down,z0,step}=goal.swing;
     const change=ease(.015,.149,Math.max(up,down));
     const delay=.216*ease(.015,.149,up),early=.225*ease(.015,.149,down);
     const v=ease(delay,1-early,u),limit=(.16+.293*step)*ratio;
     const time=(b-a)*lerp(u,v,change*step)+a,lo=Math.floor(time),hi=Math.min(N-1,lo+1);
     let pos=mix(ctx.frames[lo]('foot_'+s).p,ctx.frames[hi]('foot_'+s).p,time-lo);
     const offset=flat(sub(pos,source.p));
     p=add(p,offset,Math.min(1,limit/Math.max(.0001,len(offset))));
     const elevated=z0+up*ease(.012,.403,u)-down*ease(.598,.988,u);
     h=lerp(h,elevated,change*step)
    }
    const retreat=stats.reason==='narrow'&&s===react.s;
    if(retreat){
     // Lift the slipping foot before the opposite lip arrives. A conventional
     // toe-off at the end of the stance would leave too little vertical travel.
     const lift=Math.max(.136,(react.b-impact)/fps-.277);
     const until=Math.max(lift+.33,(react.b-impact)/fps+.047);
     if(r>=lift&&r<until+.12){
      masks[s][f]=0;
      h=lerp(Math.min(0,goal.z),Math.max(0,goal.z)+.055,ease(lift,until,r))
     }
    }
    if(react&&r>0){
     const offset=ice?.239:.071;
     const slip=amp*curve(0,.30,.404,1.165,r);
     if(react.s===s)p=add(p,offset3(offset,sign(s)*(ice?.091:.049),0),slip*ratio);
     else p=add(p,offset3(ice?.16:.138,sign(s)*.129,0),amp*curve(.129,.445,.729,1.13,r)*ratio);
     if(!masks[s][f])h+=curve(.10,.293,.49,1.097,r)*.052*ratio*amp;
    }
    if(goal.span&&(Math.abs(goal.riser)>.021||len(goal.move)>.025)){
     const u=(f-goal.span[0])/(goal.span[1]-goal.span[0]);
     p=add(p,left,sign(s)*.063*ratio*lateralGain*sq(Math.sin(Math.PI*u)))
    }
    const min=shoeBase(ctx,s,p,source.R,source.toe,t);
    p[2]+=h;
    if(!Number.isFinite(min))ctx.stats.unsupported=(ctx.stats.unsupported||0)+1;
    else if(masks[s][f])p[2]=min;
    if(goal.span){
     const u=(f-goal.span[0])/(goal.span[1]-goal.span[0]);
     p[2]+=liftGain*Math.sin(Math.PI*u)**2*(Math.min(.097,Math.abs(goal.riser)*.341)+Math.min(.062,len(goal.move)*.41))
    }
    list.push({...source,p,min,goal,base:source.p.slice()})
   }
   // Envelope of the swept sole keeps the front of the shoe clear of a riser in mid-swing.
   const radius=Math.max(1,Math.round(.169*fps));
   for(let f=0;f<N;f++)if(!masks[s][f]){
    let p=list[f].p;
    for(let k=Math.max(0,f-radius);k<=Math.min(N-1,f+radius);k++){
     const z=list[k].min;if(!Number.isFinite(z))continue;
     p[2]=Math.max(p[2],z-.397*ratio*Math.abs((f-k)/radius))
    }
   }
  }
  contacts.sort((a,b)=>a.mid-b.mid);
  let hips=[],ceiling=[];
  for(let f=0;f<N;f++){
   const j=contacts.findIndex(x=>x.mid>f),b=contacts[j===-1?contacts.length-1:j],a=contacts[j>0?j-1:j===-1?contacts.length-1:0];
   const weight=a===b?0:ease(a.mid,b.mid,f);
   let move=mix(a.move,b.move,weight);
   move[2]=lerp(a.z,b.z,weight);
   const t=(f-impact)/fps;
   if(react&&t>=0){
    const amp=ice?-.032:.096;
    move=add(move,offset3(amp,sign(react.s)*.051,-.143),gain*ratio*curve(.017,.32,.424,.983,t))
   }
   let max=Infinity;
   for(let side of sides){
    const foot=prepared[side][f].p,u=ctx.frames[f]('thigh_'+side).p,v=add(u,move);
    if(!masks[side][f]&&prepared[side][f].goal.swing?.step<.996)continue;
    const reach=ctx.measures[side].leg*.9998;
    let r=sq(reach)-sq(v[0]-foot[0])-sq(v[1]-foot[1]);
    max=Math.min(max,foot[2]+Math.sqrt(Math.max(0,r))-u[2])
   }
   hips.push({move,slope:a===b?0:Math.abs(b.z-a.z)*Math.sin(Math.PI*weight)});
   ceiling.push(max)
  }
  let poses=[];
  const radius=Math.max(1,Math.round(.203*fps));
  for(let f=0;f<N;f++){
   const {move,slope}=hips[f];
   for(let k=Math.max(0,f-radius);k<=Math.min(N-1,f+radius);k++)
    move[2]=Math.min(move[2],ceiling[k]+.256*sq((f-k)/radius));
   if(len(move)<.0003&&(!react||f<=impact||f-impact>fps*1.65)&&sides.every(s=>len(sub(prepared[s][f].p,prepared[s][f].base))<.00024))continue;
   const source=ctx.frames[f],out=oldPose(ctx,f,move);
   out.Root.p[2]=source('Root').p[2];
   for(let s of sides){
    let hip=source('thigh_'+s),calf=source('calf_'+s),foot=source('foot_'+s),target=prepared[s][f];
    if(!masks[s][f]&&target.goal.swing?.step<.996){
     const center=out['thigh_'+s].p,dist=ctx.measures[s].leg;
     // A swinging leg may resume its captured trajectory after clearing
     // the obstacle. Do not lower a flying pelvis to reach a swung ankle.
     const anchor=add(foot.p,move),ceiling=center[2]-Math.min(.284*dist,.916*(hip.p[2]-foot.p[2]));
     target.p[2]=Math.max(target.min,Math.min(ceiling,target.p[2]));
     if(len(sub(target.p,center))>dist*.998){
      let a=0,b=1;
      for(let i=0;i<10;i++){
       const u=(a+b)*.5;
       if(len(sub(mix(anchor,target.p,u),center))>dist*.997)b=u;else a=u
      }
      target.p=mix(anchor,target.p,a);
      const min=shoeBase(ctx,s,target.p,target.R,target.toe,f/fps);
      target.p[2]=Math.max(min,target.p[2])
     }
    }
    const dir=unit(sub(foot.p,hip.p)),legDir=unit(sub(target.p,out['thigh_'+s].p));
    let bend=project(sub(calf.p,hip.p),dir),ref=unit(project(rot(hip.R,X),dir),X);
    const pole=rot(swing(dir,legDir),mix(ref,unit(bend,ref),ease(.001,.022,len(bend))));
    leg(ctx,out,s,target.p,target.R,target.toe,pole,source,0)
   }
   inertia(ctx,out,f,react,.55*slope*liftGain);
   poses[f]=out
  }
  clearSleeves(ctx,poses);
  return poses
 }

 // A lifted knee and loose cuffs need more room than the original step.
 // Gently abduct the whole arm and smooth the correction over nearby poses.
 function clearSleeves(ctx,poses){
  for(let s of sides){
   let angle=new Float64Array(ctx.N),spread=Math.max(2,Math.round(ctx.fps*.146));
   const axisAt=o=>scale(rot(o.spine_03.R,X),sign(s));
   for(let f=0;f<ctx.N;f++){
    const o=poses[f];if(!o)continue;
    const frame=ArmLayer.context(ctx.rig,name=>o[name],s),[a,e,w]=frame.input.slice(1,4);
    const score=r=>{
     const q=axis(axisAt(o),r),turn=p=>add(a,rot(q,sub(p,a)));
     return Math.min(...frame.score({p:[a,turn(e),turn(w)],q:[null,null,null,q]}))
    };
    const margin=.006*ctx.ratio;
    if(score(0)>=margin)continue;
    let best=.031,previous=0;
    while(best<.378&&score(best)<margin){previous=best;best+=.031}
    if(best>=.378)continue;
    for(let j=0;j<4;j++){
      let mid=(best+previous)*.5;
      if(score(mid)>=margin)best=mid;else previous=mid
    }
    for(let k=Math.max(0,f-spread);k<=Math.min(ctx.N-1,f+spread);k++){
     angle[k]=Math.max(angle[k],best*(1-smooth(Math.abs(k-f)/spread)))
    }
   }
   for(let f=0;f<ctx.N;f++){
    if(angle[f]<=0)continue;
    const o=poses[f]??=oldPose(ctx,f);
    rotateGroup(ctx,o,'upperarm_'+s,axis(axisAt(o),angle[f]))
   }
  }
 }

 // Pick the next stable lip from the measured surface, not from a preset's deck dimensions.
 function braceFrame(ctx,hit){
  const {fps,frames,N,ratio:r,sample}=ctx,{s,f,base}=hit;
  const src=frames[f],hip=src('pelvis').p;
  const a=Math.max(0,f-3),b=Math.min(N-1,f+3);
  const velocity=scale(sub(frames[b]('pelvis').p,frames[a]('pelvis').p),fps/Math.max(1,b-a));
  const F=unit(flat(velocity),unit(flat(rot(src('pelvis').R,X)),X)),L=cross(Z,F);
  const foot=src('foot_'+s).p,probe=add(hip,F,dot(sub(foot,hip),F));
  const dir=Math.atan2(F[1],F[0]),time=Math.min((N-1)/fps,f/fps+.69);
  const level=(x,y)=>{
   let p=add(add(probe,F,x*r),L,y*r);
   return Math.max(sample(p[0],p[1],time),sample(p[0]+.012*F[0],p[1]+.012*F[1],time))
  };
  let floor=level(.04,sign(s)*.075);
  if(!Number.isFinite(floor))floor=base-.358*r;
  const drop=clamp((base-floor)/r,0,.847);
  let edge=null;
  if(drop>.054)for(let x=.022;x<1.781;x+=.014){
   if(level(x,-.21)>floor+drop*r*.493&&level(x,.21)>floor+drop*r*.493&&
      level(x+.108,0)>floor+drop*r*.493){edge=x;break}
  }
  const reach=edge!==null&&edge>=.063&&edge<1.32&&drop<.499;
  let anchorX=reach?edge:clamp(dot(sub(hip,probe),F)/r+.822,.445,.866);
  // If the intended brace is out of reach use the lower plane instead of stretching an arm.
  let top=reach?level(edge+.116,0):floor;
  if(!Number.isFinite(top))top=base;
  const center=add(probe,F,anchorX*r);center[2]=top;
  const world=(x,y,z)=>add(add(add(center,F,x*r),L,y*r),Z,z*r);
  const local=p=>{let d=scale(sub(p,center),1/r);return [dot(d,F),dot(d,L),d[2]]};
  const depth=clamp((top-floor)/r,0,.499);
  return {src,center,F,L,dir,world,local,depth,reach,velocity:clamp(dot(velocity,F)/r,.31,3.725),floor,top,sign:sign(s)}
 }
 function descendShoe(ctx,b,s,u,time){
  const {ratio:r,measures}=ctx,{src,dir,world,local,depth:D,top}=b;
  const lead=sign(s)===b.sign,k='foot_'+s,v=src(k),start=local(v.p);
  const side=sign(s),tread=lead?.118:.399;
  const tip=src('ball_'+s);
  // Lead foot turns on the toe; opposite heel clears the lip before the shank folds.
  const groundFall=clamp(1-D/.221);
  const ankle=(lead?-.621:-.664)-.131*groundFall,y0=lead?.144:.167;
  let [x,y,air,pitch,toe]=lead?path([
   [0,start[0],start[1]*side,0,0,0],[.098,lerp(start[0],ankle,.142),lerp(start[1]*side,y0,.193),0,5,1],
   [.248,lerp(start[0],ankle,.576),y0-.015,0,35,8],[.41,ankle,y0,0,68,24],
   [1.225,ankle,y0,0,68,24],[1.405,-.58,.283,.043,68,39],[1.57,-.391,.371,.083,39,23],
   [1.723,-.172,.357,.104,14,7],[1.877,.065,.249,.076,-5,-4],[2.005,.147,.157,0,-2,-2],
   [2.103,.151,.153,0,0,0],[3.5,.151,.153,0,0,0]
  ],u):path([
   [0,start[0],start[1]*side,0,26,4],[.13,lerp(start[0],ankle,.32),.095,.064,62,31],
   [.29,lerp(start[0],ankle,.724),.147,.063,79,43],[.441,ankle,y0,0,73,25],
   [1.866,ankle,y0,0,73,25],[2.031,-.634,.175,0,68,23],[2.177,-.506,.194,.062,54,32],
   [2.412,-.233,.22,.184,39,24],[2.566,.041,.206,.162,12,8],[2.753,.346,.159,.045,-8,-8],
   [2.835,.399,.133,0,-4,-4],[2.913,.405,.132,0,0,0],[3.5,.405,.132,0,0,0]
  ],u);
  const blendIn=ease(0,lead?.205:.181,u);
  const yaw=dir+side*deg*(4+9*curve(.154,.298,1.468,1.89,u));
  let R=blend(v.R,orient(yaw,pitch*deg),blendIn),T=blend(tip.R,orient(yaw,toe*deg),blendIn);
  const p=world(x,y*side,0);
  const points=shoePoints(ctx,s,R,T);
  const ground=shoeBase(ctx,s,p,R,T,time,points),sole=.0014-Math.min(...points.map(a=>a[2]));
  
  const step=lead?ease(1.359,1.747,u):ease(2.031,2.468,u);
  let floor=lerp(-D,0,step);
  let base=u<.42&&Number.isFinite(ground)?ground:top+floor*r+sole;
  p[2]=Math.max(ground,base+air*r);
  if(u<tread){
   const falling=lead?-.5*9.81*sq(u)*r:0;
   p[2]=Math.max(ground,lerp(v.p[2]+falling,p[2],ease(0,tread,u)))
  }
  const pole=unit(add(b.F,b.L,side*(.089+.59*(lead?curve(1.029,1.457,1.794,2.342,u):curve(1.31,1.848,2.315,2.671,u)))));
  return {p,R,toe:T,pole,ground}
 }
 function handPlacement(ctx,b,s){
  const {world,F,L,src,dir,reach}=b;
  const d=sign(s),lead=d===b.sign;
  const flat=clamp(1-b.depth/.223);
  const x=lead?.159-.047*flat:.082-.049*flat,y=d*(lead?.281:.297);
  const press=world(x,y,0);
  const q=axis(Z,dir+d*(lead?.219:.146)),forward=rot(q,[1,0,-.159]),outside=rot(q,[0,d,0]);
  const {middle,outer}=ctx.measures[s];
  const palm=align(middle,forward,outer,outside);
  // Wrist height follows the metacarpal length and the cuff's fitted radius.
  const cuff=ctx.rig.envelope?.lowerarm?.[3]||0;
  press[2]+=Math.max(len(middle)*.398,cuff*.899,.033*ctx.ratio);
  return {press,palm,lead,d,x,y}
 }
 function placeArms(ctx,b,pose,s,u,source){
  const {F,L,world,dir,src}=b,{ratio:r}=ctx;
  const {press,palm,lead,d}=b.palms[s],H=ctx.H;
  const shallow=clamp(1-b.depth/.207);
  const first=lead?.412+.029*shallow:.376+.047*shallow,release=lead?1.022:1.191-.098*shallow;
  const claw='clavicle_'+s,shoulder='upperarm_'+s,hand='hand_'+s;
  const braced=curve(.179,first,release,release+.335,u);
  const flow=curve(.008,.311,.625,1.7,u);
  const away=lead?curve(.941,1.395,1.954,2.913,u):curve(1.246,1.868,2.436,3.017,u);
  const breathe=Math.sin(4.2*u+d*.67);
  const sc=pose.spine_03.R;
  const clav=mul(sc,orient(-d*(.093+.254*braced),0,d*(.069+.196*flow-.053*away)));
  const entered=ease(0,.221,u);
  child(ctx,pose,claw,blend(src(claw).R,clav,entered));child(ctx,pose,shoulder,I);
  const U=pose[shoulder].p;
  const pos=(a,c,h)=>add(add(add(U,F,a*r),L,c*r*d),Z,h*r);
  let incoming=add(src(hand).p,sub(U,src(shoulder).p));
  incoming=add(incoming,L,d*r*.069*curve(0,.091,.117,.253,u));
  let spread=pos((lead?-.074:.042)+.274*ease(.056,.319,u),.14+.063*flow,-.402+.093*flow);
  let aimed=mix(incoming,spread,ease(0,.221,u));
  let resting=pos(.045+.029*breathe+.133*away,.145+.038*flow+.264*away,-.498+(lead?.514:.254)*away+.014*breathe);
  const cushion=curve(1.534,1.994,2.389,2.944,u);
  resting=add(resting,L,d*.041*r*cushion);
  const approach=ease(.172,first,u),leave=ease(release,release+.423,u);
  let wanted=mix(mix(aimed,press,approach),resting,leave);
  if(leave>0&&leave<1)wanted=add(add(wanted,L,d*.134*r*Math.sin(leave*Math.PI)),Z,.181*r*Math.sin(Math.PI*leave));
  wanted[2]=Math.max(wanted[2],press[2]);
  const pole=unit(add(add(scale(F,-.714),L,d*(.536+.076*flow)),Z,-.424+(lead?.694:.127)*away));
  const fwd=unit(add(add(scale(F,.136),L,d*.128),Z,-1));
  const relaxed=align(ctx.measures[s].middle,fwd,ctx.measures[s].outer,scale(F,-1));
  let orientation=u<release+.14?{q:palm,w:curve(.109,first-.038,release+.044,release+.361,u)}
   :{q:blend(palm,relaxed,ease(release+.192,release+.448,u)),w:Math.max(curve(0,.2,release+.044,release+.361,u),ease(release+.231,release+.482,u)*(.86-.59*away))};
  const error=forearm(ctx,pose,s,wanted,pole,orientation,.29*(1-braced),source,ease(.018,.337,u));
  if(u>=first&&u<=release)ctx.stats.palmGap=Math.max(ctx.stats.palmGap,error);
  const group=curve(.206,first,release,release+.278,u);
  if(group>.00002){
   // Finger tips bear on the same plane as the palm; preserve every phalanx length.
   for(let finger of ['thumb','index','middle','ring','pinky']){
    let index=['thumb','index','middle','ring','pinky'].indexOf(finger);
    for(let i=1;i<=3;i++){
     const name=finger+'_0'+i+'_'+s;if(!H[name])continue;
     let current=pose[name].R;
     child(ctx,pose,name,current);
     const local=sub(ctx.rig.tail[name],H[name]);
     let dz=clamp((press[2]-.033*r-pose[name].p[2])/(len(local)*(4-i)),-.386,.421);
     let target=unit(add(add(F,L,d*[-.403,.052,.229,.364,.584][index]),Z,dz));
     let R=mul(swing(rot(current,local),target),current);
     pose[name].R=blend(current,R,group)
    }
   }
  }
 }
 function torso(ctx,b,pose,u,feet){
  const {dir,depth:D,src,local,world,sign:d,velocity}=b;
  const {ratio:r,H}=ctx;
  const from=local(src('pelvis').p),h0=from[2],compression=clamp(ctx.gain,.32,1.48);
  const level=clamp(1-D/.255);
  const kneeHeight=-D+.081;
  const centreZ=kneeHeight+.335+.092*level;
  const x0=from[0],y0=from[1],fold=-.481+.108*level;
  let [x,y,z,pitch,chest,look,yaw,roll]=path([
   [0,x0,y0,h0,-24,6,10,0,0],
   [.075,x0+velocity*.07,y0+.005*d,h0-.026,-20,9,22,0,1],
   [.166,lerp(x0,fold,.464),.037*d,h0-.126,-8,24,32,-4,4],
   [.274,lerp(x0,fold,.725),.053*d,lerp(h0,centreZ,.477),11,41,41,-7,6],
   [.366,lerp(x0,fold,.92),.042*d,centreZ+.118,29+12*level,62+17*level,42,-6,4],
   [.445,fold,.015*d,centreZ,38+17*level,69+18*level,47,-2,2],
   [.529,fold+.027,.012*d,centreZ-.035,43+17*level,81+13*level+3*compression,65,-5,3],
   [.69,fold+.014,.007*d,centreZ-.016,41+16*level,76+14*level,59,-4,2],
   [.89,fold+.005,.006*d,centreZ-.009,40+16*level,75+14*level,58,-2,1],
   [1.132,fold-.015,-.026*d,centreZ+.021,37+17*level,70+13*level,34,3,-2],
   [1.369,fold+.009,-.048*d,centreZ+.064,32+16*level,63+11*level,27,9,-4],
   [1.569,-.412,-.062*d,.35+.13*level,27,55+7*level,25,14,-5],
   [1.829,-.315,-.036*d,.421+.079*level,18,46+6*level,29,10,-4],
   [2.017,-.245,.017*d,.467+.058*level,11,39,25,6,-1],
   [2.19,-.12,.062*d,.558+.034*level,17,41,26,1,2],
   [2.486,.063,.078*d,.751,4,32,16,-5,4],
   [2.787,.209,.037*d,.881,-5,19,10,-4,3],
   [2.969,.282,-.017*d,.924,-10,11,7,2,-2],
   [3.155,.301,-.023*d,.941,-8,6,3,3,-1],
   [3.566,.286,-.014*d,.934,-9,9,7,1,0],
   [4.12,.277,-.002*d,.933,-8,6,13,-4,.2]
  ],u);
  // Open the pelvis before swinging the leg through. Keep the rib cage clear
  // by moving the weight over the planted side before the raised knee passes.
  const rise=curve(1.028,1.453,1.847,2.58,u);
  const foldOpen=curve(.319,.472,1.084,1.375,u);
  // On level ground the knees tuck under the hips. On a raised ledge use
  // the difference in heights instead of compressing the torso into the thigh.
  const through=curve(1.357,1.595,1.831,2.19,u);
  const levelBrace=level*curve(.224,.389,1.064,1.4,u);
  pitch-=rise*27+foldOpen*9+through*13;
  chest-=rise*18+foldOpen*4+through*6;
  pitch=lerp(pitch,31+4*curve(.411,.504,.61,.935,u),levelBrace);
  chest=lerp(chest,105+9*curve(.406,.517,.551,.916,u),levelBrace);
  yaw-=rise*16;
  z+=rise*(.113-.051*level)+through*.101;x+=rise*.057;
  const settle=ease(2.819,3.6,u);
  z+=settle*.004*Math.sin(4.693*u);
  y+=settle*.01*Math.cos(3.747*u-.53);
  look+=settle*3.21*Math.sin(3.87*u);
  const yawIn=yaw*d*deg,r0=roll*deg*d,p=deg*pitch,c=deg*chest;
  const rotors={pelvis:orient(dir+yawIn,p,r0),spine_01:orient(dir+yawIn*.73,lerp(p,c,.41),r0*.88),
   spine_02:orient(dir+yawIn*.39,lerp(p,c,.78),r0*.65),spine_03:orient(dir-yawIn*.26,c,r0*.42),
   neck_01:orient(dir-yawIn*.66,lerp(c,look*deg,.521),r0*.26),head:orient(dir-yawIn*1.13,look*deg,r0*.227)};
  const gait=ease(0,.218,u);
  for(let k in rotors)rotors[k]=blend(src(k).R,rotors[k],gait);
  const pelvis=world(x,y,z),hip=rotors.pelvis;
  let shift=-Infinity,limit=Infinity;
  for(let s of sides){
   const ankle=feet[s].p,offset=rot(hip,sub(H['thigh_'+s],H.pelvis));
   const A=add(pelvis,offset),{L,M}=ctx.measures[s];
   const cap=sq((L+M)*.9998)-sq(A[0]-ankle[0])-sq(A[1]-ankle[1]);
   limit=Math.min(limit,ankle[2]+Math.sqrt(Math.max(0,cap))-offset[2]);
   // Exact shank-length constraint at knee contact. Avoid snapping the knee through
   // the lower surface while weight is transferred from both legs to the palms.
   const heel=local(ankle),ascend=kneeHeight-heel[2];
   let kneeX=heel[0]+Math.sqrt(Math.max(0,sq(M/r)-sq(ascend)));
   const at=local(A),need=sq(L/r)-sq(kneeX-at[0])-sq(heel[1]-at[1]);
   if(need>0&&heel[0]<at[0]&&at[0]<kneeX){
    let h=b.top+(kneeHeight+Math.sqrt(need))*r-offset[2];
    const contact=curve(.322,.44,s===other(b.lead)?1.243:1.101,s===other(b.lead)?1.597:1.272,u);
    if(contact>0)shift=Math.max(shift,lerp(pelvis[2],h,contact))
   }
  }
  if(Number.isFinite(shift))pelvis[2]=shift;
  pelvis[2]=Math.min(pelvis[2],limit);
  pose.Root={p:[pelvis[0],pelvis[1],0],R:axis(Z,dir+yawIn)};
  pose.pelvis={p:pelvis,R:hip};
  for(let k of ['spine_01','spine_02','spine_03','neck_01','head'])child(ctx,pose,k,rotors[k]);
  for(let s of sides)child(ctx,pose,'thigh_'+s,I)
 }

 // Secondary movement for a segmented ponytail after leaving the captured
 // trajectory. Integrate tangent velocity on each rod, then keep the chain
 // behind the shoulder envelope while conserving the fitted segment lengths.
 function hairFollow(ctx,poses,hit){
  const names=['tail_1','tail_2','tail_3'].filter(k=>ctx.H[k]);
  if(!names.length)return;
  const {fps,H,rig}=ctx,h=rig.height/1.662;
  const start=ctx.frames[hit.f],previous=ctx.frames[Math.max(0,hit.f-1)];
  const rods=names.map((k,j)=>{
   const offset=sub(rig.tail[k],H[k]),length=len(offset),n=unit(offset);
   const u=rot(start(k).R,n),older=rot(previous(k).R,n);
   return {k,j,n,length,u,v:scale(sub(u,older),fps),p:start(k).p,vel:scale(sub(start(k).p,previous(k).p),fps)}
  });
  const count=Math.ceil(150/fps),dt=1/(fps*count);
  let peak=0;
  // Swept cone for the first segment. Spread the approach to a fast-moving
  // shoulder over a few solver samples instead of snapping at first contact.
  const bounds=[];
  for(let f=hit.f+1;f<ctx.N;f++){
   const pose=poses[f],head=pose.head,neck=pose.neck_01.p;
   const rear=rot(pose.spine_03.R,[-1,0,0]),up=rot(pose.spine_03.R,Z);
   const p=add(head.p,rot(head.R,sub(H.tail_1,H.head)));
   const prox=ease(.141,.023,dot(sub(p,neck),up)/h);
   const min=clamp((h*(.103+.058*prox)-dot(sub(p,neck),rear))/rods[0].length,-.93,.782);
   const aim=add(scale(rear,min),up,-Math.sqrt(1-min*min));
   bounds[f]={p,rear,prox,aim}
  }
  for(let f=hit.f+1;f<ctx.N;f++){
   const pose=poses[f],head=pose.head,neck=pose.neck_01.p;
   const {rear,prox}=bounds[f];
   let p=bounds[f].p,last=null;
   for(let rod of rods){
    const {n,length:L,j,k}=rod;
    const base=rot(head.R,n),vel=scale(sub(p,rod.p),fps);
    let acc=add(scale(sub(rod.vel,vel),fps),Z,-9.81);
    acc=scale(acc,Math.min(1,49/Math.max(len(acc),1.e-6)));
    const target=unit(add(last?mix(base,last,.31):base,rear,.157));
    const omega=17-2.25*j;
    const clearance=h*([.103,.119,.126][j]+[.058,.016,-.014][j]*prox);
    let min=clamp((clearance-dot(sub(p,neck),rear))/L,-.93,.782);
    if(!j){
     const r=Math.ceil(fps*.145);
     for(let k=Math.max(hit.f+1,f-r);k<Math.min(ctx.N,f+r+1);k++){
      const low=Math.asin(clamp(dot(rear,bounds[k].aim),-.999,.999))-8.06*Math.abs(k-f)/fps;
      min=Math.max(min,Math.sin(Math.max(-1.57,low)))
     }
    }
    let u=rod.u,v=rod.v;
    for(let t=0;t<count;t++){
     const impulse=add(scale(target,omega*omega),acc,.94/(.189+.021*j));
     v=scale(add(v,project(impulse,u),dt),Math.exp(-dt*1.154*omega));
     const trial=unit(add(u,v,dt),u);
     const angle=Math.acos(clamp(dot(base,trial),-1,1));
     u=angle>.98?unit(mix(base,trial,.98/angle),base):trial;
     if(dot(u,rear)<min){
      u=add(scale(rear,min),unit(project(u,rear),unit(project(base,rear))),Math.sqrt(1-min*min));
      const normal=unit(project(rear,u));
      if(dot(v,normal)<0)v=add(v,normal,-1.24*dot(v,normal))
     }
     v=project(v,u)
    }
    peak=Math.max(peak,Math.acos(clamp(dot(u,base),-1,1)));
    pose[k]={p,R:mul(swing(base,u),head.R)};
    Object.assign(rod,{u,v,p,vel});last=u;p=add(p,u,L)
   }
  }
  ctx.stats.tailSwing=peak/deg
 }
 function fall(ctx,hit,b){
  const {N,fps,ratio,stats}=ctx,poses=[];
  b.lead=hit.s;b.palms={};for(let s of sides)b.palms[s]=handPlacement(ctx,b,s);
  const span=(N-hit.f-1)/fps;
  // Match gravitational time to body length. Keep the initial acceleration unchanged
  // on short edits and shorten only the recovery if time is genuinely scarce.
  const speed=Math.sqrt(ratio),tail=clamp((span/speed-.77)/2.71,.741,1.066+.174*(gainLimit(ctx.gain)-1));
  const elapsed=t=>speed*(t<=.77?t:.77+(t-.77)*tail);
  const phase=u=>u<=.77?u:.77+(u-.77)/tail;
  const cues=[['supportLost',0,hit.s],['brace',.376+.047*clamp(1-b.depth/.207),other(hit.s)],['brace',.412+.029*clamp(1-b.depth/.207),hit.s],['knee',.447,other(hit.s)],
   ['rise',1.087,hit.s],['footstep',2.005,hit.s],['footstep',2.835,other(hit.s)],['regain',3.133,hit.s]];
  stats.palmGap=0;stats.rim=b.reach;stats.rimPosition=b.center;stats.recovery=(hit.f/fps+elapsed(3.133));
  ctx.cues=cues.map(([type,t,s])=>({type,s,frame:hit.f+Math.round(elapsed(t)*fps)})).filter(x=>x.frame<N);
  for(let f=hit.f+1;f<N;f++){
   const t=f/fps,u=phase((f-hit.f)/(fps*speed)),out={},feet={};
   for(let s of sides)feet[s]=descendShoe(ctx,b,s,u,t);
   torso(ctx,b,out,u,feet);
   for(let s of sides){
    let {p,R,toe,pole,ground}=feet[s];
    const hip=b.src('thigh_'+s).p,A=b.src('foot_'+s).p,knee=b.src('calf_'+s).p;
    let reference=unit(project(sub(knee,hip),unit(sub(A,hip))),b.F);
    // A fixed forward pole is singular as the lead ankle crosses the lip.
    // Carry the hinge normal through the rise, keeping the knee outside the torso.
    const hipToFoot=unit(sub(out['thigh_'+s].p,p));
    const lateral=sign(s)*(.144+(s===hit.s?1.263:.214)*curve(1.079,1.431,1.971,2.518,u));
    pole=unit(add(unit(cross(b.L,hipToFoot),b.F),b.L,lateral));
    pole=mix(reference,pole,ease(0,.194,u));
    leg(ctx,out,s,p,R,toe,pole,b.src,ease(0,.233,u));
    placeArms(ctx,b,out,s,u,b.src);
    const key='eye_'+s;
    relight(ctx,out,key,mul(out.head.R,orient(-b.sign*.101*curve(.45,1.199,1.586,1.924,u),.236*curve(.023,.19,.668,1.328,u))));
    ctx.masks[s][f]=+(Math.abs(p[2]-ground)<.005)
   }
   for(let k of ctx.rig.names)if(!out[k])child(ctx,out,k);
   out.phase=u;
   poses[f]=out
  }
  hairFollow(ctx,poses,hit);
  return poses
 }
 function eventsFor(ctx,poses,hit){
  const events=[],{source,fps,ratio:r}=ctx;
  for(let e of source.events){
   if(hit?.mode==='fall'&&e.frame>hit.f)continue;
   let u=poses[e.frame],position=e.position;
   if(u&&e.side&&e.type==='footstep'){
    const p=u['foot_'+e.side],q=add(p.p,rot(p.R,[.057*r,0,0]));
    let m=ctx.sample(q[0],q[1],e.second);
    position=[q[0],q[1],Number.isFinite(m)?m:q[2]-.081*r]
   }
   events.push({...e,position})
  }
  const levels={brace:.73,knee:.53,footstep:.66,regain:.18,supportLost:.28,rise:.24,slip:.61};
  if(hit&&hit.mode!=='fall')ctx.cues=[{type:hit.mode==='ice'?'slip':'supportLost',frame:hit.f,s:hit.s},
    {type:'regain',frame:hit.f+Math.round(1.38*fps),s:other(hit.s)}];
  for(let {type,s,frame} of ctx.cues||[]){
   if(frame>=ctx.N)continue;
   let u=poses[frame]||oldPose(ctx,frame);
   const part=type==='brace'?'hand_'+s:type==='knee'?'calf_'+s:type==='rise'||type==='regain'?'pelvis':'foot_'+s;
   const p=u[part].p;
   let z=ctx.sample(p[0],p[1],frame/fps);
   const position=[p[0],p[1],part==='pelvis'||!Number.isFinite(z)?p[2]:z];
   let before=poses[Math.max(0,frame-1)]||u;
   const velocity=scale(sub(p,before[part].p),fps);
   events.push({frame,second:frame/fps,position,type,side:s,part,strength:levels[type]*clamp(ctx.gain,.3,1.45),speed:len(velocity),velocity});
   ctx.stats.phases.push({type,frame,side:s})
  }
  return events.sort((a,b)=>a.second-b.second)
 }
 function supportHull(points){
  // Retain winding order for the balance overlay and the correct contact level
  // at each point. A stair can have two distinct support elevations.
  if(points.length<=2)return points;
  const sorted=points.slice().sort((a,b)=>a[0]-b[0]||a[1]-b[1]);
  const side=order=>{
   const edge=[];
   for(let p of order){
    while(edge.length>1){
     let a=edge.at(-2),b=edge.at(-1);
     if((b[0]-a[0])*(p[1]-a[1])-(b[1]-a[1])*(p[0]-a[0])>1e-9)break;
     edge.pop()
    }
    edge.push(p)
   }
   edge.pop();return edge
  };
  return side(sorted).concat(side(sorted.reverse()))
 }
 const controls=['blink','wink_l','wink_r','squint','wide','smile','brow','focus','worried','jaw','lips','strain','part','purse','nostril','sneer','frown','breath','flex_l','flex_r','bend_l','bend_r','lift_l','lift_r','hem_l','hem_r'];
 function shapeKeys(ctx,pose,f,shapes,morphs,hit){
  const K=shapes.length/ctx.N;
  function set(k,x,mix=1){
   const j=morphs.indexOf(k);if(j<0||j>=K)return;
   shapes[K*f+j]=lerp(shapes[K*f+j],clamp(x)*255,mix)
  }
  const bend=(a,b,c)=>Math.acos(clamp(dot(unit(sub(b,a)),unit(sub(c,b))),-1,1));
  for(let s of sides){
   let [A,B,C,D,E,F]=['upperarm','lowerarm','hand','thigh','calf','foot'].map(k=>pose[k+'_'+s].p);
   set('flex_'+s,ease(.21,2.39,bend(A,B,C)));set('bend_'+s,ease(.24,1.973,bend(D,E,F)));
   set('lift_'+s,ease(-.87,.682,dot(unit(sub(B,A)),rot(pose.spine_03.R,Z))))
  }
  if(!hit||f<=hit.f)return;
  const fall=hit.mode==='fall',u=pose.phase??(f-hit.f)/ctx.fps;
  const w=curve(.041,.201,fall?2.39:.58,fall?3.83:1.47,u);
  const start=curve(.061,.173,.231,.368,u),brace=curve(.222,.443,.597,.962,u),lift=fall?curve(1.17,1.538,2.171,2.697,u):0;
  set('blink',curve(.321,.394,.452,.519,u));set('wide',.81*start,w);
  set('strain',.51*brace+.337*lift,w);set('squint',.41*brace+.212*lift,w);
  set('worried',.65*start+.21,w);set('jaw',.25*start+.095+.106*lift,w);set('lips',.161*brace,w);
  set('brow',.48*start,w);set('part',.39*start+.178,w);set('focus',.62*brace+.453*lift,w);
  if(fall){
   set('breath',.53+.346*Math.sin(6.628*u),ease(.391,.774,u));
   for(let s of sides)set('hem_'+s,.195+.665*brace+.311*lift+.058*Math.sin(12.58*u+sign(s)),w)
  }
 }
 function finish(ctx,poses,hit){
  const {source,rig,N,rows,stats,weights,H}=ctx,b=source.solved;
  const events=eventsFor(ctx,poses,hit),output=Object.assign(Object.create(Object.getPrototypeOf(source)),source);
  const q=new Float32Array(b.q),root=new Float32Array(b.root),track=new Float32Array(b.track),shapes=new Float32Array(b.shapes);
  const morphs=ctx.options.morphs||controls;
  let scaleQ=1,changed=0;
  const area=[],offsets=new Uint32Array(N+1);
  for(let f=0;f<N;f++){
   offsets[f]=area.length/3;
   const o=poses[f];
   if(!o){
    if(b.area)for(let j=3*b.area.offsets[f];j<3*b.area.offsets[f+1];j++)area.push(b.area.vertices[j]);
    continue
   }
   changed++;
   const lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity];
   let mass=zero,total=0;
   const record=(p,r=0)=>{for(let i=0;i<3;i++){lo[i]=Math.min(lo[i],p[i]-r);hi[i]=Math.max(hi[i],p[i]+r)}};
   const origin=o.Root.p;
   root.set(origin,f*3);
   for(let i=0;i<rig.names.length;i++){
    const k=rig.names[i],u=o[k],R=norm(u.R),p=u.p,j=8*(f*rig.names.length+i);
    const offset=sub(sub(p,origin),rot(R,H[k])),D=mul([0,...offset],R);
    const d=16383.5/b.span;
    q.set([32767*R[1],32767*R[2],32767*R[3],32767*R[0],d*D[1],d*D[2],d*D[3],d*D[0]],j);
    for(let m=j+4;m<j+8;m++)scaleQ=Math.max(scaleQ,Math.abs(q[m])/32767);
    if(k!=='Root'){record(p);record(boneTip(ctx,k,u))}
    if(weights[k]){
     const [w,a]=weights[k];
     mass=add(mass,boneTip(ctx,k,u,a),w);total+=w
    }
   }
   record(add(o.head.p,rot(o.head.R,[0,0,rig.height-H.head[2]+.056])));
   const contacts=[];
   for(let s of sides){
    const ft=o['foot_'+s],ball=o['ball_'+s],support=ctx.masks[s][f];
    const points=shoePoints(ctx,s,ft.R,ball.R);
    for(let p of points){
     const v=add(ft.p,p);record(v);
     if(support&&p[2]<-.039*ctx.ratio){
      const z=ctx.sample(v[0],v[1],f/source.fps);
      if(Math.abs(v[2]-z)<.005)contacts.push([v[0],v[1],z+.002])
     }
    }
    if(hit?.mode==='fall'){
     const addSupport=(marker,height,reach)=>{
      const v=o[marker+'_'+s].p,h=ctx.sample(v[0],v[1],f/source.fps);
      if(Math.abs(v[2]-h-height)<.008*ctx.ratio)for(let p of [[-1,0],[1,0],[0,-1],[0,1]])
       contacts.push([v[0]+reach*p[0],v[1]+reach*p[1],h+.002])
     };
     addSupport('hand',Math.max(len(ctx.measures[s].middle)*.398,(rig.envelope?.lowerarm?.[3]||0)*.899,.033*ctx.ratio),.045*ctx.ratio);
     addSupport('calf',.081*ctx.ratio,.032*ctx.ratio)
    }
   }
   for(let point of supportHull(contacts))area.push(...point);
   track.set([...lo,...hi,...scale(mass,1/total)],f*9);
   shapeKeys(ctx,o,f,shapes,morphs,hit)
  }
  offsets[N]=area.length/3;
  if(!Number.isFinite(scaleQ)||!track.every(Number.isFinite))throw Error('地面适应出现无效姿态');
  if(scaleQ>1)for(let j=4;j<q.length;j+=8)for(let i=0;i<4;i++)q[j+i]/=scaleQ;
  rows.continuous(q);
  const support={l:contiguous(ctx.masks.l),r:contiguous(ctx.masks.r)};
  stats.frames=changed;
  if(stats.recovery!==undefined)stats.truncated=stats.recovery>(N-1)/source.fps;
  output.solved={...b,q,root,track,shapes,span:b.span*scaleQ,area:{offsets,vertices:new Float32Array(area)}};
  output.events=events;output.info={...source.info,support,events,details:{...source.info.details,locomotion:stats}};
  return {clip:output,stats,events}
 }
 function solve(source,rig,options={}){
  const ctx=actor(source,rig,options);
  if(!['step','gap','ice','fall','stumble','auto','none','off'].includes(ctx.mode))throw Error('未知地面互动模式');
  const hit=supportLoss(ctx);
  let poses;
  if(!ctx.gain||ctx.mode==='none'||ctx.mode==='off')poses=[];
  else if(hit?.mode==='fall'){
   const b=braceFrame(ctx,hit);
   const fits=(x,y)=>{
    const p=b.world(x,y,-b.depth),t=Math.min((ctx.N-1)/ctx.fps,hit.f/ctx.fps+.544);
    return ctx.sample(p[0],p[1],t)<p[2]+.079*ctx.ratio
   };
   if(ctx.mode==='auto'&&b.reach&&(!fits(-.817,.149)||!fits(-.817,-.149))){
    // On a narrow break a full shin cannot occupy the depression. Plant
    // clear of the edges and use the shorter balance recovery instead.
    hit.mode=ctx.stats.mode='stumble';ctx.stats.reason='narrow';
    ctx.mode='gap';poses=adapt(ctx,hit)
   }else poses=fall(ctx,hit,b)
  }
  else poses=adapt(ctx,hit);
  if(!hit&&ctx.gain&&ctx.mode!=='auto'&&ctx.mode!=='off')ctx.stats.mode=ctx.mode;
  return finish(ctx,poses,hit)
 }

 // Optional articulation pass. Input and output are complete clips, before
 // manual arm offsets and face styling. Feet, loads and support keys stay put.
 const jointAngle=q=>2*Math.atan2(len(q.slice(1)),Math.abs(q[0]));
 const inBasis=(frame,q)=>mul(inv(frame),q);
 function handLocks(ctx,s){
  const {N,fps,frames,ratio:r}=ctx,k='hand_'+s;
  const locked=new Uint8Array(N),weight=new Float64Array(N),gesture=new Float64Array(N);
  for(const cue of ctx.source.events||[]){
   if(cue.type!=='brace'||(cue.part?cue.part!==k:cue.side!==s))continue;
   const a=clamp(Math.round(cue.frame??cue.second*fps),0,N-1);
   let b=Math.min(a+1,N-1);
   const press=frames[b](k).p;
   while(b+1<N&&len(sub(press,frames[b+1](k).p))<.004*r)b++;
   locked.fill(1,a,b+1);
   for(let j=Math.max(0,a-Math.ceil(.39*fps));j<Math.min(N,b+1+Math.ceil(.36*fps));j++){
    const t=(j-a)/fps,span=(b-a)/fps;
    weight[j]=Math.max(weight[j],curve(-.25,-.045,span+.028,span+.29,t));
    gesture[j]=Math.max(gesture[j],curve(-.38,-.156,span+.078,span+.35,t))
   }
  }
  return {locked,weight,gesture}
 }

 // Share trunk bending over the three spine segments. Pivot about the line
 // between the hip sockets, fitting the pitch to minimise rib-cage drift.
 function redistribute(ctx,o,f,gain){
  if(gain<1.e-6)return;
  const old=ctx.frames[f],p=old('pelvis'),a=old('spine_01'),b=old('spine_02'),c=old('spine_03');
  let amount=gain*ease(.13,.69,jointAngle(delta(c.R,p.R)));
  if(amount<1.e-6)return;
  const left=o.thigh_l.p,right=o.thigh_r.p,base=mix(left,right,.5),n=unit(sub(left,right),Y);
  const {H}=ctx;
  const x1=sub(H.spine_01,H.pelvis),x2=sub(H.spine_02,H.spine_01),x3=sub(H.spine_03,H.spine_02);
  function trial(alpha){
   const turn=axis(n,alpha),pel=mul(turn,p.R),hip=add(base,rot(turn,sub(p.p,base)));
   const low=blend(a.R,blend(pel,c.R,.324),amount),mid=blend(b.R,blend(pel,c.R,.647),amount);
   const A=add(hip,rot(pel,x1)),B=add(A,rot(low,x2)),C=add(B,rot(mid,x3));
   return {hip,pel,low,mid,A,B,C}
  }
  function fit(){
   const q=trial(0),d=scale(sub(trial(.003).C,q.C),1/.003);
   const angle=clamp(dot(sub(c.p,q.C),d)/Math.max(.0001,dot(d,d)),-.339*gain,.339*gain);
   return trial(angle)
  }
  let t=fit();
  // Do not raise the head to straighten a deep crouch. Limit the correction
  // in proportion to leg length, preserving the original framing and reach.
  const ratio=len(sub(t.C,c.p))/(.019*ctx.ratio);
  if(ratio>.05){amount*=Math.tanh(ratio)/ratio;t=fit()}
  const offset=sub(t.C,c.p);
  o.pelvis={p:t.hip,R:t.pel};o.spine_01={p:t.A,R:t.low};o.spine_02={p:t.B,R:t.mid};o.spine_03={p:t.C,R:c.R};
  for(const k of ctx.rig.names){
   if(['neck_01','head','eye_l','eye_r','tail_1','tail_2','tail_3','clavicle_l','clavicle_r'].includes(k))
    o[k]={p:add(o[k].p,offset),R:o[k].R}
  }
 }

 // Local-frame temporal filtering is invariant to turning or moving the actor.
 // A small symmetric window removes single-sample spikes without delaying hits.
 function armSamples(ctx,s,locks){
  const {frames,fps,N,ratio}=ctx,q='_'+s;
  const rows=frames.map(read=>{
   const chest=read('spine_03').R,local=inv(chest);
   const a=read('upperarm'+q),b=read('lowerarm'+q),h=read('hand'+q);
   const v=rot(local,sub(b.p,a.p)),u=rot(local,sub(h.p,b.p));
   const reach=unit(add(v,u),scale(Y,sign(s))),pole=unit(project(v,reach),scale(X,-1));
   const bend=Math.atan2(len(cross(v,u)),dot(v,u));
   return {v,u,bend,reach,pole,clav:mul(local,read('clavicle'+q).R),upper:mul(local,a.R),lower:mul(local,b.R),
    hand:inBasis(b.R,h.R),localHand:add(v,u)}
  });
  const radius=Math.max(2,Math.ceil(.082*fps));
  const kernel=Array.from({length:radius+1},(_,i)=>Math.exp(-.5*sq(i/(fps*.033))));
  for(let i=0;i<N;i++){
   const row=rows[i];
   const av={clav:[0,0,0,0],upper:[0,0,0,0],lower:[0,0,0,0],hand:[0,0,0,0]};
   let dir=zero,elbow=zero,bend=0,sum=0,low=0,high=Math.PI,minHold=0;
   for(let j=Math.max(0,i-radius);j<Math.min(N,i+radius+1);j++){
    const t=rows[j],w=kernel[Math.abs(j-i)];
    for(const name in av){
     const d=real(row[name],t[name])<0?-w:w;
     for(let k=0;k<4;k++)av[name][k]+=t[name][k]*d
    }
    dir=add(dir,t.reach,w);
    elbow=add(elbow,t.pole,w*ease(.01,.49,t.bend));
    bend+=w*t.bend;sum+=w;
    // When the hand goes out of reach a clamped IK solution goes straight
    // in one frame. Bound the approach to and departure from that singularity.
    const turn=Math.abs(j-i)*10.51/fps;
    low=Math.max(low,t.bend-turn);high=Math.min(high,t.bend+turn);
    if(locks.locked[j])minHold=Math.max(minHold,t.bend-turn)
   }
   for(const name in av)av[name]=norm(av[name]);
   row.avg=av;row.direction=unit(dir,row.reach);row.axis=unit(elbow,row.pole);
   const smoothBend=lerp(row.bend,bend/sum,.47);
   row.flex=Math.max(minHold,low<=high?clamp(smoothBend,low,high):.5*(low+high));
   const a=Math.max(0,i-1),b=Math.min(N-1,i+1);
   row.speed=len(sub(rows[b].localHand,rows[a].localHand))*fps/((b-a)*ratio)
  }
  return rows
 }

 // Follow the captured grip. Give each digit a slightly different closing
 // arc, with a delayed response to changes in arm speed. Suppress this layer
 // on explicit poses that already separate the fingers.
 function handShape(ctx,o,f,s,drive,w){
  const {H,rig}=ctx,read=ctx.frames[f],q='_'+s;
  const {middle,outer,ref}=ctx.measures[s];
  const normal=unit(cross(middle,outer),Z),down=unit(project(scale(ref,-sign(s)),unit(middle)),scale(normal,-sign(s)));
  const digits=['thumb','index','middle','ring','pinky'];
  const angles=[];
  for(let j=1;j<5;j++){
   const key=digits[j]+'_02'+q;
   if(H[key])angles.push(jointAngle(inBasis(read(rig.parents[key]).R,read(key).R)))
  }
  const avg=angles.length?angles.reduce((a,b)=>a+b,0)/angles.length:0;
  const aligned=angles.length>1?ease(.177,.017,Math.max(...angles)-Math.min(...angles)):0;
  const active=w*aligned*ease(1.19,.71,avg);
  for(let j=0;j<5;j++){
   const grip=([.018,-.166,-.032,.092,.17][j]*avg+[.024,-.018,.004,.037,.064][j]+drive[j])*active;
   for(let n=1;n<=3;n++){
    const key=digits[j]+'_0'+n+q;if(!H[key])continue;
    const par=rig.parents[key],local=inBasis(read(par).R,read(key).R),bone=sub(rig.tail[key],H[key]);
    const hinge=unit(cross(bone,down),Y);
    const amount=grip*[.56,1,.511][n-1]*(j===0?.55:1);
    let bend=mul(axis(hinge,amount),local);
    if(n===1)bend=mul(axis(normal,[-.022,-.018,0,.011,.023][j]*active*ease(.76,.15,avg)),bend);
    child(ctx,o,key,mul(o[par].R,bend))
   }
  }
 }
 function shapeArm(ctx,o,s,f,sample,locks,drive,gain){
  const {H,frames,measures,fps}=ctx,d=sign(s),q='_'+s;
  const cl='clavicle'+q,a='upperarm'+q,b='lowerarm'+q,h='hand'+q;
  const row=sample[f],read=frames[f],chest=o.spine_03.R,avg=row.avg;
  const free=gain*(1-locks.weight[f]);
  const pace=ease(.23,2.9,row.speed),motion=.067*pace+.053*ease(.28,1.64,row.bend);
  for(let i=0;i<5;i++){
   const omega=[19,23,21,18,15][i];
   const target=motion*(i===0?.76:1)-.016;
   drive[i]+= (target-drive[i])*(1-Math.exp(-omega/fps))
  }
  if(locks.locked[f])return;
  const clav=blend(row.clav,avg.clav,.62*free),rest=unit(sub(H[a],H[cl]));
  const v=unit(row.v),elevation=Math.acos(clamp(-v[2],-1,1));
  const start=rot(clav,rest),rise=Math.asin(clamp(start[2],-1,1));
  const lead=Math.asin(clamp(rest[2],-1,1))+.239*Math.max(0,elevation-.48);
  const lift=clamp((lead-rise)*(.268+.184*ease(.481,1.61,elevation)),0,.153);
  const protract=clamp(v[0]*.084,-.073,.083);
  const dest=rot(orient(-d*free*protract,0,d*free*lift),start);
  o[cl]={p:o[cl].p,R:mul(chest,mul(swing(start,dest),clav))};
  child(ctx,o,a,I);
  const {A,B}=measures[s];
  let reach=unit(mix(row.reach,row.direction,.58*gain),row.reach);
  const pole=unit(project(mix(row.pole,row.axis,gain*lerp(.33,.91,ease(.67,.072,row.bend))),reach),row.pole);
  const angle=lerp(row.bend,row.flex,gain);
  const up=Math.atan2(B*Math.sin(angle),A+B*Math.cos(angle));
  const fore=angle-up;
  const V=rot(chest,add(scale(reach,Math.cos(up)),pole,Math.sin(up)));
  const U=rot(chest,add(scale(reach,Math.cos(fore)),pole,-Math.sin(fore)));
  const elbow=add(o[a].p,V,A),wrist=add(elbow,U,B);
  function follow(name,dir,bone){
   const r=mul(chest,blend(row[name],avg[name],.75*gain));
   return mul(swing(rot(r,bone),dir),r)
  }
  o[a].R=follow('upper',V,measures[s].arm);
  o[b]={p:elbow,R:follow('lower',U,measures[s].fore)};
  const hand=blend(mul(o[b].R,blend(row.hand,avg.hand,.82*gain)),read(h).R,locks.weight[f]);
  o[h]={p:wrist,R:hand};
  twist(ctx,o,a,cl,.615);twist(ctx,o,b,h,.85);
  handShape(ctx,o,f,s,drive,gain*(1-locks.gesture[f]))
 }
 // Follow the lateral clearance of a swinging hand past the pelvis and
 // knees. Rotate the whole chain at its shoulder, never the planted hand.
 function protectSwing(ctx,poses,s,locks,gain){
  const {N,fps,ratio,rig}=ctx,q='_'+s;
  const angle=new Float64Array(N),axes=[],span=Math.ceil(fps*.156),margin=.003*ratio;
  for(let f=0;f<N;f++){
   const o=poses[f],a=o['upperarm'+q].p,e=o['lowerarm'+q].p,h=o['hand'+q].p;
   const lateral=scale(rot(o.spine_03.R,Y),sign(s));
   const out=unit(cross(sub(h,a),lateral),scale(rot(o.spine_03.R,X),sign(s)));
   axes.push(out);
   const limit=.212*gain*(1-locks.weight[f]);
   if(limit<.0001)continue;
   const frame=ArmLayer.context(rig,k=>o[k],s);
   const clearance=alpha=>{
    const R=axis(out,alpha),move=p=>add(a,rot(R,sub(p,a)));
    return Math.min(...frame.score({p:[a,move(e),move(h)],q:[null,null,null,R]}))
   };
   let gap=clearance(0);
   if(gap>=margin)continue;
   let best=0,lo=0;
   for(let step=1;step<=6;step++){
    const val=step*limit/6,g=clearance(val);
    if(g>gap){gap=g;best=val}
    if(g>=margin)break;
    lo=val
   }
   if(!best)continue;
   if(gap>=margin)for(let i=0;i<5;i++){
    const mid=(lo+best)*.5;
    if(clearance(mid)>=margin)best=mid;else lo=mid
   }
   for(let j=Math.max(0,f-span);j<Math.min(N,f+1+span);j++)
    angle[j]=Math.max(angle[j],best*ease(span,0,Math.abs(j-f)))
  }
  for(let f=0;f<N;f++){
   const correction=Math.min(angle[f],.212*gain*(1-locks.weight[f]));
   if(correction<1.e-6||locks.locked[f])continue;
   rotateGroup(ctx,poses[f],'upperarm'+q,axis(axes[f],correction));
   twist(ctx,poses[f],'upperarm'+q,'clavicle'+q,.615)
  }
 }
 function muscleResponse(ctx,shapes,morphs,gain){
  const {N,fps}=ctx,K=shapes.length/N,radius=Math.max(1,Math.ceil(.065*fps));
  const kernel=Array.from({length:radius+1},(_,i)=>Math.exp(-.5*sq(i/(fps*.028))));
  for(let s of sides)for(let name of ['bend','flex','lift']){
   const j=morphs.indexOf(name+'_'+s);if(j<0||j>=K)continue;
   const src=Float32Array.from({length:N},(_,f)=>shapes[f*K+j]);
   for(let f=0;f<N;f++){
    let sum=0,weight=0;
    for(let i=Math.max(0,f-radius);i<Math.min(N,f+1+radius);i++){
     const w=kernel[Math.abs(i-f)];sum+=w*src[i];weight+=w
    }
    shapes[f*K+j]=lerp(src[f],sum/weight,.847*gain)
   }
  }
 }
 function articulate(source,rig,options={}){
  const gain=options.strength??1;
  if(!Number.isFinite(gain)||gain<0||gain>1)throw Error('关节联动强度应介于 0 和 1 之间');
  const stats={strength:gain,frames:0,locked:{l:0,r:0},shoulderShift:0,chestShift:0};
  const clip=Object.assign(Object.create(Object.getPrototypeOf(source)),source);
  const supported=source.load||source.info.team||source.info.details?.handles||source.info.details?.team;
  if(!gain||supported||source.length<2){
   stats.reason=supported?'grip':'off';return {clip,stats}
  }
  const ctx=actor(source,rig,{mode:'off'}),{frames,rows,N,weights}=ctx,base=source.solved;
  const morphs=options.morphs||controls;
  const q=new Float32Array(base.q),track=new Float32Array(base.track),shapes=new Float32Array(base.shapes);
  const arms={};
  for(let s of sides){
   const locks=handLocks(ctx,s);
   arms[s]={sample:armSamples(ctx,s,locks),locks,drive:[0,0,0,0,0]}
  }
  const total=Object.values(weights).reduce((t,[w])=>t+w,0),poses=[];
  for(let f=0;f<N;f++){
   const old=frames[f],pose=Object.fromEntries(rig.names.map(k=>[k,old(k)]));
   const free=gain*(1-Math.max(arms.l.locks.weight[f],arms.r.locks.weight[f]));
   redistribute(ctx,pose,f,free);
   stats.chestShift=Math.max(stats.chestShift,len(sub(pose.spine_03.p,old('spine_03').p)));
   for(let s of sides){
    const {sample,locks,drive}=arms[s];
    if(locks.locked[f])stats.locked[s]++;
    shapeArm(ctx,pose,s,f,sample,locks,drive,gain);
    stats.shoulderShift=Math.max(stats.shoulderShift,len(sub(pose['upperarm_'+s].p,old('upperarm_'+s).p)))
   }
   poses.push(pose)
  }
  for(let s of sides)protectSwing(ctx,poses,s,arms[s].locks,gain);
  for(let f=0;f<N;f++){
   const old=frames[f],pose=poses[f],write=rows.writer(f,q,old),start=f*9;
   let correction=zero;
   for(const k of rig.names){
    const a=pose[k],b=old(k);if(a===b)continue;
    write(k,delta(a.R,b.R),a.p);
    const tip=boneTip(ctx,k,a);
    for(let j=0;j<3;j++){
     track[start+j]=Math.min(track[start+j],a.p[j],tip[j]);
     track[start+3+j]=Math.max(track[start+3+j],a.p[j],tip[j])
    }
    if(weights[k]){
     const [mass,u]=weights[k];
     correction=add(correction,sub(boneTip(ctx,k,a,u),boneTip(ctx,k,b,u)),mass/total)
    }
   }
   for(let j=0;j<3;j++)track[start+6+j]+=correction[j];
   shapeKeys(ctx,pose,f,shapes,morphs,null)
  }
  rows.continuous(q);
  muscleResponse(ctx,shapes,morphs,gain);
  if(gain<1)for(let j=0;j<shapes.length;j++)shapes[j]=lerp(base.shapes[j],shapes[j],gain);
  if(!q.every(Number.isFinite)||!shapes.every(Number.isFinite)||!track.every(Number.isFinite))throw Error('关节联动出现无效数值');
  stats.frames=N;
  clip.solved={...base,q,shapes,track};
  clip.info={...source.info,details:{...source.info.details,articulation:stats}};
  return {clip,stats}
 }

 return {solve,articulate}
})();
