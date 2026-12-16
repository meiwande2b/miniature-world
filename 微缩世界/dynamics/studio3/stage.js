'use strict';
const Stage3=(()=>{
 const {FPS,rad,copy,add,sub,mix,scale,length,turn,yaw,clamp,ease}=Studio3;
 const {Geometry,Rigid,Body}=Dynamics;
 const dedup=events=>events.slice().sort((a,b)=>a.second-b.second);
 const active=u=>u.visible!==false&&!u.hidden;
 function probes(actor,part='feet'){
  const {base,body,person}=actor,rig=body.rig;
  const rows=new PoseRows(base,rig),h=rig.height/1.812,result=[];
  function addDriver(name,bone,offset,radius){
   const track=[];
   for(let f=0;f<base.length;f++){
    const {p,R}=rows.read(f)(bone),point=add(p,turn(R,offset));
    track.push([f/FPS,...point.map(x=>Math.round(x*1.e6)/1.e6),1,0,0,0])
   }
   result.push({id:person.id+'.'+name,driver:name,shape:'ball',radius,material:name.startsWith('palm')?'hand':'sole',
     mass:3,track,friction:.61,restitution:.062})
  }
  for(let s of ['l','r']){
   const k='foot_'+s,b='ball_'+s,r=rig.head[k],d=sub(rig.head[b],r),off=rig.soles[s],x=off.map(v=>v[0]),z=Math.min(...off.map(v=>v[2]));
   for(let [tag,p,q,hole]of [['heel_',Math.min(...x)+.043*h,.042*h,k],['arch_',d[0]*.5,.047*h,k],['toe_',Math.max(...x)-.041*h,.042*h,b]]){
    const point=[p,d[1]*(p/Math.max(.01,d[0])),z+q+.005*h];
    addDriver(tag+s,hole,hole===b?sub(point,d):point,q)
   }
   if(part==='hands'){
    const name='hand_'+s;
    addDriver('palm_'+s,name,scale(sub(rig.head['middle_01_'+s]||rig.tail[name],rig.head[name]),.694),.045*h)
   }
  }
  return result
 }
 function sceneSpec(doc,actors){
  const opts={...doc.stage,duration:doc.frames/FPS,fps:FPS};
  let spec={fps:FPS,duration:opts.duration,panels:[],props:[],statics:[],water:[],sub:5};
  const contacts=actors.flatMap(a=>a.base.events.map(e=>({...e,actor:a.person.id})));
  switch(doc.preset){
   case 'pier':{
    spec=Environment3.deck(opts);
    spec=Environment3.placeLoad(spec,contacts);
    break
   }
   case 'tower':spec=Environment3.tower(opts);break;
   case 'soil':spec=Terrain3.scene(doc,actors);break;
   case 'tank':spec=Environment3.tank(opts);break;
   case 'sail':spec=Environment3.sail(opts);break;
   case 'route':spec.statics.push({id:'platform',size:[opts.length,2.19,opts.rise],position:[opts.x,0,opts.rise*.5],walkable:true,round:.006,color:0x678589});break;
   case 'ice':spec.statics.push({id:'sheet',appearance:'ice',size:[11.,2.21,.019],position:[3.96,0,-.008],walkable:true,color:0x87b6c3});break;
   case 'relay':
    spec=copy(LIB.relay.simulation);
    spec.props[0].mass=opts.ball;spec.props[0].position[1]+=opts.line;spec.panels[0].strength=opts.strength;
    if(!actors.some(a=>a.person.id==='actor1')){
     spec.props=spec.props.filter(o=>!o.driver);spec.surfaceEvents=[]
    }
    if(doc.frames!==99)spec.surfaceEvents=(spec.surfaceEvents||[]).filter(e=>e.second<opts.duration);
    break
  }
  spec.duration=opts.duration;spec.fps=FPS;
  for(const k of ['statics','props','panels','water','cloths'])spec[k]??=[];
  if(spec.loads)spec.loads=spec.loads.filter(x=>x.second<opts.duration);
  if(!doc.effects.water){spec.water=[];spec.surfaceEvents=[]}
  if(spec.water.length&&doc.preset!=='relay'&&Environment3.footWater)spec=Environment3.footWater(spec,contacts);
  for(const unit of doc.units.filter(active)){
   const {kind,id,size:d,position:p,color,yaw:angle}=unit;
   const R=yaw(angle);
   if(kind==='wall'){
    const type=unit.mode;
    let panel={id,center:[...p],size:[d[1],d[2]],material:type,color,depth:d[0],strength:unit.bond,anchors:['bottom'],
          u:turn(R,[0,-1,0]),v:[0,0,1],seed:343,block:[Math.max(.23,d[1]/12),Math.max(.142,d[2]/14)]};
    if(type==='glass'){panel.pieces=68;panel.anchors=['left','right','bottom']}
    if(type==='timber')panel.block=[d[1],.162];
    spec.panels.push(panel);continue
   }
   if(kind==='platform'){
    spec.statics.push({id,size:d,position:p,rotation:R,color,walkable:true,round:.004});continue
   }
   if(kind==='flag'){
    const [w,h,z]=d;
    const origin=add(p,turn(R,[-w*.5+.021,0,z*.49]));
    spec.cloths.push({id,origin,across:turn(R,[w,0,0]),down:[0,0,-w*.6],wind:turn(R,[unit.wind,.38*unit.wind,.075]),
      nx:23,ny:15,pin:'left',mass:.17,tension:1.,color,trim:0xfbf1d2,pattern:'signal',feedback:1});continue
   }
   if(Studio3.isProp(unit)&&unit.mode==='dynamic'){
    const shape=kind==='ball'?'ball':'box';
    spec.props.push({id,shape,position:p,size:d,radius:kind==='ball'?d[0]*.5:undefined,mass:unit.mass,color,
      rotation:R,velocity:unit.velocity,activate:unit.release,appearance:kind==='box'?'plain':'trim',
      friction:.61,restitution:shape==='ball'?.417:.123,material:shape==='ball'?'rubber':'resin',round:.009})
   }
  }
  if(LIB.major===4)Props4.physics(spec,actors);
  if(spec.props.length||spec.cloths.length){
   for(let o of doc.units.filter(active)){
    if(Studio3.isProp(o)&&o.mode!=='dynamic'&&!o.keys?.length){
     spec.statics.push({id:o.id,size:o.size,position:o.position,rotation:yaw(o.yaw),shape:o.kind==='ball'?'ball':'box',
        radius:o.size[0]*.5,color:o.color,round:.009,walkable:false,decorated:true})
    }
   }
   for(let a of actors)if(a.person.contact&&!a.partner&&!Studio3.locked(doc,a.person))spec.props.push(...probes(a,a.person.contact))
  }
  return spec
 }
 class Solver{
  constructor(){this.next=0;this.pending=new Map();this.cache=new Map();this.bytes=0}
  async open(){
   const url=URL.createObjectURL(new Blob([await Dynamics.decode(WORKER_CODE)],{type:'application/javascript'}));
   try{
    const w=this.worker=new Worker(url);
    w.onmessage=e=>{
     let {token,error}=e.data,task=this.pending.get(token);
     if(!task)return;
     this.pending.delete(token);
     if(error)task.reject(Error(error));
     else task.resolve(e.data)
    };
    w.onerror=e=>{for(let p of this.pending.values())p.reject(Error(e.message));this.close()}
   }finally{URL.revokeObjectURL(url)}
  }
  async solve(input){
   if(!this.worker)await (this.ready??=this.open());
   const key=JSON.stringify(input);
   if(this.cache.has(key)){
    let v=this.cache.get(key);this.cache.delete(key);this.cache.set(key,v);
    return {...v,cached:true}
   }
   const token=++this.next;
   const result=await new Promise((resolve,reject)=>{
    this.pending.set(token,{resolve,reject});this.worker.postMessage({token,config:input})
   });
   result.bytes=[...result.fields,...(result.cloths||[])].reduce((a,b)=>a+b.packed.byteLength,0)+key.length*2+260000;
   if(!this.cache.has(key)&&result.bytes<64e6){
    this.cache.set(key,result);this.bytes+=result.bytes;
    while(this.cache.size>6||this.bytes>70e6){
     let k=this.cache.keys().next().value;this.bytes-=this.cache.get(k).bytes;this.cache.delete(k)
    }
   }
   return result
  }
  close(){
   this.worker?.terminate();this.worker=null;this.ready=null;
   for(let p of this.pending.values())p.reject(Error('物理任务已取消'));
   this.pending.clear();this.cache.clear();this.bytes=0
  }
 }
 function buildAnchor(actor){
  const s=actor.clip.solved,rows=new PoseRows(actor.clip,actor.body.rig);
  let p=Array.from({length:actor.clip.length},(_,n)=>rows.read(n)('pelvis').p);
  const z0=actor.body.rig.head.pelvis[2];
  return p.map((v,i)=>{
   let a=[0,0,0],t=0;
   for(let k=-8;k<=8;k++){
    const w=Math.exp(-k*k*.041),x=p[clamp(i+k,0,p.length-1)];
    t+=w;for(let j=0;j<3;j++)a[j]+=w*x[j]
   }
   return [a[0]/t,a[1]/t,(a[2]/t-z0)*.674+actor.person.position[2]*.326]
  })
 }
 function curve(keys,n,base,fn){
  if(!keys?.length)return base;
  const j=keys.findIndex(a=>a.frame>=n),b=keys[j]||keys.at(-1),a=j>0?keys[j-1]:b;
  return a===b?fn(b):fn(a)+(fn(b)-fn(a))*ease((n-a.frame)/(b.frame-a.frame))
 }
 function camTrack(c){
  const path=new CameraTrack();
  for(let v of c.keys.slice().sort((a,b)=>a.frame-b.frame))path.set(v.frame,v);
  return path
 }
 const angle=(a,b,t)=>a+Math.atan2(Math.sin(b-a),Math.cos(b-a))*t;
 class Stage{
  constructor(canvas,evaluateOnly=false){
   this.canvas=canvas;this.evaluateOnly=evaluateOnly;
   this.world=new Dynamics.World(canvas,{shadow:2048});
   this.film=new DynamicsFilm(this.world);
   this.solver=new Solver();this.revision=0;this.actors=[];
   this.lookId=null;this.meshBuffers=new Map();this.media=[];this.preview=true;this.materials=new Map()
  }
  get time(){return this.world.time||0}
  async model(actor){
   const item=LIB.actors.find(a=>a.id===actor);
   if(!this.meshBuffers.has(actor))this.meshBuffers.set(actor,Dynamics.decode(item.mesh));
   const body=await Body.create(this.world.g,await this.meshBuffers.get(actor));
   if(LIB.major===4)Surface4.register(body,await this.meshBuffers.get(actor));
   body.assetId=actor;return body
  }
  async setup(doc){
   Studio3.validate(doc);
   const n=++this.revision;
   // Keep bodies of unchanged cast members across edits without leaking
   // textures. Only commit a complete solve to the current generation.
   const list=[],made=[];
   const old=new Set(this.actors.map(a=>a.body));
   const acquire=async id=>{
    const existing=Array.from(old).find(x=>x.assetId===id);
    if(existing){old.delete(existing);return existing}
    const b=await this.model(id);made.push(b);return b
   };
   try{
    for(let person of doc.units.filter(u=>u.kind==='human'&&active(u))){
     const duo=person.shots[0].action==='team',actor=LIB.actors.find(a=>a.id===person.model);
     for(let partner of duo?[false,true]:[false]){
      const body=await acquire(partner?actor.team.partner:actor.id);
      if(n!==this.revision)return false;
      const key=JSON.stringify([person.id,person.shots,person.yaw,person.position,doc.frames,person.model,partner]);
      const previous=this.actors.find(a=>a.key===key);
      const base=previous?.base||await Motion3.prepare(person,body,doc.frames,partner);
      list.push({person,partner,body,base,key,model:body.assetId});
      if(n!==this.revision)return false
     }
    }
    const input=sceneSpec(doc,LIB.major===4?Studio4.drivers(doc,list):list);
    const result=await this.solver.solve(input);
    if(n!==this.revision)return false;
    for(let a of list){
     if(a.preSolved){
      const {clip,motion4,metrics}=a.preSolved;
      Object.assign(a,{clip,motion4,metrics});
      Motion3.style(a.person,a.body,Motion3.clone(a.base),a.partner)
     }else Object.assign(a,Motion3.rigLayer(a.person,a.body,a.base,result.scene,doc,a.partner));
    }
    if(LIB.major===4)Studio4.solve(doc,list,result.scene);
    for(const a of list)a.anchor=buildAnchor(a);
    const w=this.world;
    w.cast=[];w.actor=null;
    old.forEach(b=>b.close());
    made.length=0;
    this.scatter?.close();this.scatter=null;
    const view={...result.scene,statics:result.scene.statics.filter(o=>!o.decorated)};
    if(LIB.major===4)view.props=view.props.filter(o=>!o.decorated);
    w.showScene(view,result.fields);
    this.input=input;this.data=result;
    this.actors=list;this.doc=doc;
    if(list.length){
     w.attachBody(list[0].body);
     w.setPerformer(list[0].clip,list.slice(1));
     // A prop track leads the primary cast member. Additional independent
     // cargo clips own their own rigid geometry.
     list.forEach((a,i)=>{
      if(!i||!a.clip.load)return;
      const g=new Geometry(),id=g.object([0,0,0,1,0,0,0]);
      g.crate(a.clip.load.size,0xec892d,a.clip.load.rail);
      const mesh=new Rigid(w.g,g);w.meshes.push(mesh);a.cargo={mesh,id,geo:g}
     })
    }
    if(LIB.major===4)Studio4.attach(this);
    this.textiles=(result.cloths||[]).map(c=>new Textile3(w,c,FPS));
    w.meshes.push(...this.textiles);
    this.dress=Props3.setDress(doc);
    if(this.dress){this.backdrop=new Rigid(w.g,this.dress);w.meshes.push(this.backdrop)}
    this.hats=[];
    for(let human of list){
     if(human.person.hat&&human.person.hat!=='none'&&!human.partner&&human.body.rig.head.head){
      const h=Props3.helmet(human);
      h.rigid=new Rigid(w.g,h.geo);h.body=human.body;w.meshes.push(h.rigid);this.hats.push(h)
     }
    }
    this.placed=Props3.objects(doc);
    if(this.placed.geo){this.placed.rigid=new Rigid(w.g,this.placed.geo);w.meshes.push(this.placed.rigid)}
    this.scatter=new Effects3.Scatter(w,doc);
    w.afterDraw=(cam,opt)=>this.scatter?.draw(cam,opt);
    this.nodes=new Map(list.filter(a=>!a.partner).map(a=>[a.person.id,a]));
    this.events=dedup([...list.flatMap(a=>a.clip.events.map(e=>({...e,actor:a.person.id}))),...result.scene.events,
     ...doc.units.filter(o=>o.kind==='vfx'&&active(o)).map(u=>({type:u.mode,position:u.position,second:u.start/FPS,frame:u.start,strength:.58}))]);
    this.update(doc);
    return true
   }finally{
    for(let b of made)b.close()
   }
  }
  update(doc){
   this.doc=doc;
   this.clock=new ShotClock(doc.frames,FPS,doc.tempo);
   this.track=camTrack(doc.camera);
   const w=this.world,key=JSON.stringify(doc.look);
   if(this.lookId!==key){
    if(typeof Cinema3!=='undefined')(this.evaluateOnly?Cinema3.evaluate:Cinema3.apply)(w,doc.look);
    this.lookId=key;w.invalid=true
   }
   this.props=doc.units.filter(o=>active(o)&&this.placed.ids[o.id]!==undefined);
   this.lamps=doc.units.filter(o=>active(o)&&['light','lamp'].includes(o.kind)).slice(0,8);
   this.preview=true;
   this.framing=typeof Framing3==='undefined'?null:Framing3.prepare(this)
  }
  pose(frame){
   const c=this.doc.camera;
   if(!c.keys.length||!this.preview)return Studio3.poseOf(c);
   return {...this.track.get(frame),mm:curve(c.keys,frame,c.mm,k=>k.mm),focus:curve(c.keys,frame,c.focus,k=>k.focus)}
  }
  keyPose(frame){
   const p=this.pose(frame);
   if(!this.framing||!this.preview)return p;
   // Record the composed camera in the original key coordinate system.
   // Keep a zero focus control automatic when a new key is inserted.
   const cam=this.camera(frame);
   return {...p,pan:sub(cam.aim,this.anchor(frame)),dist:length(sub(cam.eye,cam.aim))}
  }
  anchor(frame){
   const d=this.doc,c=d.camera;
   const subject=this.nodes.get(c.anchor);
   if(subject){
    const i=Math.floor(frame),get=a=>mix(a.anchor[i],a.anchor[Math.min(i+1,d.frames-1)],frame-i);
    const pair=this.actors.find(a=>a.partner&&a.person.id===c.anchor);
    let p=get(subject);if(pair)p=mix(p,get(pair),.5);
    const start=pair?mix(subject.anchor[0],pair.anchor[0],.5):subject.anchor[0];
    return mix(start,p,c.tracking)
   }
   if(c.anchor==='world')return [0,0,0];
   const obj=Studio3.subject(d,c.anchor);
   const prop=this.data.scene.props.find(v=>v.id===c.anchor);
   if(prop)return Dynamics.sample(prop.keys,frame/FPS,[...prop.position,...prop.rotation]).slice(0,3);
   return obj?Props3.transform(obj,frame).slice(0,3):[0,0,0]
  }
  camera(frame,override=null){
   const c=this.doc.camera,p=override||this.pose(frame),pan=this.anchor(frame);
   const h=Math.cos(p.pitch),d=p.dist;
   const aim=add(pan,p.pan);
   const eye=add(aim,scale([Math.cos(p.yaw)*h,Math.sin(p.yaw)*h,Math.sin(p.pitch)],d));
   const span=clamp(d*1.1,3.75,37);
   const cam={eye,aim,mm:p.mm,focus:p.focus||0,fstop:c.fstop,scale:c.scale,span,shadow:aim};
   return this.framing&&this.preview&&!override?this.framing(frame,p,cam):cam
  }
  seek(frame){
   const f=clamp(frame,0,this.doc.frames-1),t=f/FPS,w=this.world;
   w.seekScene(t);
   for(let c of this.textiles)c.sampleAt(t);
   if(this.placed.rigid){
    const x={};for(let o of this.props)x[this.placed.ids[o.id]]=Props3.transform(this.override?.id===o.id?this.override:o,f);
    if(this.placed.rigid.seek(t,x))w.invalid=true
   }
   for(let k of this.hats)if(k.rigid.seek(t,{[k.id]:Props3.headPose(k.body)}))w.invalid=true;
   for(let a of this.actors)if(a.cargo&&a.cargo.mesh.seek(t,{1:a.clip.state(f).load}))w.invalid=true;
   if(LIB.major===4)Studio4.seek(this,f);
   if(typeof Cinema3!=='undefined'){
    const lamps=this.lamps.map(o=>Props3.light(this.override?.id===o.id?this.override:o,f));
    if(LIB.major===4)lamps.push(...Workshop4.lights(this,f));
    Cinema3.lights(w,lamps)
   }
   const cam=this.camera(f);cam.focus=typeof Cinema3!=='undefined'&&Cinema3.focus?Cinema3.focus(w,cam):cam.focus||length(sub(cam.eye,cam.aim));return cam
  }
  capture(i,w=this.canvas.width,h=this.canvas.height,samples=1,shutter=this.doc.effects.shutter,outputFPS=FPS){
   const c=this.canvas,fx=this.doc.effects;
   if(c.width!==w||c.height!==h){c.width=w;c.height=h}
   const get=u=>this.seek(this.clock.physical(clamp((i+u)/outputFPS,0,this.clock.end))*FPS);
   return this.film.render(get,{samples,shutter,dof:fx.dof,ao:fx.ao,effects:fx.dust})
  }
  close(){
   this.revision++;this.scatter?.close();this.solver.close();this.film.close();this.world.close();this.meshBuffers.clear()
  }
 }
 return {Stage,Solver,sceneSpec,probes,active}
})();

