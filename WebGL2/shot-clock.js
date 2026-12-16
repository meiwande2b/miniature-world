'use strict';
// Physical time stays in the actor/physics caches. Match dynamics/tempo.py at every sample.
class ShotClock{
 constructor(n,fps,spec=null){
  this.frames=n;this.source=n;this.fps=fps;
  if(!Number.isInteger(n)||n<1||!Number.isFinite(fps)||fps<=0)throw Error('时间轴长度异常');
  if(!spec){this.spec=null;return}
  const {center,rate=.35,width=.32,fade=.16}=spec;
  if(![center,rate,width,fade].every(Number.isFinite)||center<0||center>=n/fps||rate<.125||rate>1||width<.001||width>30||fade<0||fade>5)
     throw Error('局部慢放参数无效');
  this.spec={center,rate,width,fade};
  if(spec.audio==='tape')this.spec.audio='tape';
  const curve=this.map=new Float64Array(n);
  for(let k=1;k<n;k++){
   const t=Math.abs((k-.5)/fps-center)-.5*width;
   const u=Math.max(0,Math.min(1,1-t/Math.max(.000001,fade)));
   curve[k]=curve[k-1]+u*u*(3-2*u)
  }
  const sum=curve[n-1],extra=Math.floor(sum*(1/rate-1)+.5);
  for(let i=0;i<n;i++)curve[i]=i+(sum>0?extra*curve[i]/sum:0);
  this.frames=n+extra
 }
 get end(){return (this.frames-1)/this.fps}
 display(t){
  if(!this.map||t<=0)return t;
  const x=t*this.fps,a=Math.floor(x);
  if(a>=this.source-1)return t+(this.frames-this.source)/this.fps;
  return (this.map[a]+(x-a)*(this.map[a+1]-this.map[a]))/this.fps
 }
 physical(t){
  if(!this.map||t<=0)return t;
  if(t>=this.end)return t-(this.frames-this.source)/this.fps;
  let i=0,j=this.source-1,x=t*this.fps;
  while(j-i>1){let m=(i+j)>>1;if(this.map[m]>x)j=m;else i=m}
  return (i+(x-this.map[i])/(this.map[j]-this.map[i]))/this.fps
 }
 speed(t){
  if(!this.map||t<0)return 1;
  const i=Math.floor(t*this.fps);
  return i>=this.source-1?1:1/(this.map[i+1]-this.map[i])
 }
}
if(typeof module!=='undefined'&&module.exports)module.exports=ShotClock;
