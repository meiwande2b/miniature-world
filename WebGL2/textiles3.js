'use strict';
// Mechanical cloth cache, or a swept tube for ny === 1. Buffer vertices keep
// a material per patch and share smooth normals along a continuous sheet.
class Textile3 extends Dynamics.Rigid{
 static color(i,j,f){
  const {color=0x14777e,trim=0xff9c39,pattern,nx,ny}=f;
  if(pattern==='signal')return color;
  if(!i||!j||i===nx-2||j===ny-2)return trim;
  return color
 }
 constructor(world,field,fps){
  const {nx,ny,packed,frames,color=0xe1bb6b}=field,cols=ny===1?9:nx;
  if(![nx,ny,frames].every(Number.isInteger)||nx<2||ny<1||frames<1||!(packed instanceof Float32Array)||packed.length!==frames*ny*nx*3)
    throw Error('布料缓存与网格不一致');
  const geo=new Dynamics.Geometry(),order=[];
  const vert=(k,c)=>{order.push(k);geo.vertex([0,0,0],[0,0,1],c,field.pattern==='signal'&&ny>1?12:9,[k%cols/(cols-1),Math.floor(k/cols)/(ny===1?nx-1:ny-1)])};
  const rows=ny===1?nx:ny;
  for(let j=0;j<rows-1;j++)for(let i=0;i<cols-1;i++){
   const k=j*cols+i,ix=order.length,c=ny===1?color:Textile3.color(i,j,field);
   for(let u of [k,k+1,k+cols+1,k+cols])vert(u,c);
   geo.ids.push(ix,ix+2,ix+1,ix,ix+3,ix+2)
  }
  super(world.g,geo,true);
  this.indices=geo.ids;this.order=order;this.bufferView=new Float32Array(geo.verts);
  this.world=world;this.field=field;this.cols=cols;this.fps=fps;
  this.xyz=new Float32Array(nx*ny*3);this.points=ny===1?new Float32Array(nx*cols*3):this.xyz;
  this.normals=new Float32Array(this.points.length);
  this.sampleAt(0)
 }
 sampleAt(time){
  const {packed,nx,ny,frames,radius=.012}=this.field;
  const a=Dynamics.clamp(time*this.fps,0,frames-1);
  if(this.display===a)return;this.display=a;
  const f=Math.floor(a),k=Math.min(f+1,frames-1),u=a-f;
  const count=nx*ny*3,X=this.xyz,N=this.normals,P=this.points;
  for(let i=0;i<count;i++)X[i]=packed[count*f+i]*(1-u)+packed[count*k+i]*u;
  const at=(i,p=0)=>3*i+p;
  if(ny===1){
   const get=i=>[X[at(i)],X[at(i,1)],X[at(i,2)]];
   const {sub,unit,scale,add}=Dynamics,cross=ArmLayer.cross;
   let prior=null;
   for(let i=0;i<nx;i++){
    const T=unit(sub(get(Math.min(i+1,nx-1)),get(Math.max(0,i-1))));
    const A=prior?unit(cross(T,prior)):unit(cross(T,Math.abs(T[2])<.89?[0,0,1]:[0,1,0]));
    const B=prior=unit(cross(A,T));
    for(let j=0;j<this.cols;j++){
     let theta=2*Math.PI*j/(this.cols-1),n=add(scale(A,Math.cos(theta)),scale(B,Math.sin(theta))),q=3*(i*this.cols+j);
     P.set(add(get(i),scale(n,radius)),q);N.set(n,q)
    }
   }
  }else{
   for(let j=0;j<ny;j++)for(let i=0;i<nx;i++){
    let a=j*nx+i,l=3*(i?a-1:a),r=3*(i+1<nx?a+1:a),d=3*(j+1<ny?a+nx:a),b=3*(j?a-nx:a);
    const x=P[d]-P[b],y=P[d+1]-P[b+1],z=P[d+2]-P[b+2],p=P[r]-P[l],q=P[r+1]-P[l+1],w=P[r+2]-P[l+2];
    let u=y*w-z*q,v=z*p-x*w,t=x*q-y*p,len=Math.hypot(u,v,t)||1;
    N[3*a]=u/len;N[3*a+1]=v/len;N[3*a+2]=t/len
   }
  }
  const V=this.bufferView;
  for(let i=0;i<this.order.length;i++){
   let h=13*i,m=3*this.order[i];
   for(let j=0;j<3;j++){V[h+j]=P[m+j];V[h+3+j]=N[m+j]}
  }
  const g=this.g;g.bindBuffer(g.ARRAY_BUFFER,this.verts);g.bufferSubData(g.ARRAY_BUFFER,0,V);
  this.revision++;this.world.invalid=true
 }
}

