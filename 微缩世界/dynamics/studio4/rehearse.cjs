'use strict';
// Evaluate the real 4.0 skeleton solver without loading a browser, meshes or
// a video model. Distances in this file are diagnostic, not reaction forces.
const D=require('./score.js'),P=require('./perform.js'),C=require('./choreography.js'),R=require('./rig.js'),A=require('./inspect.js');
const round=x=>Math.round(100000*x)/100000;
function outline(doc){
 const q=doc.linePlan,p=C.cueSheet(q),actors=doc.units.filter(u=>u.kind==='human');
 const tracks=D.tracks(q);
 const beats=tracks[0].map((b,j)=>({first:b.first,stop:b.stop,actor:p.seq[j].who,
  action:p.seq[j].kind,roles:[b.title,tracks[1][j].title]}));
 const events=p.cues.map(m=>({frame:m.frame,actor:m.who,part:(m.leg?'foot_':'hand_')+m.s,
  kind:['high','wheel','miss'].includes(m.style)?'pass':'block',phase:m.style}));
 const previewFrames=[...new Set([1,...beats.map(b=>{
  const list=events.filter(t=>t.frame>=b.first&&t.frame<b.stop);
  return (list.length?list[list.length>>1].frame:Math.floor((b.first+b.stop)/2))+1
 }),doc.frames])].sort((a,b)=>a-b);
 return {format:'MiniatureActionPlan',version:4,scope:'schedule',text:p.displayText,frames:doc.frames,fps:30,seconds:round(doc.frames/30),
  parameters:q,actors:actors.map(v=>({id:v.id,model:v.model,name:v.name})),beats,events,previewFrames,
  indexing:'beats and events are 0-based source frames, stop excluded. previewFrames are 1-based for studio4 preview at 30 fps.'}
}
function analyze(doc,rigs){
 const actors=doc.units.filter(u=>u.kind==='human'),report=outline(doc);
 const contexts=actors.map(u=>P.context(rigs[u.model],u,30));
 P.stagePair(contexts,doc.camera);
 const stats=contexts.map((c,i)=>({id:c.u.id,model:c.u.model,name:c.u.name,origin:c.u.position,
   avoidance:c.avoidance??{},inspect:new A.Audit(c.r,{actor:c.u.id,name:c.u.name}),distance:0,peakFootSpeed:0,peakFrame:0,
   lowestCenter:999,lowestFrame:0,highestCenter:0,lift:{l:0,r:0},landings:[],
   supports:{l:[],r:[]},air:[],prev:null}));
 const add=(list,f)=>{
  if(list.length&&list.at(-1)[1]===f)list.at(-1)[1]=f+1;
  else list.push([f,f+1])
 };
 for(let f=0;f<doc.frames;f++){
  const data=P.run(contexts,f);
  for(let i=0;i<actors.length;i++){
   const st=stats[i],c=contexts[i],d=data[i],{p}=d,prev=st.prev;
   st.inspect.inspect(f,p,{...d,screenFace:true});
   const z=R.center(c.r,p)[2];
   if(z<st.lowestCenter){st.lowestCenter=z;st.lowestFrame=f}
   st.highestCenter=Math.max(st.highestCenter,z);
   if(prev)st.distance+=Math.hypot(...R.sub(p.pelvis.p,prev.p.pelvis.p).slice(0,2));
   else st.first=p.pelvis.p;
   let planted=0;
   for(const s of R.sides){
    const key='foot_'+s;
    const locked=d.feet[s]&&!d.feet[s].groundOnly;
    if(locked){
     planted++;add(st.supports[s],f);
     if(prev?.feet[s]?.groundOnly)st.landings.push({frame:f,side:s})
    }
    const height=Math.min(...R.sole(c.r,p,s).map(v=>v[2]))-c.u.position[2];
    st.lift[s]=Math.max(st.lift[s],height);
    // The editor uses a centred velocity, with one-sided differences at
    // the two endpoints. Keep its "go to fastest" button and CLI in sync.
    if(prev){
     const speed=round((st.before?15:30)*R.dist(p[key].p,(st.before??prev).p[key].p));
     if(speed>st.peakFootSpeed){st.peakFootSpeed=speed;st.peakFrame=f-1}
     if(f===doc.frames-1){
      const last=round(30*R.dist(p[key].p,prev.p[key].p));
      if(last>st.peakFootSpeed){st.peakFootSpeed=last;st.peakFrame=f}
     }
    }
   }
   if(!planted)add(st.air,f);
   st.before=prev;st.prev=d
  }
 }
 report.solved=stats.map(st=>{
  const a=st.inspect.report(false);
  return {...a,model:st.model,avoidance:st.avoidance,travelXY:round(st.distance),offsetXY:R.sub(st.prev.p.pelvis.p,st.first).slice(0,2).map(round),
   supports:st.supports,landings:st.landings,noSupport:st.air,
   maximumSoleHeight:{l:round(st.lift.l),r:round(st.lift.r)},
   peakAnkleSpeed:round(st.peakFootSpeed),peakFrame:st.peakFrame,
   centerHeight:[round(st.lowestCenter),round(st.highestCenter)],lowestFrame:st.lowestFrame}
 });
 report.issues=report.solved.reduce((a,b)=>a+b.issues.length,0);
 report.scope='4.0 CPU pose, support and joint checks only. Units m, s. No rendered mesh, clothes or shot framing. Events describe staging and sound timing.';
 report.reviewFrames=[...new Set([...report.previewFrames,...report.solved.flatMap(a=>[a.peakFrame+1,a.lowestFrame+1,...a.issues.map(k=>k.frame+1)])])].sort((x,y)=>x-y);
 return report
}
module.exports={outline,analyze};

