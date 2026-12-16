'use strict';
// An event-based coverage pass. Let turns and kicks play uncut. Insert one
// short hand detail only if the sequence still shows both pairs of feet
// for at least four fifths of the running time.
const Coverage4=(S=>{
 const rad=Math.PI/180,clamp=(x,a=0,b=1)=>Math.min(b,Math.max(a,x)),mix=(a,b,u)=>a+(b-a)*u;
 function cuts(p,full){
  let changes=[{start:0,view:'wide'}],detail=0;
  const push=(start,view)=>{
   const old=changes.at(-1);
   if(start-old.start>=32&&p.frames-start>=32){changes.push({start,view});return true}
   return false
  };
  if(!full)for(let part of p.seq){
   if(part.kind==='wheel'&&changes.at(-1).view!=='hands')push(Math.max(0,part.start-3),'turn');
   if(part.kind==='flurry'&&part.n>=36&&part.n<=p.frames*.2&&!detail&&p.frames-part.end>44){
    if(push(part.start+1,'hands')){detail=part.n-2;push(part.end-1,'advance')}
   }
   if((part.kind==='drive'||part.kind==='rush')&&part.start-changes.at(-1).start>96)push(part.start-3,'advance')
  }
  return changes.map((c,i)=>({...c,end:changes[i+1]?.start??p.frames}))
 }
 function at(p,f){
  const e=p.seq.find(v=>f<=v.end)??p.seq.at(-1);
  let u=clamp((f-e.start)/e.n);
  const smooth=u*u*(3-2*u);
  u=mix(u,smooth,e.kind==='rush'?.17:.47);
  let x=mix(e.a.x,e.b.x,u),y=mix(e.a.y,e.b.y,u),g=mix(e.a.g,e.b.g,u);
  const delta=t=>Math.sin(Math.PI*u)**2*t*(e.who?-1:1);
  if(e.kind==='high')x+=delta(.239);
  if(e.kind==='wheel')x+=delta(.111);
  if(e.kind==='drive')x+=delta(.034);
  const a=p.angle*rad;
  return {point:[p.origin+Math.cos(a)*x-Math.sin(a)*y,p.depth+Math.sin(a)*x+Math.cos(a)*y],g}
 }
 function camera(doc,p,shot,id){
  const {start,end,view}=shot,span=end-start,close=view==='hands';
  // Lens changes occur only at edits. Centre the action, keeping the
  // world line visible as the pair travels through the hall.
  const [a,b,z,angle,lens,width]={
   wide:[-69,-84,.917,5.2,45,4.14],turn:[-111,-102,.907,2.6,49,4.21],
   hands:[-111,-117,1.193,3.42,57,2.78],advance:[-88,-103,.923,4.5,48,4.208],
   master:[-79,-90,.921,5.21,47,4.255]
  }[view];
  const samples=new Set([start,end-1]);
  for(let e of p.seq){
   for(let f of [e.start,Math.round((e.start+e.end)/2),e.end])
    if(f-start>6&&end-f>6)samples.add(f)
  }
  const keys=Array.from(samples).sort((x,y)=>x-y).map(f=>{
   const u=clamp((f-start)/Math.max(1,span-1)),q=at(p,f),pan=[...q.point,z];
   let yaw=mix(a,b,u)+p.angle,pitch=angle+.71*Math.cos(Math.PI*u);
   let dist=(width+Math.max(0,q.g-1.52)*.43-(close?.065:.093)*Math.sin(u*Math.PI))*lens/36;
   if(view==='turn')pan[2]+=.021*Math.sin(Math.PI*u);
   return {frame:f,yaw:yaw*rad,pitch:pitch*rad,dist,mm:lens,focus:0,pan}
  });
  let {frame,...first}=keys[0];
  return {...doc.camera,...first,keys,anchor:'world',framing:'off',tracking:1,fstop:close?2.31:1.73,scale:close?1.415:2.27}
 }
 function film(doc,{fps=60,master=false}={}){
  const p=S.plan(doc.linePlan);
  const plan=master?[{view:'master',start:0,end:p.frames}]:cuts(p,false);
  const files=plan.map((shot,i)=>{
   const label=('0'+(i+1)).slice(-2)+' · '+({wide:'进逼',turn:'回身',hands:'短打',advance:'退线',master:'全身'}[shot.view]);
   const d=structuredClone(doc);
   d.name=label;d.camera=camera(d,p,shot,i);
   d.frame=Math.round(shot.start+.435*(shot.end-shot.start));
   d.effects.shutter=shot.view==='hands'?.274:.286;
   return {name:label+'.mw4.json',doc:d}
  });
  const reel={format:'MiniatureReel',version:4,fps,shots:plan.map((s,i)=>({file:files[i].name,
     in:Math.round(s.start*fps/30),out:Math.round(s.end*fps/30)})),gainDb:1.4};
  return {files,reel}
 }
 return {cuts,camera,film}
})(typeof Score4!=='undefined'?Score4:require('./score.js'));
if(typeof module!=='undefined'&&module.exports)module.exports=Coverage4;

