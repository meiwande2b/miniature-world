'use strict';
// Staggered-grid, linear shallow water. The same free surface and flow are
// sampled by the rigid solver and displayed by the viewer. The grid does
// not resolve overturning crests, entrained air or fully 3D circulation.
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const xyz=v=>[v.x,v.y,v.z],vec=([x,y,z])=>({x,y,z});
const identity=[0,0,0];
class Hydro {
 constructor(stage,pool,options,{V,shore,number}){
  this.stage=stage;this.pool=pool;this.V=V;this.shore=shore;
  if(options!==true && (!options||typeof options!=='object'||Array.isArray(options)))throw Error('Invalid water coupling');
  const [w,h]=pool.size;
  const g=stage.config.gravity??9.81;
  const depth=number(pool.depth??pool.level-(stage.config.ground||0),'coupled depth',.015,24);
  const spacing=number(options.spacing??.052,'coupled cell spacing',.012,1.5);
  const nx=Math.max(5,1+Math.ceil(w/spacing)),ny=Math.max(5,1+Math.ceil(h/spacing));
  this.g=g;this.depth=depth;this.nx=nx;this.ny=ny;this.n=nx*ny;
  const frames=1+Math.round((stage.config.duration??3)*stage.fps);
  if(frames*this.n*2>28e6||this.n>180000)throw Error('缩小联动水域或降低网格密度后重试');
  const dx=this.dx=w/(nx-1),dy=this.dy=h/(ny-1);
  this.x0=pool.center[0]-w/2;this.y0=pool.center[1]-h/2;
  this.dt=stage.dt;
  const steps=Math.max(1,Math.ceil(Math.sqrt(g*depth)*Math.hypot(1/dx,1/dy)*stage.dt/.73));
  if(steps>24||steps*stage.sim.sub*this.n*frames>3.5e8)throw Error('联动水面时间步过大，请减小深度或改用更粗网格');
  this.steps=steps;
  this.loss=Math.exp(-number(options.damping??1.08,'wave damping',0,30)*this.dt/steps);
  this.returnFlow=number(options.returnFlow??1,'return flow',0,1);
  this.exchange=number(options.exchange??1,'hull displacement',0,1);
  this.sprayFeedback=number(options.sprayFeedback??1,'spray feedback',0,1);
  this.returns=[];
  this.limit=Math.min(.235,depth*.612);
  this.field={pool,nx,ny,dx,dy,frames,packed:new Float32Array(nx*ny*frames*2)};
  const field=()=>new Float32Array(this.n);
  this.h=field();this.u=field();this.v=field();this.dh=field();
  this.cover=field();this.dX=field();this.dY=field();this.foam=field();
  this.before=field();this.source=field();
  this.xShape=new Float64Array(nx);this.yShape=new Float64Array(ny);
  this.gaussX=new Float64Array(nx);this.gaussY=new Float64Array(ny);
  let area=0;
  for(let j=0;j<ny;j++)for(let i=0;i<nx;i++){
   const k=j*nx+i,c=this.cover[k]=pool.shore==='irregular'?shore(pool,this.x0+i*dx,this.y0+j*dy):1;
   const a=i?Math.min(c,this.cover[k-1]):0,b=j?Math.min(c,this.cover[k-nx]):0;
   if(i)this.dX[k-1]=a*depth;
   if(j)this.dY[k-nx]=b*depth;
   area+=c
  }
  this.area=area*dx*dy;
  this.events=(stage.config.surfaceEvents||[]).filter(e=>e.pool===pool.id).slice().sort((a,b)=>a.second-b.second);
  this.next=0;this.initial=null;this.volume=0;
  this.track=new Map();this.hulls=new WeakMap();this.drivers=options.drivers!==false;this.crossings=new Map();
  this.summary={id:pool.id,nx,ny,returnFlow:this.returnFlow,exchange:this.exchange,peak_m:0,mean_m:0,
                volume_error_l:0,substeps:steps*stage.sim.sub,external:0,displaced_l:0,bodies:[]}
 }
 read(x,y){
  const {nx,ny,h,u,v,dx,dy,dh}=this;
  const col=clamp((x-this.x0)/dx,0,nx-1),row=clamp((y-this.y0)/dy,0,ny-1);
  const i=Math.min(nx-2,Math.floor(col)),j=Math.min(ny-2,Math.floor(row)),k=i+j*nx;
  const s=col-i,t=row-j,a=(1-s)*(1-t),b=s*(1-t),c=(1-s)*t,d=s*t;
  const mix=(f,z=k)=>a*f[z]+b*f[z+1]+c*f[z+nx]+d*f[z+nx+1];
  const gx=((1-t)*(h[k+1]-h[k])+t*(h[k+nx+1]-h[k+nx]))/dx;
  const gy=((1-s)*(h[k+nx]-h[k])+s*(h[k+nx+1]-h[k+1]))/dy;
  return [mix(h),.5*(mix(u)+(i?mix(u,k-1):0)),.5*(mix(v)+(j?mix(v,k-nx):0)),mix(dh),gx,gy]
 }
 spread(x,y,radius,vol,shoot,dxFlow,dyFlow,foam){
  const {dx,dy,nx,ny,source,cover,u,v}=this;
  radius=Math.max(Math.max(dx,dy)*1.31,Math.min(radius,.61));
  const rx=dx/radius,ry=dy/radius,cx=(x-this.x0)/dx,cy=(y-this.y0)/dy;
  const x0=Math.max(0,Math.floor(cx-2.5/rx)),x1=Math.min(nx-1,Math.ceil(cx+2.5/rx));
  const y0=Math.max(0,Math.floor(cy-2.5/ry)),y1=Math.min(ny-1,Math.ceil(cy+2.5/ry));
  const invArea=1/(Math.PI*radius*radius);
  // A broader, normalized displacement footprint conserves volume even
  // near a wall. The narrower moving core drives the radial impact wave.
  // The Gaussian is separable. Evaluate transcendental functions only for
  // footprint rows and columns, then reuse both kernels across the patch.
  const {gaussX,gaussY,xShape,yShape}=this;
  let sum=0,sx=0,sy=0;
  for(let i=x0;i<=x1;i++){
   const a=(i-cx)*rx;
   sx+=xShape[i]=Math.exp(-.417*(a*a));gaussX[i]=Math.exp(-a*a)
  }
  for(let j=y0;j<=y1;j++){
   const b=(j-cy)*ry;
   sy+=yShape[j]=Math.exp(-.417*b*b);gaussY[j]=Math.exp(-b*b)
  }
  if(this.pool.shore==='irregular'){
   for(let j=y0;j<=y1;j++)for(let i=x0;i<=x1;i++)sum+=xShape[i]*yShape[j]*cover[nx*j+i]
  }else sum=sx*sy;
  const displacement=vol/Math.max(1e-9,sum*dx*dy);
  for(let j=y0;j<=y1;j++){
   const b=(j-cy)*ry,b2=b*b,gy=gaussY[j],sy=yShape[j]*displacement;
   const kickY=dyFlow*invArea+(b+.5*ry)*shoot;
   for(let i=x0,k=j*nx+x0;i<=x1;i++,k++){
    source[k]+=xShape[i]*sy*cover[k];
    const a=(i-cx)*rx;
    if(a*a+b2>6.25)continue;
    const f=gaussX[i]*gy*cover[k];
    u[k]+=f*(dxFlow*invArea+(a+.5*rx)*shoot);
    v[k]+=f*kickY;
    this.foam[k]=Math.min(1,this.foam[k]+f*foam)
   }
  }
 }
 strike(event){
  if(!this.sprayFeedback||!this.exchange||!this.shore.drips)return;
  this.shore.drips(this.pool,event,mark=>this.returns.push(mark));
  this.returns.sort((a,b)=>b.second-a.second)
 }
 begin(){
  this.source.fill(0);this.volume=0;
  while(this.returns.length&&this.returns.at(-1).second<=this.stage.clock+1e-7){
   const {x,y,radius,strength}=this.returns.pop();
   const impulse=strength*this.sprayFeedback*this.exchange;
   this.spread(x,y,radius,0,impulse,0,0,1.58*impulse);
   this.summary.drips=(this.summary.drips??0)+1
  }
  while(this.next<this.events.length&&this.events[this.next].second<=this.stage.clock+1e-7){
   const e=this.events[this.next++],p=e.position,r=e.radius,g=e.strength;
   if(!Number.isFinite(g)||!Number.isFinite(r)||r<=0||g<0||g>50||!Array.isArray(p)||!p.every(Number.isFinite))
    throw Error('Invalid water contact');
   if(!this.shore(this.pool,p[0],p[1]))continue;
   const mov=e.velocity??identity;
   this.spread(p[0],p[1],r,0,Math.min(2.2,g*.69),clamp(mov[0]*.002,-.04,.04),clamp(mov[1]*.002,-.04,.04),g*.51);
   if(e.type==='splash')this.strike(e);
   this.summary.external++
  }
 }
 // A tracked foot or hand is kinematic. It can sweep the interface, but
 // the resulting water impulse must not modify a baked skeleton.
 driver(m,p,velocity){
  const tag=m.info.driver;
  if(!this.drivers||!tag||m.info.shape!=='ball')return;
  const match=/^(toe|heel|arch|palm|knee)_([lr])$/.exec(tag);
  if(!match)return;
  const {pool,stage,depth,dt,exchange}=this;
  const {id,level}=pool,[x,y,z]=p;
  const cover=this.shore(pool,x,y),r=m.radius;
  if(!cover||z>level+r+this.limit||z<level-depth-r){
   m.wet.delete(id);return
  }
  const a=this.read(x,y);
  const line=level+a[0]-(1-cover)*depth;
  const submergence=(line-z+r)/(2*r);
  if(submergence<=0){
   if(submergence<-.112)m.wet.delete(id);
   return
  }
  const family=match[1]==='palm'?'hand':match[1]==='knee'?'knee':'shoe';
  const actor=m.id.endsWith('.'+tag)?m.id.slice(0,-tag.length-1):m.id;
  const key=actor+'/'+family+'/'+match[2];
  const part=clamp(submergence,0,1);
  const pressure=part*part*(3-2*part);
  const horizontal=Math.hypot(velocity[0],velocity[1]),sink=Math.max(0,-velocity[2]);
  const speed=.39*horizontal+sink;
  const radius=clamp(r*1.96,.052,.162);
  let kick=0;
  if(!m.wet.has(id)){
   m.wet.add(id);
   const dup=this.events.some(e=>e.type==='splash'&&Math.abs(e.second-stage.clock)<.167&&
                         Math.hypot(e.position[0]-x,e.position[1]-y)<.351);
   if(!dup&&stage.clock-(this.crossings.get(key)??-1)>.208&&speed>.21&&part<1){
    const strength=clamp((.14+speed*.353)*Math.sqrt(cover)*clamp(Math.sqrt(depth/.11),.28,1),.08,1.38);
    this.strike(stage.event('splash',[x,y,line],{id:m.id,pool:id,source:family,material:'water',actor,
      side:match[2],driver:tag,radius,velocity,speed,strength}));
    this.summary.crossings=(this.summary.crossings??0)+1;
    this.crossings.set(key,stage.clock);kick=.73*strength
   }
  }
  if(!exchange)return;
  const immersed=m.volume*pressure*exchange;
  this.volume+=immersed;
  const wake=clamp(horizontal,0,6)*dt*exchange*Math.max(0,1-Math.abs(part-.5));
  const gain=immersed*dt*4.9/Math.max(.045,depth);
  this.spread(x,y,radius,immersed,kick*exchange+sink*dt*.14*exchange,
     gain*clamp(velocity[0],-7,7),gain*clamp(velocity[1],-7,7),exchange*kick*.48+.91*wake)
 }
 // An analytic spherical segment for spheres. Distributed columns on boxes let
 // a passing wave pitch and roll a floating hull instead of lifting it as a point.
 hull(m){
  const hit=this.hulls.get(m);
  if(hit)return hit;
  const box=m.info?.shape==='box',sphere=m.info?.shape==='ball';
  const cols=[];
  const n=box?3:1;
  for(let i=0;i<n;i++)for(let j=0;j<n;j++)for(let a=0;a<n;a++){
   const local=box?[(i-1)*m.info.size[0]/3,(j-1)*m.info.size[1]/3,(a-1)*m.info.size[2]/3]:identity;
   cols.push(local)
  }
  const hull={sphere,n,cols,volume:m.volume/cols.length};
  this.hulls.set(m,hull);
  return hull
 }
 // A broad panel must not act as a point sphere. Divide each plank into
 // equal-area patches (polygon fan for irregular cells), and integrate both
 // vertical support and restoring torque in the current rigid-body frame.
 sheet(m){
  let grid=this.hulls.get(m);
  if(grid)return grid;
  const {add,sub}=this.V,cols=[];
  for(let cell of m.parts){
   const inside=sub(cell.center,m.origin);
   const v=cell.mass/m.surface.conf.density,h=m.surface.conf.depth;
   if(m.surface.conf.layout==='strips'||m.surface.conf.layout==='masonry'){
    const w=2*Math.max(...cell.poly.map(p=>p[0])),l=2*Math.max(...cell.poly.map(p=>p[1]));
    const a=clamp(Math.ceil(w/.329),1,8),b=clamp(Math.ceil(l/.329),1,8);
    for(let i=0;i<a;i++)for(let j=0;j<b;j++){
     const off=[w*((i+.5)/a-.5),l*((j+.5)/b-.5),0];
     cols.push({local:add(inside,off),h,volume:v/(a*b),r:Math.sqrt(w*l/(a*b))*.82})
    }
   }else for(let i=0;i<cell.poly.length;i++){
    const [x,y]=cell.poly[i],[a,b]=cell.poly[(i+1)%cell.poly.length];
    const area=Math.abs(x*b-y*a)*.5;
    cols.push({local:add(inside,[(x+a)/3,(y+b)/3,0]),h,volume:v*area/cell.area,r:Math.sqrt(area)*.84})
   }
  }
  const axis=m.bounds[0]>=m.bounds[1]?0:1;
  let high=-Infinity,low=Infinity;
  for(let c of cols){high=Math.max(high,c.local[axis]);low=Math.min(low,c.local[axis])}
  grid={cols,axis,high,low,last:-Infinity};this.hulls.set(m,grid);
  return grid
 }
 applySheet(m,p,q,velocity,h){
  const {stage,pool,g,dt,returnFlow,exchange}=this,{add,turn,cross,scale,dot,len}=this.V;
  const {id,level,density}=pool;
  if(p[2]-h>level+this.limit+.015){m.wet.delete(id);return}
  const grid=this.sheet(m);
  const omega=xyz(m.b.angvel()),n=turn(q,[0,0,1]);
  const slope=Math.sqrt(n[0]**2+n[1]**2);
  let linear=[0,0,0],torque=[0,0,0],total=0,peak=0,near=null,far=null,scoreA=-Infinity,scoreB=-Infinity;
  for(let tile of grid.cols){
   const arm=turn(q,tile.local),point=add(p,arm);
   const [x,y,z]=point,edge=this.shore(pool,x,y);
   if(!edge)continue;
   const c=this.read(x,y);
   // A broad hull excludes fluid directly below it. Filter the free-surface
   // pressure over its drainage time instead of reacting instantaneously
   // to its own displacement field (an unphysical source of rebound energy).
   const tau=Math.max(.055,.8*tile.r/Math.sqrt(Math.max(.01,g*this.depth)));
   const low=Math.min(1,dt/tau);
   tile.head=(tile.head??0)*(1-low)+c[0]*low;
   tile.speed=(tile.speed??0)*(1-low)+c[3]*low;
   const height=level+tile.head*returnFlow-(1-edge)*this.depth;
   const r=Math.max(.006,.5*tile.h*Math.abs(n[2])+.55*tile.r*slope);
   const f=clamp((height-z+r)/(2*r),0,1);if(f<=0)continue;
   const volume=tile.volume*f,wet=volume/m.volume;
   const v=add(velocity,cross(omega,arm));
   const rel=[returnFlow*c[1]-v[0],returnFlow*c[2]-v[1],returnFlow*clamp(tile.speed,-1.23,1.23)-v[2]];
   const drag=wet*m.mass*Math.min(.67,dt*(pool.drag+6.12*Math.abs(dot(rel,n))));
   const lift=volume*density*g*dt;
   const radiation=Math.min(.72,dt*.76*Math.sqrt(g*density/(tile.h*m.surface.conf.density)));
   const vertical=drag+tile.volume*m.surface.conf.density*Math.min(1,2.9*f)*radiation;
   const force=[rel[0]*drag-lift*.38*returnFlow*clamp(c[4],-.38,.38),
                rel[1]*drag-lift*.38*returnFlow*clamp(c[5],-.38,.38),lift+rel[2]*vertical];
   total+=volume;peak=Math.max(peak,Math.abs(c[0]));
   linear=add(linear,force);torque=add(torque,cross(arm,force));
   if(exchange){
    const inv=-exchange/(density*Math.max(.06,this.depth));
    const froth=Math.min(1.5,Math.abs(v[2])*f)*dt;
    this.spread(x,y,tile.r,volume*exchange,0,drag*rel[0]*inv,drag*rel[1]*inv,froth*.42)
   }
   // Pick opposite wet ends of the actual cluster. Convert the impulse into
   // a crown at its perimeter rather than spawning spray through its centre.
   const side=tile.local[grid.axis],cost=.16*Math.abs(tile.local[1-grid.axis]);
   if(-side-cost>scoreA){near={point,v,tile};scoreA=-side-cost}
   if(side-cost>scoreB){far={point,v,tile};scoreB=side-cost}
  }
  if(!total){
   if(p[2]-h>level+.044)m.wet.delete(id);
   return
  }
  this.volume+=total*exchange;
  if(!m.wet.has(id)){
   m.wet.add(id);
   if(stage.clock-grid.last>.23){
    const many=near.tile!==far.tile&&grid.high-grid.low>.37;
    for(let [sample,side]of many?[[near,-1],[far,1]]:[[near,0]]){
     const edge=identity.slice();edge[grid.axis]=.55*side*sample.tile.r;
     const pos=add(sample.point,turn(q,edge)),speed=Math.max(0,-sample.v[2]);
     if(speed<.255||!this.shore(pool,pos[0],pos[1]))continue;
     pos[2]=level+this.read(pos[0],pos[1])[0];
     const strength=Math.min(2.28,speed*Math.cbrt(Math.min(m.volume,.32))*(many?.712:.93));
     const radius=clamp(.128+sample.tile.r*.32,.094,.265);
     this.strike(stage.event('splash',pos,{id:m.id,pool:id,material:m.material,velocity:sample.v,speed,
                 mass:m.mass/(many?2:1),strength,radius,source:'panel',outward:turn(q,edge).slice(0,2)}));
     if(exchange)this.spread(pos[0],pos[1],radius,0,Math.min(1.26,strength)*exchange,0,0,.83*strength*exchange);
     grid.last=stage.clock
    }
   }
  }
  const fraction=total/m.volume;
  const factor=Math.min(1,3*m.mass/Math.max(1e-5,len(linear)));
  m.b.applyImpulse(vec(scale(linear,factor)),false);
  m.b.applyTorqueImpulse(vec(scale(torque,factor)),false);
  m.b.setAngvel(vec(scale(xyz(m.b.angvel()),Math.exp(-dt*pool.drag*fraction*.97))),false);
  this.observe(m,p,q,peak)
 }
 observe(m,p,q,peak){
  let stats=this.track.get(m);
  if(!stats){
   stats={id:m.id,first:this.stage.clock,peakSurface_m:0,peakHeave_m:0,peakDrift_m:0,peakTilt_deg:0,initial:p};
   this.track.set(m,stats);this.summary.bodies.push(stats)
  }
  stats.peakSurface_m=Math.max(stats.peakSurface_m,peak);
  stats.peakHeave_m=Math.max(stats.peakHeave_m,Math.abs(p[2]-stats.initial[2]));
  stats.peakDrift_m=Math.max(stats.peakDrift_m,Math.hypot(p[0]-stats.initial[0],p[1]-stats.initial[1]));
  stats.peakTilt_deg=Math.max(stats.peakTilt_deg,Math.acos(clamp(this.V.turn(q,[0,0,1])[2],-1,1))*180/Math.PI)
 }
 apply(m,p,q,velocity,h){
  if(m.surface?.conf.hydroHull&&m.surface.conf.layout!=='solid')return this.applySheet(m,p,q,velocity,h);
  const {stage,pool,g,dt,returnFlow,exchange}=this,{add,scale,turn,cross,len}=this.V;
  const [x,y,z]=p;
  const {id,level,density}=pool;
  const wetWeight=this.shore(pool,x,y);
  if(!wetWeight||z-h>level+this.limit+.015){m.wet.delete(id);return}
  const hull=this.hull(m),info=m.info;
  const offset=(1-wetWeight)*this.depth;
  const s0=this.read(x,y);
  if(hull.sphere){
   // Average over the waterline footprint. Sampling only its centre can
   // expose a whole sphere whenever a small impact dimple passes under it.
   const arm=.72*h;
   const sides=[this.read(x+arm,y),this.read(x-arm,y),this.read(x,y+arm),this.read(x,y-arm)];
   for(let k=0;k<6;k++)s0[k]=(s0[k]+sides.reduce((a,b)=>a+b[k],0))*.2
  }
  const depth=level+returnFlow*s0[0]-offset-z+h;
  if(depth<-.009&&level-offset-z+h<-.009)m.wet.delete(id);
  if(depth<-.16&&hull.n===1)return;
  const omega=xyz(m.b.angvel());
  let linear=[0,0,0],torque=[0,0,0],fraction=0,dxFlow=0,dyFlow=0;
  const r=h/hull.n;
  const waterline=level-offset;
  const per=hull.volume;
  for(let local of hull.cols){
   const arm=turn(q,local);
   const pt=add(p,arm);
   const c=hull.n===1?s0:this.read(pt[0],pt[1]);
   const ratio=clamp((waterline+returnFlow*c[0]-pt[2]+r)/(2*r),0,1);
   const u=hull.sphere?ratio*ratio*(3-2*ratio):ratio;
   if(u<=0)continue;
   const f=u/hull.cols.length;
   fraction+=f;
   const v=add(velocity,cross(omega,arm));
   const relative=[clamp(c[1],-2.4,2.4)*returnFlow-v[0],clamp(c[2],-2.4,2.4)*returnFlow-v[1],clamp(c[3],-1.7,1.7)*returnFlow-v[2]];
   const speed=len(relative);
   const dragRate=hull.sphere?pool.drag+.25*density*Math.PI*h*h*speed/m.mass:pool.drag*(1+.3*speed);
   const drag=m.mass*f*Math.min(.54,dt*dragRate);
   const gravity=density*per*u*g*dt;
   const fx=drag*relative[0]-gravity*clamp(c[4],-.42,.42)*returnFlow;
   const fy=drag*relative[1]-gravity*clamp(c[5],-.42,.42)*returnFlow;
   const j=[fx,fy,gravity+relative[2]*drag*1.68];
   dxFlow-=drag*relative[0];dyFlow-=drag*relative[1];
   linear=add(linear,j);torque=add(torque,cross(arm,j))
  }
  if(fraction<=0)return;
  const volume=fraction*m.volume;
  const size=info?.shape==='box'?Math.sqrt(info.size[0]*info.size[1])/2:m.radius;
  let wave=0,foam=0;
  if(!m.wet.has(id)){
   m.wet.add(id);
   const speed=Math.max(0,-velocity[2])+.26*Math.hypot(velocity[0],velocity[1]);
   if(speed>.277){
    const strength=Math.min(4,speed*Math.cbrt(Math.min(m.volume,.26))*.98);
    this.strike(stage.event('splash',[x,y,level+s0[0]],{id:m.id,pool:id,material:m.material,velocity,speed,mass:m.mass,
     strength,radius:Math.min(.64,.5*Math.sqrt(m.volume/(2*h)))}));
    const inertia=clamp(.306+.931*Math.sqrt(m.mass/(density*m.volume)),.36,1.26);
    wave=Math.min(2.48,1.47*strength*inertia);foam=strength*.872
   }
  }
  if(exchange){
   this.volume+=volume*exchange;
   const inv=exchange/(density*Math.max(.06,this.depth));
   const wick=Math.min(1,Math.hypot(velocity[0],velocity[1])*dt*1.7)*4*fraction*(1.1-fraction);
   this.spread(x,y,size*1.32,volume*exchange,wave*exchange,dxFlow*inv,dyFlow*inv,exchange*(foam+wick))
  }
  if(info)this.observe(m,p,q,Math.abs(s0[0]));
  if(hull.sphere){
   // Added mass on the wet sphere limits abrupt acceleration of a light
   // shell. Rapier applies gravity itself, so scale only net acceleration.
   const extra=.45*density*volume/m.mass;
   linear[2]+=extra*m.mass*g*dt;
   linear=scale(linear,1/(1+extra))
  }
  const cap=Math.min(1,4.7*m.mass/Math.max(.00001,len(linear)));
  m.b.applyImpulse(vec(scale(linear,cap)),false);
  if(hull.n>1)m.b.applyTorqueImpulse(vec(scale(torque,cap)),false);
  m.b.setAngvel(vec(scale(xyz(m.b.angvel()),Math.exp(-dt*pool.drag*fraction*.89))),false)
 }
 end(){
  const {nx,ny,n,u,v,h,dX,dY,dx,dy,cover,source,before,loss,steps,g,foam,limit,dh}=this;
  const dt=this.dt/steps,ax=g*dt/dx,ay=g*dt/dy;
  const foamLoss=Math.exp(-this.dt*1.96);
  if(this.initial===null){this.initial=this.volume;before.set(source)}
  this.summary.displaced_l=Math.max(this.summary.displaced_l,(this.volume-this.initial)*1000);
  for(let i=0;i<n;i++)h[i]+=source[i]-before[i];
  this.before=source;this.source=before;
  for(let sub=0;sub<steps;sub++){
   for(let k=0;k<n;k++){
    u[k]=dX[k]?clamp(loss*u[k]+ax*(h[k]-h[k+1]),-4,4):0;
    v[k]=dY[k]?clamp(loss*v[k]+ay*(h[k]-h[k+nx]),-4,4):0
   }
   for(let k=0;k<n;k++){
    if(!cover[k])continue;
    const fx=(k?u[k-1]*dX[k-1]:0)-u[k]*dX[k];
    const fy=(k>=nx?v[k-nx]*dY[k-nx]:0)-v[k]*dY[k];
    const change=dh[k]=fx/dx+fy/dy;
    h[k]=clamp(h[k]+dt*change,-limit,limit)
   }
  }
  let sum=0;
  for(let i=0;i<n;i++)sum+=h[i];
  // The boundary stencil has zero normal flux. Restore the exact change in
  // mean water level after local crest limiting and distributed hull forcing.
  const target=this.volume-this.initial;
  const drift=(target-dx*dy*sum)/this.area;
  this.summary.mean_m=target/this.area;
  for(let k=0;k<n;k++){
   if(!cover[k])continue;
   h[k]+=drift*cover[k];
   foam[k]=Math.min(1,foam[k]*foamLoss+this.dt*Math.max(0,Math.abs(dh[k])-.32)*.688)
  }
 }
 sample(t){
  const {n,h,foam,field,stage}=this;
  const frame=Math.round(t*stage.fps),packed=field.packed;
  let sum=0,peak=0;
  for(let i=0,k=frame*n*2;i<n;i++,k+=2){
   packed[k]=h[i];packed[k+1]=foam[i];
   sum+=h[i];peak=Math.max(peak,Math.abs(h[i]))
  }
  if(!Number.isFinite(sum))throw Error('Invalid water field');
  this.summary.peak_m=Math.max(this.summary.peak_m,peak);
  this.summary.volume_error_l=Math.max(this.summary.volume_error_l,Math.abs(sum*this.dx*this.dy-this.summary.mean_m*this.area)*1000)
 }
}
module.exports={Hydro};

