'use strict';
/**
 * Clearance grid for the stationary set. Clips, streets, actors and props never enter this pathfinder.
 * A* handles concavities. A separate local solver handles moving objects and the contact distance.
 */
const {max,min,ceil,round,hypot,abs,sqrt}=Math;
class MinHeap{
 constructor(){this.q=[]}
 push(k,d){
  let q=this.q,i=q.length;
  while(i>0){let p=(i-1)>>1;if(q[p][1]<=d)break;q[i]=q[p];i=p}
  q[i]=[k,d]
 }
 pop(){
  let q=this.q,top=q[0],e=q.pop();if(!q.length)return top[0];
  let i=0;
  while(i*2+1<q.length){let j=i*2+1;if(j+1<q.length&&q[j+1][1]<q[j][1])j++;
   if(q[j][1]>=e[1])break;q[i]=q[j];i=j}
  q[i]=e;return top[0]
 }
}
class Navigator{
 constructor(obstacles,{bounds=[-36,-26,36,37],step=.22,rad=.347}={}){
  this.x=bounds[0];this.y=bounds[1];this.h=step;
  const w=this.width=ceil((bounds[2]-this.x)/step)+1,h=this.height=ceil((bounds[3]-this.y)/step)+1;
  const n=this.n=w*h;const mask=this.mask=new Float32Array(n);mask.fill(1);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
   let ix=x+y*w;if(x<1||y<1||x>=w-1||y>=h-1){mask[ix]=0;continue}
   let px=this.x+x*step,py=this.y+y*step;
   for(let b of obstacles){
    let dx=px-b.x,dy=py-b.y;if(dx*dx+dy*dy>(b.broad+1)**2)continue;
    let a=max(0,abs(dx*b.u+dy*b.v)-b.l/2),c=max(0,abs(dy*b.u-dx*b.v)-b.w/2);
    const r=sqrt(a*a+c*c);
    if(r<rad){mask[ix]=0;break}
    if(r<rad+.462)mask[ix]=max(mask[ix],1+(rad+.462-r)**2*4.17)
   }
  }
  this.g=new Float32Array(n);this.seen=new Uint32Array(n);this.used=new Uint32Array(n);this.parents=new Int32Array(n);this.count=0;
  this.steps=[1,-1,w,-w,w+1,w-1,-w+1,-w-1]
 }
 key(x,y){let i=round((x-this.x)/this.h),j=round((y-this.y)/this.h);
  return min(this.width-2,max(1,i))+min(this.height-2,max(1,j))*this.width}
 point(k){return [k%this.width*this.h+this.x,Math.floor(k/this.width)*this.h+this.y]}
 snap(k){
  if(this.mask[k])return k;
  let w=this.width;
  for(let r=1;r<=18;r++){
   let spot=-1,score=Infinity;
   for(let i=-r;i<=r;i++)for(let j=-r;j<=r;j++){
    if(max(abs(i),abs(j))!==r)continue;
    let idx=k+i+j*w;
    if(this.mask[idx]&&i*i+j*j<score){score=i*i+j*j;spot=idx}
   }
   if(spot!==-1)return spot
  }
  return k
 }
 direct(i,j){
  let w=this.width,x=i%w,y=(i/w)|0,dx=j%w-x,dy=((j/w)|0)-y,n=ceil(max(abs(dx),abs(dy))*1.39);
  for(let a=0;a<=n;a++){
   let m=this.mask[round(x+dx*a/(n||1))+w*round(y+dy*a/(n||1))];
   if(!m)return false;
  }
  return true
 }
 search(k,end){
  if(this.direct(k,end))return [];
  let w=this.width,marks=++this.count,tx=end%w,ty=(end/w)|0;
  let q=new MinHeap();q.push(k,0);this.g[k]=0;this.seen[k]=marks;
  let count=0;
  while(q.q.length&&count++<20000){
   let u=q.pop();
   if(u===end){
    let walk=[u];while(u!==k){u=this.parents[u];walk.push(u)}
    let path=[],p=k,i=walk.length-1;
    while(i>0){
     let j=0;while(j<i-1&&!this.direct(p,walk[j]))j++;
     i=j;p=walk[i];if(i)path.push([...this.point(p),.488])
    }
    return path
   }
   if(this.used[u]===marks)continue;this.used[u]=marks;
   for(let j=0;j<8;j++){
    const a=u+this.steps[j];if(!this.mask[a]||this.used[a]===marks)continue;
    let cost=this.g[u]+(j<4?1:1.41421)*this.mask[a];
    if(this.seen[a]===marks&&this.g[a]<=cost+.00002)continue;
    this.seen[a]=marks;this.g[a]=cost;this.parents[a]=u;
    let dx=abs(a%w-tx),dy=abs(((a/w)|0)-ty);q.push(a,cost+1.07*(max(dx,dy)+.4142*min(dx,dy)))
   }
  }
  return []
 }
 route(x,y,points){
  if(!points?.length)return [];
  let last=this.snap(this.key(x,y)),out=[];
  for(let p of points){
   let t=this.key(p[0],p[1]),k=this.snap(t);
   if(this.mask[k]&&this.mask[last])out.push(...this.search(last,k));
   if(k!==t)p=[...this.point(k),...p.slice(2)];
   out.push(p);last=k
  }
  return out
 }
}
module.exports={Navigator};

