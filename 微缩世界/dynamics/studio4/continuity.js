'use strict';
// Fixed-clock two-link trajectory planner. Offline planning is independent of
// render cadence, camera cuts, actor order and any subsequent screen scrubbing.
// Data in and out are in the caller's coordinate frame. Only the solve uses
// the frame of the moving torso (or hip). No shot names or pose tables.
const Continuity4=(R=>{
 const {X,Y,Z,I,D,clamp,lerp,step,sub,vec,scale,mix,len,dist,dot,cross,unit,project,
  perp,axis,rotate,inv,blend,carryBend,alongArc,chainPose,hinge,motionRequest,
  reachResponse,motionError}=R;
 const signed=(a,b,n)=>Math.atan2(dot(n,cross(a,b)),clamp(dot(a,b),-1,1));
 const angle=(a,b)=>Math.acos(clamp(dot(a,b),-1,1));
 const copy=v=>Array.from(v);
 const freezeInput=q=>{
  const r=motionRequest(q);
  for(const k of ['root','goal','pole','fallback','limits','frame'])r[k]=copy(r[k]);
  return r
 };
 // Minimise data error + squared speed and curvature in seconds. The matrix
 // has only five diagonals. LDL^T costs O(N) and does not require lookback
 // when a player requests a single frame. Infinity = exact boundary value.
 function filter(x,weight,hz,speed,curve){
  const n=x.length,d=new Float64Array(n),l=new Float64Array(n),m=new Float64Array(n),b=new Float64Array(n);
  const v=(speed*hz)**2,a=(curve*hz)**4;
  for(let i=0;i<n;i++){
   const k=weight[i]===Infinity?1:Math.max(1.e-6,weight[i]);
   d[i]=k;b[i]=k*x[i];
   if(i){d[i]+=v;d[i-1]+=v;l[i]-=v}
   if(i>=2){
    d[i]+=a;d[i-1]+=4*a;d[i-2]+=a;
    l[i]-=2*a;l[i-1]-=2*a;m[i]+=a
   }
  }
  for(let i=0;i<n;i++)if(weight[i]===Infinity){
   if(i>0){b[i-1]-=l[i]*x[i];l[i]=0}
   if(i>1){b[i-2]-=m[i]*x[i];m[i]=0}
   if(i+1<n){b[i+1]-=l[i+1]*x[i];l[i+1]=0}
   if(i+2<n){b[i+2]-=m[i+2]*x[i];m[i+2]=0}
   d[i]=1;b[i]=x[i]
  }
  for(let i=1;i<n;i++){
   if(i>1){
    const z=m[i];m[i]=z/d[i-2];l[i]-=z*l[i-1];
    d[i]-=m[i]*z;b[i]-=m[i]*b[i-2]
   }
   const z=l[i];l[i]=z/d[i-1];d[i]-=l[i]*z;b[i]-=l[i]*b[i-1]
  }
  for(let i=n-1;i>=0;i--){
   b[i]/=d[i];
   if(i+1<n)b[i]-=l[i+1]*b[i+1];
   if(i+2<n)b[i]-=m[i+2]*b[i+2]
  }
  return b
 }
 // Plan before solving constraints. 'pins' hold contact samples exactly.
 // Unwrap quaternion signs first so that a turn across 180 degrees does
 // not get averaged with the antipodal representation of the same pose.
 function curve(values,{pins=[],hz=30,speed=.008,curvature=.036,rotation=false}={}){
  if(!values.length)throw Error('轨迹至少需要一个采样');
  const rows=[],weights=[];
  for(let i=0;i<values.length;i++){
   let v=values[i],last=rows[i-1];
   if(rotation&&last&&dot(v,last)+v[3]*last[3]<0)v=v.map(x=>-x);
   rows.push(v);weights.push(pins[i]?Infinity:1)
  }
  const axes=Array.from(rows[0],(_,k)=>filter(rows.map(v=>v[k]),weights,hz,speed,curvature));
  const results=rows.map((v,i)=>{
   if(pins[i])return copy(v);
   const q=axes.map(col=>col[i]);
   return rotation?R.normalized(q):q
  });
  return t=>{
   const f=clamp(t,0,results.length-1),i=Math.floor(f);
   if(f-i<1.e-8)return copy(results[i]);
   if(i+1-f<1.e-8)return copy(results[i+1]);
   return (rotation?blend:mix)(results[i],results[i+1],f-i)
  }
 }
 // Absolute upper limits from the two supporting legs. An isolated
 // low ceiling must influence its neighbours before the foot lands.
 function below(upper,hz=30){
  const w=upper.map(()=>1);
  let y;
  for(let pass=0;pass<8;pass++){
   y=filter(upper,w,hz,.012,.042);
   let changed=false;
   const extra=i=>i<0||i>=w.length?0:y[i]-upper[i];
   for(let i=0;i<w.length;i++)if(w[i]!==Infinity&&extra(i)>1e-7){
    if(extra(i)<extra(i-1)||extra(i)<=extra(i+1))continue;
    w[i]=Infinity;changed=true
   }
   if(!changed)break
  }
  return upper.map((h,i)=>Math.min(h,y[i]))
 }
 function solve(rows,hz,softTime){
  const n=rows.length,first=rows[0].q;
  let previous=null;
  for(const r of rows){
   const q=r.q,local=inv(q.frame),L=q.a+q.b;
   const state=reachResponse(q,previous),fb=rotate(local,q.fallback);
   const raw=sub(q.goal,q.root),ray=rotate(local,raw),hint=rotate(local,sub(q.pole,q.root));
   const guide=unit(fb,unit(hint,Z)),distance=len(ray);
   const dir=unit(ray,previous?.f||perp(guide));
   const goal=vec(q.root,rotate(q.frame,dir),dist(q.root,state.target));
   const fit=hinge(q.root,goal,q.pole,q.a,q.b,q.limits,null,q.fallback);
   Object.assign(r,{f:dir,guide,hint,flex:fit.angle,ratio:distance/L,
    pressure:state.pressure,tension:state.tension,pin:q.pin,dt:1/hz});
   previous=r
  }
  const clocks=rows.map(r=>r.pin?Infinity:.2+.8*step(.18,.66,r.ratio));
  const smooth=softTime*(first.leg?.8:1);
  const angles=filter(rows.map(r=>r.flex),clocks,hz,.008*smooth,.028*smooth);
  const components=[0,1,2].map(k=>filter(rows.map(r=>r.f[k]),clocks,hz,.009*smooth,.029*smooth));
  for(const [i,r]of rows.entries()){
   const ray=components.map(v=>v[i]);
   // Near a reversal the mean can vanish. The outgoing elbow is a stable
   // route around the pivot, whereas renormalising that mean can jump 180°.
   const lateral=unit(project(r.guide,r.f),perp(r.f));
   const detour=(1-step(.015,.56,len(ray)))*(1-step(.1,.45,r.ratio));
   r.dir=r.pin?r.f:unit(vec(ray,lateral,detour*.54),r.f);
   r.angle=r.pin?r.flex:clamp(angles[i],...r.q.limits)
  }
  // Parallel transport makes elbow swivel a 1-D angle orthogonal to wrist
  // motion. Unwrap before filtering: the +/-pi seam is not a change in pose.
  const choices=[],authority=[];
  let prev=null,last=0;
  for(const r of rows){
   const f=r.dir,hint=project(r.hint,f),L=r.q.a+r.q.b;
   const fallback=unit(project(r.guide,f),perp(f));
   const pref=unit(hint,fallback);
   const b=r.reference=prev?carryBend(prev.dir,f,prev.reference):pref;
   const weight=step(.005,.275,len(hint)/L)*step(.006,.184,len(hint)/Math.max(1.e-9,len(r.hint)));
   let phase=signed(b,pref,f);
   if(prev){
    const diff=phase-last;phase=last+Math.atan2(Math.sin(diff),Math.cos(diff));
    if(weight<1e-6)phase=last
   }
   choices.push(phase);last=phase;
   authority.push(.002+weight*(.074+.926*step(4,43,r.angle))*(.26+.74*step(.14,.62,r.ratio)));
   prev=r
  }
  const twist=filter(choices,authority,hz,.024*smooth,.046*smooth);
  for(let i=0;i<n;i++){
   const r=rows[i];
   r.bend=rotate(axis(r.dir,twist[i]),r.reference);
   delete r.reference;delete r.hint;delete r.guide;delete r.f;
  }
 }
 function interpolate(a,b,u){
  if(u<=0)return a;
  if(u>=1)return b;
  const q={...a,frame:blend(a.frame,b.frame,u),pin:a.pin&&b.pin};
  for(let name of ['root','goal','pole','fallback','limits']){
   q[name]=a[name].map((x,i)=>lerp(x,b[name][i],u))
  }
  return q
 }
 function evaluate(a,b,t,query){
  const q=query?motionRequest(query):interpolate(a.q,b.q,t);
  if(q.key!==a.q.key||q.a!==a.q.a||q.b!==a.q.b)throw Error('轨迹骨架不匹配 '+q.key);
  let dir=alongArc(a.dir,b.dir,t,a.bend),flex=clamp(lerp(a.angle,b.angle,t),...q.limits);
  if(q.pin){
   const actual=hinge(q.root,q.goal,q.pole,q.a,q.b,q.limits,null,q.fallback);
   dir=unit(rotate(inv(q.frame),sub(q.goal,q.root)),dir);flex=actual.angle
  }
  const src=carryBend(a.dir,dir,a.bend),dst=carryBend(b.dir,dir,b.bend);
  const bend=rotate(axis(dir,t*signed(src,dst,dir)),src);
  const fit=chainPose(q.root,q.goal,q.a,q.b,rotate(q.frame,dir),rotate(q.frame,bend),flex);
  fit.tension=lerp(a.tension,b.tension,t);fit.pressure=lerp(a.pressure,b.pressure,t);
  fit.drive=q.pin?q.goal.slice():fit.tip.slice();
  return motionError(q,fit)
 }
 function track(source,{duration,start=0,hz=120,softTime=1}={}){
  if(typeof source!=='function'||!Number.isFinite(duration)||duration<0||!Number.isFinite(start)||
    !Number.isFinite(hz)||hz<=0||!Number.isFinite(softTime)||softTime<0)throw Error('无效的动作轨迹时间');
  const n=Math.ceil(duration*hz-1e-10),rate=n?n/duration:hz;
  const tracks=new Map();
  for(let i=0;i<=n;i++){
   const t=i===n?start+duration:start+i/rate;
   const requests=source(t,i);
   for(const entry of requests){
    const q=freezeInput(entry),key=q.key;
    if(!tracks.has(key))tracks.set(key,[]);
    const rows=tracks.get(key);
    if(rows[i])throw Error('同一时间的肢体标识重复 '+key);
    rows[i]={q}
   }
  }
  for(const rows of tracks.values()){
   for(let i=0;i<rows.length;){
    if(!rows[i]){i++;continue}
    let j=i+1;
    const stop=rows[i].q;
    while(j<rows.length&&rows[j]&&!rows[j].q.cut&&rows[j].q.a===stop.a&&rows[j].q.b===stop.b)j++;
    rows[i].first=true;
    solve(rows.slice(i,j),rate,softTime);
    i=j
   }
  }
  function sample(key,t,query=null){
   if(!Number.isFinite(t))throw Error('无效的采样时间');
   const rows=tracks.get(key);
   if(!rows)return null;
   const x=clamp((t-start)*rate,0,n),i=Math.min(n,Math.floor(x+1e-9)),a=rows[i],b=rows[i+1];
   if(!a)return null;
   return !b||b.first?evaluate(a,a,0,query):evaluate(a,b,clamp(x-i),query)
  }
  return Object.freeze({sample,keys:Object.freeze(Array.from(tracks.keys())),start,duration,hz:rate,count:n+1})
 }
 return {track,curve,below}
})(typeof Rig4!=='undefined'?Rig4:require('./rig.js'));
if(typeof module!=='undefined'&&module.exports)module.exports=Continuity4;
