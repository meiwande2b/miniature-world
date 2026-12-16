'use strict';
// Resample from immutable clips. FK interpolation transports child heads with
// their parents, while root motion is accumulated across cuts on the timeline.
const Motion3=(()=>{
 const {FPS,clamp,mix,add,sub,scale,turn,yaw,ease,length}=Studio3;
 const {norm,mul,real}=ArmLayer;
 const inv=q=>[q[0],-q[1],-q[2],-q[3]];
 const quat=(a,b,t)=>norm(a.map((x,k)=>x*(1-t)+b[k]*(real(a,b)<0?-t:t)));
 const cache=new Map();
 async function decode(actor,tag,partner=false){
  const key=actor.id+'|'+tag+partner;
  if(!cache.has(key)){
   const data=tag==='team'?actor.team[partner?'secondary':'primary']:actor.clips[tag];
   if(!data)throw Error('模型缺少动作 '+tag);
   cache.set(key,Dynamics.decode(data).then(buf=>new Dynamics.Clip(buf)));
   if(cache.size>20)cache.delete(cache.keys().next().value)
  }
  return await cache.get(key)
 }
 function clone(clip){return Object.assign(Object.create(Dynamics.Clip.prototype),clip,{info:{...clip.info},events:clip.events.slice()})}
 function enc(q,base,Q,h,r,p){
  const d=sub(sub(p,r),turn(Q,h)),D=mul([0,...d],Q);
  const t=32767;
  q[base]=Q[1]*t;q[base+1]=Q[2]*t;q[base+2]=Q[3]*t;q[base+3]=Q[0]*t;
  q[base+4]=D[1]*t*.5;q[base+5]=D[2]*t*.5;q[base+6]=D[3]*t*.5;q[base+7]=D[0]*t*.5
 }
 function plans(parts,list,rig){
  const root=(c,f)=>c.state(clamp(f,0,c.length-1)).root;
  let last=null;
  for(let i=0;i<list.length;i++){
   const cfg=parts[i],p=list[i];
   const {clip}=p;
   p.at=cfg.at;p.end=cfg.at+cfg.frames-1;p.read=new PoseRows(clip,rig);p.cfg=cfg;
   p.src=t=>clamp(cfg.from+clamp(t-p.at,0,p.end-p.at)*cfg.speed,0,clip.length-1);
   p.angle=(last?.angle||0)+cfg.turn;
   p.rotation=yaw(p.angle);
   p.origin=[0,0,0];
   p.pos=a=>add(p.origin,turn(p.rotation,a));
   p.track=t=>p.pos(root(clip,p.src(t)));
   p.transition=last?Math.min(cfg.blend,Math.floor(cfg.frames*.48),Math.max(0,p.at-last.at),Math.floor(last.cfg.frames*.48)):0;
   if(last){
    // Align the incoming root to the previous position at the cut. The exit
    // velocity is eased down if the prior clip ended before the next cue.
    p.origin=sub(last.track(p.at),p.track(p.at));
    if(p.transition>1){
     p.start=Math.max(last.at,p.at-Math.floor(p.transition/2));
     const offset=sub(last.track(p.start),p.track(p.start));
     p.origin=add(p.origin,scale(offset,.32))
    }
   }else if(cfg.action==='haul'){
    p.origin=scale(p.track(0),-1);p.origin[2]=0
   }
   if(last&&p.transition>1&&typeof Transition3!=='undefined')p.bridge=Transition3.prepare(last,p,rig,map);
   last=p
  }
 }
 function readPose(rig,f,get){
  const a=get(Math.floor(f)),t=f-Math.floor(f);
  if(t<.000001)return Object.fromEntries(rig.names.map(k=>[k,a(k)]));
  const b=get(Math.ceil(f));
  return blend(rig,Object.fromEntries(rig.names.map(k=>[k,a(k)])),Object.fromEntries(rig.names.map(k=>[k,b(k)])),t)
 }
 function blend(rig,a,b,t){
  const result={};
  const one=k=>{
   if(result[k])return result[k];
   const pa=a[k],pb=b[k],j=rig.parents[k];
   const R=quat(pa.R,pb.R,t);
   if(!j||j==='Root'||k==='pelvis')return result[k]={R,p:mix(pa.p,pb.p,t)};
   const parent=one(j),A=turn(inv(a[j].R),sub(pa.p,a[j].p)),B=turn(inv(b[j].R),sub(pb.p,b[j].p));
   const mid=mix(A,B,t),d=length(mid);
   const offset=d>.00001?scale(mid,((1-t)*length(A)+t*length(B))/d):mid;
   return result[k]={R,p:add(parent.p,turn(parent.R,offset))}
  };
  for(let k of rig.names)one(k);
  return result
 }
 const map=(p,f,rig)=>{
  const pose=readPose(rig,p.src(f),i=>p.read.read(i));
  for(const k of rig.names){let a=pose[k];a.p=p.pos(a.p);a.R=mul(p.rotation,a.R)}
  return pose
 };
 function partsAt(plans,t){
  let i=0;
  for(let n=1;n<plans.length;n++){
   const p=plans[n];
   if(t<(p.start??p.at))break;
   if(p.transition&&t<(p.bridge?.end??(p.at+p.transition*.5)))return [plans[n-1],p,ease((t-(p.start??p.at))/p.transition)];
   i=n
  }
  return [plans[i],plans[i],0]
 }
 function addBounds(s,f,pose,rig,com){
  let lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity];
  const addPoint=p=>{for(let i=0;i<3;i++){lo[i]=Math.min(lo[i],p[i]);hi[i]=Math.max(hi[i],p[i])}};
  for(let k of rig.names)addPoint(pose[k].p);
  addPoint(add(pose.head.p,turn(pose.head.R,[0,0,rig.height-rig.head.head[2]+.056])));
  lo[2]=Math.min(0,lo[2]);
  s.track.set([...lo,...hi,...com],9*f)
 }
 const mixChannel=(p,f,j,m,s)=>{const i=p.src(f),a=Math.floor(i),b=Math.min(p.clip.length-1,a+1);return s[a*m+j]+(s[b*m+j]-s[a*m+j])*(i-a)};
 function combined(list,rig,n,dim){
  let c=list[0].clip,original=c.solved,untrimmed=list.length===1&&list[0].cfg.action!=='haul'&&list[0].cfg.turn===0&&list[0].cfg.from===0&&list[0].at===0&&list[0].end>=n-1&&list[0].cfg.speed===1&&c.length===n;
  if(untrimmed)return clone(c);
  const output=clone(c);
  output.length=n;output.events=[];output.raw=null;
  const nb=rig.names.length;
  const s=output.solved={...original,root:new Float32Array(n*3),track:new Float32Array(n*9),q:new Float32Array(n*8*nb),shapes:new Float32Array(n*dim),span:1,area:null};
  const support={l:[],r:[]};
  output.info={...c.info,support,frames:n,events:output.events};
  if(c.load)output.load={...c.load,path:new Float32Array(n*7)};
  let previous=null;
  for(let f=0;f<n;f++){
   const [a,b,v]=partsAt(list,f);
   const A=a.clip.state(a.src(f)),B=b.clip.state(b.src(f));
   let pose=map(a,f,rig);
   if(v>0)pose=blend(rig,pose,map(b,f,rig),v);
   const pair=v>0&&b.bridge?Transition3.apply(b.bridge,f,pose,rig):null;
   if(!pair&&(v>0||(!c.load&&!Number.isInteger(a.src(f))))){
    // Prevent the interpolated stance from clipping the floor at a cut.
    let z=Infinity;
    for(const side of ['l','r']){
     const boot='foot_'+side,foot=pose[boot];
     for(const off of rig.soles[side]){
      let toe=off[0]>rig.head['ball_'+side][0]-rig.head[boot][0];
      const key=toe?'ball_'+side:boot;
      const x=add(rig.head[boot],off);
      z=Math.min(z,pose[key].p[2]+turn(pose[key].R,sub(x,rig.head[key]))[2])
     }
    }
    if(z<.001)for(const k of rig.names)if(k!=='Root')pose[k].p[2]+=.001-z
   }
   const root=pose.Root.p;s.root.set(root,f*3);
   rig.names.forEach((k,i)=>enc(s.q,(f*nb+i)*8,pose[k].R,rig.head[k],root,pose[k].p));
   const com=mix(a.pos(A.track.slice(6)),b.pos(B.track.slice(6)),v);
   addBounds(s,f,pose,rig,pair?add(com,pair.shift):com);
   for(let j=0;j<dim;j++){
    let x=mixChannel(a,f,j,dim,a.clip.solved.shapes);
    if(v)x+=(mixChannel(b,f,j,dim,b.clip.solved.shapes)-x)*v;
    s.shapes[f*dim+j]=x
   }
   for(const side of ['l','r']){
    const p=v>=.5?b:a,q=support[side],t=p.src(f);
    if(pair?pair.mask[side]:p.clip.info.support?.[side]?.some(([l,r])=>l<=t&&t<r)){
     if(q.length&&q.at(-1)[1]===f)q.at(-1)[1]++;
     else q.push([f,f+1])
    }
   }
   if(output.load){
    const r=mul(a.rotation,A.load.slice(3)),loc=a.pos(A.load.slice(0,3));
    if(previous&&real(previous,r)<0)for(let i=0;i<4;i++)r[i]*=-1;
    output.load.path.set([...loc,...r],f*7);previous=r
   }
  }
  const joins=list.filter(p=>p.bridge).map(p=>p.bridge);
  output.info.transitions=joins.map(b=>({start:b.start,end:b.end,plant:b.pinned}));
  for(const [i,p] of list.entries()){
   const last=Math.min(p.end,(list[i+1]?.at??n)-1,n-1);
   for(const e of p.clip.events){
    let frame=p.at+(e.second*FPS-p.cfg.from)/p.cfg.speed;
    if(frame<p.at||frame>last)continue;
    if(e.type==='footstep'&&joins.some(b=>frame>b.start&&frame<=b.end))continue;
    output.events.push({...e,position:e.position?p.pos(e.position):undefined,second:frame/FPS,frame:Math.round(frame)})
   }
  }
  for(const b of joins)for(const foot of Object.values(b.setup))for(const e of foot.events)
   if(e.frame>0&&e.frame<n&&!output.events.some(x=>x.type==='footstep'&&x.side===e.side&&Math.abs(x.frame-e.frame)<4))output.events.push(e);
  output.events.sort((a,b)=>a.second-b.second);
  new PoseRows(output,rig).continuous(s.q);return output
 }
 function place(c,rig,pos,degrees){
  if(!degrees&&pos.every(x=>x===0))return c;
  const out=clone(c),rotation=yaw(degrees);
  const coord=p=>add(turn(rotation,p),pos);
  const src=c.solved,rows=new PoseRows(c,rig),nb=rig.names.length;
  const s=out.solved={...src,span:1,area:null,q:new Float32Array(src.q.length),root:new Float32Array(src.root.length),track:new Float32Array(src.track.length)};
  if(c.load)out.load={...c.load,path:new Float32Array(c.load.path.length)};
  for(let f=0;f<c.length;f++){
   const state=c.state(f),t=state.track,root=coord(state.root);
   const get=rows.read(f);s.root.set(root,3*f);
   const data={};
   rig.names.forEach((k,i)=>{
    const a=get(k),R=mul(rotation,a.R),p=coord(a.p);
    data[k]={R,p};enc(s.q,(f*nb+i)*8,R,rig.head[k],root,p)
   });
   addBounds(s,f,data,rig,coord(t.slice(6)));
   if(out.load)out.load.path.set([...coord(state.load.slice(0,3)),...mul(rotation,state.load.slice(3))],7*f)
  }
  out.events=c.events.map(e=>({...e,position:e.position&&coord(e.position)}));out.info.events=out.events;
  rows.continuous(s.q);return out
 }
 function expressions(clip,model,actor){
  const keys=actor.faces.slice().sort((a,b)=>a.frame-b.frame);
  if(actor.face==='source'&&!keys.length)return;
  const morphs=model.info.morphs,blink=morphs.indexOf('blink'),m=morphs.length;
  const s={...clip.solved,shapes:new Float32Array(clip.solved.shapes)};clip.solved=s;
  const selected=LIB.face.morphs.map(k=>[k,morphs.indexOf(k)]).filter(x=>x[1]>=0);
  for(let f=0;f<clip.length;f++){
   let i=keys.findIndex(k=>k.frame>=f);
   const B=keys[i]||keys.at(-1)||{face:actor.face,amount:actor.expression},A=i>0?keys[i-1]:B;
   const w=A===B?0:ease((f-A.frame)/(B.frame-A.frame||1));
   const eye=blink===-1?1:1-s.shapes[f*m+blink]/255;
   for(let [k,j]of selected){
    const at=f*m+j;
    const value=key=>{
     if(key.face==='source')return s.shapes[at];
     let v=LIB.face.presets[key.face][1][k]||0;
     if(['wide','squint','wink_l','wink_r'].includes(k))v*=eye;
     return s.shapes[at]*(1-key.amount)+key.amount*v*255
    };
    s.shapes[at]=value(A)*(1-w)+value(B)*w
   }
  }
 }
 // An unedited split is invisible to evaluation. Merge only contiguous source
 // spans, so fractional trims retain exact root motion, contacts and event times.
 function compact(shots){
  const out=[];
  for(const p of shots.slice().sort((a,b)=>a.at-b.at)){
   const q=out.at(-1);
   if(q&&p.at===q.at+q.frames&&!p.turn&&!p.blend&&p.action===q.action&&
      p.speed===q.speed&&Math.abs(p.from-q.from-q.frames*q.speed)<1.e-6)q.frames+=p.frames;
   else out.push({...p})
  }
  return out
 }
 async function prepare(person,body,n,partner=false){
  const source=LIB.actors.find(a=>a.id===person.model);
  const parts=compact(person.shots);
  const list=await Promise.all(parts.map(async part=>({clip:await decode(source,part.action,partner)})));
  const {rig}=body;
  plans(parts,list,rig);
  let c=combined(list,rig,n,body.info.morphs.length);
  c=place(c,rig,person.position,person.yaw);
  c.raw=null;
  return c
 }
 function style(p,body,clip,partner=false){
  const pigment=LIB.face.irises[p.iris]?.[1];
  body.setFace(null,0,pigment,p.glow);body.garment=DynamicsColor(p.garment);
  if(!partner)expressions(clip,body,p)
 }
 const DynamicsColor=c=>[(c>>16&255)/255,(c>>8&255)/255,(c&255)/255];
 function rigLayer(p,body,base,world,doc,partner=false){
  let clip=clone(base),metrics=null;
  const {rig}=body;
  if(p.reaction!=='off'&&!Studio3.clipsTogether(p)&&typeof Performer3!=='undefined'){
   const options={second:p.second,mode:p.reaction,strength:p.power,morphs:body.info.morphs};
   if(doc.preset==='ice'){options.second=doc.stage.at;options.strength*=doc.stage.grip}
   if(world)options.surface=(x,y,time)=>Environment3.surface(world,x,y,time);
   const collapse=world?.events.find(e=>e.type==='detach'&&e.id==='deck');
   if(doc.preset==='pier'&&p.reaction==='auto'){
    if(!collapse)options.mode='off';
    else options.second=collapse.second
   }
   if(options.mode!=='off'&&options.strength>0){
    const result=Performer3.solve(clip,rig,options);
    clip=result.clip;metrics=result.stats;
    if(result.events?.length)clip.events=result.events;
   }
  }
  if(doc.preset==='relay'&&p.id==='actor1'&&world&&doc.stage.response)
   metrics=new ResponseTrack(clip,rig,world.events).apply(doc.stage.response);
  if(!partner&&p.articulation>0&&!Studio3.clipsTogether(p)&&!Studio3.locked(doc,p)&&typeof Performer3!=='undefined'&&Performer3.articulate){
   const result=Performer3.articulate(clip,rig,{strength:p.articulation,morphs:body.info.morphs});
   clip=result.clip;metrics={...metrics,articulation:result.stats}
  }
  if(!partner&&p.arms.length&&!Studio3.clipsTogether(p))new ArmTrack(clip,rig,body.info.morphs).apply(p.arms);
  style(p,body,clip,partner);
  return {clip,metrics}
 }
 // Temporary left transform during pointer movement. Only two pose rows are
 // visited. The source clip, physics records and saved keys stay immutable.
 function preview(original,before,current){
  const R=yaw(current.yaw-before.yaw),w=R[0],z=R[3];
  const move=p=>add(current.position,turn(R,sub(p,before.position)));
  const result=clone(original);
  result.state=frame=>{
   const data=original.state(frame),{set,a,b}=data;
   const nb=set.q.length/original.length,dim=set.shapes.length/original.length;
   const q=new Float32Array(nb*2),shapes=new Float32Array(dim*2);
   for(let ix=0;ix<2;ix++){
    let row=ix?b:a,p=nb*row,h=ix*nb;
    for(let j=0;j<nb;j+=4){
     let X=set.q[p+j],Y=set.q[p+j+1],Z=set.q[p+j+2],W=set.q[p+j+3];
     q[h+j]=w*X-z*Y;q[h+j+1]=w*Y+z*X;q[h+j+2]=w*Z+z*W;q[h+j+3]=w*W-z*Z
    }
    shapes.set(set.shapes.subarray(dim*row,dim*(row+1)),ix*dim)
   }
   const load=data.load?[...move(data.load.slice(0,3)),...mul(R,data.load.slice(3))]:null;
   return {...data,root:move(data.root),a:0,b:1,set:{...set,q,shapes},load}
  };
  return result
 }
 return {enc,addBounds,preview,compact,prepare,style,rigLayer,clone,expressions,cache,decode,place,combined,plans}
})();

