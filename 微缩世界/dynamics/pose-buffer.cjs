'use strict';
// Scratch storage for mass baking. The public evaluator still returns owned matrices.
// Exact angular normalisation and matrix product order match motion.cjs at file boundaries.
const sameTimes=(a,b)=>a===b || a.length===b.length&&a.every((t,i)=>t===b[i]);
const table=new WeakMap();
function compile(c){
 if(table.has(c))return table.get(c);
 const time=c.nodes.find(n=>n.rot)?.rot.time;
 if(!time||c.nodes.some(n=>n.rot&&!sameTimes(n.rot.time,time)||n.pos&&!sameTimes(n.pos.time,time))){
  table.set(c,null);return null
 }
 const stride=c.nodes.length*7,raw=new Float64Array(time.length*stride);
 for(let i=0;i<time.length;i++){
  for(let j=0;j<c.nodes.length;j++){
   let node=c.nodes[j],start=i*stride+7*j;
   raw.set(node.rot?node.rot.values[i]:node.q,start);
   raw.set(node.pos?node.pos.values[i]:node.p,start+4)
  }
 }
 const x={time,stride,raw};table.set(c,x);return x
}
class Sampler {
 constructor(){
  this.data=null;this.x=0;this.y=0;this.u=0;this.copy=false;
 }
 set(c,t){
  const src=compile(c);
  if(!src)return false;
  const a=src.time;
  let lo=0,hi=a.length-1;
  this.data=src.raw;
  this.copy=t<=a[0]||t>=a[hi];
  if(this.copy){lo=t<=a[0]?0:hi;hi=lo;this.u=0}
  else{
   while(hi-lo>1){let mid=(lo+hi)>>1;if(a[mid]>t)hi=mid;else lo=mid}
   this.u=(t-a[lo])/(a[hi]-a[lo])
  }
  this.x=lo*src.stride;this.y=hi*src.stride;
  return true
 }
 get(i,q,p=null){
  const x=this.x+i*7,y=this.y+i*7,d=this.data,t=this.u;
  if(this.copy){
   q[0]=d[x];q[1]=d[x+1];q[2]=d[x+2];q[3]=d[x+3]
  }else mixQuat(q,d,x,d,y,t);
  if(p){
   if(this.copy){p[0]=d[x+4];p[1]=d[x+5];p[2]=d[x+6]}
   else{p[0]=d[x+4]+(d[y+4]-d[x+4])*t;p[1]=d[x+5]+(d[y+5]-d[x+5])*t;p[2]=d[x+6]+(d[y+6]-d[x+6])*t}
  }
 }
}
function mixQuat(out,a,x,b,y,u){
 const ax=a[x],ay=a[x+1],az=a[x+2],aw=a[x+3],bx=b[y],by=b[y+1],bz=b[y+2],bw=b[y+3];
 const t=1-u,f=ax*bx+ay*by+az*bz+aw*bw<0?-u:u;
 const i=ax*t+bx*f,j=ay*t+by*f,k=az*t+bz*f,l=aw*t+bw*f;
 const r=1/(Math.hypot(i,j,k,l)||1);
 out[0]=i*r;out[1]=j*r;out[2]=k*r;out[3]=l*r;
}
function affine(out,a,b){
 for(let j=0;j<16;j+=4){
  const x=b[j],y=b[j+1],z=b[j+2],w=b[j+3];
  out[j]=a[0]*x+a[4]*y+a[8]*z+a[12]*w;
  out[j+1]=a[1]*x+a[5]*y+a[9]*z+a[13]*w;
  out[j+2]=a[2]*x+a[6]*y+a[10]*z+a[14]*w;
  out[j+3]=w;
 }
 return out
}
function local(m,p,q,s){
 const x=q[0],y=q[1],z=q[2],w=q[3];
 const xx=x*x*2,yy=y*y*2,zz=z*z*2,xy=x*y*2,xz=x*z*2,yz=y*z*2,wx=w*x*2,wy=w*y*2,wz=w*z*2;
 m[0]=(1-yy-zz)*s[0];m[1]=(xy+wz)*s[0];m[2]=(xz-wy)*s[0];m[3]=0;
 m[4]=(xy-wz)*s[1];m[5]=(1-xx-zz)*s[1];m[6]=(yz+wx)*s[1];m[7]=0;
 m[8]=(xz+wy)*s[2];m[9]=(yz-wx)*s[2];m[10]=(1-xx-yy)*s[2];m[11]=0;
 m[12]=p[0];m[13]=p[1];m[14]=p[2];m[15]=1;
}
class PoseBuffer {
 constructor(inverse,fallback){
  this.inverse=inverse;this.fallback=fallback;
  const pool=()=>Array.from({length:inverse.length},()=>new Float64Array(16));
  this.world=pool();this.skin=pool();this.result=pool();this.scratch=this.skin.slice();
  this.q=new Float64Array(4);this.r=new Float64Array(4);this.p=new Float64Array(3);
  this.b=new Float64Array(3);this.local=new Float64Array(16);
  this.first=new Sampler();this.second=new Sampler();this.overlay=new Sampler()
 }
 pose(a,b,w,layer){
  const mix=!!(b&&w>0);
  if(!this.first.set(a.c,a.t)||mix&&!this.second.set(b.c,b.t)||layer&&!this.overlay.set(layer.c,layer.t)){
   return this.fallback(a,b,w,layer)
  }
  const {world,skin,scratch,q,r,p,local:mat}=this;
  for(let i=0;i<world.length;i++){
   const n=a.c.nodes[i],translate=n.pos||mix&&b.c.nodes[i].pos;
   this.first.get(i,q,translate?p:null);
   if(mix){
    this.second.get(i,r,translate?this.b:null);
    mixQuat(q,q,0,r,0,w);
    if(translate)for(let k=0;k<3;k++)p[k]+=(this.b[k]-p[k])*w
   }
   if(layer&&layer.ids.has(n.id)){
    this.overlay.get(i,r);mixQuat(q,q,0,r,0,layer.weight)
   }
   local(mat,translate?p:n.p,q,n.s);
   affine(world[i],n.par<0?a.c.axis:world[n.par],mat);
   scratch[i]=affine(skin[i],world[i],this.inverse[i])
  }
  return scratch
 }
 finish(mat,pose){
  for(let i=0;i<pose.length;i++)affine(this.result[i],mat,pose[i]);
  return this.result
 }
}
module.exports={PoseBuffer};

