'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {pathToFileURL}=require('node:url');
async function verify(page,cfg){
 const img=name=>page.screenshot({path:path.join(cfg.out,name+'.png')});
 const ready=()=>page.waitForFunction(()=>studio3.state.ready);
 const node=async selector=>{await page.waitForSelector(selector,{visible:true});return page.click(selector)};
 const operation=async tag=>{
  await node('[data-render="'+tag+'"]');
  await page.waitForFunction(tag=>['error',tag].includes(document.querySelector('#exportInfo')?.dataset.done),{timeout:480000},tag);
  const result=await page.$eval('#exportInfo',x=>({status:x.dataset.done,text:x.textContent}));
  assert.equal(result.status,tag,result.text);
  const file=result.text.split('　').slice(1).join('　');
  assert.ok(fs.statSync(file).size>256);
  console.log('Verified',tag,file);
  return file
 };
 const progress=[],tick=require('./progress.cjs').monitor(s=>progress.push(s));
 tick('DXR 复用 166 帧，');tick('需渲染 24 帧\r\nDXR 1 / 24 frame 167 6.9 s\nDXR 2 / ');
 tick('24 frame 168 12.9 s\nDXR 3 / 24 frame 169 18.9 s\nDXR 24 / 24 frame 190 135 s\n');
 assert.equal(progress[0].done,166);assert.equal(progress[0].total,190);
 assert.equal(progress[3].remaining,126);assert(progress.at(-1).encoding);
 await ready();assert.ok(await page.$eval('#importModel',x=>!x.hidden));
 if(cfg.major===4&&!cfg.fixture){
  await page.evaluate(()=>studio4.select('actor1','表演'));
  await node('#create4');await page.select('#c4_style','runner');await page.select('#c4_detail','2');
  await page.$eval('#c4_name',n=>n.value='林越');
  await img('creator');await node('#makeBody4');
  await page.waitForFunction(()=>!!document.querySelector('#useModel')||document.querySelector('#creatorInfo')?.textContent.includes('失败'));
  if(!await page.$('#useModel'))throw Error(await page.$eval('#creatorInfo',x=>x.textContent));
  await node('#useModel');await page.waitForFunction(()=>studio4.state.ready&&studio4.stage.actors[0].body.info.detail4===2);
  const spec=await page.evaluate(()=>{let a=studio4.stage.actors[0];return [a.person.performance.mode,a.body.info.vertices,studio4.audit().issues,a.person.model]});
  assert(spec[0]==='salute'&&spec[1]>125000&&!spec[2]);console.log('PASS desktop character workshop',spec);
  await img('custom')
 }
 if(cfg.fixture){
  await page.evaluate(()=>studio3.select('actor1','外观'));
  const field=await page.$('#modelReader');
  await field.uploadFile(cfg.fixture);
  await page.waitForFunction(()=>!!document.querySelector('#useModel')||!!document.querySelector('#toast.error:not([hidden])'));
  if(!await page.$('#useModel'))throw Error(await page.$eval('#toast',x=>x.textContent));
  await img('import');await node('#useModel');await ready();
  assert.ok(await page.evaluate(()=>studio3.stage.actors[0].body.info.external));
 }
 await page.evaluate(()=>studio3.seek(53));await img('main');
 await node('#export');await page.select('#size','1280');await page.select('#raySamples','12');await node('#rayAdapt');
 await node('#rayShutter');
 await img('export');const pathPNG=await operation('still');
 const mwrt=pathPNG.slice(0,-4)+'.mwrt',header=Buffer.alloc(32);
 const fd=fs.openSync(mwrt,'r');
 try{assert.equal(fs.readSync(fd,header,0,32,0),32)}finally{fs.closeSync(fd)}
 assert.equal(header.readUInt32LE(0),0x3352574d);
 assert.equal((header.readUInt32LE(28)>>>8)&15,3,'expected a 3-part shutter');
 await page.waitForSelector('#proofView .proofCanvas[data-loaded="true"]',{visible:true,timeout:10000});
 await node('#proofTwice');await node('#proofA');await node('#proofCenter');await node('#proofFit');
 const visible=await page.$eval('#proofView',el=>{
  const top=el.querySelector('.dialogTitle').getBoundingClientRect().bottom;
  const rect=el.querySelector('.proofCanvas').getBoundingClientRect();
  return rect.top>=top&&rect.bottom<innerHeight&&Math.abs(rect.width/rect.height-16/9)<.001
 });
 assert(visible,'proof obscured by dialog');
 await img('compare');await node('#proofBack');await node('#showProof');
 await page.waitForSelector('#proofView .proofCanvas[data-loaded="true"]',{visible:true,timeout:10000});
 await page.keyboard.press('Escape');await page.waitForSelector('#proofView',{hidden:true});
 console.log('Verified live / ray still comparison');
 assert.equal(await page.$eval('#rayTier',el=>el.value),'standard');
 await page.select('#rayTier','cinema');
 assert.equal(await page.$eval('#raySamples',el=>el.value),'192');
 await page.select('#raySamples','64');await node('#rayExr');await img('cinema-options');
 const cinema=await operation('still');
 const base=cinema.slice(0,-4);
 assert.ok(fs.statSync(base+'.exr').size>=1280*720*16);
 const info=JSON.parse(fs.readFileSync(path.join(path.dirname(cinema),'direct.json'),'utf8'));
 assert.equal(info.cinema.paths,1280*720*64);assert.equal(info.cinema.depthProbes,1280*720);
 assert.equal(info.pieces,3);assert.equal(info.cinema.depthLimit,12);
 await page.waitForSelector('#proofView .proofCanvas[data-loaded="true"]',{visible:true,timeout:10000});
 await node('#proofStandard');
 await page.waitForFunction(()=>document.querySelector('[data-left="standard"]')||document.querySelector('.prHint')?.textContent.includes('不可用'),{timeout:120000});
 assert.equal(await page.$eval('#proofView .proofCanvas',el=>el.dataset.left),'standard',await page.$eval('.prHint',el=>el.textContent));
 assert(fs.statSync(base+'-standard.png').size>512);
 await img('cinema-compare');
 await node('#proofLinear');
 await page.waitForSelector('#meter3[data-mode="color"]',{visible:true});
 assert.equal(await page.$eval('#mview',el=>el.width),1280);
 await page.$eval('#mev',el=>{el.value=-2;el.dispatchEvent(new Event('input'))});
 await page.waitForSelector('#meter3[data-ev="-2"]');await img('exposure');
 await node('#mz');await page.waitForSelector('#meter3[data-mode="z"]');
 await img('depth');await node('#mexit');await page.waitForSelector('#meter3',{hidden:true});
 await node('#proofStandard');await page.waitForSelector('[data-left="realtime"]');
 await node('#proofBack');await page.waitForSelector('#proofView',{hidden:true});
 await page.select('#rayTier','standard');
 assert.equal(await page.$eval('#raySamples',el=>el.value),'12');
 assert(await page.$eval('#rayArchive',el=>el.hidden));
 console.log('Verified cinema / standard / live, three shutter samples, EXR and counters');
 if(cfg.demo){
  await page.select('#size','1920');await page.select('#raySamples','64');await operation('movie')
 }
 if(cfg.fixture)await operation('blend');
 if(!cfg.demo){console.log('PASS desktop native');return}
 const offline=await operation('offline');
 const pr=await page.browser().newPage();
 try{
  await pr.setOfflineMode(true);
  await pr.goto(pathToFileURL(offline).href,{waitUntil:'domcontentloaded',timeout:80000});
  await pr.waitForFunction(()=>window.miniWorld?.ready||window.previewFailure,{timeout:80000});
  const ok=await pr.evaluate(()=>[window.previewFailure,studio3.stage.actors[0].body.assetId,studio3.state.frame,document.getElementById('importModel').hidden,studio3.stage.world.g.getError()]);
  assert.deepEqual(ok,[null,await page.evaluate(()=>studio3.stage.actors[0].body.assetId),53,true,0]);
 }finally{await pr.close()}
 console.log('PASS desktop')
}
module.exports={verify};

