'use strict';
// Run with Node and a Studio4 rig JSON path. Tests use positions measured
// from the solved skeleton, not a manually marked list of target frames.
const assert=require('node:assert/strict'),fs=require('node:fs');
const P=require('./perform.js'),R=require('./rig.js'),A=require('./inspect.js'),S=require('./stride.js');
function test(r){
 const fps=120;
 for(const [cadence,stepLength,yaw]of [[180,1.55,0],[166,1.38,33],[192,1.62,-70]]){
  const c=P.context(r,{id:'runner',position:[1,-.2,.1],performance:{mode:'stride',cadence,stepLength},yaw},fps);
  const report=new A.Audit(r,{fps}),contacts=[],last={},frames=[];
  for(let i=0;i<fps*2;i++){
   const [d]=P.run([c],i); report.inspect(i,d.p,d);
   let planted=0;
   for(const s of R.sides){
    if(!d.feet[s].groundOnly){
     planted++;if(!last[s])contacts.push([s,i]);
     const sole=R.sole(r,d.p,s);assert(Math.abs(Math.min(...sole.map(v=>v[2]))-.1)<1e-5);
    }
    last[s]=!d.feet[s].groundOnly;
   }
   assert(planted<2);frames.push({h:d.p.pelvis.p[2],planted:!!planted});
  }
  assert(contacts.length>=6);
  for(let i=1;i<contacts.length;i++){
   assert.notEqual(contacts[i-1][0],contacts[i][0]);
   assert(Math.abs(contacts[i][1]-contacts[i-1][1]-fps*60/cadence)<1.001);
   const phase=frames.slice(contacts[i-1][1],contacts[i][1]);
   const air=phase.findIndex(x=>!x.planted);
   const low=phase.findIndex(x=>x.h===Math.min(...phase.map(q=>q.h)));
   assert(low>0&&low<air&&air<phase.length-1);
  }
  const m=report.report().metrics;
  assert(m.bone.peak<.00001&&m.roll.peak<.008&&m.ground.peak<.005);
  console.log(r.height,cadence,'steps/min',contacts.length,'contacts. Peak roll delta (mm)',1000*m.roll.peak);
 }
 for(let i=1;i<=552;i++){
  const interval=(S.clock(i/60,true)-S.clock((i-1)/60,true))*60;
  assert(interval>=.349999&&interval<=1.000001)
 }
}
if(require.main===module){
 if(process.argv.length<3)throw Error('Pass rig.json from Studio4');
 for(const path of process.argv.slice(2))test(JSON.parse(fs.readFileSync(path,'utf8')))
}
module.exports=test;
