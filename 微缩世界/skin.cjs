'use strict';
const fs=require('node:fs'),path=require('node:path');
const {E,mul,keys,restPoints,sample,clip,bones,actorPose,armMask,linear,wrap,ramp,sat,TAU}=require('./motion.cjs');
const {sin,cos,abs,min,max}=Math;
const drift=(name,dist,m)=>sample(name,dist*m.length/m.stride);
const sub=(a,b)=>a.map((x,i)=>x-b[i]),plus=(a,b)=>a.map((x,i)=>x+b[i]),times=(a,k)=>a.map(x=>x*k);
const unit=x=>times(x,1/(Math.hypot(...x)||1)),dot=(a,b)=>a.reduce((s,x,i)=>s+x*b[i],0);
function joint(p,n){
 const m=p[keys.indexOf(n)],v=restPoints[n];return [0,1,2].map(i=>m[i]*v[0]+m[i+4]*v[1]+m[i+8]*v[2]+m[i+12])
}
function setAxis(p,name,tip,to,from){
 const a=unit(sub(restPoints[tip],restPoints[name])),b=unit(sub(to,from));
 let q=[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0],1+dot(a,b)];
 if(Math.hypot(...q)<.00001)q=[0,1,0,0];
 const m=require('./motion.cjs').matrix(from,unit(q),[1,1,1]);
 p[keys.indexOf(name)]=mul(m,E.transform(times(restPoints[name],-1),[0,0,0],[1,1,1]));
}
// Two-bone arm correction with an elbow pole, used for pursuit and prop grips.
function reach(p,side,target,amount=1){
 const j=side>0?'l':'r',up='upperarm_'+j,lo='lowerarm_'+j,hand='hand_'+j;
 let A=joint(p,up),C=joint(p,hand),goal=C.map((x,i)=>linear(x,target[i],amount));
 let D=sub(goal,A),dist=max(.115,min(.493,Math.hypot(...D))),u=unit(D),pole=[-.08,.51*side,-1];
 let axis=unit(sub(pole,times(u,dot(pole,u))));
 let d=(dist*dist+.2511**2-.2436**2)/(2*dist);
 let B=plus(plus(A,times(u,d)),times(axis,Math.sqrt(max(0,.2511**2-d*d))));
 C=plus(A,times(u,dist));
 setAxis(p,up,lo,B,A);setAxis(p,lo,hand,C,B);
 p[keys.indexOf(hand)]=p[keys.indexOf(lo)];
}
function evaluate(s,a,t,buffer=null){
 let set=s.animated||a.animated,idle=a.idle||'wait',walk=a.walk||'walk',run=a.sprint||'jog';
 let v=s.speed||0,phase=a.phase||0,meters=s.meters/a.scale+phase;
 function gait(n){return s.cycle==null?drift(n,meters,clip(n)):sample(n,(s.cycle+phase)*clip(n).length)}
 let U=sample(idle,t*1.19+phase*2),V=gait(walk),w=ramp(.06,1.1,v),layer=null;
 if(v>=1.17){
   U=V;V=gait(run);w=ramp(1.17,3.76,v)
 }
 if(a.infected||s.infected){
   const m=sample('lurch',t*(1.03+.085*cos(a.id))+phase*4);
   const weight=.76+.19*cos(a.id*478+t*2.7);
   layer={...m,ids:armMask,weight};
   // The two reaching arms stay in phase until contact. Snatch begins only after contact.
 }
 if(set){
  let special=sample(set.name,set.time,set.loop??false);
  U=w>.5?V:U;V=special;w=set.weight??1;layer=null;
  if(set.from&&set.blend<1){U=sample(set.from,set.fromTime||0,false);w=set.blend}
 }
 let pose=buffer?buffer.pose(U,V,w,layer):actorPose(U,V,w,layer);
 const zBlend=set&&set.name==='snatch'?1-(set.weight??1):set?0:1;
 if((a.infected||s.infected)&&zBlend>0){
  // Preserve the actual pelvis stride while controlling the inclination of the spine.
  const base=joint(pose,'spine_01'),head=joint(pose,'Head');
  const lean=Math.atan2(head[0]-base[0],head[2]-base[2])*360/TAU;
  const want=14.7+9*sin(a.id*7.316)+4.3*cos(t*4.64+phase);
  const R=mul(E.transform(base,[0,(want-lean)*.95*zBlend,0],[1,1,1]),E.transform(times(base,-1),[0,0,0],[1,1,1]));
  for(let i=0;i<keys.length;i++)if(armMask.has(keys[i]))pose[i]=mul(R,pose[i]);
  for(const side of [1,-1]){
   const arm=joint(pose,'upperarm_'+(side>0?'l':'r')),m=sin(5.7*t+side*a.id*.87+phase*12),v=sin(t*4.1+a.id*7.54+side);
   const strength=side===(a.id%2?1:-1)?.98:(a.id%3?.75+.17*m:.26);
   reach(pose,side,[arm[0]+.463+.052*m,arm[1]+side*(.063+.10*v),arm[2]+.098+.165*v+.101*m],strength*zBlend)
  }
 }
 if(a.carry&&(s.carryWeight??1)>.01){
  let ss=a.carry.side,side=ss<0?'r':'l',arm=joint(pose,'upperarm_'+side);
  reach(pose,ss,[arm[0]+.11+.068*sin(TAU*(s.cycle||0)+phase),side==='r'?-.326:.326,arm[2]-.472],s.carryWeight??1)
 }
 if(s.headYaw||s.headTilt){
  const h=joint(pose,'neck_01'),T=E.transform(h,[0,(s.headTilt||0)*360/TAU,(s.headYaw||0)*360/TAU],[1,1,1]);
  const v=mul(T,E.transform(times(h,-1),[0,0,0],[1,1,1]));
  for(const n of ['neck_01','Head'])pose[keys.indexOf(n)]=mul(v,pose[keys.indexOf(n)])
 }
 if(s.hands)for(const [k,x] of s.hands.entries())if(x)reach(pose,k?1:-1,x,s.grip??1);
 const height=a.scale||1,width=a.width||1;const size=[height*width,height*width,height];
 const matrix=E.transform([s.x,s.y,s.z||0],[s.roll||0,s.pitch||0,s.a*360/TAU],size);
 return buffer?buffer.finish(matrix,pose):pose.map(m=>mul(matrix,m));
}
function store(dir,people,frames,settings,stage=null){
 const props=people.map(()=>[]);
 // One private scratch area per store, never shared with callers of evaluate().
 const scratch=settings.buffered===false?null:require('./motion.cjs').poseBuffer();
 const {fps=30,clock=1}=settings;
 const hits=[],grounded=people.map(()=>[false,false]);
 const last=people.map(a=>({cycle:0,m:0}));
 const idx=fs.openSync(path.join(dir,'poses.f32'),'w');
 let n=0;
 try{
  const buf=new Float32Array(people.length*keys.length*12);
  for(let sampleId=0;sampleId<frames.length;sampleId++){
   let k=0;
   for(let i=0;i<people.length;i++){
    const s=frames[sampleId][i],a=people[i],state=last[i];
    let walkLength=clip(s.infected?'lurch':a.walk||'walk').stride;
    let step=linear(walkLength,clip(a.sprint||'jog').stride,ramp(1.17,3.76,s.speed||0));
    state.cycle+=Math.max(0,s.meters-state.m)/((a.scale||1)*step);state.m=s.meters;s.cycle=state.cycle;
    const pose=evaluate(s,a,sampleId*clock/fps,scratch);
    if(a.carry)props[i].push(joint(pose,a.carry.side>0?'hand_l':'hand_r'));
    if(s.speed>.86&&!s.animated)for(let u=0;u<2;u++){
      const foot=joint(pose,u?'foot_l':'foot_r'),v=foot[2]-(s.z||0);
      const active=v<(.153+(grounded[i][u]?.033:0))*a.scale;
      if(active&&!grounded[i][u]&&sampleId>1)hits.push([sampleId,i,Math.round(foot[0]*1000)/1000,Math.round(foot[1]*1000)/1000,+s.speed.toFixed(2),u]);
      grounded[i][u]=active;
    }
    for(let mat of pose){
      for(let j=0;j<3;j++){buf[k++]=mat[j];buf[k++]=mat[j+4];buf[k++]=mat[j+8];buf[k++]=mat[j+12]}
    }
   }
   for(let t=0;t<buf.length;t++)if(!Number.isFinite(buf[t]))throw Error('nonfinite pose '+sampleId);
   fs.writeSync(idx,buf);n+=buf.byteLength
  }
 }finally{fs.closeSync(idx)}
 if(stage)for(let i=0;i<people.length;i++)if(people[i].carry)require('./carry.cjs').carry(stage,people[i],frames.map(f=>f[i]),props[i]);
 fs.writeFileSync(path.join(dir,'steps.json'),JSON.stringify(hits));
 fs.writeFileSync(path.join(dir,'cast.json'),JSON.stringify({keys,restPoints,people,count:frames.length,settings}));
 console.log('Rigged',people.length,'actors',frames.length,'frames',(n/1048576).toFixed(1),'MiB')
}
module.exports={store,evaluate};
