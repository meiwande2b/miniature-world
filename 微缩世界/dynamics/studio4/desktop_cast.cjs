'use strict';
// Only the parameter editor, native binder and in-project replacement.
// No export dialogs or ray passes.
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
async function verify(page,cfg){
 const wait=()=>page.waitForFunction(()=>studio4.state.ready&&!studio4.state.busy,{timeout:120000});
 await wait();
 await page.evaluate(()=>studio4.preset('salute'));await wait();
 const values=()=>page.evaluate(()=>{
  const a=studio4.stage.actors[0],id=a.person.id,v=studio4.sample(id,41);
  return {id,actor:a.person.model,dimensions:studio4.measurements(id),source:a.person.performance.mode,
   shots:a.person.shots,camera:studio4.doc.camera,detail:a.body.info.detail4,verts:a.body.info.vertices,
   skin:a.body.info.anatomy?.index?.[1],cloth:a.body.wardrobe?.sim?.stats()?.preset,
   style:a.body.info.model,issues:studio4.audit().issues,point:v.hand_r.p}
 });
 const a=await values();
 const edit=async(data,detail='1')=>{
  await page.evaluate(()=>studio4.select('actor1','外观'));
  await page.click('#create4');await page.waitForSelector('#c4_arm_ratio');
  await page.evaluate(({data,detail})=>{
   const get=k=>document.getElementById('c4_'+k);
   for(const [key,v]of Object.entries({...data,detail})){
    const input=get(key);input.value=v;
    input.dispatchEvent(new Event(input.type==='range'?'input':'change',{bubbles:true}))
   }
  },{data,detail});
  await page.screenshot({path:path.join(cfg.out,'cast-options-'+detail+'.png')});
  await page.click('#makeBody4');
  await page.waitForFunction(()=>document.getElementById('useModel')||document.getElementById('creatorInfo')?.textContent.includes('失败'),{timeout:180000});
  if(!await page.$('#useModel'))throw Error(await page.$eval('#creatorInfo',el=>el.textContent));
  await page.click('#useModel');await wait();
  return values()
 };
 const b=await edit({name:'比例绑定验证',hair:'short03',outfit:'male_worksuit01',shoes:'shoes02',height:1.804,arm_ratio:1.055,leg_ratio:1.027,hand_ratio:1.03,foot_ratio:.972});
 assert.equal(b.source,'salute');assert.equal(b.id,a.id);assert.notEqual(a.actor,b.actor);
 assert.equal(b.style.arm_ratio,1.055);assert.equal(b.style.leg_ratio,1.027);
 assert.deepEqual(b.camera,a.camera);assert.deepEqual(b.shots,a.shots);assert.ok(b.skin&&b.cloth);
 const z=await edit({name:'换发型验证',hair:'short02'},'2');
 assert.notEqual(z.actor,b.actor);assert.deepEqual(z.dimensions,b.dimensions);assert.ok(z.verts>b.verts&&z.skin>b.skin);
 assert.equal(z.style.hand_ratio,b.style.hand_ratio);assert.equal(z.style.foot_ratio,b.style.foot_ratio);
 assert.ok(Math.hypot(...z.point.map((v,i)=>v-b.point[i]))<1e-5);
 await page.screenshot({path:path.join(cfg.out,'cast-after.png')});
 await page.click('#undo');await wait();assert.equal((await values()).actor,b.actor);
 await page.click('#redo');await wait();assert.equal((await values()).actor,z.actor);
 await page.evaluate(()=>studio4.open(JSON.parse(JSON.stringify(studio4.doc))));await wait();
 assert.deepEqual((await values()).dimensions,z.dimensions);
 fs.writeFileSync(path.join(cfg.out,'cast-check.json'),JSON.stringify({a,b,z},null,2));
 console.log('PASS desktop recast',b.verts,z.verts,'vertices',b.issues,z.issues,'audit issues')
}
module.exports={verify};
