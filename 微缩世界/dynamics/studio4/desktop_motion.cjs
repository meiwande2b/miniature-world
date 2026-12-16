'use strict';
// Focused integration check. Exercise the same local bridge, menus, map,
// inputs, undo history and embedded trajectory as an ordinary desktop user.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
async function verify(page,cfg){
 const image=k=>page.screenshot({path:path.join(cfg.out,k+'.png')});
 const ready=()=>page.waitForFunction(()=>studio4.state.ready,{timeout:45000});
 const wait=fn=>page.waitForFunction(fn,{timeout:45000});
 const command=async text=>page.evaluate(s=>{
  const el=Array.from(document.querySelectorAll('#inspector button')).find(b=>b.textContent.trim()===s);
  if(!el||el.disabled)throw Error('没有可用控件 '+s);
  el.click()
 },text);
 await ready();
 await page.evaluate(async()=>{
  await studio4.preset('flow');
  studio4.select('actor1','表演')
 });
 await ready();
 await command('编辑衔接姿势');
 await page.waitForSelector('#path4_apply',{visible:true});
 const n=await page.$('#path4_plan [data-index="1"] circle'),b=await n.boundingBox();
 const x=b.x+.5*b.width,y=b.y+.5*b.height;
 await page.mouse.move(x,y);await page.mouse.down();
 await page.mouse.move(x+8,y-6,{steps:4});await page.mouse.up();
 await page.select('#path4_length','42');
 assert.match(await page.$eval('#path4_summary',n=>n.textContent),/75 帧/);
 const changed=await page.$eval('#p4_x',n=>n.valueAsNumber);assert(changed>.61);
 await image('path');
 await page.click('#path4_apply');
 await wait(()=>!document.querySelector('#picker')?.open||document.querySelector('#path4_note')?.textContent?.includes('未生成'));
 if(await page.evaluate(()=>document.querySelector('#picker')?.open))throw Error(await page.$eval('#path4_note',n=>n.textContent));
 await ready();
 await wait(()=>studio4.doc.units[0].performance.source?.frames?.length===75);
 const result=await page.evaluate(()=>{
  const d=studio4.doc,p=d.units[0].performance,stamp=studio4.audit();
  const point=studio4.sample('actor1',34).hand_r.p;
  return {frames:d.frames,pose:p.recipe.keys[1].position,point,record:stamp,doc:d}
 });
 assert.equal(result.frames,75);
 assert.equal(result.pose[0],changed);
 assert(result.record.actors[0].metrics.bone.peak<.00001);
 await page.evaluate(()=>studio4.seek(34));await image('generated');
 await page.click('#undo');await wait(()=>studio4.state.ready&&studio4.doc.frames===71&&!studio4.doc.units[0].performance.source);
 await page.click('#redo');await wait(()=>studio4.state.ready&&studio4.doc.frames===75);
 const check=await page.evaluate(async data=>{
  await studio4.open(JSON.parse(JSON.stringify(data)));
  return studio4.sample('actor1',34).hand_r.p
 },result.doc);
 assert(Math.hypot(...check.map((x,i)=>x-result.point[i]))<.000001);
 fs.writeFileSync(path.join(cfg.out,'on-device.mw4.json'),JSON.stringify(result.doc,null,2));
 const {doc,...summary}=result;
 fs.writeFileSync(path.join(cfg.out,'inference.json'),JSON.stringify(summary,null,2));
 console.log('PASS 本地推理、拖动站位、延长工程、撤销重做及重新载入',result.frames,'frames',result.record.issues,'issues');
 await page.evaluate(()=>studio4.select('actor1','表演'));
 const asset=path.resolve(__dirname,'../../assets');
 for(const [file,n]of [['clips/Dodge_roll.glb',44],['mocap/Male1_C02_RunToStand.bvh.gz',99],['clips/Action_dance.glb',31],['mocap/Female1_B09_WalkTurnLeft90.bvh.gz',214]]){
  const [picker]=await Promise.all([page.waitForFileChooser({timeout:13000}),command('导入人体轨迹')]);
  await picker.accept([path.join(asset,file)]);
  await page.waitForFunction(count=>studio4.state.ready&&studio4.doc.frames===count&&studio4.doc.units[0].performance.source?.model==='capture',{timeout:40000},n);
  const stats=await page.evaluate(()=>{
   const d=studio4.doc,a=studio4.audit().actors[0];return [d.camera.anchor,a.metrics.bone.peak,a.issues.length,a.metrics.speed.peak,a.metrics.shoeTurn.peak,a.issues.find(x=>x.code==='shoeTurn')?.detail?.reference??0]
  });
  assert.equal(stats[0],'actor1');assert(stats[1]<.00001);
  if(n===44){
   assert(stats[3]>10&&stats[4]>90&&Math.abs(stats[4]-stats[5])<.02);
   await command('检查动作');await wait(()=>document.querySelector('#mesh4'));
   const view=await page.$eval('#picker',el=>el.textContent);
   assert.match(view,/源轨迹/);assert.match(view,/m\/s/);
   await image('speed');
   await page.evaluate(()=>document.getElementById('picker').close())
  }else{
   assert.equal(stats[2],0);assert(stats[4]<62)
  }
  console.log('PASS 动作导入',file,n,stats)
 }
 await page.evaluate(()=>studio4.seek(37));await command('叠加挥手');
 await wait(()=>studio4.state.ready&&studio4.doc.units[0].performance.gesture?.kind==='wave');
 await page.evaluate(()=>studio4.seek(67));await image('wave');
 await page.evaluate(async()=>{
  await studio4.preset('duet');studio4.select('actor1','表演')
 });
 await ready();
 await command('调整双人节奏');
 await page.click('[data-beat="2"]');
 await image('rhythm');
 await page.click('#rhythm4_commit');
 await wait(()=>studio4.state.ready&&studio4.doc.units.every(a=>a.performance.timing?.[4]===125));
 const sync=await page.evaluate(()=>{
  studio4.seek(125);
  const e=studio4.stage.events.filter(v=>v.type==='highfive');
  return [e.length,e[0]?.frame,studio4.audit().issues]
 });
 assert.deepEqual(sync,[1,125,0]);console.log('PASS 双人节奏与单次触掌拟音',sync);
 await image('contact')
}
module.exports={verify};

