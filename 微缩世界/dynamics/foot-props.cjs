'use strict';
// Bridge the matrix-based motion.cjs cast to the existing contact solver and torso response.
// Inputs are final skin palettes in metres, not a separate gait curve or root proxy.
const {keys,restPoints,clip,matrix,mul}=require('../motion.cjs');
const {bake,poseAt}=require('./impact.cjs');
const BodyResponse=require('../../WebGL2/body-response.js');
const mix=(a,b,u)=>a.map((x,i)=>x+(b[i]-x)*u);
const transform=(m,p)=>[0,1,2].map(j=>p[0]*m[j]+p[1]*m[4+j]+p[2]*m[8+j]+m[12+j]);
function joint(M,k){return transform(M[keys.indexOf(k)],restPoints[k])}
function vertex(M,v){
 return mix(transform(M[v[9]],v),transform(M[v[10]],v),v[11])
}
const names=keys.map(k=>k==='Head'?'head':k);
const parents=Object.fromEntries(clip('rest').nodes.map(({par},i)=>[names[i],names[par]||null]));
// Fit the proxies to the actual shoe mesh, including its blended toe weights.
function probes({id,poses,verts},fps){
 const result=[];
 const add=(name,r,fn)=>result.push({id:id+'.'+name,driver:name,shape:'ball',mass:3,
  friction:.32,restitution:.025,material:'sole',radius:r,track:poses.map((M,i)=>[i/fps,...fn(M),1,0,0,0])});
 for(let side of ['l','r']){
  const ft='foot_'+side,tip='ball_'+side,leg='calf_'+side;
  const shoe=verts.filter(v=>[keys.indexOf(ft),keys.indexOf(tip)].includes(v[9]));
  if(!shoe.length)throw Error(id+': missing shoe vertices for '+ft);
  const a=restPoints[ft],dir=restPoints[tip].map((x,j)=>x-a[j]),len=Math.hypot(...dir.slice(0,2));
  const axis=dir.map(x=>x/len),x=shoe.map(v=>axis[0]*(v[0]-a[0])+axis[1]*(v[1]-a[1]));
  const lo=Math.min(...x),hi=Math.max(...x);
  const scale=Math.hypot(...poses[0][keys.indexOf(ft)].slice(0,3));
  for(const [tag,at,r] of [['heel',lo+.049,.075],['arch',(lo+hi)*.5,.082],['toe',hi-.042,.071]]){
   const samples=shoe.filter((v,j)=>Math.abs(x[j]-at)<.066);
   if(!samples.length)throw Error('Cannot measure '+id+' '+tag);
   add(tag+'_'+side,r*scale,M=>{
    const cloud=samples.map(v=>vertex(M,v));
    return [0,1,2].map(j=>{let z=cloud.map(p=>p[j]);return .5*(Math.min(...z)+Math.max(...z))});
   })
  }
  // Tall obstacles also contact the ankle and lower shin.
  for(let [name,u,r] of [['ankle',.069,.083],['shin',.325,.086],['calf',.605,.09],['knee',.87,.089]])
   add(name+'_'+side,r*scale,M=>mix(joint(M,ft),joint(M,leg),u));
 }
 return result
}
function response({id,poses,height=1.8},events,fps,gain=1){
 const anchors=Object.fromEntries(BodyResponse.pivots.map(k=>[k,poses.map(m=>joint(m,k==='head'?'Head':k))]));
 const centres=poses.map((m,i)=>mix(joint(m,'pelvis'),anchors.spine_03[i],.34));
 const pulses=events.filter(e=>e.driver&&e.other===id+'.'+e.driver).map(e=>{
  const driver=e.driver.replace(/^(ankle|shin|calf)_/,'knee_');
  return {...e,other:id+'.'+driver,driver}
 });
 const result=BodyResponse.solve({fps,height,names,parents,centres,anchors,events:pulses,performer:id,options:{gain}});
 const changes={};
 for(const [index,group] of result.rows){
  const row=changes[index]=[];
  for(const [k,{q,t}] of Object.entries(group)){
   const delta=matrix(t,[q[1],q[2],q[3],q[0]],[1,1,1]);
   row.push([result.groups[k].map(n=>names.indexOf(n)),delta])
  }
 }
 return {changes,stats:result.stats}
}
function apply(M,row){
 if(row)for(let [ids,m] of row)for(let i of ids)M[i]=mul(m,M[i]);
 return M
}
async function interact({actors,props,statics=[],fps,sub=6,gain=1,ground=0}){
 const n=actors[0]?.poses.length;
 if(!Number.isFinite(fps)||fps<=0||!n||n<2||actors.some(a=>a.poses.length!==n))throw Error('Need synchronized poses and a positive fps');
 const spec={fps,sub,duration:(n-1)/fps,iterations:9,ground,statics,props:props.concat(actors.flatMap(a=>probes(a,fps)))};
 const replay=await bake(spec);
 replay.responses=Object.fromEntries(actors.map(a=>[a.id,response(a,replay.events,fps,gain)]));
 return replay
}
module.exports={probes,interact,apply,poseAt,vertex,joint};
