'use strict';
// All paths are in metres, radians, seconds. E.Rig matrices remain in native WebGL2 degrees.
const fs=require('node:fs'),path=require('node:path');
const {E,wrap,sat,ramp,linear,TAU}=require('./motion.cjs');
const {abs,sin,cos,atan2,min,max,hypot,exp,PI}=Math;
const round=x=>Math.round(x*100000)/100000;
const delta=(a,b)=>atan2(sin(b-a),cos(b-a));
function random(seed){
 let x=seed|0;
 const fn=(a=0,b=1)=>{let t=x+=0x6D2B79F5;t=Math.imul(t^t>>>15,t|1);t^=t+Math.imul(t^t>>>7,t|61);return a+(b-a)*((t^t>>>14)>>>0)/4294967296};
 fn.one=a=>a[(fn()*a.length)|0];fn.bool=p=>fn()<p;return fn
}
function floorAt(x,y,lo=-6.65,hi=2.8,cross=4.6){
 // Footfall and rolling bodies use the same pavement profile as street.road.
 let d=Math.max(lo-y,y-hi);if(d<-.09)return 0;
 const h=ramp(2.17,3.07,Math.abs(x-cross));
 return ramp(-.115,.095,d)*linear(.014+.106*sat(d/1.2),.12,h);
}
const place=(p,ox=0,oy=0,oz=0)=>[p.x+cos(p.a)*ox-sin(p.a)*oy,p.y+sin(p.a)*ox+cos(p.a)*oy,(p.z||0)+oz];
// Smooth acceleration with an exact time integral. Integration is independent of fps.
class SpeedPlan{
 constructor(v,events=[]){this.v=v;this.events=events;let u=-Infinity;for(let [a,b] of events){if(!(a>=u&&b>a))throw Error('speed keys must be ordered');u=b}}
 state(t){
  let d=t*this.v,v=this.v,prior=this.v;
  for(let [a,b,next]of this.events){
   let k=next-prior,u=sat((t-a)/(b-a));v+=k*u*u*(3-2*u);
   d+=k*((b-a)*u*u*u*(1-.5*u)+max(t-b,0));prior=next
  }
  return [d,v]
 }
}
class Stage{
 constructor({fps=30,duration=10,seed=192,substeps=4}={}){
  this.fps=fps;this.count=Math.round(fps*duration);this.dt=1/(fps*substeps);this.substeps=substeps;this.rng=random(seed);
  this.tracks=[];this.events=[];this.rig=new E.Rig();this.rides=[];this.scenery=[]
 }
 event(type,t,x,y,meta={}){
  this.events.push({type,t:round(t),x:round(x),y:round(y),...meta})
 }
 add(name,kind,args={},parent=null){
  let track={name,kind,args,keys:[],parent},node=this.rig.add(name,parent);
  this.tracks.push(track);
  track.at=(frame,p,r=[0,0,0],quat=false)=>{
   const key=[frame,...p.map(round),...r.map(round)];
   if(!key.every(Number.isFinite))throw Error('Non-finite transform '+name+' '+frame);
   const keys=track.keys,b=keys.at(-1),a=keys.at(-2);
   if(a&&b&&a.slice(1).every((v,i)=>v===b[i+1]&&v===key[i+1]))keys.pop();
   if(quat)track.quat=true;track.keys.push(key);
   if(!quat){node.p=[...p];node.r=r.map(x=>x*360/TAU)}
  }
  return track
 }
 ride(name,kind,col,l,w,evaluate){
  const track=this.add(name,kind,{col});track.vehicle=true;track.spin=[];
  const obj={name,kind,col,l,w,evaluate,track};
  this.rides.push(obj);return obj
 }
 sampleTraffic(time,frame){
  const out=[];
  for(const r of this.rides){
   const p=r.evaluate(time),n=this.rig.ids.get(r.name);
   n.p=[p.x,p.y,p.z||0];n.r=[p.roll||0,p.pitch||0,p.a].map(v=>360*v/TAU);
   let speed=p.v||0;const body={...p,l:r.l,w:r.w,name:r.name,kind:r.kind,vx:speed*cos(p.a),vy:speed*sin(p.a)};
   out.push(body);
   if(frame!=null){
    r.track.at(frame,n.p,[p.roll||0,p.pitch||0,p.a]);
    r.track.spin.push([frame,round(p.d||0),round(p.steer||0)])
   }
  }
  this.rig.eval();return out
 }
 // A rider's pelvis and hand IK targets stay locked to the same parent matrix as the motor.
 seat(name,offset=[-.143,0,.178],hands=[[.396,-.251,.864],[.396,.251,.864]]){
  let n=this.rig.ids.get(name),m=n.world;
  let c=[0,1,2].map(i=>m[i]*offset[0]+m[i+4]*offset[1]+m[i+8]*offset[2]+m[i+12]);
  return {x:c[0],y:c[1],z:c[2],roll:n.r[0],pitch:n.r[1],a:n.r[2]*TAU/360,meters:0,speed:0,hands}
 }
 finish(dir){
  fs.mkdirSync(dir,{recursive:true})
  for(let t of this.tracks)if(!t.keys.length)throw Error('Empty track '+t.name);
  fs.writeFileSync(path.join(dir,'tracks.json'),JSON.stringify(this.tracks));
  fs.writeFileSync(path.join(dir,'events.json'),JSON.stringify(this.events.sort((a,b)=>a.t-b.t),null,1))
 }
}
module.exports={Stage,SpeedPlan,random,floorAt,place,delta,ramp,linear,sat,TAU};

