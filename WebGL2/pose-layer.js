'use strict';
// Shared non-destructive arm adjustment for the authoring viewport and Python export.
// Right-handed, Z up, metres, seconds. Quaternions here are wxyz.
const ArmLayer=(()=>{
 const vec=(a,b,d=1)=>[a[0]+d*b[0],a[1]+d*b[1],a[2]+d*b[2]];
 const sub=(a,b)=>vec(a,b,-1),scale=(a,d)=>[a[0]*d,a[1]*d,a[2]*d];
 const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2],length=v=>Math.hypot(...v);
 const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
 const unit=(v,fallback=[1,0,0])=>length(v)>1.e-10?scale(v,1/length(v)):fallback;
 const norm=q=>{let n=length(q);return n>1.e-10?q.map(x=>x/n):[1,0,0,0]};
 const real=(a,b)=>a.reduce((v,x,i)=>v+x*b[i],0);
 const clamp=(x,a,b)=>Math.max(a,Math.min(x,b));
 const smooth=u=>u*u*(3.-2.*u);
 const ease=(a,b,x)=>smooth(clamp((x-a)/(b-a),0,1));
 const pi=Math.PI,deg=pi/180;
 function mul([w,x,y,z],[a,b,c,d]){
  return [w*a-x*b-y*c-z*d,w*b+x*a+y*d-z*c,w*c+y*a+z*b-x*d,w*d+z*a+x*c-y*b]
 }
 function rotate(q,v){
  const d=q.slice(1),p=cross(d,v);
  return vec(vec(v,p,2*q[0]),cross(d,p),2)
 }
 const axis=(d,a)=>[Math.cos(a*.5),...scale(d,Math.sin(a*.5))];
 const ortho=d=>unit(cross(d,Math.abs(d[2])<.8?[0,0,1]:[0,1,0]));
 function swing(u,v){
  const a=unit(u),b=unit(v),n=cross(a,b);
  return axis(unit(n,ortho(a)),Math.atan2(length(n),dot(a,b)))
 }
 function blend(a,b,t){
  const k=real(a,b)<0?-t:t;
  return norm(a.map((x,i)=>x*(1-t)+k*b[i]))
 }
 function validate(items,n,fps){
  if(!Array.isArray(items)||items.length>512)throw Error('一段动作最多支持 512 个手部修正点');
  const found=new Set();
  const keys=items.map(k=>{
   const {side,second,offset=[0,0,0],elbow=0,roll=0,radius=.28}=k||{};
   if(!['l','r'].includes(side)||!Array.isArray(offset)||offset.length!==3||
      ![second,...offset,elbow,roll,radius].every(Number.isFinite)||second<0||second>(n-1)/fps+1.e-6||
      offset.some(x=>Math.abs(x)>.65)||Math.abs(elbow)>110||Math.abs(roll)>100||radius<.06||radius>3.)
     throw Error('手部修正点的时间、坐标或角度超出范围');
   const id=side+Math.round(second*fps);
   if(found.has(id))throw Error('同一只手在一帧只能有一个修正点');
   found.add(id);
   return {side,second,offset:offset.slice(),elbow,roll,radius}
  });
  return keys.sort((a,b)=>a.second-b.second)
 }
 function value(keys,side,t){
  // Compact support with an exact interpolating value at every control point.
  let sum=1,v=[0,0,0],elbow=0,roll=0;
  for(let k of keys){
   if(k.side!==side)continue;
   let d=Math.abs(k.second-t)/k.radius;
   if(d<.000001)return k;
   if(d>=1)continue;
   let f=smooth(1-d),weight=f/(1-f);
   sum+=weight;v=vec(v,k.offset,weight);elbow+=k.elbow*weight;roll+=k.roll*weight
  }
  if(sum<=1.000000001)return null;
  return {offset:scale(v,1/sum),elbow:elbow/sum,roll:roll/sum}
 }
 function solve([C,U,E,H,up],settings){
  const {offset,elbow,roll}=settings;
  const arm=sub(E,U),fore=sub(H,E),girdle=sub(U,C),across=sub(H,U);
  const L=length(girdle),a=length(arm),b=length(fore),d0=length(across);
  if(Math.min(a,b,d0)<.00001)throw Error('手臂长度异常');
  const aim=unit(across),wanted=vec(H,offset);
  const travel=scale(offset,Math.min(1,.76*d0/Math.max(.000001,length(offset))));
  const raw=vec(H,travel),demand=sub(raw,U);
  // Recruit the clavicle on long reaches. Keep its length and limit elevation.
  const reach=Math.max(0,length(demand)-Math.max(d0,a+b-.001));
  let shift=vec(scale(travel,.155),unit(demand,aim),reach*.841);
  shift=scale(shift,Math.min(1,.379*L/Math.max(length(shift),1.e-10)));
  const U1=vec(C,unit(vec(girdle,shift),unit(girdle)),L);
  const qc=swing(girdle,sub(U1,C)),forward=unit(sub(raw,U1),aim);
  const range=angle=>Math.sqrt(a*a+b*b+2*a*b*Math.cos(angle*deg));
  const lo=Math.min(d0,range(147.)),hi=Math.max(d0,range(9.));
  const d=clamp(length(sub(raw,U1)),lo,hi);
  const H1=vec(U1,forward,d),base=mul(axis(forward,elbow*deg),swing(across,forward));
  // Transport the original elbow plane through the swing. No world-space pole flip.
  let pole=rotate(base,unit(vec(arm,aim,-dot(arm,aim)),ortho(aim)));
  const along=(a*a+d*d-b*b)/(2*d),height=Math.sqrt(Math.max(0,a*a-along*along));
  const E1=vec(vec(U1,forward,along),pole,height);
  const hum=sub(E1,U1),radius=sub(H1,E1);
  const qu=mul(swing(rotate(base,arm),hum),base);
  const qe=mul(swing(rotate(base,fore),radius),base);
  const qw=mul(axis(unit(radius),roll*deg),qe);
  const near=mul(swing(rotate(qc,arm),hum),qc);
  const qtu=blend(qu,near,.615),qte=mul(axis(unit(radius),roll*deg*.85),qe);
  return {p:[U1,E1,H1],q:[qc,qu,qe,qw,qtu,qte],wanted,miss:length(sub(wanted,H1)),
          flex:ease(.21,2.39,Math.acos(clamp(dot(unit(hum),unit(radius)),-1,1))),
          lift:ease(-.87,.682,dot(unit(hum),up))}
 }
 function names(rig,side){
  const n=part=>part+'_'+side,hand=n('hand');
  const family=rig.names.filter(key=>{
   for(let k=key,i=0;k&&i<rig.names.length;i++,k=rig.parents[k])if(k===hand)return true;
   return false
  });
  const twist=[n('upperarm')+'_twist',n('lowerarm')+'_twist'];
  return {C:n('clavicle'),U:n('upperarm'),E:n('lowerarm'),H:hand,family,twist}
 }
 function context(rig,get,side){
  const bone=k=>get(k).p;
  const h=rig.height/1.812;
  const {C,U,E,H}=names(rig,side);
  const input=[bone(C),bone(U),bone(E),bone(H),rotate(get('spine_03').R,[0,0,1])];
  const at=(key,loc)=>vec(bone(key),rotate(get(key).R,scale(loc,h)));
  const width=(a,b)=>length(sub(rig.head[a],rig.head[b]));
  const hips=clamp(width('thigh_l','thigh_r')/.226,.82*h,1.24*h);
  const shoulders=clamp(width('upperarm_l','upperarm_r')/.404,.82*h,1.24*h);
  const solids=[];
  for(let [key,local,rx,ry,rz] of [
    ['pelvis',[.013,0,-.009],.148*h,.193*hips,.169*h],
    ['spine_01',[.044,0,.051],.139*h,.17*hips,.166*h],
    ['spine_03',[.051,0,.106],.153*h,.193*shoulders,.197*h],
    ['head',[.021,0,.043],.116*h,.106*h,.145*h]
  ]){
   const p=at(key,local),q=get(key).R;
   const inv=[q[0],-q[1],-q[2],-q[3]];
   solids.push((v,rad)=>{
    const d=sub(v,p);
    if(dot(d,d)>.20*h*h)return .21;
    const [x,y,z]=rotate(inv,d);
    return (Math.sqrt((x/(rx+rad))**2+(y/(ry+rad))**2+(z/(rz+rad))**2)-1)*Math.min(rx,ry,rz)
   })
  }
  function thickness(part,u,backup){
   const ring=rig.envelope?.[part];
   if(!ring)return backup*h;
   const [a,b,x,y]=ring;
   return x+(y-x)*clamp((u-a)/(b-a),0,1)
  }
  for(let s of ['l','r']){
   for(let [k,end,lo,hi,fallback]of [['thigh','calf',.146,.957,.102],['calf','foot',.047,.873,.072]]){
    const a=bone(k+'_'+s),d=sub(bone(end+'_'+s),a);
    const inv=1/Math.max(1.e-9,dot(d,d));
    solids.push((v,r)=>{
     const p=sub(v,a),u=clamp(dot(p,d)*inv,lo,hi);
     return length(vec(p,d,-u))-thickness(k,u,fallback)-r
    })
   }
  }
  const other=bone(side==='l'?'hand_r':'hand_l');
  solids.push((v,r)=>length(sub(v,other))-.049*h-r);
  const fingers=[];
  for(let name of ['middle','pinky','index','thumb','ring'])for(let joint of ['01','02','03']){
   const k=name+'_'+joint+'_'+side;
   if(!rig.head[k])continue;
   const p=sub(bone(k),input[3]);
   if(joint==='01')fingers.push([scale(p,.598),.032*h]);
   fingers.push([p,(joint==='01'?.024:.019)*h]);
   if(joint==='03')fingers.push([vec(p,rotate(get(k).R,sub(rig.tail[k],rig.head[k])),.8),.014*h])
  }
  function score(sol){
   const [a,e,w]=sol.p,arm=sub(e,a),fore=sub(w,e);
   let limits=[1,1,1];
   const test=(x,r,group)=>{
    for(let hit of solids)limits[group]=Math.min(limits[group],hit(x,r))
   };
   test(vec(a,arm,.819),thickness('upperarm',.819,.057),0);
   test(e,thickness('upperarm',.967,.05),0);
   for(let k of [.19,.39,.59,.78])test(vec(e,fore,k),thickness('lowerarm',k,.043),1);
   test(w,.046*h,2);
   for(let [p,r]of fingers)test(vec(w,rotate(sol.q[3],p)),r,2);
   return limits
  }
  const lateral=rotate(get('pelvis').R,[0,side==='l'?1:-1,0]);
  return {input,score,h,lateral}
 }
 function attenuate(key,t){return {...key,offset:scale(key.offset,t),elbow:key.elbow*t,roll:key.roll*t}}
 function protect(frame,setting){
  const wanted=vec(frame.input[3],setting.offset);
  const baseline=frame.score({p:frame.input.slice(1,4),q:[null,null,null,[1,0,0,0]]});
  const margin=[.004,.008,.014];
  const threshold=baseline.map((g,i)=>Math.min(g-.00084*frame.h,margin[i]*frame.h));
  const check=val=>frame.score(solve(frame.input,val)).every((g,k)=>g>=threshold[k]);
  const feasible=w=>check(attenuate(setting,w));
  const slide=amount=>({...setting,offset:vec(setting.offset,frame.lateral,amount)});
  const amount=length(setting.offset)+.0021*Math.abs(setting.elbow)+.0011*Math.abs(setting.roll);
  let travel=0;
  if(!feasible(1)){
   // Prefer moving tangentially past the hip instead of suppressing a vertical gesture.
   const max=Math.min(.204*frame.h,amount*.981);
   for(let i=1;i<=8;i++){
    if(!check(slide(max*i/8)))continue;
    let lo=max*(i-1)/8,hi=max*i/8;
    for(let j=0;j<9;j++){
     const mid=(lo+hi)/2;
     if(check(slide(mid)))hi=mid;else lo=mid
    }
    travel=Math.min(max,hi+.0032*frame.h);break
   }
  }
  // Stop on the near side even if the far side of the body is a free target.
  const n=length(setting.offset)<.279*frame.h?1:Math.min(7,1+Math.floor(length(setting.offset)/(.113*frame.h)+Math.abs(setting.elbow)/48));
  let safe=1;
  for(let i=1;i<=n;i++){
   if(feasible(i/n))continue;
   let lo=(i-1)/n,hi=i/n;
   for(let k=0;k<10;k++){
    let m=(lo+hi)*.5;if(feasible(m))lo=m;else hi=m
   }
   safe=lo;break
  }
  return {safe,wanted,input:frame.input,setting,travel,slide,check,amount}
 }
 function fit(keys,side,n,fps,source){
  const states=new Array(n),gain=new Float64Array(n),push=new Float64Array(n);gain.fill(1);
  for(let i=0;i<n;i++){
   const setting=value(keys,side,i/fps);if(!setting)continue;
   states[i]=protect(source(i),setting);
   gain[i]=states[i].travel?1:states[i].safe;push[i]=states[i].travel
  }
  // Spread the minimum correction over neighbouring samples. Never relax a hard contact.
  const span=Math.max(2,Math.round(fps*.13)),limit=new Float64Array(gain);
  for(let i=0;i<n;i++)if(gain[i]<1){
   for(let d=1;d<span;d++){
    let w=gain[i]+(1-gain[i])*smooth(d/span);
    if(i>=d)limit[i-d]=Math.min(limit[i-d],w);
    if(i+d<n)limit[i+d]=Math.min(limit[i+d],w)
   }
  }
  const outward=new Float64Array(push);
  for(let i=0;i<n;i++)if(push[i]>0)for(let d=1;d<span;d++){
   let w=push[i]*(1-smooth(d/span));
   if(i>=d)outward[i-d]=Math.max(outward[i-d],w);
   if(i+d<n)outward[i+d]=Math.max(outward[i+d],w)
  }
  return Array.from(states,(x,i)=>{
   if(!x)return null;
   let accepted=Math.min(limit[i],.5*limit[i]+.25*(limit[i-1]??1)+.25*(limit[i+1]??1));
   let pos=Math.max(push[i],.5*outward[i]+.25*(outward[i-1]??0)+.25*(outward[i+1]??0));
   pos=Math.min(pos,x.amount*.981);
   let value=attenuate(x.slide(pos),accepted);
   if(!x.check(value)){
    if(x.travel&&x.check(x.slide(x.travel)))value=x.slide(x.travel);
    else{accepted=Math.min(x.safe,accepted);value=attenuate(x.setting,accepted)}
   }
   const sol=solve(x.input,value);
   sol.wanted=x.wanted;sol.miss=length(sub(sol.p[2],x.wanted));sol.clearance=accepted<.999||pos>.0001;
   return sol
  })
 }
 function evaluate({frames,fps,keys,rig,poses}){
  keys=validate(keys,frames,fps);
  const idx=Object.fromEntries(rig.names.map((k,i)=>[k,i]));
  const out={};
  for(let side of ['l','r'])if(keys.some(k=>k.side===side)){
    out[side]=fit(keys,side,frames,fps,i=>context(rig,k=>{
     const raw=poses[i][idx[k]];return {p:raw.slice(0,3),R:raw.slice(3)}
    },side))
  }
  return out
 }
 return {vec,sub,unit,scale,cross,dot,rotate,real,swing,solve,value,validate,evaluate,names,mul,norm,context,fit}
})();
if(typeof module!=='undefined'&&module.exports){
 module.exports=ArmLayer;
 if(require.main===module)process.stdout.write(JSON.stringify(ArmLayer.evaluate(JSON.parse(require('node:fs').readFileSync(0,'utf8')))))
}
