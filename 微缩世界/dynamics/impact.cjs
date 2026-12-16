'use strict';
// Fixed step structural damage. Only unsupported islands become rigid bodies. A cluster
// stays together until a later collision severs more bonds. All times in seconds.
const {Ground}=require('./terrain.cjs');
const {shore}=require('./shore.cjs');
const {powder}=require('./powder.cjs');
const {Physics,v,xyz,wxyz,compact}=require('../physics.cjs');
const {V,panel,components,strain,number,vector}=require('./structure.cjs');
const {add,sub,len,scale,turn,unit,dot,inv}=V;
const zero=[0,0,0],identity=[1,0,0,0];
const quat=([w,x,y,z])=>({w,x,y,z});
const norm=q=>{const d=Math.hypot(...q);if(!Number.isFinite(d)||d<1e-7)throw Error('Invalid rotation');return q.map(x=>x/d)};
const mix=(a,b,u)=>a.map((x,i)=>x+(b[i]-x)*u);
function poseAt(track,t){
 let hi=track.length-1,lo=0;
 if(t>=track[hi][0])return track[hi].slice(1);
 if(t<=track[0][0])return track[0].slice(1);
 while(hi-lo>1){let j=(hi+lo)>>1;if(t<track[j][0])hi=j;else lo=j}
 const a=track[lo],b=track[hi],u=(t-a[0])/(b[0]-a[0]);
 const r=a.slice(4),s=b.slice(4);if(r.reduce((x,v,i)=>x+v*s[i],0)<0)for(let i=0;i<4;i++)s[i]=-s[i];
 return [...mix(a.slice(1,4),b.slice(1,4),u),...norm(mix(r,s,u))]
}
function pos(b){return xyz(b.translation())}
function rot(b){return wxyz(b.rotation())}
function centre(m,p){return add(pos(m.b),turn(rot(m.b),sub(p,m.origin)))}
function local(m,p){return add(m.origin,turn(inv(rot(m.b)),sub(p,pos(m.b))))}
function key(keys,t,p,q){
 let prev=keys.at(-1);
 if(prev&&q.reduce((d,k,i)=>d+prev[4+i]*k,0)<0)q=q.map(k=>-k);
 if(!p.every(Number.isFinite)||!q.every(Number.isFinite))throw Error('Nonfinite rigid transform');
 if(prev&&Math.abs(prev[0]-t)<1e-7)keys.pop();
 keys.push([t,...p,...q])
}
function validate(config){
 const {fps=30,sub=4,duration=3,gravity=9.81}=config;
 number(fps,'fps',1,240);number(sub,'substeps',1,24);number(duration,'duration',1/fps,180);
 number(gravity,'gravity',0,100);
 if(!Number.isInteger(sub))throw Error('integer substeps required');
 const ids=new Set();
 for(const [name,set]of [['panel',config.panels],['prop',config.props],['static',config.statics],['water',config.water]]){
  (set||[]).forEach((entry,i)=>{
   let id=entry.id??name+i;
   if(typeof id!=='string'||!id||ids.has(id))throw Error('Need distinct object names, got '+id);
   ids.add(id);
  });
 }
 if((config.panels?.length||0)>64 || (config.props?.length||0)>2048)throw Error('Split the stage into smaller independent simulations');
}
function shape(R,info){
 let desc;
 if(info.shape==='ball')desc=R.ColliderDesc.ball(number(info.radius,'radius',.003,20));
 else if(info.shape==='cylinder'){
  // Rapier cylinders are aligned with their local Y axis.
  desc=R.ColliderDesc.cylinder(number(info.length,'length',.008)/2,number(info.radius,'radius',.003))
 }else if(!info.shape||info.shape==='box'){
  let h=vector(info.size,'size').map(k=>number(k,'size',.005)*.5);
  let r=Math.min(number(info.round||0,'radius',0),...h.map(v=>.76*v));
  desc=r?R.ColliderDesc.roundCuboid(...h.map(q=>q-r),r):R.ColliderDesc.cuboid(...h)
 }else throw Error('Unknown prop shape '+info.shape);
 return desc
}
function supportHeight(m,q){
 if(m.info){
  let s=m.info,z=turn(inv(q),[0,0,1]);
  if(s.shape==='ball')return s.radius;
  if(s.shape==='cylinder')return Math.abs(z[1])*s.length*.5+s.radius*Math.hypot(z[0],z[2]);
  return .5*dot(s.size,z.map(Math.abs))
 }
 const z=turn(inv(q),[0,0,1]);
 return dot(z.map(Math.abs),m.bounds)
}
function propVolume(s){
 if(s.shape==='ball')return 4/3*Math.PI*s.radius**3;
 if(s.shape==='cylinder')return Math.PI*s.radius*s.radius*s.length;
 return s.size.reduce((n,k)=>n*k,1)
}
function average(ps,fn){
 let sum=zero,k=0;
 for(let item of ps){sum=add(sum,scale(fn(item),item.mass));k+=item.mass}
 return scale(sum,1/k)
}

