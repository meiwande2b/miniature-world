'use strict';
// Extended position-based dynamics in metres, seconds, kg. Structural and
// diagonal springs carry stretch/shear. Vector curvature constraints resist
// bending without locking the entire grid to a pre-authored pose.
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const xyz=p=>[p.x,p.y,p.z],vec=([x,y,z])=>({x,y,z});
const zero=[0,0,0];
class Textile {
 constructor(stage,input,index,{V,number,vector}){
  this.stage=stage;this.V=V;
  const {add,scale,cross,len}=V;
  let {id='cloth-'+index,origin,across,down,nx=31,ny=19,tension=1,mass=.42,
       iterations=6,radius=.011,color=0x137c80,trim=0xea932b,pattern='plain',pin='edge',
       gust=.38,wind=[0,0,0],damping=.92,slack=.012,drag=.077,feedback=1,colliders}=input;
  if(typeof id!=='string'||!id||[...stage.panels.map(s=>s.conf.id),...stage.props.map(o=>o.id)].includes(id))
   throw Error('Use a unique textile id');
  if(!Number.isInteger(nx)||!Number.isInteger(ny)||nx<3||ny<1||nx>128||ny>128||nx*ny>5600)
   throw Error('布料网格必须为 3–128 列、1–128 行且不超过 5600 个顶点');
  if(!Number.isInteger(iterations))throw Error('Use a whole number of constraint iterations');
  if(typeof pattern!=='string'||pattern.length>50||colliders!=null&&(!Array.isArray(colliders)||!colliders.every(x=>typeof x==='string')))
   throw Error('Invalid fabric pattern or collider list');
  const cloth=ny>1,frames=1+Math.round(stage.fps*(stage.config.duration??3));
  vector(origin,'cloth origin');vector(across,'cloth span');
  const height=cloth?len(vector(down,'cloth drop')):0,width=len(across);
  number(width,'cloth span',.015,80);
  if(cloth)number(height,'cloth height',.015,80);
  if(cloth&&len(cross(across,down))/(width*height)<.01)throw Error('Degenerate cloth axes');
  number(tension,'cloth tension',.04,20);number(mass,'cloth mass',.004,1400);
  number(iterations,'cloth iterations',2,16);number(slack,'slack',0,.24);
  if(nx*ny*frames*3>28e6||nx*ny*frames*stage.sim.sub*iterations>1.48e8)
   throw Error('布料缓存或计算量过大，请缩短时长或降低网格密度');
  this.iterations=iterations;
  this.radius=number(radius,'contact radius',.001,.25);
  this.wind=vector(wind,'wind');number(len(wind),'wind speed',0,50);
  this.gust=number(gust,'gust',0,2);
  this.drag=number(drag,'pressure drag',0,2);
  this.damping=Math.exp(-stage.dt*number(damping,'cloth damping',0,12));
  this.feedback=number(feedback,'fabric feedback',0,1);
  this.obstacles=stage.props.concat(stage.fixed).filter(o=>o.id!=='__ground__'&&o.info.fabric!==false&&(!colliders||colliders.includes(o.id)));
  this.id=id;this.dt=stage.dt;this.n=nx*ny;this.nx=nx;this.ny=ny;
  this.mesh={id,nx,ny,frames,mass,radius,color:number(color,'fabric colour',0,0xffffff),
    trim:number(trim,'trim colour',0,0xffffff),pattern,packed:new Float32Array(nx*ny*frames*3)};
  this.stats={id,vertices:nx*ny,contacts:0,touches:0,peakMove_m:0,peakStretch:0,peakCorrection_m:0,peakSpeed:0,
              peakImpulse:0,intoProp:0};
  this.gravity=stage.config.gravity??9.81;
  this.ground=stage.config.ground===false?-Infinity:(stage.config.ground??0)+this.radius;
  const n=nx*ny,values=()=>new Float64Array(n*3);
  this.x=values();this.old=values();this.v=values();
  this.w=new Float64Array(n);
  if(!cloth)down=zero;
  const fixed=new Set();
  if(pin==='edge'&&cloth)for(let i=0;i<nx;i++)fixed.add(i);
  else if(pin==='edge'||pin==='corners'){fixed.add(0);fixed.add(nx-1)}
  else if(pin==='left')for(let i=0;i<ny;i++)fixed.add(i*nx);
  else if(pin==='free'){}
  else if(Array.isArray(pin)&&pin.every(i=>Number.isInteger(i)&&i>=0&&i<n))for(let i of pin)fixed.add(i);
  else throw Error('Unknown textile pin set');
  this.stats.pinned=fixed.size;
  this.area=(cloth?len(cross(across,down)):width*2*this.radius)/n;
  const total=cloth?n+nx*.35:n;
  for(let j=0;j<ny;j++)for(let i=0;i<nx;i++){
   const a=j*nx+i,fx=i/(nx-1),fy=cloth?j/(ny-1):0;
   const p=add(origin,add(scale(across,fx),scale(down,fy)));
   const hem=cloth&&j===ny-1?1.35:1;
   this.w[a]=fixed.has(a)?0:total/(hem*mass);
   this.x.set(p,a*3)
  }
  this.rest=new Float64Array(this.x);
  const bar=[],bend=[],alpha=1/(stage.dt*stage.dt*tension);
  const length=(a,b)=>Math.hypot(this.x[3*a]-this.x[3*b],this.x[3*a+1]-this.x[3*b+1],this.x[3*a+2]-this.x[3*b+2]);
  const joint=(a,b,slip,shear=false)=>{
   const w=this.w[a]+this.w[b];if(w===0)return;
   const q=(shear?.00053:.000021)*alpha;
   bar.push(3*a,3*b,length(a,b)*(1+slip),q,1/(w+q),0)
  };
  const curve=(a,b,c)=>{
   const w=this.w[a]+4*this.w[b]+this.w[c];if(w===0)return;
   const q=(cloth?3.2:1.15)*alpha;
   bend.push(3*a,3*b,3*c,q,1/(w+q),0,0,0)
  };
  for(let j=0;j<ny;j++)for(let i=0;i<nx;i++){
   const a=j*nx+i;
   if(i>0)joint(a-1,a,slack);
   if(j>0)joint(a-nx,a,0);
   if(i&&j){
    joint(a-nx-1,a,slack*.5,true);
    joint(a-1,a-nx,slack*.5,true)
   }
   if(i>1)curve(a-2,a-1,a);
   if(j>1)curve(a-2*nx,a-nx,a)
  }
  this.bars=new Float64Array(bar);this.bends=new Float64Array(bend);
  this.stats.constraints=bar.length/6+bend.length/8;
  this.last=new Map();
  // Long-range strain limits from a side seam keep a free flag from
  // stretching around its first two pins. There is no force in compression.
  if(pin==='left'&&cloth){
   this.traction=number(input.traction??.63,'surface traction',0,1);
   this.drag=input.drag??.228;
   const limits=[],axis=V.unit(cross(across,down));
   for(let j=0;j<ny;j++)for(let i=1;i<nx;i++){
    const a=j*nx+i,phase=i/(nx-1);
    for(let row of new Set([0,j,ny-1,Math.max(0,j-1),Math.min(ny-1,j+1)])){
     const b=row*nx;
     limits.push(3*a,3*b,length(a,b)*(1+slack+.002))
    }
    // A slight material crease breaks the coplanar symmetry even in still air.
    const crease=.014*width*Math.sin(17*phase+1.07*j)*phase;
    for(let k=0;k<3;k++)this.x[3*a+k]+=crease*axis[k]
   }
   this.tethers=new Float64Array(limits);this.stats.constraints+=limits.length/3
  }
  if(cloth&&(input.selfCollision??(pin==='left'))){
   // Non-neighbouring fabric can fold above the same point. A small
   // exclusion shell is cheaper than triangle CCD for hand-sized flags.
   const dx=width/(nx-1),dy=height/(ny-1);
   this.contactSpan=Math.min(.94*Math.min(dx,dy),.89*Math.max(dx,dy));
   this.hash=new Int32Array(1<<Math.ceil(Math.log2(4*n)));
   this.next=new Int32Array(n)
  }
 }
 windStep(time){
  const {x,old,w,v,n,nx,ny,wind,gust,dt,gravity,area,drag}=this;
  old.set(x);
  const amplitude=gust*(.57*Math.sin(time*3.118)+.279*Math.sin(time*7.71+.18));
  const xy=gust*Math.sin(time*2.324+.63),k=.091*Math.hypot(...wind)*gust;
  for(let a=0;a<n;a++){
   if(!w[a])continue;
   const c=a*3,i=a%nx,j=(a/nx)|0;
   const phase=5.65*old[c]+3.821*old[c+2]-time*9.114;
   const factor=1+amplitude+.324*gust*Math.sin(phase);
   const fx=wind[0]*factor-v[c]+k*Math.cos(phase),fy=wind[1]*factor-v[c+1],fz=wind[2]*factor-v[c+2]+k*Math.sin(phase)*xy;
   const gain=area*drag*w[a]*dt;
   if(ny>1){
    // Co-located pressure from relative wind along the current surface normal.
    const a0=i?c-3:c,a1=i+1<nx?c+3:c,b0=j?c-3*nx:c,b1=j+1<ny?c+3*nx:c;
    const ux=old[a1]-old[a0],uy=old[a1+1]-old[a0+1],uz=old[a1+2]-old[a0+2];
    const vx=old[b1]-old[b0],vy=old[b1+1]-old[b0+1],vz=old[b1+2]-old[b0+2];
    let rx=uy*vz-uz*vy,ry=uz*vx-ux*vz,rz=ux*vy-uy*vx;
    const inv=1/Math.sqrt(rx*rx+ry*ry+rz*rz+1e-18);
    rx*=inv;ry*=inv;rz*=inv;
    const normal=rx*fx+ry*fy+rz*fz;
    const f=normal*Math.min(.71,gain*Math.abs(normal));
    v[c]+=f*rx;v[c+1]+=f*ry;v[c+2]+=f*rz;
    if(this.traction){
     const d=Math.sqrt(fx*fx+fy*fy+fz*fz);
     const drag=Math.min(.43,this.traction*gain*d);
     v[c]+=drag*(fx-rx*normal);v[c+1]+=drag*(fy-ry*normal);v[c+2]+=drag*(fz-rz*normal)
    }
   }else{
    const f=Math.min(.616,gain*Math.hypot(fx,fy,fz));
    v[c]+=fx*f;v[c+1]+=fy*f;v[c+2]+=fz*f
   }
   v[c+2]-=gravity*dt;
   x[c]+=dt*v[c];x[c+1]+=dt*v[c+1];x[c+2]+=dt*v[c+2]
  }
 }
 solve(pass){
  const {x,w,bars,bends}=this,rev=(pass&1)!==0;
  for(let k=rev?bars.length-6:0;k>=0&&k<bars.length;k+=rev?-6:6){
   const a=bars[k],b=bars[k+1],wx=w[a/3],wy=w[b/3];
   const u=x[a]-x[b],v=x[a+1]-x[b+1],t=x[a+2]-x[b+2];
   const d=Math.sqrt(u*u+v*v+t*t+1e-16),prev=pass?bars[k+5]:0;
   const step=(bars[k+2]-d-prev*bars[k+3])*bars[k+4];
   bars[k+5]=prev+step;
   const m=wx*step/d,s=wy*step/d;
   x[a]+=m*u;x[a+1]+=m*v;x[a+2]+=m*t;
   x[b]-=s*u;x[b+1]-=s*v;x[b+2]-=s*t
  }
  for(let k=rev?bends.length-8:0;k>=0&&k<bends.length;k+=rev?-8:8){
   const a=bends[k],b=bends[k+1],c=bends[k+2];
   const wa=w[a/3],wb=2*w[b/3],wc=w[c/3];
   for(let j=0;j<3;j++){
    const prev=pass?bends[k+5+j]:0;
    const step=(2*x[b+j]-x[a+j]-x[c+j]-prev*bends[k+3])*bends[k+4];
    bends[k+5+j]=prev+step;
    x[a+j]+=wa*step;x[b+j]-=wb*step;x[c+j]+=wc*step
   }
  }
  if(this.tethers){
   const data=this.tethers;
   for(let k=0;k<data.length;k+=3){
    const a=data[k],b=data[k+1],l=data[k+2];
    const u=x[a]-x[b],v=x[a+1]-x[b+1],z=x[a+2]-x[b+2];
    const q=u*u+v*v+z*z;
    if(q>l*l){
     const f=l/Math.sqrt(q)-1;
     x[a]+=f*u;x[a+1]+=f*v;x[a+2]+=f*z
    }
   }
  }
 }
 fold(){
  const {x,w,n,nx,contactSpan:r,hash,next}=this;
  hash.fill(-1);
  const mask=hash.length-1,R=r*r;
  const h=(x,y,z)=>(Math.imul(x,73856093)^Math.imul(y,19349663)^Math.imul(z,83492791))&mask;
  for(let i=0;i<n;i++){
   const p=i*3;
   const a=Math.floor(x[p]/r),b=Math.floor(x[p+1]/r),c=Math.floor(x[p+2]/r);
   for(let u=a-1;u<=a+1;u++)for(let v=b-1;v<=b+1;v++)for(let z=c-1;z<=c+1;z++){
    for(let j=hash[h(u,v,z)];j!==-1;j=next[j]){
     if(!w[i]&&!w[j]||Math.abs(i%nx-j%nx)<=1&&Math.abs((i/nx|0)-(j/nx|0))<=1)continue;
     const k=3*j,dx=x[p]-x[k],dy=x[p+1]-x[k+1],dz=x[p+2]-x[k+2];
     const d=dx*dx+dy*dy+dz*dz;
     if(d>=R||d<1e-12)continue;
     const gain=(r/Math.sqrt(d)-1)/(w[i]+w[j]);
     const m=w[i]*gain,s=w[j]*gain;
     x[p]+=m*dx;x[p+1]+=m*dy;x[p+2]+=m*dz;x[k]-=s*dx;x[k+1]-=s*dy;x[k+2]-=s*dz
    }
   }
   const slot=h(a,b,c);next[i]=hash[slot];hash[slot]=i
  }
 }
 candidates(){
  const obs=[],{x,radius}=this;
  let l=Infinity,r=-Infinity,b=Infinity,t=-Infinity,z=Infinity,h=-Infinity;
  for(let i=0;i<x.length;i+=3){
   l=Math.min(l,x[i]);r=Math.max(r,x[i]);b=Math.min(b,x[i+1]);t=Math.max(t,x[i+1]);
   z=Math.min(z,x[i+2]);h=Math.max(h,x[i+2])
  }
  for(let m of this.obstacles){
   const info=m.info,p=xyz(m.b.translation());
   const sphere=info.shape==='ball',cylinder=info.shape==='cylinder';
   const R=radius+(sphere?info.radius:cylinder?Math.hypot(info.radius,info.length/2):Math.hypot(...info.size)/2);
   if(p[0]<l-R||p[0]>r+R||p[1]<b-R||p[1]>t+R||p[2]<z-R||p[2]>h+R)continue;
   const q=m.b.rotation();
   const moving=!m.fixed&&!m.held&&this.feedback>0;
   obs.push({m,origin:p.slice(),p,q:[q.w,q.x,q.y,q.z],sphere,cylinder,w:moving?this.feedback/m.mass:0,
             radius:info.radius,r:R,inv:[q.w,-q.x,-q.y,-q.z],count:0})
  }
  return obs
 }
 collide(obs){
  const {x,w,ground,radius,V,stats}=this;
  for(let o of obs){
   const {m,p,q,inv,sphere,cylinder}=o;
   for(let i=0;i<x.length;i+=3){
    const wi=w[i/3];if(wi===0)continue;
    let u=x[i]-p[0],v=x[i+1]-p[1],t=x[i+2]-p[2],d2=u*u+v*v+t*t;
    if(d2>=o.r*o.r)continue;
    let depth;
    if(sphere){
     const d=Math.sqrt(d2);
     if(d>1e-8){u/=d;v/=d;t/=d}else{u=0;v=-1;t=0}
     depth=o.r-d
    }else{
     const local=V.turn(inv,[u,v,t]);
     let k=0,d=-Infinity,n= [0,0,0];
     if(cylinder){
      const r=Math.hypot(local[0],local[2]),a=r-o.radius,b=Math.abs(local[1])-m.info.length/2;
      d=Math.max(a,b);
      if(a>b){n[0]=r>.0001?local[0]/r:1;n[2]=r>.0001?local[2]/r:0}
      else n[1]=local[1]>=0?1:-1
     }else{
      for(let j=0;j<3;j++){
       const sep=Math.abs(local[j])-.5*m.info.size[j];
       if(sep>d){d=sep;k=j}
      }
      n[k]=local[k]>=0?1:-1
     }
     depth=radius-d;
     if(depth<=0)continue;
     [u,v,t]=V.turn(q,n)
    }
    const step=depth/(wi+o.w),f=step*wi,b=step*o.w;
    x[i]+=u*f;x[i+1]+=v*f;x[i+2]+=t*f;
    p[0]-=u*b;p[1]-=v*b;p[2]-=t*b;
    o.count++;stats.peakCorrection_m=Math.max(stats.peakCorrection_m,depth)
   }
  }
  for(let i=2;i<x.length;i+=3)if(w[(i-2)/3])x[i]=Math.max(ground,x[i])
 }
 step(){
  const {dt,stage,x,v,w,old,iterations,damping,V,stats}=this;
  this.windStep(stage.clock-dt*.5);
  const obs=this.candidates();
  for(let pass=0;pass<iterations;pass++){
   this.solve(pass);
   if(this.hash&&(pass===iterations-1||pass===1))this.fold();
   this.collide(obs)
  }
  for(let i=0;i<x.length;i+=3){
   if(!w[i/3])continue;
   const a=x[i]-old[i],b=x[i+1]-old[i+1],c=x[i+2]-old[i+2];
   const d=Math.sqrt(a*a+b*b+c*c);
   const gain=Math.min(damping/dt,14/Math.max(1e-9,d));
   v[i]=a*gain;v[i+1]=b*gain;v[i+2]=c*gain;
   stats.peakSpeed=Math.max(stats.peakSpeed,d*gain)
  }
  for(let {m,p,w:inverse,origin,count}of obs)if(count){
   const delta=V.sub(p,origin);
   const speed=V.len(delta)/dt;
   const j=m.mass*Math.min(4.7,speed);
   if(inverse&&speed>1e-8){
    m.b.setTranslation(vec(p),true);
    m.b.applyImpulse(vec(V.scale(delta,j/(dt*speed))),true);
    stats.intoProp+=j
   }
   stats.peakImpulse=Math.max(stats.peakImpulse,j);
   stats.contacts+=count;
   if(stage.clock-(this.last.get(m)??-1)>.112){
    stage.event('fabric',p,{id:this.id,other:m.id,material:'fabric',impulse:j,
        normal:speed>1e-7?V.scale(delta,1/(dt*speed)):[0,-1,0],strength:Math.min(2,.24+5*j)});
    stats.touches++
   }
   this.last.set(m,stage.clock)
  }
 }
 sample(t){
  const {mesh,stage,x,rest,bars,stats}=this;
  mesh.packed.set(x,Math.round(t*stage.fps)*x.length);
  let peak=0,stretch=0;
  for(let i=0;i<x.length;i+=3){
   peak=Math.max(peak,(x[i]-rest[i])**2+(x[i+1]-rest[i+1])**2+(x[i+2]-rest[i+2])**2)
  }
  for(let k=0;k<bars.length;k+=6){
   const a=bars[k],b=bars[k+1];
   const r2=(x[a]-x[b])**2+(x[a+1]-x[b+1])**2+(x[a+2]-x[b+2])**2;
   stretch=Math.max(stretch,r2/(bars[k+2]*bars[k+2]))
  }
  if(!Number.isFinite(peak+stretch))throw Error('Invalid fabric solution');
  stats.peakMove_m=Math.max(stats.peakMove_m,Math.sqrt(peak));
  stats.peakStretch=Math.max(stats.peakStretch,Math.sqrt(stretch)-1)
 }
}
module.exports={Textile};

