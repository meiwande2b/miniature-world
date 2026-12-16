'use strict';
// Offline skeletal evaluator for the local E graph. Motion at a given timestamp
// is independent of previously rendered frames. Units: metres / seconds.
const fs=require('node:fs'),path=require('node:path'),E=require('../WebGL2/engine.js');
const clips=path.join(__dirname,'assets','clips'),I=E.I, mul=E.mul, TAU=2*Math.PI;
const sat=v=>Math.min(1,Math.max(0,v)),ramp=(a,b,x)=>{let v=sat((x-a)/(b-a));return v*v*(3-2*v)};
const linear=(a,b,u)=>a+(b-a)*u,wrap=a=>a-TAU*Math.floor((a+Math.PI)/TAU);
const alias={
  rest:'KinemIQ_Mannequin',walk:'Walk_forwards',shop:'Walk_carrying',amble:'Walk_formal',
  wait:'Idle_relaxed',chat:'Idle_talking',fold:'Idle_arms_folded_waiting',sit:'Idle_sitting',
  jog:'Run_jog_forwards',run:'Run_sprint',lean:'Action_pick_up_from_a_table',
  rise:'Move_get_up_from_the_ground',down:'Death_fall_backwards',trip:'Hit_knockback',
  duck:'Idle_crouching',jolt:'Hit_to_the_head',lurch:'Walk_zombie_forwards',snatch:'Strike_zombie_scratch',sick:'Idle_zombie'
};
function readGLB(file){
 const b=fs.readFileSync(file);if(b.toString('ascii',0,4)!=='glTF'||b.readUInt32LE(4)!==2)throw Error(file);
 const n=b.readUInt32LE(12),j=JSON.parse(b.toString('utf8',20,20+n)),ptr=28+n;
 function array(i){
   let a=j.accessors[i],v=j.bufferViews[a.bufferView],step={SCALAR:1,VEC2:2,VEC3:3,VEC4:4,MAT4:16}[a.type],out=[];
   if(a.componentType!==5126||!step||a.sparse)throw Error('Expected dense floating point animation data');
   let p=ptr+(v.byteOffset||0)+(a.byteOffset||0);
   for(let l=0;l<a.count;l++){
    const row=[];for(let k=0;k<step;k++)row.push(b.readFloatLE(p+k*4));
    out.push(step===1?row[0]:row);p+=v.byteStride||step*4;
   }
   return out;
 }
 return {j,array};
}
function matrix(p,q,s){
 const [x,y,z,w]=q,xx=x*x*2,yy=y*y*2,zz=z*z*2,xy=x*y*2,xz=x*z*2,yz=y*z*2,wx=w*x*2,wy=w*y*2,wz=w*z*2;
 return [(1-yy-zz)*s[0],(xy+wz)*s[0],(xz-wy)*s[0],0,(xy-wz)*s[1],(1-xx-zz)*s[1],(yz+wx)*s[1],0,(xz+wy)*s[2],(yz-wx)*s[2],(1-xx-yy)*s[2],0,...p,1];
}
function inverseRigid(a){
 return [a[0],a[4],a[8],0,a[1],a[5],a[9],0,a[2],a[6],a[10],0,
  -a[0]*a[12]-a[1]*a[13]-a[2]*a[14],-a[4]*a[12]-a[5]*a[13]-a[6]*a[14],-a[8]*a[12]-a[9]*a[13]-a[10]*a[14],1];
}
function mixQuat(a,b,u){
 const f=(a[0]*b[0]+a[1]*b[1]+a[2]*b[2]+a[3]*b[3])<0?-u:u;
 const q=[a[0]*(1-u)+b[0]*f,a[1]*(1-u)+b[1]*f,a[2]*(1-u)+b[2]*f,a[3]*(1-u)+b[3]*f];
 const r=1/(Math.hypot(...q)||1);return q.map(x=>x*r)
}
const mixVec=(a,b,u)=>[linear(a[0],b[0],u),linear(a[1],b[1],u),linear(a[2],b[2],u)];
class Track{
 constructor(time,values,rot){this.time=time;this.values=values;this.mix=rot?mixQuat:mixVec}
 get(t){
  const a=this.time,x=this.values;let lo=0,hi=a.length-1;
  if(t<=a[0])return x[0];if(t>=a[hi])return x[hi];
  while(hi-lo>1){const mid=lo+hi>>1;if(a[mid]>t)hi=mid;else lo=mid}
  return this.mix(x[lo],x[hi],(t-a[lo])/(a[hi]-a[lo]));
 }
}
const keyBones=new Set('root pelvis spine_01 spine_02 spine_03 neck_01 Head head_leaf'.split(' '));
for(const s of ['l','r'])for(const k of ['thigh','calf','foot','ball','ball_leaf','clavicle','upperarm','lowerarm','hand'])keyBones.add(k+'_'+s);
const axis=[0,1,0,0,0,0,1,0,1,0,0,0,0,0,0,1];
class Clip{
 constructor(name){
  const {j,array}=readGLB(path.join(clips,(alias[name]||name)+'.glb'));
  this.name=name;this.nodes=[];this.length=0;
  const parent=[];for(const [i,n] of j.nodes.entries())for(let c of n.children||[])parent[c]=i;
  const idByName={};j.nodes.forEach((n,i)=>idByName[n.name]=i);
  let up=parent[idByName.root],top=axis;
  while(up!=null){let n=j.nodes[up];top=mul(top,n.matrix||matrix(n.translation||[0,0,0],n.rotation||[0,0,0,1],n.scale||[1,1,1]));up=parent[up]}
  this.axis=top;
  for(const id of keyBones){
   const i=idByName[id],n=j.nodes[i];if(!n)throw Error(name+': missing '+id);
   const par=this.nodes.findIndex(x=>x.index===parent[i]);
   this.nodes.push({index:i,id,par,p:n.translation||[0,0,0],q:n.rotation||[0,0,0,1],s:n.scale||[1,1,1]});
  }
  if(name!=='rest'){
   const a=j.animations[0];
   for(const ch of a.channels){
    const n=this.nodes.find(n=>n.index===ch.target.node);if(!n)continue;
    const s=a.samplers[ch.sampler],time=array(s.input),v=array(s.output),prop=ch.target.path;
    const k={rotation:'rot',translation:'pos',scale:'scale'}[prop];
    if(s.interpolation&&s.interpolation!=='LINEAR')throw Error('Linear clips only');
    if(prop==='translation'&&n.id==='pelvis'&&['walk','shop','amble','jog','run','lurch'].includes(name)){
      const disp=v[0].map((q,i)=>v.at(-1)[i]-q);
      this.stride=Math.hypot(...disp);
      for(let i=0;i<time.length;i++)for(let j=0;j<3;j++)v[i][j]-=disp[j]*time[i]/time.at(-1);
    }
    n[k]=new Track(time,v,prop==='rotation');this.length=Math.max(this.length,time.at(-1));
   }
  }
 }
 time(t,loop=true){return !loop||this.length<=0?Math.max(0,Math.min(t,this.length)):((t%this.length)+this.length)%this.length}
}
const bank=new Map();
function clip(name){if(!bank.has(name))bank.set(name,new Clip(name));return bank.get(name)}
function sample(name,t,loop=true){let c=clip(name);return {c,t:c.time(t,loop)}}
function bones(a,b=null,blend=0,layer=null){
 const out=[];
 for(let i=0;i<a.c.nodes.length;i++){
  const n=a.c.nodes[i],id=n.id;
  let q=n.rot?n.rot.get(a.t):n.q,p=n.pos?n.pos.get(a.t):n.p;
  if(b&&blend>0){
    let m=b.c.nodes[i];q=mixQuat(q,m.rot?m.rot.get(b.t):m.q,blend);
    if(n.pos||m.pos)p=mixVec(p,m.pos?m.pos.get(b.t):m.p,blend);
  }
  if(layer&&layer.ids.has(id)){
   const m=layer.c.nodes[i];q=mixQuat(q,m.rot?m.rot.get(layer.t):m.q,layer.weight);
  }
  const local=matrix(p,q,n.s);
  out.push(mul(n.par<0?a.c.axis:out[n.par],local));
 }
 return out
}
const rest=bones(sample('rest',0)),inverse=rest.map(inverseRigid);
const keys=Array.from(keyBones),restPoints=Object.fromEntries(keys.map((b,i)=>[b,rest[i].slice(12,15)]));
const armMask=new Set(keys.filter(k=>k.startsWith('spine_0')||k==='Head'||k.startsWith('neck')||k.match(/arm|clavicle|hand/)));
function actorPose(a,b,w,upper){
 const pose=bones(a,b,w,upper);
 for(let i=0;i<pose.length;i++)pose[i]=mul(pose[i],inverse[i]);
 return pose
}
function poseBuffer(){return new (require('./dynamics/pose-buffer.cjs').PoseBuffer)(inverse,actorPose)}
module.exports={poseBuffer,E,matrix,mul,keys,restPoints,sample,clip,bones,actorPose,armMask,linear,wrap,ramp,sat,TAU};
if(require.main===module){
 console.log('T-pose',keys.map(k=>k+' '+restPoints[k].map(x=>x.toFixed(3)).join(',')).join('\n'));
 for(let id of Object.keys(alias)){
   let c=clip(id), stats=[];
   for(let t of [0,.25,.5,.75,1]){
    let b=bones(sample(id,t*c.length,false));
    stats.push(['pelvis','Head','foot_l','foot_r'].map(k=>b[keys.indexOf(k)].slice(12,15).map(x=>x.toFixed(2)).join(',')).join(' | '))
   }
   console.log(id,c.length.toFixed(2),stats[0],stats[2],stats[4]);
 }
}
