'use strict';
// Headless behavioural checks: node dynamics/environment3/checks.cjs
const assert=require('node:assert/strict');
const {bake,poseAt,serialise}=require('../impact.cjs');
const E=require('../../../WebGL2/environment3.js');
const close=(a,b,eps=.0001)=>assert(Math.abs(a-b)<=eps,a+' != '+b);
const release=(s,id)=>s.events.find(e=>e.type==='detach'&&e.id===id)?.second;
const entry=(s,id)=>s.props.find(p=>p.id===id);
const pulse=(s,id)=>s.stats.water[0].bodies.find(a=>a.id===id);
function checkStream(a){
 assert(a.every(Number.isFinite));
 const cut=a.length>>1;
 assert(!a.every((v,i)=>i>=cut||v===a[i+cut]))
}
async function structures(){
 const config=E.deck(),input=JSON.stringify(config);
 const step=(x,t,y=.09)=>({type:'footstep',position:[x,y,0],second:t,side:'l'});
 const steps=[step(1.56,1.03),step(2.283,1.6),step(2.966,2.133)];
 const loaded=E.placeLoad(config,steps);
 assert.equal(loaded.loads.length,1);
 assert.equal(JSON.stringify(config),input,'mutated input');
 close(loaded.loads[0].second,1.655);
 assert.equal(E.placeLoad(config,[step(2.33,1.6,1.3)]).loads.length,0);
 const many=E.placeLoad(E.deck({length:2.9}),[...steps,step(3.677,2.7)].reverse());
 assert.equal(many.loads.length,4);assert(many.loads[3].second>many.loads[0].second);
 const s=await bake(loaded),t=release(s,'deck'),x=2.33;
 close(t,1.733333,.006);
 close(E.support(s,{x,y:0},0).release,t);
 close(E.surface(s,x,0,1.6),0);close(E.surface(s,x,0,2.9),-.248,.003);
 close(E.surface(s,8.23,0,2.9),0);
 close(E.surface(s,x,0,t-.01),0);
 for(let off of [E.placeLoad(config,[]),E.deck({strength:2})]){
  const miss=await bake(off);assert.equal(release(miss,'deck'),undefined);
  close(E.surface(miss,x,0,3),0)
 }
 const cycle=E.deck();cycle.panels[0].bearings=[{side:'left',on:'deck'},{side:'right',on:'deck'}];
 await assert.rejects(()=>bake(cycle),/Cyclic/);
 const tower=await bake(E.tower()),times=[1,2,3].map(i=>release(tower,'floor-'+i));
 assert(times[0]>.4&&times[0]<times[1]&&times[1]<times[2]);
 assert(tower.supports.slipped>0&&tower.supports.overloaded>0);
 const top=entry(tower,'case-3');
 assert(top.position[2]-top.keys.at(-1)[3]>1.2);
 assert.equal((await bake(E.tower({mass:5}))).stats.released,0);
 console.log('PASS 甲板载荷、足底支承与承重链',times.map(t=>t.toFixed(3)).join(' / '),tower.stats.released)
}
async function fluids(){
 const s=await bake(E.tank()),f=s.fields[0],b=pulse(s,'float');
 assert.equal(f.packed.length,2*f.nx*f.ny*f.frames);checkStream(f.packed);
 const spill=s.events.find(e=>e.type==='splash');
 assert(spill&&spill.second>.6);
 assert(!s.events.some(e=>e.type==='impact'&&[e.id,e.other].includes('float')),'buoy was directly hit');
 assert(b.peakDrift_m>.04&&b.peakTilt_deg>3&&b.peakHeave_m>.012);
 const off=await bake(E.tank({returnFlow:0})),flat=pulse(off,'float');
 assert(flat.peakDrift_m<.0002&&flat.peakTilt_deg<.01);
 assert(off.stats.water[0].peak_m>.06);
 assert(s.stats.water[0].volume_error_l<.002);
 const still=await bake(E.tank({exchange:0}));assert.equal(still.stats.water[0].peak_m,0);
 const pulseTest=E.tank({duration:1.25});
 pulseTest.props=[];pulseTest.surfaceEvents=[{type:'splash',position:[0,0,.55],second:.31,radius:.2,strength:1,pool:'basin'}];
 const field=await bake(pulseTest);assert(field.stats.water[0].peak_m>.01);
 assert.equal(field.stats.water[0].external,1);
 assert.equal(JSON.parse(serialise(s)).fields[0].packed,Buffer.from(f.packed.buffer).toString('base64'));
 console.log('PASS 双向浅水，浮箱横移米',b.peakDrift_m.toFixed(4),flat.peakDrift_m.toFixed(4))
}
async function textiles(){
 const s=await bake(E.sail()),a=s.cloths[0],n=a.nx*a.ny;
 assert.equal(a.packed.length,3*n*a.frames);checkStream(a.packed);
 assert.equal(s.cloths.length,3);assert.equal(s.cloths[1].ny,1);
 assert(s.stats.cloths[0].touches&&s.stats.cloths[0].intoProp>.09);
 const ball=entry(s,'ball');
 let near=Infinity;
 for(let i=0;i<a.frames;i++){
  const p=poseAt(ball.keys,i/s.fps);
  for(let j=0;j<n;j++){
   const k=(i*n+j)*3,q=a.packed;
   if(j<a.nx)for(let b=0;b<3;b++)assert.equal(q[k+b],q[j*3+b],'pin moved');
   near=Math.min(near,Math.hypot(q[k]-p[0],q[k+1]-p[1],q[k+2]-p[2])-ball.radius)
  }
 }
 assert(near>=0&&near<.02);
 const free=await bake(E.sail({feedback:0,ropes:false}));
 assert.equal(free.stats.cloths[0].intoProp,0);
 assert(entry(free,'ball').keys.at(-1)[2]-ball.keys.at(-1)[2]>.5);
 const calm=await bake(E.sail({wind:0,ball:false,duration:1.35}));
 assert(calm.stats.cloths[0].peakMove_m<.06);
 const flag=await bake({fps:30,sub:5,duration:1.33,cloths:[{origin:[0,0,2.37],across:[1.18,0,0],down:[0,0,-.708],
  wind:[4.3,1.634,.075],nx:23,ny:15,pin:'left',mass:.17}]});
 const banner=flag.cloths[0],end=3*((banner.frames-1)*23*15+7*23+22);
 assert(banner.packed[end]>.61&&flag.stats.cloths[0].peakStretch<.15);
 console.log('PASS 布面、侧挂旗、系绳、固定点、球体反作用与抽样顶点间隙',near.toFixed(4))
}
async function contactSurfaces(){
 const shoe=(x,y,z,t)=>({type:'footstep',position:[x,y,z],second:t,velocity:[.84,0,-.29],speed:1.1,side:'l'});
 const contacts=[shoe(2.28,.09,0,1.6),shoe(2.97,-.08,0,2.13)];
 const deck=E.footWater(E.placeLoad(E.deck({water:true,duration:3.45}),contacts),contacts);
 assert(!deck.surfaceEvents.length,'splash above the water line');
 const wet=await bake(deck);
 const hit=release(wet,'deck');
 const crowns=wet.events.filter(e=>e.type==='splash'&&e.source==='panel');
 assert(crowns.length===2&&crowns[0].second>hit&&crowns[0].second<hit+.28);
 const settling=E.surface(wet,2.33,.05,3.25),low=E.surface(wet,2.33,.05,1.99);
 assert(low<-.196&&settling>-.191&&settling<-.147);
 close(E.surface(wet,1.707,0,.12),0);
 const empty=E.placeLoad(E.deck({length:2.9,strength:.4,water:true,duration:.8}),[]);
 const safe=await bake(empty);
 assert.equal(release(safe,'deck'),undefined);
 assert.equal(safe.stats.water[0].peak_m,0);
 const c={fps:30,duration:1.33,water:[{id:'pool',size:[2.2,1.3],center:[0,0],level:.042,
                                        depth:.042,shore:'irregular',coupled:true}]};
 const steps=[shoe(-.23,0,0,.32),shoe(1,.6,0,.5),shoe(.41,0,.12,.64)];
 const trail=E.footWater(c,steps);assert.equal(trail.surfaceEvents.length,2);
 assert.deepEqual(trail,E.footWater(trail,steps));
 const stepsReplay=await bake(trail);
 assert.equal(stepsReplay.stats.water[0].external,2);
 assert(stepsReplay.stats.water[0].peak_m>.002);
 const probe={driver:'palm_l',id:'actor.palm_l',shape:'ball',radius:.048,mass:3,
  track:[[0,-.73,0,.35,1,0,0,0],[.3,-.52,0,.35,1,0,0,0],[.47,-.36,0,.18,1,0,0,0],[.86,.26,0,.19,1,0,0,0],[1.12,.61,0,.44,1,0,0,0]]};
 const skim={water:[{id:'pool',level:.2,depth:.2,size:[2,1],coupled:true}],props:[probe],duration:1.44,sub:5};
 const hand=await bake(skim);
 assert.equal(hand.stats.water[0].crossings,1);assert.equal(hand.props.length,0);
 assert(hand.fields[0].packed.some(v=>v>.01));
 const known=await bake({...skim,surfaceEvents:[{type:'splash',second:.42,position:[-.37,0,.2],strength:.73,radius:.063,pool:'pool'}]});
 assert.equal(known.events.filter(e=>e.type==='splash').length,1,'duplicate hand ripple');
 const terrain=await bake({fps:30,duration:1.2,terrain:{center:[0,0],size:[2,2],spacing:.5,base:.1,
   presses:[{second:.51,position:[0,0,.1],edits:[12,-.18]}]}});
 close(E.surface(terrain,0,0,1),-.08);
 close(E.surface(terrain,.25,.125,1),.01);
 close(E.surface(terrain,0,0,0),.1);
 const lift=await bake({fps:30,duration:1.2,props:[{id:'lift',shape:'box',size:[1,1,.25],walkable:true,
   track:[[0,0,0,.125,1,0,0,0],[1,0,0,1.125,1,0,0,0]]}]});
 close(E.surface(lift,0,0,.52),.77);close(E.surface(lift,0,0,.1),.35);
 console.log('PASS 甲板落水、空载、脚步水圈、松土与移动平台',settling.toFixed(3))
}
async function run(){
 await structures();await fluids();await textiles();await contactSurfaces()
}
module.exports={structures,fluids,textiles,contactSurfaces,run};
if(require.main===module)run().catch(e=>{console.error(e);process.exitCode=1})

