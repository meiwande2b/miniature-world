'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs');
const R=require('./rig.js'),P=require('./perform.js'),A=require('./inspect.js'),C=require('./casting.js');
const spacing=require('./spacing.js'),stride=require('./stride_check.cjs');
const rigs=process.argv.slice(2).map(p=>JSON.parse(fs.readFileSync(p,'utf8')));
assert.equal(rigs.length,3);
const [base,short,tall]=rigs;
function near(p,q,e=1e-9){assert.ok(R.dist(p,q)<e,JSON.stringify({p,q}))}
function testCast(){
 for(const side of R.sides)for(const space of ['actor','head','chest','motion']){
  const t={space,keys:[{frame:1,position:[.12,-.06,.32],pole:[-.01,-.29,.41]}]};
  C.bind(t,base,side);
  const copy=structuredClone(t);
  for(const r of [short,tall,short,base]){
   C.bind(t,r,side);
   const f=C.fit(t,r,side),inverse=C.transform(t,r,side,true);
   for(const k of ['position','pole'])near(inverse(f.keys[0][k]),copy.keys[0][k]);
   assert.deepEqual(t,copy)
  }
  for(const fixed of [{followBody:false},{space:'world'},{contact:'tap'},{hold:{}},{surface:{}}]){
   const s={...t,...fixed};assert.equal(C.fit(s,tall,side),s)
  }
 }
 const source={performance:{mode:'stance',fabric:'denim',hair:true,targets:{l:{space:'actor',
  keys:[{frame:0,position:[.37,.15,1.20]}]}}}};
 const other={kind:'human',performance:{mode:'button',cloth:false,hair:false,fabric:{preset:'linen'}}};
 const packet=JSON.parse(JSON.stringify(C.capture(source,base,100)));
 const next=C.apply(packet,other);
 assert.equal(next.hair,false);assert.equal(next.cloth,false);assert.deepEqual(next.fabric,other.performance.fabric);
 assert.deepEqual(next.targets.l.basis,C.measure(base,'l'));
 next.targets.l.keys[0].position[0]=0;
 assert.equal(packet.performance.targets.l.keys[0].position[0],.37);
 assert.ok(!source.performance.targets.l.basis);
 assert.throws(()=>C.apply({...packet,version:5},other));
 assert.throws(()=>C.apply(packet,{...other,performance:{mode:'meet'}}))
}
function testContinuity(){
 const J=require('./continuity.js');
 const marks=[[0,0,0],[1,2,0],[2,0,1],[3,-1,0],[4,0,0]],pins=[true,false,true,false,true];
 const smooth=J.curve(marks,{pins});
 assert.deepEqual(smooth(0),marks[0]);assert.deepEqual(smooth(2),marks[2]);
 assert.deepEqual(smooth(5),marks[4]);assert.ok(smooth(1)[1]<2);
 assert.deepEqual(smooth(.5),R.mix(marks[0],smooth(1),.5));
 const turn=J.curve([R.I,[-1,0,0,0],R.I],{rotation:true});
 for(const at of [0,.5,1,1.5,2])assert.ok(Math.abs(turn(at)[0]-1)<1e-9);
 const cap=[1,1,1,1,.91,1,1,1,1],below=J.below(cap);
 assert.ok(below.every((x,i)=>Number.isFinite(x)&&x<=cap[i]));
 assert.ok(below[3]<.989&&Math.abs(below[3]-below[5])<1e-8);
 const arm={key:'hand_r',root:[0,0,0],goal:[.4,0,0],pole:[0,.18,-.08],a:.32,b:.29};
 const clock=R.motionState();
 function pose(t,q=arm,action='commit'){
  const step=clock.begin(t),fit=step.solve(q);
  step[action]();return fit
 }
 pose(0);
 const push={...arm,goal:[.64,0,0]};
 const result=pose(1/30,push);
 assert.deepEqual(pose(1/30,push),result);
 pose(2/30,arm,'cancel');
 const second=pose(2/30,push);
 assert.ok(second.tension>result.tension);
 assert.deepEqual(pose(0),pose(0));
 const lengths=[.43,.53,.56,.58,.60,.62,.68].map(x=>pose(0,{...arm,goal:[x,0,0]}).tip[0]);
 for(let i=1;i<lengths.length;i++)assert.ok(lengths[i]>lengths[i-1]);
 assert.ok(lengths[5]-lengths[4]<lengths[4]-lengths[3]);
 near(pose(0,{...arm,pin:true,goal:[.60,0,0]}).tip,[.60,0,0]);
 const track=R.motionTrack(t=>[{...arm,goal:[.51,.11*Math.sin(t*5),.012],cut:t===.5}],{duration:1,hz:120});
 const time=[0,.035,.19,.497,.5,.62,1],saved=time.map(t=>track.sample(arm.key,t));
 for(const t of time.toReversed())assert.deepEqual(track.sample(arm.key,t),saved[time.indexOf(t)]);
 for(const fps of [30,60,120]){
  clock.reset();
  let release=null,recover=false;
  for(let i=0;i<=fps;i++){
   const t=i/fps,load=t>.5||t>0&&t<=.05?200:0;
   const {contact}=pose(t,{...arm,goal:[.28,0,0],hold:{point:arm.goal,capacity:100,grace:.1,force:[0,0,load]}});
   if(contact.phase==='release'){assert.equal(release,null);release=t-contact.elapsed}
   if(t===.5)recover=contact.phase==='held'&&contact.charge===0
  }
  assert.ok(recover&&release!=null&&Math.abs(release-.6)<1e-8)
 }
 // The end positions miss. The line between them passes through the guard.
 const q=spacing.sweep([-.12,.03,0],R.O,[.12,.03,0],R.O,.055,R.Z);
 assert.ok(q&&q.depth>0&&q.offset>0);
 const end=R.vec([.12,.03,0],q.normal,q.offset);
 for(let i=0;i<=100;i++)assert.ok(R.len(R.mix([-.12,.03,0],end,i/100))>=.055-1e-9);
 assert.ok(!spacing.sweep([-.12,.06,0],R.O,[.12,.06,0],R.O,.055,R.Z))
}
function exercise(actors,mode,fps){
 const ctx=actors.map((r,i)=>P.context(r,{id:'actor'+i,kind:'human',position:[actors.length===1?0:(i?1:-1)*.58,0,0],
  yaw:actors.length===1?0:i?188:-8,performance:{mode,side:i?'l':'r',lead:!i,partner:'actor'+(1-i),autoHands:true}},fps));
 P.stagePair(ctx,{yaw:-1.4});
 const audit=ctx.map(c=>new A.Audit(c.r,{fps}));
 let pins=0;
 for(let frame=0;frame<fps*2.8;frame++){
  const states=P.run(ctx,frame);
  for(const [i,d]of states.entries()){
   audit[i].inspect(frame,d.p,d);
   for(const goal of d.targets)if(['salute','grip','tap','meet'].includes(goal.type)){
    near(goal.actual,goal.desired,.0001);pins++
   }
   const {dim}=R.compile(ctx[i].r);
   for(const side of R.sides)for(const leg of [true,false]){
    const [a,b,c]=R.chain(side,leg);
    assert.ok(Math.abs(R.dist(d.p[a].p,d.p[b].p)-dim[a])<1e-7);
    assert.ok(Math.abs(R.dist(d.p[b].p,d.p[c].p)-dim[b])<1e-7)
   }
  }
 }
 assert.ok(pins>0,mode);
 for(const a of audit)assert.deepEqual(a.report(false).issues,[])
}
// A pose can have correct joint angles on every frame but still alternate
// between two different elbow bends. Run history while holding source time.
function heldPair(first,second){
 const S=require('./score.js');
 const doc=S.apply({units:[{kind:'human',id:'a'},{kind:'human',id:'b'}]},
  {grounded:true,beats:[{action:'rush',actor:0,rate:51/48,travel:1.58},
    {action:'high',actor:1,rate:46/44},{action:'wheel',actor:0},{action:'settle',actor:1}]});
 const ctx=[first,second].map((r,i)=>P.context(r,doc.units[i],30));
 P.stagePair(ctx,doc.camera);
 for(const a of ctx)assert.ok(a.intent&&a.handPath);
 for(let f=0;f<doc.frames;f++){
  const pair=P.run(ctx,f);
  for(const d of pair){
   assert.ok(R.sides.some(s=>!d.feet[s].groundOnly));
   for(const s of R.sides)if(!d.feet[s].groundOnly){
    const sole=R.sole(d.context.r,d.p,s);
    assert.ok(Math.abs(Math.min(...sole.map(q=>q[2])))<.003)
   }
  }
 }
 let previous;
 for(let j=0;j<24;j++){
  for(const a of ctx)a.u.performance.start=doc.frames+j-48;
  const sample=P.run(ctx,doc.frames+j).flatMap(d=>
   ['pelvis','head','hand_l','hand_r','lowerarm_l','lowerarm_r','foot_l','foot_r'].map(k=>d.p[k].p));
  if(j>16)sample.forEach((q,k)=>near(q,previous[k],.001));
  previous=sample
 }
}
testCast();testContinuity();heldPair(base,tall);heldPair(short,base);
for(const a of rigs){
 stride(a);
 for(const fps of [30,60]){
  for(const m of ['button','salute','console'])exercise([a],m,fps);
  for(const b of rigs)exercise([a,b],'meet',fps)
 }
}
console.log('PASS 3 actors, 9 gait, 18 solo, 18 paired takes, transfer, history, swept contact and release.');