class Stage {
 constructor(sim,config){
  this.config=config;this.sim=sim;this.R=sim.R;this.world=sim.world;
  this.fps=config.fps??30;this.dt=sim.dt;
  this.props=[];this.panels=[];this.fixed=[];this.live=new Set();this.lookup=new Map();
  this.events=[];this.clock=0;this.serial=0;this.last=new Map();
  this.water=(config.water||[]).map((w,i)=>{
   const {id='water'+i,center=[0,0],size=[12,12],level=.1,density=1000,drag=1.9}=w;
   vector(center,'water centre',2);vector(size,'water size',2).forEach(a=>number(a,'water size',.01));
   number(level,'water level',-1e4,1e4);number(density,'water density',.01);number(drag,'water drag',0);
   if(w.shore!=null&&w.shore!=='irregular')throw Error('unknown shoreline');
   return {id,center,size,level,density,drag,...(w.shore?{shore:w.shore}:{}),...(w.puddle?{puddle:true}:{}),...(w.depth!=null?{depth:number(w.depth,'depth',.001,50)}:{})}
  });
  this.stats={maxActive:0,splits:0,colliders:0,contacts:0,impactSteps:0,steps:0,sleeping:0};
  if(config.water?.some(p=>p.coupled)){
   const {Hydro}=require('./environment3/hydro.cjs');
   this.hydro=new Map();this.stats.water=[];
   let size=0;
   for(let i=0;i<this.water.length;i++){
    const spec=config.water[i].coupled;
    if(!spec)continue;
    const pool=this.water[i];
    pool.coupled=spec;
    const layer=new Hydro(this,pool,spec,{V,shore,number});
    size+=layer.field.packed.length;
    if(size>28e6)throw Error('联动水域缓存过大，请减少网格或缩短时长');
    this.hydro.set(pool,layer);this.stats.water.push(layer.summary)
   }
  }
  this.queue=new this.R.EventQueue(true);
 }
 listen(m,c){
  this.lookup.set(c.handle,m);this.stats.colliders++;
  return c
 }
 collect(desc,threshold=0){
  return desc.setActiveEvents(this.R.ActiveEvents.CONTACT_FORCE_EVENTS).setContactForceEventThreshold(threshold)
 }
 addProp(spec,i,fixed=false){
  const R=this.R;
  const s={id:(fixed?'static':'prop')+i,shape:'box',mass:5,friction:.631,restitution:.123,
           velocity:zero,omega:zero,rotation:identity,material:fixed?'concrete':'rubber',...spec};
  if(s.track){
   if(!s.track.length)throw Error('A kinematic track cannot be empty');
   let last=-Infinity;
   for(let p of s.track){vector(p,'track pose',8);if(p[0]<=last)throw Error('track time must increase');last=p[0];norm(p.slice(4))}
   const p=poseAt(s.track,0);s.position=p.slice(0,3);s.rotation=p.slice(3);
  }
  number(s.mass,'mass',.001,1e6);vector(s.position,'position');vector(s.rotation,'rotation',4);
  vector(s.velocity,'velocity');vector(s.omega,'omega');s.rotation=norm(s.rotation);
  if(s.driver&&(!s.track||fixed||s.activate!=null))throw Error('A hidden motion driver requires an uninterrupted pose track');
  const held=!!s.track||s.activate>0;
  let body=fixed?R.RigidBodyDesc.fixed():held?R.RigidBodyDesc.kinematicPositionBased():R.RigidBodyDesc.dynamic();
  body.setTranslation(...s.position).setRotation(quat(s.rotation));
  if(!fixed){
   body.setCcdEnabled(s.ccd!==false).setLinearDamping(s.linearDamping??.033).setAngularDamping(s.angularDamping??.272);
   if(!held)body.setLinvel(...s.velocity).setAngvel(v(s.omega))
  }
  let b=this.world.createRigidBody(body);
  let m={b,serial:this.serial++,info:s,volume:propVolume(s),id:s.id,origin:zero,keys:[],material:s.material,fixed,held,
         radius:s.radius??Math.min(...s.size)*.5,retired:false,wet:new Set(),mass:s.mass};
  const d=shape(R,s).setFriction(number(s.friction,'friction',0,4)).setRestitution(number(s.restitution,'restitution',0,1)).setMass(s.mass);
  m.collider=this.listen(m,this.world.createCollider(this.collect(d,.2),b));
  if(!fixed){this.props.push(m);this.live.add(m)}
  else this.fixed.push(m);
  return m
 }
 segment(surface,parts,p,q,origin,motion=null){
  const R=this.R,conf=surface.conf;
  let body=motion?R.RigidBodyDesc.dynamic():R.RigidBodyDesc.fixed();
  if(motion){
   body.setLinvel(...motion.v).setAngvel(v(motion.w)).setLinearDamping(.134).setAngularDamping(.446)
       .setCcdEnabled(conf.ccd!==false).setCanSleep(true)
  }
  body.setTranslation(...p).setRotation(quat(q));
  const b=this.world.createRigidBody(body);
  const m={b,serial:this.serial++,id:conf.id,surface,parts,origin,fixed:!motion,material:conf.material,
           wet:new Set(),bounds:[0,0,conf.layout==='solid'?0:conf.depth/2],mass:0,volume:0,radius:surface.spacing*.417,retired:false};
  for(let cell of parts){
   const offset=sub(cell.center,origin);
   const vertices=[];
   let depth=conf.depth*.5;
   if(cell.vertices){
    for(const point of cell.vertices)for(let axis=0;axis<3;axis++){
     const d=point[axis]*cell.shrink;
     m.bounds[axis]=Math.max(m.bounds[axis],Math.abs(d+offset[axis]));
     vertices.push(d)
    }
   }else for(let [u,w] of cell.poly){
    let a=u*cell.shrink,c=w*cell.shrink;
    vertices.push(a,c,-depth,a,c,depth);
    m.bounds[0]=Math.max(m.bounds[0],Math.abs(a+offset[0]));
    m.bounds[1]=Math.max(m.bounds[1],Math.abs(c+offset[1]))
   }
   let desc=R.ColliderDesc.convexHull(new Float32Array(vertices));
   if(!desc)throw Error('Invalid convex hull '+conf.id+'/'+cell.id);
   desc.setTranslation(...offset).setMass(cell.mass).setFriction(conf.friction).setRestitution(conf.restitution);
   cell.collider=this.listen(m,this.world.createCollider(this.collect(desc,Math.max(.19,cell.mass*.91)),b));
   cell.holder=m;m.mass+=cell.mass;m.volume+=cell.mass/conf.density
  }
  if(motion)this.live.add(m);
  return m
 }
 build(){
  let c=this.config;
  if(c.terrain){
   const t=this.terrain=new Ground(c.terrain);
   const b=this.world.createRigidBody(this.R.RigidBodyDesc.fixed());
   const m=this.terrainNode={b,id:t.conf.id,material:t.conf.material,fixed:true,terrain:t,serial:this.serial++,mass:Infinity,retired:false};
   const d=this.R.ColliderDesc.trimesh(t.vertices,t.indices,this.R.TriMeshFlags.FIX_INTERNAL_EDGES).setFriction(t.conf.friction).setRestitution(t.conf.restitution);
   m.collider=this.listen(m,this.world.createCollider(this.collect(d,.19),b));
   if(c.ground!==false)this.addProp({id:'__ground__',position:[0,0,t.conf.base-t.conf.depth-.277],size:[280,280,.5]},0,true)
  }else if(c.ground!==false){
   const z=c.ground??0;
   number(z,'ground',-10000,10000);
   this.addProp({position:[0,0,z-.25],size:[280,280,.5],friction:.814,id:'__ground__'},0,true)
  }
  (c.statics||[]).forEach((x,i)=>this.addProp(x,i,true));
  (c.panels||[]).forEach((input,i)=>{
   const s=panel(input,i);this.panels.push(s);
   let free=s.conf.anchors.length===0;
   const m=this.segment(s,s.cells,s.conf.center,s.rotation,zero,free?{v:zero,w:zero}:null);
   if(free)for(let cell of s.cells)cell.release=0;
   s.main=m
  });
  (c.props||[]).forEach((x,i)=>this.addProp(x,i));
  if(c.cloths?.length){
   const {Textile}=require('./environment3/textile.cjs');
   if(!Array.isArray(c.cloths)||c.cloths.length>24)throw Error('请减少同时模拟的织物数量');
   this.stats.cloths=[];
   const names=new Set();let points=0,total=0;
   this.textiles=c.cloths.map((s,i)=>{
    const body=new Textile(this,s,i,{V,number,vector});
    if(names.has(body.id))throw Error('Duplicate fabric id '+body.id);
    names.add(body.id);points+=body.n;total+=body.mesh.packed.length;
    if(points>13200||total>28e6)throw Error('布料总网格超出预算');
    this.stats.cloths.push(body.stats);return body
   })
  }
  if(c.loads?.length||this.panels.some(s=>s.conf.bearings)){
   const {Bearings}=require('./environment3/supports.cjs');
   this.supports=new Bearings(this,{V,number,vector,centre})
  }
  this.actions=[...(c.impulses||[])].sort((a,b)=>a.second-b.second);
  for(let a of this.actions){
   number(a.second,'impulse time',0);vector(a.position,'impulse position');vector(a.impulse,'impulse');
   if(!this.panels.some(s=>s.conf.id===a.panel)&&(!this.terrain||a.panel!==this.terrain.conf.id))throw Error('Unknown panel '+a.panel);
   if(a.radius!==undefined)number(a.radius,'impulse radius',.001,200)
  }
 }
 event(type,position,data={}){
  const e={type,second:this.clock,frame:Math.round(this.clock*this.fps),position,...data};this.events.push(e);
  return e
 }
 waterStep(m,p,q,velocity){
  if(!this.water.length||m.held||m.fixed)return;
  for(let pool of this.water){
   const coupled=this.hydro?.get(pool);
   if(coupled){coupled.apply(m,p,q,velocity,supportHeight(m,q));continue}
   const x=p[0]-pool.center[0],y=p[1]-pool.center[1];
   let inside=Math.abs(x)<pool.size[0]*.5&&Math.abs(y)<pool.size[1]*.5;
   const h=inside?supportHeight(m,q):1;
   const wetWeight=inside?shore(pool,p[0],p[1]):0;
   const depth=wetWeight>0?pool.level-(1-wetWeight)*(pool.depth??.048)-(p[2]-h):-1;
   const wet=m.wet.has(pool.id);
   if(depth<=0){if(depth<-.009)m.wet.delete(pool.id);continue}
   if(!wet){
    m.wet.add(pool.id);
    let speed=Math.max(0,-velocity[2])+.26*Math.hypot(...velocity.slice(0,2));
    if(speed>.277)this.event('splash',[p[0],p[1],pool.level],{
     id:m.id,pool:pool.id,material:m.material,velocity,speed,mass:m.mass,
     strength:Math.min(4,speed*Math.cbrt(Math.min(m.volume,.26))*.98),radius:Math.min(.64,Math.sqrt(m.volume/(h*2))*.5)
    })
   }
   let fraction=Math.min(1,depth/(2*h));
   let lift=fraction*m.volume*pool.density*(this.config.gravity??9.81);
   let drag=scale(velocity,-m.mass*Math.min(1.,pool.drag*this.dt*fraction*(1+.326*len(velocity))));
   drag[2]+=Math.min(lift*this.dt,m.mass*4.75);
   m.b.applyImpulse(v(drag),false);
   m.b.setAngvel(v(scale(xyz(m.b.angvel()),Math.exp(-this.dt*pool.drag*fraction*.731))),false)
  }
 }


