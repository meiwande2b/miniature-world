'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');

async function verify(page,dir,{screenshots=false,ui=true}={}){
 const summary={tests:[],examples:[]};
 const screenshot=async key=>{
  if(screenshots)await page.screenshot({path:path.join(dir,key+'.png')})
 };
 const ready=async()=>page.waitForFunction(()=>studio4.state.ready&&!studio4.state.busy);
 const wait=fn=>page.waitForFunction(fn,{timeout:12000});
 const click=async text=>page.evaluate(s=>{
  const btn=Array.from(document.querySelectorAll('#inspector button')).find(b=>b.textContent.trim()===s);
  if(!btn||btn.disabled)throw Error('未找到可用控件 '+s);
  btn.click()
 },text);
 const field=(name,value)=>page.evaluate((k,v)=>{
  const input=document.querySelector('#inspector input[type="number"][aria-label="'+k+'"]');
  if(!input)throw Error('没有数值输入 '+k);
  input.value=String(v);input.dispatchEvent(new Event('change',{bubbles:true}))
 },name,value);
 const pass=key=>{summary.tests.push(key);console.log('PASS',key)};
 await ready();
 if(ui){
  assert.equal(await page.evaluate(()=>studio4.doc.version),4);
  await click('查看轨迹');
  await page.evaluate(()=>studio4.select('actor1'));
  assert.equal(await page.evaluate(()=>studio4.state.tab),'表演');
  await screenshot('perform');
  await click('骨长对照');
  await wait(()=>document.querySelector('#frame4'));
  await page.click('#max4');
  assert.match(await page.$eval('#values4',n=>n.textContent),/F 520.*29.58/);
  await screenshot('graph');await page.click('#min4');
  assert.match(await page.$eval('#values4',n=>n.textContent),/F 487.*10.9/);
  await page.evaluate(()=>document.getElementById('picker').close());
  pass('数值轨迹极值和可拖动对照');
  await page.select('#inspector select[aria-label="角色体型"]','atelier');
  await wait(()=>studio4.state.ready&&studio4.stage.actors[0].model==='atelier');
  await field('偏移 X mm',675);
  await wait(()=>studio4.state.ready&&studio4.doc.units[0].performance.offset?.[0]===.675);
  const alert=await page.evaluate(()=>studio4.audit().actors[0].issues.find(x=>x.code==='reach'));
  assert(alert&&alert.peak>.1,'须报告不可达腕目标');
  await click('检查动作');await wait(()=>document.querySelector('#mesh4'));
  await page.click('#mesh4');await screenshot('audit');
  assert.match(await page.$eval('#checkSkin4',n=>n.textContent),/采样点/);
  const dst=await page.evaluate(()=>{
   const btn=document.querySelector('.issues4 [data-jump]');const v=+btn.dataset.jump;
   btn.click();return v
  });
  assert(Math.abs(dst-await page.evaluate(()=>studio4.state.frame))<.001);
  await page.click('#undo');await wait(()=>studio4.state.ready&&!studio4.doc.units[0].performance.offset);
  assert.equal(await page.evaluate(()=>studio4.audit().issues),0);
  await page.click('#redo');await wait(()=>studio4.state.ready&&studio4.audit().issues>0);
  await page.click('#undo');await ready();
  pass('换体型、超限提示、定位、衣物读回及撤销重做');
  await page.evaluate(()=>studio4.seek(22));await click('记录本帧');
  await wait(()=>studio4.state.ready&&studio4.doc.units[0].performance?.targets?.r?.keys?.length===1);
  await field('目标 Z m',1.21);
  await wait(()=>studio4.state.ready&&studio4.doc.units[0].performance.targets.r.keys[0].position[2]===1.21);
  await page.evaluate(()=>studio4.seek(48));await click('记录本帧');
  await wait(()=>studio4.state.ready&&studio4.doc.units[0].performance.targets.r.keys.length===2);
  await click('视线');await click('记录本帧');await ready();
  const result=await page.evaluate(async()=>{
   const d=JSON.stringify(studio4.doc),before=studio4.sample('actor1',32.6);
   const current=JSON.parse(d);await studio4.open(current);
   return [d===JSON.stringify(studio4.doc),Rig4.dist(before.hand_r.p,studio4.sample('actor1',32.6).hand_r.p),current.units[0].performance.gaze?.keys.length]
  });
  assert.deepEqual(result,[true,0,1]);
  pass('手部和视线关键帧、工程重新打开');
  await page.click('#newFile');await wait(()=>document.querySelector('[data-preset="rail"]'));
  await screenshot('gallery');
  await page.click('[data-preset="rail"]');await wait(()=>studio4.state.ready&&studio4.doc.preset==='rail');
  pass('从新建工程切换轨道场景')
 }
 const profile=await page.evaluate(async()=>{
  // Exercise a rate-sensitive support transition like a 30 Hz capture.
  const stored=structuredClone(Duet4.score[1]);
  const stop=stored.rear.find(x=>x[0]===130);
  stop[0]=131;
  const saved=JSON.stringify(stored);
  const retime={lead:false,sequence:stored,timing:[0,38,56,81,125,155,185]};
  const adjust=Duet4.select(retime),clock=Duet4.rhythm(retime.timing);
  for(let n=0;n<185;n+=.125){
   const t=clock(n);
   if(!Footwork4.stepPath(adjust.front,t).plant&&!Footwork4.stepPath(adjust.rear,t).plant)throw Error('变速后支撑缺失 '+n)
  }
  if(JSON.stringify(stored)!==saved||Duet4.select({sequence:stored})!==stored)throw Error('原始脚步数据被改动');
  await studio4.open(Studio3.preset('duet'));
  studio4.select('actor1','表演');
  return studio4.doc.units.map(a=>{
   const p=studio4.profile(a.id);
   return {lowest:p.lowest,contact:p.contacts.meet,frames:p.frames,
     air:p.samples.filter(v=>!v.left&&!v.right).length,
     input:p.samples[63].left?'l':p.samples[63].right?'r':'-'}
  })
 });
 assert.deepEqual(profile.map(p=>p.input),['r','l']);
 assert(profile.every(p=>p.frames===186&&p.contact.length===1&&p.contact[0][0]===115));
 assert(profile[0].lowest<profile[1].lowest);
 if(ui){
  await click('动作分解');await wait(()=>document.querySelector('#chart4Seek'));
  await page.click('[data-profile-jump="115"]');
  assert.match(await page.$eval('#chart4Read0',e=>e.textContent),/触掌/);
  await screenshot('contact-profile');
  await page.click('#chart4Go');await wait(()=>studio4.state.source===115)
 }
 pass('双人重心、支撑脚、共享接触区间和帧定位');
 const S=require('./score.js'),coverage=require('./coverage.js');
 const brief={style:'步法',seconds:8,lead:'乙',seed:12};
 const fresh=S.apply(structuredClone(require('./motions/cast.json')),brief);
 assert.equal(S.catalog().actions.length,11);
 assert.equal(fresh.frames,240);
 assert.deepEqual(S.clean('8秒，乙先手，步法为主，编号12'),fresh.linePlan);
 assert.throws(()=>S.clean('8秒，乙先手，未知编排'),/不识别/);
 const pivot=S.plan('甲横移，甲回身，乙横移，乙回身');
 assert(pivot.seq[1].b.y>pivot.seq[1].a.y&&pivot.seq[3].b.y<pivot.seq[3].a.y);
 assert.deepEqual(S.tracks(fresh.linePlan).map(x=>x.at(-1).stop),[240,240]);
 assert.equal(fresh.linePlan.beats[0].actor,1);
 assert.throws(()=>S.plan('甲做未知动作'),/第 1 段/);
 assert.throws(()=>S.plan({beats:[],text:'甲横移'}),/输入/);
 for(const style of ['步法','短打','交锋']){
  for(const seconds of [3,8,10.4,18]){
   const p=S.plan({...brief,style,seconds});
   assert.equal(p.frames,Math.round(seconds*30));
   assert.deepEqual(S.parse(p.displayText),p.beats);
   const shots=coverage.cuts(p,false);
   assert.equal(shots[0].start,0);assert.equal(shots.at(-1).end,p.frames);
   assert(shots.filter(q=>q.view==='hands').reduce((s,q)=>s+q.end-q.start,0)<=.2*p.frames)
  }
 }
 if(ui){
  await page.evaluate(()=>studio4.preset('act'));
  assert.equal(await page.$$eval('.lane .line4',v=>v.length),14);
  await click('动作分解');await wait(()=>document.querySelector('#chart4Swap'));
  assert.match(await page.$eval('#chart4Top',v=>v.textContent),/踝/);
  await page.click('#chart4Swap');assert.match(await page.$eval('#chart4Top',v=>v.textContent),/腕/);
  await page.click('#chart4Go');
  await click('中文编排');await wait(()=>document.querySelector('#q4_play'));
  await page.click('#q4_assist summary');
  await page.select('#q4_style','步法');await page.select('#q4_lead','乙');
  await page.$eval('#q4_seed',v=>v.value='12');
  await page.click('#q4_generate');
  await screenshot('choreograph');
  await page.click('#q4_play');await ready();
  assert.deepEqual(await page.evaluate(()=>studio4.doc.linePlan),fresh.linePlan);
  assert.equal(await page.evaluate(()=>studio4.audit().issues),0);
  await page.click('#undo');await ready();
  assert.equal(await page.evaluate(()=>studio4.doc.frames),312)
 }
 pass('同一编排通过命令行和工作室，节奏可复现，左右脚可检查');
 await page.evaluate(()=>miniWorld.choose(false));
 for(const mode of await page.evaluate(()=>studio4.templates)){
  const entry=await page.evaluate(async mode=>{
   const doc=Studio3.preset(mode);
   await studio4.open(doc);
   const stage=studio4.stage,record=studio4.audit();
   let err=0,follow=0,agreement=0,order=0;
   const earlier=[];
   for(const f of [5.125,17.42,40,44.71,51.99,21,5.125]){
    stage.seek(f);
    for(const [i,a] of stage.actors.entries()){
     const rig=a.body.rig,p=studio4.sample(a.person.id,f);
     if(f===5.125){
      if(earlier[i])order=Math.max(order,Rig4.dist(earlier[i],a.body.point('hand_r')));
      else earlier[i]=a.body.point('hand_r')
     }
     for(const {a:k,b,l,m} of Rig4.compile(rig).bones){
      const x=a.body.point(k),y=a.body.point(b);
      err=Math.max(err,Math.abs(Rig4.dist(x,y)-m));
      agreement=Math.max(agreement,Rig4.dist(x,p[k].p))
     }
     if(a.motion4)follow=Math.max(follow,a.motion4.hairMax)
    }
   }
   const raw=studio4.surface(doc.frame);
   const rigid=stage.performanceSet?.moves||[];
   const actors=stage.actors;
   let special=true;
   if(mode==='act'){
    const profile=actors.map(a=>studio4.profile(a.person.id));
    special=actors.length===2&&profile.every(q=>q.fastestFoot>0&&q.supports.r.length>=6&&q.supports.l.length>=6)&&
     stage.events.filter(x=>x.type==='legPass4').length===3&&stage.events.filter(x=>x.type==='contact4').length===13;
   }
   if(mode==='meet')special=record.actors.every(x=>x.metrics.meet?.n>=3&&x.metrics.meet.peak<.001);
   if(mode==='button'){
    const key=rigid.find(m=>m.label.includes('键帽'));
    special=!!key&&key.get(1)[2]-key.get(43)[2]>.01&&Math.abs(key.get(43)[2]-key.get(71)[2])>.01
   }
   if(mode==='console')special=record.actors[0].metrics?.grip?.n>doc.frames&&record.actors[0].metrics?.tap?.n>doc.frames;
   if(mode==='rail'){
    const plank=rigid.find(m=>m.label==='可脱落中段'),p=actors[0].motion4.report.samples;
    special=!!plank&&plank.get(3)[2]-plank.get(68)[2]>.46&&p[46].support===2&&p[52].support===0&&p[70].support===2&&
      stage.data.scene.props.filter(x=>x.decorated).length===13
   }
   if(mode==='salute'){
    const a=studio4.probe('actor1');
    special=a.min.frame===487&&a.max.frame===520&&a.samples.length===116&&a.before.metrics.bone.over>0&&a.after.metrics.bone.over===0
   }
   const gl=stage.world.g.getError();
   return {mode,err,agreement,order,gl,issues:record.issues,first:record.actors[0].issues[0],special,hair:follow,mesh:raw.map(a=>a.data?.n||0),events:stage.events.length,
    cues:studio4.audio.cues.length,doc}
  },mode);
  const {doc,...short}=entry;
  console.log('  '+JSON.stringify(short));
  assert.equal(entry.gl,0);assert(entry.err<.000004&&entry.agreement<.000006&&entry.order<.000001);
  assert(entry.special);assert.equal(entry.issues,0);assert(entry.cues>0);
  assert(entry.mesh.every(n=>n>0));
  fs.writeFileSync(path.join(dir,mode+'.mw4.json'),JSON.stringify(doc,null,2));
  summary.examples.push(short)
 }
 pass('全部表演工程的接触、求解顺序、跳转稳定性与亚帧蒙皮');
 const old=await page.evaluate(async()=>{
  const d=Studio3.preset('pier');d.version=3;
  const bridge=structuredClone(d);await studio4.open(bridge);
  const snap=studio4.stage.seek(52.34);
  return d.version===3&&studio4.doc.version===4&&snap.eye.every(Number.isFinite)
 });
 assert(old);pass('兼容 3.0 工程，原始对象保留');
 return summary
}
module.exports={verify};

