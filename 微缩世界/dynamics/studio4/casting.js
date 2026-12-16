'use strict';
// Measurements of the actor a hand gesture was authored for are persisted
// once. Evaluation maps the *source* track directly to the destination
// skeleton, even after A->B->C->A. Never repeatedly rescale edited keys.
const Casting4=(R=>{
 const {compile,dist,sub,vec,scale,finite3}=R;
 function measure(r,s='r'){
  if(!R.sides.includes(s))throw Error('需要左手或右手');
  const {dim}=compile(r),h=r.head;
  return {height:r.height,shoulder:h['upperarm_'+s].slice(),arm:dim['upperarm_'+s]+dim['lowerarm_'+s],
   leg:dim['thigh_'+s]+dim['calf_'+s],palm:dist(h['hand_'+s],h['middle_01_'+s]||r.tail['hand_'+s]),
   head:Math.max(dist(h.head,r.tail.head),.04*r.height),chest:h.spine_03.slice()}
 }
 function valid(b){
  return b&&finite3(b.shoulder)&&finite3(b.chest)&&
    [b.arm,b.height,b.leg,b.palm,b.head].every(x=>Number.isFinite(x)&&x>.0001&&x<16)
 }
 function relative(t){
  return !!t&&!t.surface&&!t.hold&&(!t.contact||t.contact==='reach')&&
   ['actor','chest','head','motion'].includes(t.space??'actor')
 }
 function bind(t,r,s){
  if(relative(t)&&!t.basis)t.basis=measure(r,s);
  return t
 }
 function remember(u,r){
  for(const s of R.sides)bind(u.performance?.targets?.[s],r,s);
  return u
 }
 function transform(track,r,s,inverse=false){
  if(!relative(track)||!track.basis||track.followBody===false)return p=>p.slice();
  if(!valid(track.basis))throw Error('动作底模尺寸无效');
  let a=track.basis,b=measure(r,s);
  if(inverse)[a,b]=[b,a];
  const type=track.space||'actor';
  if(type==='head')return p=>scale(p,b.head/a.head);
  const factor=b.arm/a.arm;
  if(type==='motion')return p=>scale(p,factor);
  const root=k=>type==='chest'?sub(k.shoulder,k.chest):k.shoulder;
  const A=root(a),B=root(b);
  if(factor===1&&dist(A,B)<1e-12)return p=>p.slice();
  return p=>vec(B,sub(p,A),factor)
 }
 function fit(t,r,s){
  if(!t||!t.keys||!t.basis||!relative(t)||t.followBody===false)return t;
  const f=transform(t,r,s);
  return {...t,keys:t.keys.map(k=>{
   const dst={...k,position:f(k.position)};
   if(k.pole)dst.pole=f(k.pole);
   return dst
  })}
 }
 // Persist goals and the rest-space basis, never a solved array of world
 // matrices. Fabric and hair belong to the receiving character.
 const traits=['fabric','cloth','hair'];
 const single=a=>!!a&&['salute','button','console','stride','stance','rail','flow','landmark'].includes(a.mode)&&
  !a.partner&&!a.routine;
 function keepLayers(next,old){
  for(const k of traits)if(old?.[k]!=null)next[k]=structuredClone(old[k]);
  return next
 }
 function capture(actor,r,frames){
  if(!single(actor?.performance))throw Error('请选用独立的单人表演');
  const performance=structuredClone(actor.performance);
  remember({performance},r);
  for(const key of traits)delete performance[key];
  return {format:'MiniaturePerformance',version:4,fps:30,frames,performance}
 }
 function apply(packet,actor){
  if(packet?.format!=='MiniaturePerformance'||packet.version!==4||packet.fps!==30||
      !Number.isInteger(packet.frames)||packet.frames<1||packet.frames>1800||!single(packet.performance))
   throw Error('需要工作室 4.0 的单人表演文件');
  if(!actor||actor.kind!=='human')throw Error('请选择人物');
  if(['duet','meet'].includes(actor.performance?.mode))throw Error('请先结束双人表演，保留双方的配合关系');
  const next=structuredClone(packet.performance);
  for(const k of traits)delete next[k];
  for(const s of R.sides){
   const t=next.targets?.[s];
   if(relative(t)&&!valid(t.basis))throw Error('缺少原人物尺寸，无法按体型换算目标')
  }
  return keepLayers(next,actor.performance)
 }
 return {measure,valid,relative,bind,remember,transform,fit,single,capture,apply,keepLayers}
})(typeof Rig4!=='undefined'?Rig4:require('./rig.js'));
if(typeof module!=='undefined'&&module.exports)module.exports=Casting4;