 detach(m,position,dir,impulse,source){
  const groups=components(m.surface,m.parts);
  if((!m.fixed&&groups.length===1)||groups.every(g=>g.pinned))return;
  const oldP=pos(m.b),oldQ=rot(m.b),omega=xyz(m.b.angvel());
  const moving=groups.filter(g=>!g.pinned);
  const keep=groups.filter(g=>g.pinned).flatMap(g=>g.parts);
  const prepared=[];
  for(const {parts} of moving){
   let mid=average(parts,c=>c.center);
   let p=add(oldP,turn(oldQ,sub(mid,m.origin)));
   let velocity=xyz(m.b.velocityAtPoint(v(p)));
   let prior=m.wet;
   prepared.push({parts,mid,p,velocity,prior})
  }
  if(!keep.length){
   for(let c of m.parts)this.lookup.delete(c.collider.handle);
   this.world.removeRigidBody(m.b);this.live.delete(m);m.retired=true
  }else{
   for(let g of prepared)for(let c of g.parts){
    this.lookup.delete(c.collider.handle);
    this.world.removeCollider(c.collider,false)
   }
   m.parts=keep;m.mass=keep.reduce((a,c)=>a+c.mass,0)
  }
  let detached=[],sum=0;
  for(let {parts,mid,p,velocity,prior}of prepared){
   let chunk=this.segment(m.surface,parts,p,oldQ,mid,{v:velocity,w:omega});
   chunk.wet=new Set(prior);
   chunk.releaseTime=this.clock;
   let radial=Math.max(m.surface.spacing*.925,.01);
   let fraction=1/(1+Math.pow(len(sub(p,position))/radial,2.62));
   chunk.ratio=fraction*chunk.mass;sum+=chunk.ratio;
   detached.push(chunk);
   for(let c of parts){
    if(c.release===null)c.release=this.clock;
    key(c.keys,this.clock,add(p,turn(oldQ,sub(c.center,mid))),oldQ)
   }
  }
  this.stats.splits++;
  // The fixed manifold already stopped the prop. Redistribute part of its impulse to
  // the unsupported material, with a reduced-mass cap on each new velocity.
  if(m.fixed&&source?.retired!==true){
   const live=source&&!source.fixed&&!source.held;
   let total=0;
   for(let chunk of detached){
    let share=chunk.ratio/sum;
    const cap=live?source.closing*chunk.mass*source.mass/(source.mass+chunk.mass):chunk.mass*14.;
    let j=Math.min(cap,impulse*(source ? .812 : 1.)*share);
    const p=xyz(chunk.b.worldCom());
    const radial=sub(position,p),d=len(radial);
    const pivot=add(p,scale(radial,Math.min(.42,.086/Math.max(d,.00001))));
    chunk.b.applyImpulseAtPoint(v(scale(dir,j)),v(pivot),true);
    total+=j
   }
   if(live&&total>0){
    const compensation=Math.min(impulse*.897,Math.max(0,impulse-total));
    source.b.applyImpulse(v(scale(dir,compensation)),true)
   }
  }
  this.event('detach',position,{id:m.id,material:m.material,impulse,normal:dir,clusters:detached.length,
      pieces:prepared.reduce((a,x)=>a+x.parts.length,0),strength:Math.min(4,.19*Math.sqrt(impulse))})
 }
 breakAt(m,position,dir,j,radius,source=null){
  if(m.retired||!m.surface||(!m.fixed&&m.parts.length===1))return;
  const at=local(m,position);
  let change=strain(m.surface,m.parts,at,j,this.clock,radius);
  if(!change.length)return;
  let broken=change.filter(c=>c.failed);
  this.event('crack',position,{id:m.id,material:m.material,normal:dir,impulse:j,damage:change.map(x=>[x.index,x.damage]),
       broken:broken.length,strength:Math.min(3,.084*Math.sqrt(j)+.042*Math.sqrt(change.length))});
  if(broken.length)this.detach(m,position,dir,j,source)
 }
 dent(where,impulse,rad,force=false){
  const t=this.terrain,s=t.hit(where,impulse,this.clock,rad,force);
  if(s)this.event('dent',where,{id:t.conf.id,material:t.conf.material,normal:[0,0,1],impulse,radius:s.radius,depth:s.depth,volume:s.volume,
          strength:Math.min(3,.097*Math.sqrt(impulse))})
 }
 impulses(){
  while(this.actions.length&&this.actions[0].second<=this.clock+1e-8){
   const a=this.actions.shift(),surface=this.panels.find(s=>s.conf.id===a.panel);
   const j=len(a.impulse);
   if(!j)continue;
   if(!surface){this.dent(a.position,j,a.radius??.17,true);continue}
   let hit=null,d=Infinity;
   for(let c of surface.cells){
    const p=centre(c.holder,c.center);
    const v=len(sub(p,a.position));if(v<d){hit=c.holder;d=v}
   }
   const limit=a.radius??surface.spacing;
   if(d>limit+surface.spacing)continue;
   if(!hit.fixed)hit.b.applyImpulseAtPoint(v(a.impulse),v(a.position),true);
   this.event('impulse',a.position,{id:a.panel,material:surface.conf.material,impulse:j,normal:unit(a.impulse),strength:Math.min(3,.126*Math.sqrt(j))});
   this.breakAt(hit,a.position,unit(a.impulse),j,a.radius)
  }
 }
 stepStart(){
  if(this.hydro)for(let layer of this.hydro.values())layer.begin();
  for(let m of this.live){
   let b=m.b;
   if(m.held){
    const info=m.info;
    if(this.clock>=(info.activate??Infinity)-1e-7){
     const velocity=info.track&&!info.kick?xyz(b.linvel()):info.velocity;
     const omega=info.track&&!info.kick?xyz(b.angvel()):info.omega;
     m.held=false;
     b.setBodyType(this.R.RigidBodyType.Dynamic,true);
     b.setLinvel(v(velocity),true);b.setAngvel(v(omega),true);
     this.event('free',pos(b),{id:m.id,material:m.material,velocity})
    }else if(info.track){
     const a=poseAt(info.track,this.clock+this.dt);
     b.setNextKinematicTranslation(v(a));b.setNextKinematicRotation(quat(a.slice(3)));
     if(this.hydro&&info.driver){
      const p=pos(b),speed=scale(sub(a,p),1/this.dt);
      for(const layer of this.hydro.values())layer.driver(m,p,speed)
     }
    }
   }
   if(this.hydro&&b.isSleeping()&&m.wet.size){
    for(let pool of this.hydro.keys())if(m.wet.has(pool.id)){b.wakeUp();break}
   }
   if(b.isSleeping()){
    m.prev=null;continue
   }
   let velocity=xyz(b.linvel());
   if(this.water.length)this.waterStep(m,pos(b),rot(b),velocity);
   m.prev={velocity,omega:xyz(b.angvel()),at:xyz(b.worldCom())}
  }
  if(this.hydro)for(let layer of this.hydro.values())layer.end()
 }
 contacts(){
  const pairs=new Map();
  this.queue.drainContactForceEvents(e=>{
   const a=e.collider1(),b=e.collider2(),m=this.lookup.get(a),n=this.lookup.get(b);
   if(!m||!n||m===n||m.fixed&&n.fixed||(!m.prev&&!n.prev))return;
   let j=e.totalForceMagnitude()*this.dt;
   if(!Number.isFinite(j)||j<.022)return;
   let i=m.serial<n.serial?m:n,o=m.serial<n.serial?n:m;
   let id=i.serial+'/'+o.serial;
   let ev=pairs.get(id);
   if(!ev)pairs.set(id,ev={id,A:i,B:o,j:0,max:0});
   ev.j+=j;
   if(j>ev.max){ev.max=j;ev.ca=a;ev.cb=b;ev.dir=xyz(e.maxForceDirection())}
  });
  if(!pairs.size)return;
  let filtered=[];
  const velocity=(m,p)=>m.prev?add(m.prev.velocity,V.cross(m.prev.omega,sub(p,m.prev.at))):zero;
  for(let e of pairs.values()){
   const {A,B,j}=e;
   if(!len(e.dir))continue;
   // A collision can reach several adjacent colliders on one fixed panel. Use the
   // strongest manifold's position and the sum of impulses on the body pair.
   let where=null;
   this.world.contactPair(this.world.getCollider(e.ca),this.world.getCollider(e.cb),m=>{
    if(m.numSolverContacts()&&!where)where=xyz(m.solverContactPoint(0));
   });
   if(!where){
    let mover=A.fixed?B:A;
    where=pos(mover.b)
   }
   let dir=unit(e.dir),relative=sub(velocity(A,where),velocity(B,where));
   if(dot(dir,relative)<0)dir=scale(dir,-1);
   let speed=Math.max(0,dot(dir,relative));
   if(speed<.234)continue;
   if(A.surface&&A.surface===B.surface && this.clock-Math.max(A.releaseTime??0,B.releaseTime??0)<.07)continue;
   this.stats.contacts++;
   if(this.clock-(this.last.get(e.id)??-1)<.046)continue;
   if(j<Math.max(.042,Math.min(A.fixed?Infinity:A.mass,B.fixed?Infinity:B.mass)*.112))continue;
   this.last.set(e.id,this.clock);
   filtered.push({...e,where,dir,speed})
  }
  filtered.sort((x,y)=>y.j-x.j||x.A.serial-y.A.serial||x.B.serial-y.B.serial);
  for(let {A,B,j,where,dir,speed}of filtered){
   if(A.retired||B.retired)continue;
   const target=A.fixed||A.surface&&!B.surface||B.info?.driver?A:B;
   const other=A===target?B:A;
   const normal=target===A?scale(dir,-1):dir;
   const impulse=Math.min(j,1e5);
   if(impulse>.16&&speed>.423){
    this.event('impact',where,{id:target.id,other:other.id,material:target.material,source:other.material,normal,
       ...(other.info?.driver?{driver:other.info.driver}:{}),
       impulse,speed,strength:Math.min(5,.214*Math.sqrt(impulse*speed))})
   }
   if(target.terrain)this.dent(where,impulse*Math.abs(normal[2]),other.radius);
   if(!A.surface&&!B.surface)continue;
   this.stats.impactSteps++;
   for(let [hit,source,vec]of [[A,B,scale(dir,-1)],[B,A,dir]]){
    if(!hit.surface||hit.retired||source.retired)continue;
    source.closing=speed;
    let rad=Math.max(hit.surface.spacing*.751,Math.min(hit.surface.spacing*1.96,source.radius*.941));
    this.breakAt(hit,where,vec,impulse,rad,source)
   }
  }
 }
 sample(t,final=false){
  if(this.hydro)for(let layer of this.hydro.values())layer.sample(t);
  if(this.textiles)for(let cloth of this.textiles)cloth.sample(t);
  for(let m of this.live){
   if(m.resting&&!final&&m.b.isSleeping())continue;
   let p=pos(m.b),q=rot(m.b);
   if(m.resting&&m.b.isSleeping()===false&&t>1/this.fps){
    // Preserve holds across a later wake without drifting between the two active ranges.
    const hold=keys=>{let k=keys.at(-1);if(k&&k[0]<t-1/this.fps)keys.push([t-1/this.fps,...k.slice(1)])};
    if(m.parts)for(const c of m.parts)hold(c.keys);else hold(m.keys)
   }
   if(m.parts)for(let c of m.parts)key(c.keys,t,add(p,turn(q,sub(c.center,m.origin))),q);
   else key(m.keys,t,p,q);
   m.resting=m.b.isSleeping()
  }
 }
 result(){
  const config=this.config;
  let count=0,total=0;
  const encode=keys=>{
   total+=keys.length;
   const a=compact(keys,config.translationError??.00052,config.rotationError??.00075);
   count+=a.length;return a
  };
  let panels=this.panels.map(s=>({
   ...s.conf,rotation:s.rotation,spacing:s.spacing,
   cells:s.cells.map(({id,center,poly,area,vertices,faces,neighbours,volume,mass,shrink,tint,keys,release})=>
     ({id,center,poly,area,vertices,faces,neighbours,volume,mass,shrink,tint,release,keys:encode(keys)})),bonds:s.bonds
  }));
  // Motion drivers exist only in the collision scene. Do not render, shade or
  // generate a second set of wakes for their hidden shapes.
  let props=this.props.filter(o=>!o.info.driver).map(o=>{let {track,...info}=o.info;return {...info,keys:encode(o.keys)}});
  const nDrivers=this.props.length-props.length;
  if(nDrivers)this.stats.drivers=nDrivers;
  if(config.surfaceEvents?.length){
   for(let e of config.surfaceEvents){
    if(!['splash','ripple','wake'].includes(e.type)||!this.water.some(x=>x.id===e.pool))throw Error('Invalid water contact');
    number(e.second,'water contact time',0,config.duration??3);vector(e.position,'contact position');
    number(e.radius,'contact size',.001,20);number(e.strength,'contact strength',0,50);
    this.events.push({...e,frame:Math.round(e.second*this.fps)})
   }
   this.events.sort((a,b)=>a.second-b.second)
  }
  const stats={...this.stats,keys:count,sampled:total,
   released:panels.reduce((sum,p)=>sum+p.cells.filter(c=>c.release!==null).length,0),
   failed:panels.reduce((sum,p)=>sum+p.bonds.filter(b=>b.broken!==null).length,0),
   sleeping:[...this.live].filter(m=>m.b.isSleeping()).length};
  const plumes=powder(panels,poseAt,this.fps,config.duration??3,this.water);
  return {version:2,units:'m',fps:this.fps,duration:config.duration??3,panels,props,water:this.water,
          ...(plumes.length?{plumes}:{}),
          ...(this.supports?{supports:this.supports.result()}:{}),
          ...(this.hydro?{fields:Array.from(this.hydro.values(),a=>a.field)}:{}),
          ...(this.textiles?{cloths:this.textiles.map(c=>c.mesh)}:{}),
          statics:this.fixed.map(o=>o.info),terrain:this.terrain?.data(),events:this.events,stats}
 }
 run(){
  this.build();
  const count=Math.round(this.fps*(this.config.duration??3)),sub=this.sim.sub;
  for(let i=0;i<=count*sub;i++){
   this.clock=i*this.dt;
   if(this.terrain)this.terrain.advance(this.clock);
   this.impulses();
   if(this.supports)this.supports.tick();
   if(this.terrain)this.terrain.update(this.R,this.terrainNode.collider);
   if(i%sub===0)this.sample(this.clock,i===count*sub);
   if(i===count*sub)break;
   this.stepStart();
   this.world.step(this.queue);this.stats.steps++;
   this.clock=(i+1)*this.dt;
   this.contacts();
   if(this.textiles)for(let cloth of this.textiles)cloth.step();
   this.stats.maxActive=Math.max(this.stats.maxActive,this.live.size)
  }
  return this.result()
 }
}
async function bake(config){
 validate(config);
 const {fps=30,sub=4,iterations=6,gravity=9.81}=config;
 const sim=await Physics.create({fps},{sub,gravity,iterations:number(iterations,'iterations',1,32)});
 let stage;
 try{stage=new Stage(sim,config);return stage.run()}
 finally{if(stage)stage.queue.free();sim.world.free()}
}
function serialise(data){
 return JSON.stringify(data,(_,x)=>{
  if(x instanceof Float32Array){
   const bytes=new Uint8Array(x.buffer,x.byteOffset,x.byteLength);
   if(typeof Buffer!=='undefined')return Buffer.from(bytes.buffer,bytes.byteOffset,bytes.byteLength).toString('base64');
   const parts=[];
   for(let i=0;i<bytes.length;i+=0x6000)parts.push(btoa(String.fromCharCode(...bytes.subarray(i,i+0x6000))));
   return parts.join('')
  }
  if(typeof x!=='number')return x;
  if(!Number.isFinite(x))throw Error('nonfinite simulation result');
  return Math.round(x*1e7)/1e7
 })
}
module.exports={bake,poseAt,serialise,shore};
if(require.main===module){
 const fs=require('node:fs');
 const source=JSON.parse(fs.readFileSync(process.argv[2],'utf8').replace(/^\uFEFF/,''));
 const start=performance.now();
 bake(source).then(result=>{
  const path=process.argv[3],temp=path+'.'+process.pid+'.part';
  fs.writeFileSync(temp,serialise(result));fs.renameSync(temp,path);
  console.log('Rapier',Math.round(performance.now()-start)+' ms',JSON.stringify(result.stats))
 }).catch(e=>{console.error(e);process.exitCode=1})
}

