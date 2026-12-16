'use strict';
// A geometry packet has fixed topology and a separate optional rigid track.
const StudioBake=(()=>{
 const base64=u=>{
  const data=new Uint8Array(u.buffer,u.byteOffset,u.byteLength);
  if(data.toBase64)return data.toBase64();
  let s='';for(let i=0;i<data.length;i+=16384)s+=String.fromCharCode(...data.subarray(i,i+16384));
  return btoa(s)
 };
 function topology(g){
  return {vertices:base64(new Float32Array(g.verts)),indices:base64(new Uint32Array(g.ids)),nodes:g.poses.map(o=>o.rest)}
 }
 function jsonData(value){
  return JSON.stringify(value,(k,v)=>ArrayBuffer.isView(v)?base64(v):v)
 }
 function cameraPath(stage,hats=[]){
  const lens=[];
  for(let i=0;i<stage.doc.frames;i++){
   const s=stage.seek(i);
   lens.push([...s.eye,...s.aim,s.mm,s.focus]);
   for(const [j,h] of stage.hats.entries())hats[j]?.keys[1].push(Props3.headPose(h.body))
  }
  return lens
 }
 function drape(body,n){
  const sim=body.wardrobe?.sim;
  if(!sim)return;
  const {controls,preset}=sim.stats(),stride=controls*3,offsets=new Int16Array(n*stride);
  for(let i=0;i<n;i++)sim.controls(i,offsets.subarray(i*stride,(i+1)*stride));
  return {version:1,controls,preset,frames:n,source:body.info.layers.find(x=>x.role==='fabric').source,offsets:base64(offsets)}
 }
 function actorPacket(a,doc){
  const {clip,body,person,partner,model,metrics}=a;
  const {rig,info}=body,rows=new PoseRows(clip,rig),n=clip.length,j=rig.names.length;
  const data=new Float32Array(n*j*7);
  for(let i=0;i<n;i++){
   const get=rows.read(i);
   for(let k=0;k<j;k++){
    const {p,R}=get(rig.names[k]);
    data.set(p,(i*j+k)*7);data.set(R,(i*j+k)*7+3)
   }
  }
  const settings={...info.model,iris:person.iris,eye_light:person.glow};
  return {name:person.name+(partner?' · 同伴':''),id:person.id,model,settings,garment:person.garment,rig,metrics,
     frames:n,pose:base64(data),morphs:info.morphs,weights:base64(Float32Array.from(clip.solved.shapes,v=>v/255)),
     signature:info.signature,external:!!info.external,support:clip.info.support,events:clip.events,
     drape:drape(body,n)}
 }
 function geometry(stage){
  const sets=[],tracks=[],d=stage.doc;
  // Source keys remain available to tools that work at physical frame rate.
  function track(packet,id,sample){
   packet.keys[id]=Array.from({length:d.frames},(_,f)=>sample(f));
   tracks.push({packet,id,sample})
  }
  if(stage.dress)sets.push({...topology(stage.dress),name:'仓库 · 装卸区'});
  if(stage.placed.geo){
   const p={...topology(stage.placed.geo),keys:{},names:{},name:'布置物件'};
   for(let o of stage.props){
    const ix=stage.placed.ids[o.id];p.names[ix]=o.name;
    if(o.keys.length)track(p,ix,f=>Props3.transform(o,f))
   }
   sets.push(p)
  }
  for(let a of stage.actors){
   const {clip}=a;
   if(!clip.load)continue;
   const g=new Dynamics.Geometry();g.object([0,0,0,1,0,0,0]);
   g.crate(clip.load.size,0xec892d,clip.load.rail);
   const packet={...topology(g),keys:{},name:a.person.name+' · 握持道具'};
   track(packet,1,f=>clip.state(f).load);sets.push(packet)
  }
  if(stage.performanceSet){
   const {geo,moves}=stage.performanceSet;
   const p={...topology(geo),keys:{},names:{},name:'交互道具'};
   for(const m of moves){p.names[m.id]=m.label;track(p,m.id,f=>Props4.at(m,f))}
   sets.push(p)
  }
  const hats=stage.hats.map((h,i)=>({...topology(h.geo),name:'头饰 '+(i+1),keys:{1:[]}}));
  const lens=cameraPath(stage,hats);
  hats.forEach((packet,j)=>tracks.push({packet,id:1,sample:()=>Props3.headPose(stage.hats[j].body)}));
  return {sets:sets.concat(hats),lens,tracks}
 }
 // A local Blender FK interpolation cannot reproduce the world dual-quaternion
 // blend. Only sample the display frames that fall *between* source keys.
 function presentationSamples(stage,actors,tracks,lamps){
  const {clock,doc}=stage;
  if(clock.frames===doc.frames)return;
  const indices=[],times=[],lens=[];
  for(let i=0;i<clock.frames;i++){
   const f=clock.physical(i/doc.fps)*doc.fps;
   if(Math.abs(f-Math.round(f))>1e-7){indices.push(i);times.push(f)}
  }
  if(!indices.length)return;
  const cast=actors.map((a,i)=>{
   const body=stage.actors[i].body,names=a.rig.names,m=a.morphs.length;
   const pose=new Float32Array(times.length*names.length*7),weights=new Float32Array(times.length*m);
   a.presentation={pose,weights};
   return {body,names,m,pose,weights}
  });
  for(const t of tracks){
   t.packet.presentation??={};
   t.packet.presentation[t.id]=[]
  }
  for(const lamp of lamps)if(lamp.positions.length)lamp.presentation=[];
  for(const [i,f] of times.entries()){
   const s=stage.seek(f);
   lens.push([...s.eye,...s.aim,s.mm,s.focus]);
   for(const {body,names,m,pose,weights} of cast){
    const q=body.duals;
    for(let j=0;j<names.length;j++){
     const start=(i*names.length+j)*7,k=body.ids[names[j]]*8;
     pose.set(body.point(names[j]),start);
     pose[start+3]=q[k+3];pose[start+4]=q[k];pose[start+5]=q[k+1];pose[start+6]=q[k+2]
    }
    weights.set(body.keys.subarray(0,m),i*m)
   }
   for(const {packet,id,sample} of tracks)packet.presentation[id].push(sample(f));
   for(const [j,lamp] of lamps.entries())if(lamp.presentation)lamp.presentation.push(Props3.light(stage.lamps[j],f).position)
  }
  return {version:1,indices,lens}
 }
 async function extract(stage,audio){
  const {sets,lens,tracks}=geometry(stage);
  const {doc,data,clock}=stage;
  const actors=stage.actors.map(e=>actorPacket(e,doc));
  const lamps=stage.lamps.map(o=>({...Props3.light(o,0),name:o.name,positions:o.keys.length?
    Array.from({length:doc.frames},(_,i)=>Props3.light(o,i).position):[]}));
  const presentation=presentationSamples(stage,actors,tracks,lamps);
  const scene={...data.scene,statics:data.scene.statics.filter(o=>!o.decorated),fields:data.fields,cloths:data.cloths||[]};
  if(LIB.major===4)scene.props=scene.props.filter(o=>!o.decorated);
  const extras=stage.scatter.batches.map(({o,points})=>({kind:o.mode,name:o.name||'蒸汽',color:o.color,points}));
  const sound=audio?base64(await audio.wav()):null;
  return {doc,scene,sets,lens,actors,presentation,events:stage.events,lamps,extras,sound,cues:audio?.cues||[],count:clock.frames}
 }
 return {base64,topology,jsonData,cameraPath,extract}
})();

