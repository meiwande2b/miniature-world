'use strict';
// Smooth orbital camera keys. Unwrapped azimuth, bounded cubic easing and a logarithmic dolly.
// Distances are relative to the shot's follow anchor, so the path also works on a moving subject.
const CameraTrack=(()=>{
 const tau=Math.PI*2;
 const short=(a,b)=>a+Math.atan2(Math.sin(b-a),Math.cos(b-a));
 const limit=(v,a,b)=>Math.min(b,Math.max(a,v));
 function pack(view){
  return [view.yaw,view.pitch,Math.log(view.dist),...view.pan]
 }
 function unpack(v){return {yaw:v[0],pitch:v[1],dist:Math.exp(v[2]),pan:v.slice(3)}}
 function rate(a,b,c,lo,hi){
  let left=(b-a)/lo,right=(c-b)/hi;
  if(left*right<=0)return 0;
  return 3*(lo+hi)/((2*hi+lo)/left+(2*lo+hi)/right)
 }
 class Track{
  constructor(){this.points=[];this.preview=false;this.history=[]}
  compile(){
   const a=this.points;
   for(let i=1;i<a.length;i++)a[i].v[0]=short(a[i-1].v[0],a[i].v[0]);
   for(let i=0;i<a.length;i++){
    const q=a[i],p=a[i-1],r=a[i+1];
    q.tangent=q.v.map((v,k)=>p&&r?rate(p.v[k],v,r.v[k],q.frame-p.frame,r.frame-q.frame):0)
   }
  }
  backup(){
   this.history.push(this.points.map(p=>({frame:p.frame,v:p.v.slice()})));
   if(this.history.length>48)this.history.shift()
  }
  undo(){if(!this.history.length)return;this.points=this.history.pop();this.compile();this.preview=!!this.points.length}
  set(frame,view){
   const v=pack(view);
   if(!Number.isInteger(frame)||frame<0||v.length!==6||!v.every(Number.isFinite))throw Error('请检查镜头参数');
   this.backup();
   const found=this.points.find(p=>p.frame===frame);
   if(found)found.v=v;
   else{this.points.push({frame,v});this.points.sort((a,b)=>a.frame-b.frame)}
   this.compile()
  }
  remove(frame){
   const i=this.points.findIndex(p=>p.frame===frame);
   if(i<0)return;
   this.backup();this.points.splice(i,1);this.compile();
   if(this.points.length===0)this.preview=false
  }
  get(frame){
   const a=this.points;
   if(!a.length)return null;
   if(frame<=a[0].frame)return unpack(a[0].v);
   if(frame>=a.at(-1).frame)return unpack(a.at(-1).v);
   let lo=0,hi=a.length-1;
   while(hi-lo>1){const i=(hi+lo)>>1;if(a[i].frame<frame)lo=i;else hi=i}
   const p=a[lo],q=a[hi],h=q.frame-p.frame,x=limit((frame-p.frame)/h,0,1);
   return unpack(p.v.map((v,k)=>v+(q.v[k]-v)*x*x*(3-2*x)+h*(x*(1-x)**2*p.tangent[k]-x*x*(1-x)*q.tangent[k])))
  }
  peak(fps,clock=null){
   if(this.points.length<2)return 0;
   let last=null,best=0;
   for(let frame=this.points[0].frame;frame<=this.points.at(-1).frame;frame+=.5){
    const a=this.get(frame),h=Math.cos(a.pitch);
    let dir=[h*Math.cos(a.yaw),h*Math.sin(a.yaw),Math.sin(a.pitch)];
    if(last){
     const dt=clock?clock.display(frame/fps)-clock.display((frame-.5)/fps):.5/fps;
     best=Math.max(best,Math.acos(limit(dir.reduce((v,x,i)=>v+x*last[i],0),-1,1))/dt*360/tau)
    }
    last=dir
   }
   return best
  }
  samples(fps,count,camera){
   if(!this.points.length)return null;
   let frames=[];
   for(let k=0;k<count;k++){
     let {eye,aim,mm}=camera(k/fps,this.get(k));
     frames.push([...eye,...aim,mm].map(x=>Number(x.toFixed(7))))
   }
   return {version:1,fps,enabled:this.preview,frames,keys:this.points.map(q=>({frame:q.frame,...unpack(q.v)}))}
  }
 }
 return Track
})();
if(typeof module!=='undefined'&&module.exports)module.exports=CameraTrack;

