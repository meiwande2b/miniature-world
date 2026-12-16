'use strict';
// Studio 4 — body kinematics shared by Node, the editor and the render host.
// Coordinates are metres in Z-up space. Rotations map bind-space vectors to
// world space, in quaternion order w,x,y,z. The anatomy comes from the rig.
const Rig4=(()=>{
 const I=[1,0,0,0],X=[1,0,0],Y=[0,1,0],Z=[0,0,1],O=[0,0,0],D=Math.PI/180;
 const clamp=(x,a=0,b=1)=>Math.max(a,Math.min(b,x));
 const lerp=(a,b,t)=>a+(b-a)*t;
 const smooth=t=>clamp(t)**2*(3-2*clamp(t));
 const step=(a,b,t)=>a===b?Number(t>=a):smooth((t-a)/(b-a));
 const weight=(t,a,b,c,d)=>step(a,b,t)*step(d,c,t);
 const vec=(a,b,w=1)=>[a[0]+b[0]*w,a[1]+b[1]*w,a[2]+b[2]*w];
 const sub=(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]];
 const mix=(a,b,t)=>vec(a,sub(b,a),t);
 const scale=(a,s)=>[a[0]*s,a[1]*s,a[2]*s];
 const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
 const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
 const len=v=>Math.hypot(v[0],v[1],v[2]);
 const dist=(a,b)=>len(sub(a,b));
 const unit=(v,backup=X)=>{const l=len(v);return l>1.e-9?scale(v,1/l):backup.slice()};
 const project=(v,n)=>vec(v,n,-dot(v,n));
 const perp=n=>unit(cross(n,Math.abs(n[2])<.78?Z:Y));
 const sign=s=>s==='l'?1:-1;
 const inv=q=>[q[0],-q[1],-q[2],-q[3]];
 const mul=([a,x,y,z],[b,i,j,k])=>[a*b-x*i-y*j-z*k,a*i+x*b+y*k-z*j,a*j-x*k+y*b+z*i,a*k+x*j-y*i+z*b];
 const rotate=([a,x,y,z],v)=>{
  const p=2*(y*v[2]-z*v[1]),q=2*(z*v[0]-x*v[2]),r=2*(x*v[1]-y*v[0]);
  return [v[0]+a*p+y*r-z*q,v[1]+a*q+z*p-x*r,v[2]+a*r+x*q-y*p]
 };
 const normalized=q=>{let d=Math.hypot(...q);return d>1.e-9?q.map(x=>x/d):I.slice()};
 const axis=(v,a)=>[Math.cos(a*.5),...scale(unit(v),Math.sin(a*.5))];
 const euler=(yaw=0,pitch=0,roll=0)=>mul(axis(Z,yaw),mul(axis(Y,pitch),axis(X,roll)));
 function swing(a,b){
  let A=unit(a),B=unit(b),f=dot(A,B);
  return f<-.9999999?axis(perp(A),Math.PI):normalized([1+f,...cross(A,B)])
 }
 const unitDot=(a,b)=>clamp(dot(unit(a),unit(b)),-1,1);
 function blend(a,b,w){
  let d=a[0]*b[0]+a[1]*b[1]+a[2]*b[2]+a[3]*b[3],sgn=d<0?-1:1;
  if(w<=0)return a.slice();
  if(w>=1)return b.slice();
  let th=Math.acos(Math.min(1,Math.abs(d))),s=Math.sin(th);
  const A=s<.001?1-w:Math.sin((1-w)*th)/s,B=(s<.001?w:Math.sin(w*th)/s)*sgn;
  return normalized([a[0]*A+b[0]*B,a[1]*A+b[1]*B,a[2]*A+b[2]*B,a[3]*A+b[3]*B])
 }
 function match(from,to,up,targetUp,fraction=1){
  let normal=unit(to),q=swing(from,normal),a=unit(project(rotate(q,up),normal),perp(normal)),b=unit(project(targetUp,normal),a);
  return mul(axis(normal,Math.atan2(dot(normal,cross(a,b)),dot(a,b))*fraction),q)
 }
 const finite3=v=>v&&v.length===3&&Number.isFinite(v[0])&&Number.isFinite(v[1])&&Number.isFinite(v[2]);
 const isVec=v=>Array.isArray(v)&&finite3(v)&&v.every(x=>Math.abs(x)<1e4);
 const tips=['index','middle','ring','pinky','thumb'];
 const sides=['l','r'];
 const chain=(s,leg=false)=>leg?['thigh_'+s,'calf_'+s,'foot_'+s]:['upperarm_'+s,'lowerarm_'+s,'hand_'+s];
 const compiled=new WeakMap();
 function compile(r){
  if(compiled.has(r))return compiled.get(r);
  if(!Array.isArray(r?.names)||r.names.length<4||r.names.length>512||!Number.isFinite(r.height)||r.height<.2||r.height>8)throw Error('没有有效的人形绑定数据');
  const index=new Map(),adj=Object.create(null),order=[],memo=new Set(),busy=new Set(),bones=[];
  for(const [i,k] of r.names.entries()){
   if(typeof k!=='string'||!/^[a-zA-Z0-9_.:-]{1,90}$/.test(k)||Object.hasOwn(Object.prototype,k)||index.has(k))throw Error('无效或重复的骨骼名 '+k);
   if(!finite3(r.head[k])||!finite3(r.tail[k]))throw Error('关节坐标无效 '+k);
   index.set(k,i);adj[k]=[]
  }
  function visit(k){
   if(memo.has(k))return;
   if(busy.has(k))throw Error('骨骼父子关系成环 '+k);
   busy.add(k);
   const par=r.parents[k];
   if(par!=null){
    if(!index.has(par))throw Error('缺失父骨骼 '+par);
    visit(par);adj[par].push(k)
   }
   memo.add(k);busy.delete(k);order.push(k)
  }
  r.names.forEach(visit);
  for(const k of ['Root','pelvis','spine_01','spine_02','spine_03','head','neck_01'])if(!index.has(k))throw Error('骨架缺少 '+k);
  const dim={},hands={};
  for(const s of sides){
   for(const pair of [['clavicle_'+s,...chain(s)],chain(s,true).concat(['ball_'+s])]){
    for(let i=0;i<pair.length-1;i++){
     const a=pair[i],b=pair[i+1];
     if(!index.has(a)||!index.has(b))throw Error('缺少关节 '+a+' / '+b);
     const m=dist(r.head[a],r.head[b]);
     if(m<.002||m>r.height*.57)throw Error('请检查绑定长度 '+a);
     bones.push({a,b,m,side:s});dim[a]=m
    }
   }
   const h=r.head['hand_'+s];
   const forward=unit(sub(r.head['middle_01_'+s]||r.tail['hand_'+s],h));
   let radial=r.head['index_01_'+s]&&r.head['pinky_01_'+s]?sub(r.head['index_01_'+s],r.head['pinky_01_'+s]):Z;
   radial=unit(project(radial,forward),perp(forward));
   hands[s]={forward,radial,inward:scale(cross(forward,radial),sign(s))}
  }
  const desc=k=>[k,...adj[k].flatMap(desc)];
  const tree=Object.fromEntries(order.map(k=>[k,desc(k)]));
  const parentOffset=Object.fromEntries(order.map(k=>[k,r.parents[k]?sub(r.head[k],r.head[r.parents[k]]):O]));
  const data={rig:r,index,tree,order,bones,dim,hands,parentOffset,scale:r.height/1.812};
  compiled.set(r,data);return data
 }
 function bindPose(r,pos=O,R=I){
  return Object.fromEntries(compile(r).order.map(k=>[k,{p:vec(pos,rotate(R,r.head[k])),R:R.slice()}]))
 }
 function clone(r,p){return Object.fromEntries(r.names.map(k=>[k,{p:p[k].p.slice(),R:p[k].R.slice()}]))}
 function shift(r,p,base,dv){for(const k of compile(r).tree[base])p[k].p=vec(p[k].p,dv)}
 function spin(r,p,base,delta,pivot=p[base].p){
  for(const k of compile(r).tree[base]){
   const o=p[k];
   o.p=vec(pivot,rotate(delta,sub(o.p,pivot)));o.R=normalized(mul(delta,o.R))
  }
 }
 function point(p,k,offset){return vec(p[k].p,rotate(p[k].R,offset))}
 function end(r,p,k){return point(p,k,sub(r.tail[k],r.head[k]))}
 function orient(r,p,name,R){spin(r,p,name,mul(R,inv(p[name].R)))}
 // Only orientations are interpolated for a rigid child. Reconstruct its
 // attachment offset from the bind pose so edits cannot accumulate stretch.
 function fk(r,p,base='pelvis'){
  const {parentOffset,tree}=compile(r);
  for(const k of tree[base]){
   if(k===base)continue;
   p[k].p=point(p,r.parents[k],parentOffset[k])
  }
  return p
 }
 function fractional(r,a,b,t){
  const {order,parentOffset}=compile(r),out=Object.create(null);
  for(const k of order){
   const p=r.parents[k],R=blend(a[k].R,b[k].R,t);
   out[k]={R,p:!p||k==='pelvis'?mix(a[k].p,b[k].p,t):point(out,p,parentOffset[k])}
  }
  return out
 }
 // Two-link geometry. A pole is a hint only. Previous bend plane is
 // parallel transported when the hint approaches the shoulder-to-wrist ray.
 // Exponential reach envelope with unit slope at the join. Exact pins and feet
 // bypass this. The requested position is retained for diagnostics.
 function softGoal(a,b,length,fraction){
  const d=dist(a,b),band=length*clamp(fraction,0,.28),begin=length-band;
  if(band<1.e-8||d<=begin)return b;
  return mix(a,b,(length-band*Math.exp((begin-d)/band))/d)
 }
 function reachBand(a,b,limits){
  const at=angle=>Math.sqrt(Math.max(0,a*a+b*b+2*a*b*Math.cos(angle*D)));
  return [at(limits[1]),at(limits[0])]
 }
 function chainPose(root,goal,a,b,f,bend,angle){
  const d=Math.sqrt(Math.max(0,a*a+b*b+2*a*b*Math.cos(angle*D)));
  const along=d<1e-9?0:(a*a+d*d-b*b)/(2*d);
  const mid=vec(vec(root,f,along),bend,Math.sqrt(Math.max(0,a*a-along*along)));
  const tip=vec(root,f,d);
  return {mid,tip,axis:f,bend,angle,miss:dist(goal,tip)}
 }
 function carryBend(from,to,bend){
  // When the ray reverses exactly there are infinitely many half turns.
  // Choose the one about the old bend, independent of the world's axes.
  if(dot(from,to)<-.9999999)return unit(project(bend,to),perp(to));
  return unit(project(rotate(swing(from,to),bend),to),perp(to))
 }
 function alongArc(a,b,w,hint){
  if(w<=0)return a.slice();
  if(w>=1)return b.slice();
  const d=clamp(dot(a,b),-1,1);
  if(d>.9999999)return unit(mix(a,b,w),a);
  const dir=unit(project(b,a),unit(project(hint,a),perp(a))),t=Math.acos(d)*w;
  return vec(scale(a,Math.cos(t)),dir,Math.sin(t))
 }
 function hinge(root,goal,pole,a,b,limits,prior,fallback){
  const v=sub(goal,root),f=unit(v,prior?.axis||X);
  const [near,far]=reachBand(a,b,limits),d=clamp(len(v),near,far);
  const pref=project(sub(pole,root),f);
  let basis=unit(project(fallback,f),perp(f));
  let carry=prior?carryBend(prior.axis,f,prior.bend):basis;
  let wanted=unit(pref,carry);
  let change=Math.atan2(dot(f,cross(carry,wanted)),dot(carry,wanted));
  if(prior){const limit=prior.planeStep??.53;change=clamp(change,-limit,limit)}
  const bend=unit(rotate(axis(f,change*step(.0005,.043*(a+b),len(pref))),carry),basis);
  const along=d<1e-9?0:(a*a+d*d-b*b)/(2*d);
  const mid=vec(vec(root,f,along),bend,Math.sqrt(Math.max(0,a*a-along*along)));
  const tip=vec(root,f,d);
  return {mid,tip,axis:f,bend,angle:Math.acos(clamp((d*d-a*a-b*b)/(2*a*b),-1,1))/D,miss:dist(goal,tip)}
 }
 // Continuous solve. One pose is one transaction, including iterative spacing
 // corrections. History is owned by the actor, never by a rig or by a callback.
 const transactions=new WeakMap();
 function motionRequest(q){
  const {a,b,root,goal,pole,key}=q;
  const limits=q.limits||(q.leg?[1.2,151]:[3,153]),frame=q.frame||I,fallback=q.fallback||Z;
  if(typeof key!=='string'||!key||!finite3(root)||!finite3(goal)||!finite3(pole)||!finite3(fallback)||
    !Number.isFinite(a)||!Number.isFinite(b)||Math.min(a,b)<1e-7||limits.length!==2||
    !Number.isFinite(limits[0])||!Number.isFinite(limits[1])||limits[0]<0||limits[1]>180||limits[1]<limits[0]||
    frame.length!==4||!Number.isFinite(Math.hypot(...frame))||Math.hypot(...frame)<1e-7)throw Error('无效的肢体约束 '+key);
  return {...q,frame:normalized(frame),limits,fallback,pin:!!(q.pin??q.leg)}
 }
 function transport(old,q,dt){
  if(!old||q.cut||old.a!==q.a||old.b!==q.b)return null;
  const delta=mul(q.frame,inv(old.frame)),leg=!!q.leg;
  return {axis:rotate(delta,old.axis),bend:rotate(delta,old.bend),angle:old.angle,
   rot1:old.rot1&&mul(delta,old.rot1),rot2:old.rot2&&mul(delta,old.rot2),
   tension:old.tension,contact:old.contact,planeStep:(leg?620:745)*D*dt,twistStep:10.32*dt,dt}
 }
 // The derivative of the length response is 1 in the working range and
 // approaches 0 at either end. A C2 join avoids a visible braking impulse.
 // Pressure and recruitment are dimensionless animation controls, not N.
 function reachResponse(q,prior=null){
  const {root,goal,a,b,limits}=q,[near,far]=reachBand(a,b,limits),d=dist(root,goal);
  const axis0=unit(sub(goal,root),prior?.axis||unit(q.fallback,Z));
  const size=q.soft??.052;
  if(!Number.isFinite(size)||size<0||size>.4)throw Error('无效的缓冲区 '+q.key);
  const band=Math.min((far-near)*.45,(a+b)*size*(1+.32*(prior?.tension||0)));
  const side=d>far-band?1:d<near+band?-1:0;
  const hard=clamp(d,near,far);
  let length=hard,pressure=Math.abs(d-hard)>1e-8?1:0;
  if(side&&band>1e-9){
   const edge=side>0?far:near;
   const u=Math.max(0,1+side*(d-edge)/band),den=1+u+.5*u*u;
   if(!q.pin)length=edge-side*band/den;
   pressure=clamp(1-(1+u)/(den*den))
  }
  const tension=prior?lerp(prior.tension,pressure,1-Math.exp(-prior.dt/(pressure>prior.tension?.044:.105))):pressure;
  const target=q.pin||!side||!size?goal:vec(root,axis0,length);
  return {target,tension,pressure,side,residual:sub(goal,target)}
 }
 function motionFit(q,prior){
  const {root,pole,a,b,limits,fallback}=q;
  const response=reachResponse(q,prior);
  let goal=response.target;
  // A near-zero vector has no reliable direction. Transport the previous
  // ray through it, without rate-limiting fast, well-defined gestures.
  if(prior&&!q.pin){
   const quality=step(.015,.26,dist(q.goal,root)/(a+b));
   if(quality<1)goal=vec(root,alongArc(prior.axis,unit(sub(goal,root),prior.axis),1-(1-quality)**(prior.dt*30),prior.bend),dist(root,goal))
  }
  const fit=hinge(root,goal,pole,a,b,limits,prior,fallback);
  return Object.assign(fit,{drive:goal,tension:response.tension,pressure:response.pressure})
 }
 function motionError(q,fit){
  const [near,far]=reachBand(q.a,q.b,q.limits),d=dist(q.goal,q.root);
  const nearest=vec(q.root,unit(sub(q.goal,q.root),fit.axis),clamp(d,near,far));
  fit.unreachable=Math.abs(d-clamp(d,near,far));
  fit.adjusted=dist(nearest,fit.tip);
  fit.requested=q.goal;
  fit.error=dist(q.goal,fit.tip);
  fit.pinned=!!q.pin;
  return fit
 }
 function motionState({maxGap=.25}={}){
  let stamp=-Infinity,base=null,last=null,active=null;
  if(!Number.isFinite(maxGap)||maxGap<=0)throw Error('无效的动作间隔');
  function reset(){
   active?.cancel();stamp=-Infinity;base=last=null
  }
  function begin(t,{cut=false,plan=null,record=null}={}){
   if(!Number.isFinite(t))throw Error('无效的动作时间');
   if(active)throw Error('前一姿势尚未提交');
   const source=cut||t<stamp?null:t===stamp?base:last;
   const prior=source&&t-source.time<=maxGap?source:null;
   const pending=new Map(),bound=new Set();
   function assertOpen(){if(active!==ctx)throw Error('该姿势已关闭')}
   function bind(p){
    assertOpen();
    if(transactions.has(p)&&transactions.get(p)!==ctx)throw Error('姿势已分配给其他角色');
    bound.add(p);transactions.set(p,ctx);return p
   }
   function resolve(input){
    assertOpen();
    const request=motionRequest(input),old=prior&&transport(prior.rows.get(request.key),request,t-prior.time);
    const load=request.surface||request.hold?compliance():null;
    const q=load?load.constrain(request,old):request;
    const fit=motionError(q,(!load&&plan?plan.sample(q.key,t,q):null)??motionFit(q,old));
    if(load){
     fit.contact=load.observe(q.contact,fit);
     fit.intent=request.goal.slice()
    }
    pending.set(q.key,{q,fit});return {fit,old}
   }
   function cancel(){
    assertOpen();for(const p of bound)transactions.delete(p);
    bound.clear();pending.clear();active=null
   }
   function commit(){
    assertOpen();
    const rows=new Map();
    for(const [key,{q,fit}]of pending){
     const {axis,bend,angle,rot1,rot2}=fit;
     rows.set(key,{a:q.a,b:q.b,frame:q.frame,axis:axis.slice(),bend:bend.slice(),angle,tension:fit.tension||0,
       contact:fit.contact&&structuredClone(fit.contact),
       rot1:rot1?.slice(),rot2:rot2?.slice()});
     if(record)record(t,q,fit)
    }
    last={time:t,rows};base=prior;stamp=t;cancel()
   }
   function forces(){
    assertOpen();
    return prior?Array.from(prior.rows.values()).filter(row=>row.contact).map(row=>structuredClone(row.contact)):[]
   }
   const ctx={bind,resolve,solve:q=>resolve(q).fit,commit,cancel,forces,dt:prior?t-prior.time:0};
   active=ctx;return ctx
  }
  return {begin,reset}
 }
 function motionTrack(source,options){
  const C=typeof Continuity4!=='undefined'?Continuity4:typeof require==='function'?require('./continuity.js'):null;
  if(!C)throw Error('动作轨迹需载入 continuity.js');
  return C.track(source,options)
 }
 function compliance(){
  if(typeof Compliance4!=='undefined')return Compliance4;
  if(typeof require==='function')return require('./compliance.js');
  throw Error('受力约束需载入 compliance.js')
 }
 function swivel(r,p,s,goal,turn=1){
  const c='clavicle_'+s,u='upperarm_'+s,e='lowerarm_'+s;
  const C=p[c].p,U=p[u].p,rest=compile(r).dim;
  const dir=unit(sub(goal,U)),v=unit(sub(U,C));
  const extra=Math.max(0,dist(goal,U)-.928*(rest[u]+rest[e]));
  const lift=step(-.41,.72,dir[2]);
  const forward=rotate(p.spine_03.R,X);
  const reach=clamp(dot(dir,forward));
  const toward=vec(vec(scale(dir,extra*.86),forward,.028*reach),Z,.029*lift);
  const delta=project(toward,v),maxTurn=turn*Math.min(.51,len(delta)/rest[c]);
  const target=unit(vec(v,unit(delta,v),Math.tan(maxTurn)));
  spin(r,p,c,swing(v,target))
 }
 // The elbow may swivel about the shoulder-to-wrist axis while both
 // lengths and the hand target stay fixed. Use the local ribcage envelope,
 // fading off in front of the sternum or above the shoulder.
 // A sleeve clearance is a constraint on the *result*, not on last tick's
 // rate-limited trial pose. The latter can alternate between fully active
 // and inactive on a completely stationary rig. Work on the elbow circle,
 // evaluate each candidate in its own configuration, then spend the angular
 // budget once. The shoulder, wrist and both measured bone lengths stay put.
 function sleeveArc(A,fit,hint,prior,out,margin){
  const ray=fit.axis,anchor=vec(A,ray,dot(sub(fit.mid,A),ray));
  const arm=dist(anchor,fit.mid);
  if(arm<.00001)return;
  const raw=project(sub(hint,A),ray),length=len(raw);
  const preferred=alongArc(fit.bend,unit(raw,fit.bend),step(.001,.028,length),fit.bend);
  const tangent=cross(ray,preferred);
  const at=t=>vec(scale(preferred,Math.cos(t)),tangent,Math.sin(t));
  const gap=t=>margin(vec(anchor,at(t),arm));
  const start=gap(0),stepSize=.0625;
  let delta=0;
  if(start<0){
   // Search out first. Only look inward when the facing direction makes
   // it a better way round the rib cage. Keep a best attainable fallback.
   const dir=dot(tangent,out)<0?-1:1;
   let score=start,found=false;
   for(let j=1;j<=16&&!found;j++)for(let side of [dir,-dir]){
    const t=side*j*stepSize,d=gap(t);
    if(d>=0){
     let lo=t-side*stepSize,hi=t;
     for(let k=0;k<11;k++){
      const u=(lo+hi)*.5;
      if(gap(u)>=0)hi=u;else lo=u
     }
     delta=hi;found=true;break
    }
    const grade=d-.006*Math.abs(t);
    if(grade>score){score=grade;delta=t}
   }
  }
  let bend=at(delta);
  if(prior){
   const carried=carryBend(prior.axis,ray,prior.bend);
   const theta=Math.atan2(dot(ray,cross(carried,bend)),dot(carried,bend));
   const cap=prior.planeStep??.53;
   // Dampen recovery, not a new contact. Use the same time constant at
   // preview and film rates and never push a valid pose across the margin.
   const towards=w=>rotate(axis(ray,clamp(theta*w,-cap,cap)),carried);
   const eased=towards(1-Math.exp(-(prior.dt??1/30)/.021));
   bend=margin(vec(anchor,eased,arm))>=-.00015?eased:towards(1)
  }
  fit.bend=bend;fit.mid=vec(anchor,bend,arm)
 }
 function clearTorso(r,p,s,A,fit,prior,relaxed=false,seam=false,hint=null){
  const F=rotate(p.spine_03.R,X),out=rotate(p.spine_03.R,[0,sign(s),0]);
  const axis0=fit.axis,mid=fit.mid,from=sub(mid,p.spine_02.p);
  const h=r.height/1.812;
  const width=Math.abs(r.head['upperarm_'+s][1]-r.head.spine_03[1]);
  const radius=clamp(r.envelope?.upperarm?.[2]||.056*h,.029*h,.079*h);
  let limit=width+1.49*radius;
  const underarm=r.envelope?.['axilla_'+s];
  if(relaxed&&underarm?.length===2&&underarm.every(Number.isFinite)){
   // At the proximal third of a long upper arm the ribcage can meet
   // skin while the elbow itself still clears. Allow room for the seam.
   const root=dot(sub(A,p.spine_03.p),out),fraction=.36;
   const goal=underarm[0]+underarm[1]+.002*h;
   const extra=(goal-lerp(root,limit,fraction))/fraction;
   limit+=clamp(extra,0,.46*radius)
  }
  const boundaryAt=candidate=>{
  const offset=sub(candidate,p.spine_02.p);
  const factor=step(.236*h,.079*h,Math.abs(dot(offset,F)))*step(.052*h,-.076*h,candidate[2]-A[2]);
  let boundary=limit*factor;
  if(seam&&underarm?.length===2&&underarm.every(Number.isFinite)){
   // A moving elbow can clear the front of the chest well before the
   // underside of a short sleeve does. Test the upper arm in chest space
   // where the dress measurement was taken, independently of the elbow.
   const f=.36,S=sub(A,p.spine_03.p),M=sub(mix(A,candidate,f),p.spine_03.p);
   // Normalise by upper-arm length: the same pose of a short arm has
   // less vertical travel. Fade only the outward offset, not the whole
   // distance from the spine, as the arm passes in front of the shirt.
   const depth=Math.abs(dot(M,F)/h-.046);
   const down=dot(unit(sub(S,M),Z),rotate(p.spine_03.R,Z));
   const fade=step(.168,.093,depth)*step(.14,.54,down);
   const goal=underarm[0]+underarm[1]+.002*h;
   const outer=(goal-(1-f)*dot(S,out))/f+dot(sub(p.spine_03.p,p.spine_02.p),out);
   const edge=width+.42*radius;
   const target=lerp(edge,Math.min(width+2.29*radius,outer),fade);
   boundary=Math.max(boundary,target*step(0,.22,fade))
   // On fitted short sleeves an almost level upper arm can still fold
   // against the side panel. Keep a smooth allowance for this region.
   const panel=r.envelope['sleeve_'+s];
   if(Number.isFinite(panel)){
    const crossing=step(.188,.108,depth)*step(-.19,.14,down);
    const offset=dot(sub(p.spine_03.p,p.spine_02.p),out);
    boundary=Math.max(boundary,(panel+offset)*crossing)
   }
  }
  return boundary
  };
  if(seam&&hint){
   return sleeveArc(A,fit,hint,prior,out,candidate=>{
    const b=boundaryAt(candidate);
    return b<=.0001?.001:dot(sub(candidate,p.spine_02.p),out)-b
   })
  }
  const boundary=boundaryAt(mid);
  if(boundary<=.0001||dot(from,out)>=boundary)return;
  const anchor=vec(A,axis0,dot(sub(mid,A),axis0));
  const ray=sub(mid,anchor),side=cross(axis0,ray),a=dot(ray,out),b=dot(side,out);
  const radial=Math.hypot(a,b);if(radial<.004)return;
  const minimum=boundary-dot(sub(anchor,p.spine_02.p),out);
  let theta=Math.atan2(b,a);
  theta-=Math.sign(theta)*Math.acos(clamp(minimum/radial,-1,1));
  theta=clamp(theta,-.98,.98);
  const base=prior?unit(project(rotate(swing(prior.axis,axis0),prior.bend),axis0),fit.bend):fit.bend;
  const dst=rotate(axis(axis0,theta),fit.bend);
  const cap=prior?.planeStep??.53;
  const diff=clamp(Math.atan2(dot(axis0,cross(base,dst)),dot(base,dst)),-cap,cap);
  fit.bend=rotate(axis(axis0,diff),base);
  fit.mid=vec(anchor,fit.bend,len(ray))
 }
 // Reduce lateral wrist deviation by swivelling only the elbow about
 // the shoulder-to-wrist line. Never translate the requested palm.
 function wristPlane(r,s,A,fit,orientation,prior){
  const radial=rotate(orientation,compile(r).hands[s].radial);
  const elbow=fit.mid,wrist=fit.tip,f=fit.axis;
  const length=dist(wrist,elbow),limit=length*Math.sin(18.75*D);
  const residual=Math.abs(dot(sub(wrist,elbow),radial));
  if(residual<=limit)return;
  const anchor=vec(A,f,dot(f,sub(elbow,A))),arm=sub(elbow,anchor),normal=cross(f,arm);
  const u=dot(arm,radial),v=dot(normal,radial),scale0=Math.hypot(u,v);
  if(scale0<.001)return;
  const offset=dot(sub(wrist,anchor),radial);
  const phase=Math.atan2(v,u),a=Math.acos(clamp((offset-Math.sign(offset-u)*limit)/scale0,-1,1));
  const wrap=x=>Math.atan2(Math.sin(x),Math.cos(x));
  const p0=wrap(phase-a),q0=wrap(phase+a);
  let delta=clamp(Math.abs(p0)<Math.abs(q0)?p0:q0,-.31,.31);
  if(prior){
   const base=rotate(swing(prior.axis,f),prior.bend);
   const phi=Math.atan2(dot(f,cross(base,fit.bend)),dot(base,fit.bend));
   const cap=prior.planeStep??.53;
   delta=clamp(phi+delta,-cap,cap)-phi
  }
  const bend=rotate(axis(f,delta),fit.bend),mid=vec(anchor,bend,len(arm));
  if(Math.abs(dot(sub(wrist,mid),radial))<residual){
   fit.mid=mid;fit.bend=bend
  }
 }
 function limb(r,p,s,cmd,prior,leg=false){
  const [u,e,h]=chain(s,leg),B=compile(r),dims=B.dim;
  const A=p[u].p.slice(),start=p[e].p.slice(),fin=p[h].p.slice();
  let goal=cmd.target;
  if(!finite3(goal)||!finite3(cmd.pole||start))throw Error('关节目标无效 '+h);
  if(cmd.weight!=null)goal=mix(fin,goal,clamp(cmd.weight));
  const requested=goal;
  const clock=transactions.get(p);
  if(!clock&&!leg&&!cmd.pin&&cmd.soft>0)goal=softGoal(A,goal,dims[u]+dims[e],cmd.soft);
  const plane=leg?rotate(p.pelvis.R,X):rotate(p.spine_03.R,[-.23,sign(s)*.52,-.87]);
  const limits=cmd.limits||(leg?[1.2,151]:[3,153]);
  let fit;
  if(clock){
   const run=clock.resolve({key:h,root:A,goal,pole:cmd.pole||start,a:dims[u],b:dims[e],limits,leg,
    frame:leg?p.pelvis.R:p.spine_03.R,fallback:plane,pin:cmd.pin||leg||cmd.exact,soft:cmd.soft,cut:cmd.cut,
    surface:cmd.surface,hold:cmd.hold});
   fit=run.fit;prior=run.old;goal=fit.drive||goal
  }else fit=hinge(A,goal,cmd.pole||start,dims[u],dims[e],limits,prior,plane);
  if(!leg&&cmd.balanceWrist&&cmd.R)wristPlane(r,s,A,fit,cmd.R,prior);
  if(!leg&&cmd.clearance)clearTorso(r,p,s,A,fit,prior,cmd.relaxed,cmd.seam,
   cmd.seam&&!cmd.balanceWrist&&!cmd.pin&&!cmd.exact?cmd.pole:null);
  // The palm is pinned. The shirt may change the free swivel, but a
  // lateral wrist limit takes priority over the shirt's preferred margin.
  if(!leg&&cmd.seam&&cmd.balanceWrist&&cmd.R)wristPlane(r,s,A,fit,cmd.R,prior);
  const ra=sub(r.head[e],r.head[u]),rb=sub(r.head[h],r.head[e]);
  const a1=sub(fit.mid,A),b1=sub(fit.tip,fit.mid);
  const natural=cross(ra,rb),active=cross(a1,b1);
  const before=p[h].R,oldE=p[e].R;
  let q1=mul(swing(rotate(p[u].R,ra),a1),p[u].R),q2=mul(swing(rotate(p[e].R,rb),b1),p[e].R);
  if(!leg&&len(natural)>1.e-5&&len(active)>.0004){
   const w=step(3,29,fit.angle)*(cmd.twist??1);
   const twist1=match(ra,a1,natural,active),twist2=match(rb,b1,natural,active);
   q1=blend(q1,twist1,w*.83);q2=blend(q2,twist2,w*.76)
  }
  if(cmd.transport){
   // Preserve twist continuity through the +/-pi seam. Transport the
   // old bone axis to its new direction, then step only the remaining
   // axial rotation. This keeps the elbow and wrist anchors exact.
   const follow=(from,dir,old,next,w)=>{
    if(!old)return next;
    const aligned=mul(swing(rotate(old,from),dir),old);
    const diff=mul(next,inv(aligned)),n=unit(dir);
    let phi=2*Math.atan2(dot(diff.slice(1),n),diff[0]);
    phi=Math.atan2(Math.sin(phi),Math.cos(phi));
    const cap=prior?.twistStep??.344;
    const mixWeight=prior?.dt?1-(1-w)**(30*prior.dt):w;
    return mul(axis(n,clamp(phi*mixWeight,-cap,cap)),aligned)
   };
   q1=fit.rot1=follow(ra,a1,prior?.rot1,q1,.54);
   q2=fit.rot2=follow(rb,b1,prior?.rot2,q2,.45)
  }
  p[u]={R:normalized(q1),p:A};p[e]={R:normalized(q2),p:fit.mid};
  let RH=cmd.R||mul(mul(q2,inv(oldE)),before);
  if(cmd.R&&cmd.weight!=null)RH=blend(before,RH,cmd.weight);
  const delta=mul(RH,inv(before));
  for(const k of B.tree[h]){p[k]={R:normalized(mul(delta,p[k].R)),p:vec(fit.tip,rotate(delta,sub(p[k].p,fin)))}}
  p[h].p=fit.tip;
  for(const [k,base,w]of [[u,leg?'pelvis':'clavicle_'+s,.52],[e,h,.71]]){
   if(!p[k+'_twist'])continue;
   const bind=leg?sub(r.tail[k],r.head[k]):k===u?ra:rb;
   const follow=blend(p[k].R,p[base].R,w);
   p[k+'_twist']={p:p[k].p.slice(),R:normalized(mul(swing(rotate(follow,bind),rotate(p[k].R,bind)),follow))}
  }
  fit.softened=dist(requested,goal);
  fit.miss=dist(goal,fit.tip);fit.desired=goal;fit.actual=fit.tip;fit.part=h;
  return fit
 }
 function handFrame(r,s,forward,inward){
  const h=compile(r).hands[s];
  return match(h.forward,forward,h.inward,inward)
 }
 function fingers(r,p,s,settings={}){
  const h='hand_'+s,hand=p[h],{forward,radial,inward}=compile(r).hands[s];
  const F=rotate(hand.R,forward),U=rotate(hand.R,inward),R=rotate(hand.R,radial);
  for(const [j,digit] of tips.entries()){
   const t=settings[digit]??settings.curl??.18;
   const v=Array.isArray(t)?t:[.83*t,1.38*t,.82*t];
   for(let i=1;i<=3;i++){
    const k=digit+'_0'+i+'_'+s;
    if(!p[k])continue;
    const parent=r.parents[k],at=point(p,parent,sub(r.head[k],r.head[parent]));
    let rot;
    if(digit==='thumb'){
     const base=unit(vec(vec(F,R,.85-1.52*v[0]),U,.16+1.08*v[0]));
     const dir=unit(vec(vec(base,U,v[1]*.36*(i-1)),R,-v[2]*.34*(i-1)));
     rot=match(sub(r.tail[k],r.head[k]),dir,inward,U)
    }else{
     const spread=(settings.spread??.034)*(1.42-j);
     const line=unit(vec(F,R,spread));
     const angle=v.slice(0,i).reduce((acc,x)=>acc+x,0);
     const dir=vec(scale(line,Math.cos(angle)),U,Math.sin(angle));
     rot=match(sub(r.tail[k],r.head[k]),dir,radial,R)
    }
    p[k]={p:at,R:rot}
   }
  }
 }
 // Analytic three-link digit with a preferred distal bend. The target may
 // belong to a moving surface. Keep the metacarpal base attached to the palm.
 function digitGoal(r,p,s,digit,target,pole,weight=1,bend=33){
  const keys=[1,2,3].map(i=>digit+'_0'+i+'_'+s);
  if(keys.some(k=>!p[k])||weight<=0)return null;
  const [a,b,c]=keys,start=p[a].p,endPoint=fingerTip(r,p,s,digit);
  const bind=[sub(r.head[b],r.head[a]),sub(r.head[c],r.head[b]),sub(r.tail[c],r.head[c])];
  const [l,m,n]=bind.map(len);
  const desired=mix(endPoint,target,weight);
  const d=dist(start,desired),k=clamp(Math.max(Math.abs(n-m)+1e-7,d-l+1e-6),0,n+m);
  const total=clamp(Math.sqrt(m*m+n*n+2*m*n*Math.cos(bend*D)),k,Math.min(n+m,d+l-.000001));
  const first=hinge(start,desired,pole,l,total,[.25,175],null,Z);
  const next=hinge(first.mid,first.tip,vec(first.mid,unit(sub(first.mid,start)),.14),m,n,[.02,122],null,first.bend);
  const pos=[start,first.mid,next.mid,next.tip];
  for(let i=0;i<3;i++){
   const q=p[keys[i]],u=sub(pos[i+1],pos[i]);
   const rot=mul(swing(rotate(q.R,bind[i]),u),q.R);
   p[keys[i]]={p:pos[i],R:normalized(rot)}
  }
  const actual=fingerTip(r,p,s,digit);
  return {part:digit+'_'+s,desired,actual,miss:dist(actual,desired)}
 }
 function fingerTip(r,p,s,digit='index'){
  const name=digit+'_03_'+s;
  if(!p[name])return end(r,p,'hand_'+s);
  return end(r,p,name)
 }
 function center(r,p){
  // The same fixed segment weights are used for visual diagnostics and export.
  let q=[0,0,0],mass=0;
  const add=(k,w,t)=>{q=vec(q,mix(p[k].p,end(r,p,k),t),w);mass+=w};
  add('pelvis',.148,.49);add('spine_01',.124,.47);add('spine_02',.112,.5);add('spine_03',.146,.613);
  add('head',.081,.47);add('neck_01',.018,.5);
  for(const s of sides)for(const [name,w,a]of [['upperarm',.028,.49],['lowerarm',.017,.43],['hand',.008,.69],['thigh',.105,.45],['calf',.048,.43],['foot',.016,.52]])add(name+'_'+s,w,a);
  return scale(q,1/mass)
 }
 function sole(r,p,s){
  const boot='foot_'+s,ball='ball_'+s;
  let cloud=r.soles?.[s]||[];
  if(!cloud.length)return [p[boot].p];
  const pivot=sub(r.head[ball],r.head[boot]),q=mul(inv(p[boot].R),p[ball].R);
  const Xp=rotate(q,X),bend=r.toe_flex?Math.atan2(-Xp[2],Xp[0]):0;
  if(Math.abs(bend)<1e-6)return cloud.map(off=>point(p,boot,off));
  const sn=Math.sin(bend*.5),cs=Math.cos(bend*.5);
  return cloud.map(off=>{
   const u=step(.581,1.273,off[0]/Math.max(.03,pivot[0]));
   const angle=2*Math.atan2(u*sn,1-u+u*cs);
   return point(p,boot,vec(pivot,rotate(axis(Y,angle),sub(off,pivot))))
  })
 }
 return {I,X,Y,Z,O,D,clamp,lerp,smooth,step,weight,vec,sub,mix,scale,dot,cross,len,dist,unit,project,perp,sign,inv,mul,rotate,normalized,axis,euler,swing,unitDot,blend,match,finite3,isVec,tips,sides,chain,compile,bindPose,clone,shift,spin,point,end,orient,fk,fractional,softGoal,hinge,swivel,limb,handFrame,fingers,digitGoal,fingerTip,center,sole,
  reachBand,reachResponse,chainPose,carryBend,alongArc,motionRequest,motionError,motionState,motionTrack,compliance}
})();
if(typeof module!=='undefined'&&module.exports)module.exports=Rig4;
