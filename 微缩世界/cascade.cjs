'use strict';
const {ramp,random}=require('./stage.cjs');
const {abs,sin,cos,min,max,PI,hypot}=Math;
// A parked row has a pin joint at each two-wheel contact axis. The nearest passing
// shoulder supplies the impulse. Moving bars transfer it only when the clearance closes.
function chain(stage,crowd,{origin,dx=.72,count=6,colors=[0xeaa126,0x16bacc],armed=0,until=10,seed=126,kind='bike',mass=1}){
 const [x,y,z]=origin,g=random(seed);
 let closest=Infinity,frame=null,actor=null;
 for(let j=Math.floor(max(0,armed)*stage.fps);j<min(until*stage.fps,crowd.frames.length);j++){
  const f=crowd.frames[j];
  for(let k=0;k<f.length;k++){
   const p=f[k];if(p.speed<1.51||p.animated||cos(p.a)<.18)continue;
   let d=hypot(p.x+.314*cos(p.a)-.159*sin(p.a)-x,p.y+.314*sin(p.a)+.159*cos(p.a)-y+.404);
   if(d<closest&&d<.538){closest=d;frame=j;actor=k}
  }
 }
 const row=Array.from({length:count},(_,j)=>{
  const h=g(.94,1.026),q=g(.048,.09),a=PI/2+g(-.111,.119);
  return {key:stage.add('倾倒 · '+x+' · '+j,kind,{col:colors[j%colors.length]}),p:[x+j*dx,y+g(-.073,.069),z],q,stand:q,a,m:mass*g(.86,1.098),
    w:0,h,on:false,land:false,stop:j===count-1?1.283:g(1.053,1.181)}
 })
 if(frame!=null){
  stage.event('碰到车架',frame/stage.fps,x,y,{actor:crowd.people[actor].name,distance:+closest.toFixed(3)});
  for(let j=-4;j<=5;j++){
   let i=j+frame;if(i<0||i>=crowd.frames.length)continue;
   const p=crowd.frames[i][actor],sc=crowd.people[actor].scale;
   const dx=x-p.x+.027*j,dy=y-.433-p.y;
   p.hands=[null,[(dx*cos(p.a)+dy*sin(p.a))/sc,(-dx*sin(p.a)+dy*cos(p.a))/sc,(z+.804-p.z)/sc]];
   p.grip=ramp(-4,.0,j)*(1-ramp(.7,5,j));
  }
 }
 let sub=8,dt=1/(stage.fps*sub);
 for(let f=0;f<stage.count;f++){
  if(f===frame){row[0].on=true;row[0].w=3.58}
  for(let a of row)a.key.at(f+1,a.p,[a.q,0,a.a]);
  for(let s=0;s<sub;s++){
   for(let j=0;j<count;j++){
    const a=row[j],b=row[j+1];if(!a.on)continue;
    a.w+=(19.68*sin(a.q)-1.29*a.w)*dt;a.q+=a.w*dt;
    if(b&&!b.on&&a.h*sin(a.q)+.222*cos(a.q)+.176>=dx+.04){
     b.on=true;b.w=max(1.61,1.38*a.m*a.w/(a.m+b.m));a.w*=.631;
     stage.event('车把相碰',(f+s/sub)/stage.fps,a.p[0],a.p[1],{energy:b.w});
    }
    if(a.q>a.stop){
     a.q=a.stop;
     if(!a.land)stage.event('车架着地',(f+s/sub)/stage.fps,a.p[0],a.p[1],{energy:a.w});
     a.land=true;a.w=abs(a.w)>.37?-a.w*.225:0
    }
   }
  }
 }
 return frame
}
module.exports={chain}

