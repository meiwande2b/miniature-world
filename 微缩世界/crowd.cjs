'use strict';
const {random,delta,place,ramp,sat,linear,floorAt,TAU}=require('./stage.cjs');
const {Navigator}=require('./flow.cjs');
const {sin,cos,atan2,abs,hypot,min,max,sqrt,exp,PI,floor}=Math;
const clamp=(x,a,b)=>x<a?a:x>b?b:x,rot=(a,b,rate)=>a+clamp(delta(a,b),-rate,rate);
// Oriented rectangle signed distance and escape normal. Local nearest point is reused by avoidance and contact.
function block(x,y,l,w,a=0,name='edge'){
 return {x,y,l,w,a,name,u:cos(a),v:sin(a),broad:.5*hypot(l,w),vx:0,vy:0}
}
function edge(B,x,y,margin=0){
 const dx=x-B.x,dy=y-B.y;
 const px=B.u*dx+B.v*dy,py=B.u*dy-B.v*dx,h=abs(px)-B.l*.5,k=abs(py)-B.w*.5;
 let X=max(h,0),Y=max(k,0),d=sqrt(X*X+Y*Y);
 if(d>.000001){X/=d;Y/=d}
 else{d=max(h,k);X=h>k?1:0;Y=1-X}
 if(px<0)X*=-1;if(py<0)Y*=-1;
 return [d-margin,B.u*X-B.v*Y,B.v*X+B.u*Y];
}
function orient(p){
 let q=block(p.x,p.y,p.l,p.w,p.a,p.name);
 q.vx=p.vx;q.vy=p.vy;q.moving=true;q.body=p;return q
}
// Actor intent is independent of clothes, skeleton, camera or renderer.
class Crowd{
 constructor(stage,{seed=566,floor=floorAt,bodyRadius=.257,cell=1.96}={}){
  this.st=stage;this.rng=random(seed);this.dt=stage.dt;this.floor=floor;this.r=bodyRadius;
  this.cell=cell;this.actors=[];this.people=[];this.id=new Map();this.blocks=[];this.effects=[];this.frames=[];this.n=0;
 }
 box(...a){let q=block(...a);this.blocks.push(q);return q}
 signal(x,y,time,velocity=7.1,radius=25,tag='panic'){
  this.effects.push({x,y,time,velocity,radius,tag});return this
 }
 // Paths are [x,y,arrivalRadius,localSpeed] waypoints. face accepts a yaw or [x,y] look-at.
 add(name,x,y,o={}){
  if(this.id.has(name))throw Error('Actor already exists '+name)
  const i=this.actors.length,g=this.rng,id=i+1,phase=g(0,4.2);
  let infected=!!o.infected;
  const look={id,name,phase,scale:g(.886,1.014),width:g(.927,1.114),idle:g.one(['wait','wait','chat','fold','chat']),walk:g.one(['walk','amble','walk']),sprint:g.one(['jog','jog','run']),infected,...o.look};
  if(infected){look.walk='lurch';look.idle='sick'}
  const p=o.path?.[0];let yaw=o.a??(p?atan2(p[1]-y,p[0]-x):g(-PI,PI));
  const speed=o.speed??g(1.35,1.78),run=o.run??g(5.149,7.58);
  let A={i,id,x,y,name,look,o,infected,a:yaw,metres:0,turn:0,vx:0,vy:0,v:0,phase,idx:0,
   px:x,py:y,targets:o.path||[],speed,run,move:speed,rad:o.radius||this.r*look.scale,go:o.go??0,response:o.response??g(.091,.551),delay:o.delay??g(.148,.616),
   signal:null,alert:o.panic??Infinity,alive:!o.parent,active:false,mode:'queue',factor:0,priority:o.priority||1,grab:0};
  this.actors.push(A);this.id.set(name,A);this.people.push(look);return A
 }
 change(a,path,v){
  a.idx=0;a.targets=this.nav?this.nav.route(a.x,a.y,path):path||[];a.move=v;a.trap=0
 }
 activate(a,t){
  const p=a.o;if(this.nav&&a.targets.length)this.change(a,a.targets,a.move);a.active=true;a.mode=a.infected?'hunter':'local';
  if(p.instant!==false&&a.targets.length){
   a.v=a.move;a.vx=a.v*cos(a.a);a.vy=a.v*sin(a.a)
  }
 }
 respond(a,t){
  let o=a.o;
  if(a.infected||o.brave||a.mode==='flee'||a.fall)return;
  if(a.mode==='look'){
   if(t>=a.alert+a.delay){
    a.mode='flee';let path=typeof o.escape==='function'?o.escape(a,t):o.escape;
    this.change(a,path||[[(a.x>a.source.x?29:-29),a.y]],a.run)
    a.start=t
   }
   return
  }
  if(t<a.alert){
   for(let sig of this.effects){
    if(t<sig.time||o.ignore?.includes(sig.tag))continue;
    const d=hypot(a.x-sig.x,a.y-sig.y);
    if(d<sig.radius&&t>=sig.time+a.response+d/sig.velocity){a.alert=t;a.source=sig;break}
   }
  }
  if(t+1e-7>=a.alert){
   if(!a.source)a.source=this.effects[0]||{x:a.x,y:a.y+1};
   a.mode='look';this.change(a,[],0)
  }
 }
 // Down, recovery, then a change of allegiance. The moving pelvis is retained from the actual clips.
 hit(lead,victim,t){
  const at=atan2(victim.y-lead.y,victim.x-lead.x);
  let a=lead,b=victim,facing=at+PI;
  let leadFace=at;
  if(a.hold||b.fall||b.infected)return false;
  b.fall={t,facing,x:b.x,y:b.y,attacker:a,revive:b.o.revive!==false,rate:b.o.fallRate||1.582};
  b.mode='fall';b.a=rot(b.a,facing,.119);b.v=b.vx=b.vy=0;b.priority=12;
  a.hold={t,face:leadFace,b,x:a.x,y:a.y};a.mode='grab';a.priority=8;
  this.st.event('扑倒',t,b.x,b.y,{from:a.name,target:b.name});return true
 }
 reaction(a,t){
  if(a.fall){
   const q=a.fall,d=t-q.t;
   if(!q.revive||d<2.446){
    const u=ramp(.06,.61,d),v=ramp(1.23,1.523,d),ang=q.facing;
    a.a=rot(a.a,ang,15*this.dt);
    a.x=q.x-(.297*u+.484*v)*cos(ang)+.125*v*sin(ang);
    a.y=q.y-(.297*u+.484*v)*sin(ang)-.125*v*cos(ang);
    if(q.revive&&d>1.23){
     a.a=rot(a.a,ang+.156,6.6*this.dt)
     a.transition={name:'rise',time:(d-1.23)*1.285,weight:1-ramp(2.225,2.446,d),from:'down',fromTime:2.25,blend:ramp(1.23,1.467,d)};
    }else a.transition={name:'down',time:d*q.rate,weight:ramp(0,.145,d)}
    return true
   }
   this.st.event('再起',t,a.x,a.y,{actor:a.name});a.priority=1;
   a.transition=null;a.mode='hunter';a.fall=null;a.infected=true;a.justRisen=t;
   let p=a.o.after||[[(a.x>0?24:-24),a.y-2.81]];this.change(a,p,a.run*.915);
  }
  if(a.hold){
   const h=a.hold,d=t-h.t;a.a=rot(a.a,h.face,this.dt*13);
   if(d<1.743){
    let s=ramp(.012,.774,d)*1.162-.355*ramp(1.16,1.738,d);
    a.x=h.x+s*cos(h.face);a.y=h.y+s*sin(h.face);
    a.v=a.vx=a.vy=0;a.transition={name:'snatch',time:d<.39?.483+d*.432:.65148+(d-.39)*.986,weight:ramp(0,.218,d)*(1-ramp(1.328,1.741,d))};
    return true
   }
   a.hold=null;a.transition=null;a.priority=1;a.mode='hunter';a.o.hunt=null;
   this.change(a,a.o.after||[[(a.x>0?24:-24),a.y-.7]],a.run);
  }
  return false
 }
 aim(a,t){
  let tx=a.x,ty=a.y,v=0,heading=a.a,front=0;const o=a.o;
  let k=a.targets[a.idx];
  while(k&&hypot(k[0]-a.x,k[1]-a.y)<(k[2]??.46)){
   a.idx++;k=a.targets[a.idx];a.trap=0
  }
  if(k){
   tx=k[0];ty=k[1];v=k[3]??a.move;
   if(a.idx+1===a.targets.length)v=min(v,sqrt(2*15.2*hypot(tx-a.x,ty-a.y)));
  }
  if(o.hunt){
   const h=this.id.get(o.hunt);let end=o.huntUntil??12;
   if(h&&!h.infected&&!h.fall&&t<=end&&t>=(o.huntAt||0)){
    let distance=hypot(a.x-h.x,a.y-h.y);
    if(distance<(o.touch??.749)&&t>(o.touchAfter??0)){this.hit(a,h,t);return [a.a,0,0]}
    let lead=min(.33,distance*.062);
    tx=h.x+h.vx*lead;ty=h.y+h.vy*lead;v=o.pursuit||a.move;
    a.grab=distance<1.33?(.06+.83*sat((1.34-distance)*1.46)):0;
   }else if(t>end||h?.infected||h?.fall){o.hunt=null;a.grab=0;this.change(a,o.after||[[-25,a.y]],a.run)}
  }
  if(a.o.guide&&a.mode!=='fall'){
   let z=a.o.guide(a,t,this.traffic);
   if(z){tx=z[0];ty=z[1];v=z[2]??a.move}
  }
  if(v>.02){
   heading=atan2(ty-a.y,tx-a.x);a.targetYaw=heading;
   heading+=.0335*sin(3.62*t+a.phase*3.)+(a.infected?.083*sin(5.21*t+a.phase*3):0);
   front=1
  }else{
   let look=o.face;
   if(a.mode==='look')look=[a.source.x,a.source.y];
   if(look!=null)heading=typeof look==='number'?look:atan2(look[1]-a.y,look[0]-a.x)
   else if(a.targetYaw!=null)heading=a.targetYaw
  }
  return [heading,v,front]
 }
 // Short horizon steering with a deterministic side preference. The final distance constraint is independent.
 steer(a,t,near,obstacles){
  let [heading,v,front]=this.aim(a,t);
  if(a.fall||a.hold)return;
  let co=cos(heading),si=sin(heading),sx=0,sy=0;
  const aggressive=a.infected||a.mode==='flee';
  const turnRate=aggressive?10.8:6.59;
  let mul=1;
  if(front){
   for(let b of near){
    if(b===a||b.name===a.o.hunt)continue;
    let dx=b.x-a.x,dy=b.y-a.y,d2=dx*dx+dy*dy;if(d2>3.93||d2<.00001)continue;
    let forward=dx*co+dy*si,lateral=dy*co-dx*si;
    if(forward<-.205||abs(lateral)>1.09)continue;
    let danger=a.rad+b.rad+(aggressive?.103:.176);
    if(forward>.2&&abs(lateral)<danger){
     let close=clamp((v-b.vx*co-b.vy*si)/max(v,1.),.15,1.65);
     let weight=(1-ramp(.138,aggressive?1.32:1.67,forward))*(1-ramp(.158,danger,abs(lateral)))*close;
     let side=lateral>.024?-1:lateral<-.024?1:-1;
     sx-=si*side*weight*.966;sy+=co*side*weight*.966;
     if(forward<.76&&abs(lateral)<.332)mul=min(mul,1-.405*sat(weight))
    }
    if(d2<danger*danger){
     let d=sqrt(d2),pressure=(danger-d)*1.851/d;sx-=dx*pressure;sy-=dy*pressure
    }
   }
   for(let b of obstacles){
    let x=b.x-a.x,y=b.y-a.y;
    if(abs(x)>b.l*.5+3.11&&abs(x)>b.broad+3.11)continue;
    if(x*x+y*y>(b.broad+3.25)**2)continue;
    const [d,nx,ny]=edge(b,a.x,a.y,a.rad+.031);
    const relative=co*nx+si*ny-(b.vx*nx+b.vy*ny)/max(1.52,v);
    if(d>max(.53,v*.26)||relative>.173)continue;
    let turn=nx*(-si)+ny*co,dir=turn>.012?1:turn<-.012?-1:(a.id%2?-1:1);
    let w=(1-ramp(.0,max(.592,v*.231),max(0,d)))*min(1.43,max(.21,-relative+.12));
    sx+=nx*w*.935-si*dir*w*.795;sy+=ny*w*.935+co*dir*w*.795;
    if(b.moving&&d<1.1&&relative<-.53&&abs(b.vx)+abs(b.vy)>2)mul=min(mul,.47+.44*sat(d))
   }
   let side=clamp(atan2(co*sy-si*sx,max(.3,1+sx*co+sy*si)),-1.31,1.31);heading+=side
  }
  let dYaw=delta(a.a,heading);
  let steer=clamp(dYaw*12.35,-turnRate,turnRate);
  a.turn+=.198*(steer-a.turn);
  let theta=clamp(a.turn*this.dt,-abs(dYaw),abs(dYaw));
  if(theta*dYaw<0)theta*=.32;
  a.a+=theta;
  v*=mul*clamp(1.19-abs(dYaw)*.517,.015,1.);
  const accel=(aggressive?19.7:7.26)*(a.infected?1.19:1.);
  a.v+=clamp(v-a.v,-(aggressive?27.9:14.5)*this.dt,accel*this.dt);
  a.vx=cos(a.a)*a.v;a.vy=sin(a.a)*a.v;
  a.x+=a.vx*this.dt;a.y+=a.vy*this.dt
 }
 snapshot(a,t){
  if(a.o.parent){
   const p=this.st.seat(a.o.parent,a.o.offset,a.o.hands);
   const f=a.o.pose?.(t,p,this.traffic);if(f)Object.assign(p,f);
   return p
  }
  let s={x:a.x,y:a.y,z:this.floor(a.x,a.y),a:a.a,meters:a.metres,speed:a.animSpeed||0,
   infected:a.infected,grab:a.grab,roll:clamp(-a.turn*.394*(a.v/3),-6.1,6.1)};
  if(a.look.carry){
   s.carryWeight=a.start!=null?1-ramp(0,.257,t-a.start):1;
   s.release=a.start!=null&&t>a.start+.075
  }
  if(a.hold&&t-a.hold.t<.783){
   let d=t-a.hold.t,h=1.296-.987*ramp(.287,.662,d);
   s.hands=[[.684,-.152,h],[.577,.161,h-.042]];s.grip=ramp(.0,.127,d)*(1-ramp(.382,.765,d))
  }
  if(a.transition)s.animated=a.transition;
  else if(a.mode==='look'&&a.o.startle){
   let dt=t-a.alert;s.animated={name:'jolt',time:dt*.94,weight:.63*ramp(0,.097,dt)*(1-ramp(.13,max(.18,a.delay),dt))}
  }
  if(a.infected&&!s.animated){
   s.pitch=4.36+2.8*sin(t*6+a.phase);
   s.roll+=4.9*sin(t*3.84+a.phase*9.26);
  }
  if(a.o.pose&&!a.fall&&!a.hold){let r=a.o.pose(t,s,a);if(r)Object.assign(s,r)}
  return s
 }
 step(i){
  let t=i*this.dt,save=i%this.st.substeps===0,f=1+i/this.st.substeps;
  const traffic=this.traffic=this.st.sampleTraffic(t,save?f:null);
  const obstacles=this.blocks.concat(traffic.map(orient));
  const active=[],bins=new Map(),cell=this.cell;
  for(let a of this.actors){
   if(!a.alive||t+1e-7<a.go)continue;
   if(!a.active)this.activate(a,t)
   if(a.x<-35||a.x>35||a.y<-25||a.y>37){a.alive=false;continue}
   this.respond(a,t);a.px=a.x;a.py=a.y;
   a.fixed=this.reaction(a,t);
   active.push(a);let key=floor(a.x/cell)*2048+floor(a.y/cell);
   a.key=key;if(!bins.has(key))bins.set(key,[]);bins.get(key).push(a)
  }
  for(let a of active){
   let near=[];
   for(let d of [-2048,0,2048])for(let k of [-1,0,1]){
    const bucket=bins.get(a.key+d+k);if(bucket)near.push(...bucket)
   }
   a.near=near;
   if(!a.fixed)this.steer(a,t,near,obstacles)
  }
  // Project disc pairs and edges. Iterations clean up compression at turning points.
  for(let j=0;j<3;j++){
   for(let a of active){
    for(let b of a.near){
     if(a.i>=b.i)continue;
     let dx=a.x-b.x,dy=a.y-b.y,d2=dx*dx+dy*dy,r=a.rad+b.rad;
     if(d2>=r*r||d2<=1e-12)continue
     const d=sqrt(d2),c=(r-d)*.937/d;let wt=b.priority/(a.priority+b.priority);
     if(!a.fixed){a.x+=dx*c*wt;a.y+=dy*c*wt}
     if(!b.fixed){b.x-=dx*c*(1-wt);b.y-=dy*c*(1-wt)}
    }
    if(a.fixed)continue
    for(const b of obstacles){
     let dx=a.x-b.x,dy=a.y-b.y;
     if(dx*dx+dy*dy>(b.broad+.49)**2)continue;
     let [d,x,y]=edge(b,a.x,a.y,a.rad+(b.moving?.032:0));
     if(d<0){a.x-=x*d;a.y-=y*d}
    }
   }
  }
  for(let a of active){
   let dx=a.x-a.px,dy=a.y-a.py,d=hypot(dx,dy);
   if(!a.fixed){
    let advance=clamp(dx*cos(a.a)+dy*sin(a.a),0,d);
    a.metres+=.86*advance+.14*min(d,advance+.025);
    a.animSpeed=linear(a.animSpeed||0,clamp(advance/this.dt,0,9.7),.195);
    if(a.move>0&&a.idx<a.targets.length&&d/this.dt<.672&&!a.o.hunt)a.trap=(a.trap||0)+this.dt;
    else a.trap=0;
    if(a.trap>.391){
      let rest=a.targets.slice(min(a.idx+1,a.targets.length-1));if(!a.o.guide)this.change(a,rest,a.move);a.trap=0
    }
   }else if(a.hold&&t-a.hold.t<.23){a.animSpeed=a.animSpeed||0}else a.animSpeed=0
  }
  if(save)this.frames.push(this.actors.map(a=>this.snapshot(a,t)))
 }
 solve(options={}){
  this.nav=options.navigation===false?null:new Navigator(this.blocks,options.navigation||{});
  for(let i=0;i<=(this.st.count-1)*this.st.substeps;i++)this.step(i);
  return this.frames
 }
}
module.exports={Crowd,edge,orient,block};

