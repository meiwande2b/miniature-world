'use strict';
// Closed-form trajectories make slow motion, looping and random access agree.
const Effects3=(()=>{
 const {add,sub,scale,turn,yaw,FPS,clamp}=Studio3;
 const codes={spark:0,mist:1,spray:2,rain:3,dust:4};
 const rand=n=>{n=(Math.imul(n,1597334677)^Math.imul(n,3812015801))>>>0;n=Math.imul(n^n>>>13,1274126177)>>>0;return (n^n>>>16)>>>0};
 function sources(doc){
  let all=doc.units.filter(o=>o.kind==='vfx'&&o.visible);
  if(doc.environment&&doc.scenery==='dock'&&doc.effects.mist>.001){
   all=all.concat([-3.1,5.63,10.5].map((x,i)=>({id:'steam'+i,mode:'mist',position:[x,6.45,.63],start:-90,end:doc.frames,amount:Math.max(30,Math.floor(30*doc.frames/30)),
    lifetime:3.5,burst:1.02,spread:1.31,yaw:15,color:0xeeeade,level:doc.effects.mist*.93})))
  }
  return all
 }
 function encode(o){
  const objects=[],type=codes[o.mode]??0,n=Math.floor(o.amount);
  let seed=o.id.split('').reduce((s,k)=>Math.imul(s,33)+k.charCodeAt(0)|0,0)+318;
  const r=()=>rand(seed++)/4294967296;
  for(let i=0;i<n;i++){
   const a=6.2831853*r(),f=o.start+(o.end-o.start)*(i+r())/n;
   const pose=Props3.transform(o,f),P=pose.slice(0,3);
   const spread=Math.sqrt(r())*o.spread;
   const z0=Math.sin(a)*spread;
   const offset=type===3?[Math.cos(a)*spread,z0,0]:[Math.cos(a)*spread*.029,z0*.029,.02*r()];
   const p=add(P,offset),life=o.lifetime*(.706+.294*r()),speed=o.burst*(.43+.56*r());
   const velocity=turn(pose.slice(3),[Math.cos(a)*spread+(type===1?.42:0),z0,speed]);
   let gravity=9.81,alpha=1,size=.004+.013*r();
   if(type===1||type===4){
    velocity[0]*=.4;velocity[1]*=.27;velocity[2]*=.65;gravity=0;
    alpha=(type===1?.093:.147)*(o.level??1.);size=.15+.39*r()
   }else if(type===3){velocity[0]=.13;velocity[1]=-.18;velocity[2]=-speed;size=.036+.047*r();alpha=.55}
   if(type===2){size*=1.65;alpha=.72}
   objects.push({p,velocity,life,gravity,size,alpha,type,at:f/FPS,tone:.65+r()*.34,seed:r()})
  }
  return objects
 }
 function point(q,t,floor){
  let u=t-q.at;
  if(u<0||u>=q.life)return null;
  let [x,y,z]=q.p,[a,b,c]=q.velocity;
  let r=u/q.life;
  x+=a*u;y+=b*u;z+=c*u-.5*u*u*q.gravity;
  if(z<floor){
   if(q.type!==0)return null;
   const collide=(c+Math.sqrt(c*c+2*q.gravity*Math.max(.0,q.p[2]-floor)))/q.gravity;
   let s=u-collide;z=floor+.004+(q.gravity*collide-c)*s*.34-.5*s*s*q.gravity;
   if(z<floor)return null
  }
  let size=q.size,opacity=q.alpha*(1-r*r);
  if(q.type===1||q.type===4){
   x+=.185*Math.sin(u*2.4+q.seed*17.)*r;
   y+=.137*Math.cos(u*2.54+q.seed*9.)*r;
   size*=.27+1.76*r;opacity*=Math.min(1,6*r)*(1-r)
  }
  return [x,y,z,size,opacity]
 }
 const vert=`#version 300 es
 precision highp float;
 uniform mat4 vp;uniform float focal;
 layout(location=0) in vec4 center;
 layout(location=1) in vec4 pigment;
 layout(location=2) in vec2 params;
 out vec4 v;flat out int mode;out float offset;
 void main(){
  v=pigment;mode=int(params.x+.5);offset=params.y;
  vec4 p=vp*vec4(center.xyz,1.);
  gl_Position=p;
  gl_PointSize=clamp(focal*center.w/max(p.w,.03),1.2,188.);
 }`;
 const frag=`#version 300 es
 precision highp float;
 in vec4 v;flat in int mode;in float offset;
 out vec4 outColor;
 void main(){
  vec2 uv=gl_PointCoord*2.-1.;float r=dot(uv,uv);
  if(r>1.)discard;
  float a=v.a;vec3 color=v.rgb;
  if(mode==0){color+=vec3(1.,.7,.36)*exp(-r*4.);a*=1.-smoothstep(.46,1.,r);}
  if(mode==1||mode==4){a*=(1.-r)*(1.-r)*(.85+.15*sin(uv.x*8.+uv.y*7.+offset*113.));}
  if(mode==2){color+=vec3(.51)*exp(-8.*dot(uv+.29,uv+.29));a*=1.-smoothstep(.56,1.,r);}
  if(mode==3){a*=(1.-r)*max(0.,1.-7.*abs(uv.x+uv.y*.142));}
  outColor=vec4(color,a);
 }`;
 class Scatter extends Dynamics.Owner{
  constructor(world,doc){
   super(world.g);
   this.world=world;this.batches=sources(doc).map(o=>({o,points:encode(o)}));
   const n=this.batches.reduce((v,b)=>v+b.points.length,0);
   if(!n)return;
   const g=this.g;
   this.shader=ActorStream.link(g,vert,frag);this.own('Program',this.shader.program);
   this.array=this.vao();this.bufferData=new Float32Array(n*10);
   this.vertices=this.buffer(this.bufferData,g.ARRAY_BUFFER,g.DYNAMIC_DRAW);
   this.attr(0,4,g.FLOAT,40,0);this.attr(1,4,g.FLOAT,40,16);this.attr(2,2,g.FLOAT,40,32);g.bindVertexArray(null)
  }
  draw(cam,opts){
   if(!this.shader||opts.effects===false)return;
   const g=this.g,w=this.world,data=this.bufferData;let n=0;
   for(let {points,o}of this.batches){
    const c=o.color;
    for(let p of points){
     let a=point(p,w.time,w.floorZ);
     if(!a)continue;
     const i=n++*10;
     data.set(a.slice(0,4),i);
     data[i+4]=((c>>16)&255)/255*p.tone;data[i+5]=((c>>8)&255)/255*p.tone;data[i+6]=(c&255)/255*p.tone;
     data[i+7]=a[4];data[i+8]=p.type;data[i+9]=p.seed
    }
   }
   if(!n)return;
   g.useProgram(this.shader.program);g.uniformMatrix4fv(this.shader.u.vp,false,w.view);
   g.uniform1f(this.shader.u.focal,2*cam.mm/36*w.canvas.width);
   g.bindVertexArray(this.array);g.bindBuffer(g.ARRAY_BUFFER,this.vertices);g.bufferSubData(g.ARRAY_BUFFER,0,data,0,n*10);
   g.enable(g.DEPTH_TEST);g.enable(g.BLEND);g.blendFunc(g.SRC_ALPHA,g.ONE_MINUS_SRC_ALPHA);
   g.depthMask(false);g.drawArrays(g.POINTS,0,n);g.depthMask(true);
   g.disable(g.BLEND);g.bindVertexArray(null)
  }
 }
 return {Scatter,sources,point,encode}
})();

