'use strict';
(()=>{
 const {FPS,rad,copy,add,sub,mix,scale,length,unit,clamp,presets,params,objects,actor,makeShot,subject,rgb,locked,poseOf,clipsTogether,selTitle,titleAction}=Studio3;
 const $=id=>document.getElementById(id),$$=q=>Array.from(document.querySelectorAll(q));
 const html=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const icon=(i,w)=>glyph(i,w);
 const nameOf={scene:'layers',look:'sun',camera:'camera',fx:'spark',sound:'sound'};
 const pad=n=>String(n).padStart(2,'0'),fmt=(x,n=2)=>Number(x.toFixed(n)).toString();
 const timecode=f=>{f=Math.round(f);return pad(Math.floor(f/1800))+':'+pad(Math.floor(f/30)%60)+':'+pad(f%30)};
 const safeName=s=>s.replace(/[\\/:*?"<>|\x00-\x1f]/g,'_').trim().slice(0,52)||'场景';
 const canvas=$('screen'),overlay=$('overlay'),frame=$('frame'),pen=overlay.getContext('2d');
 const panel=$('inspector'),pop=$('picker'),body=$('pickerBody');
 const isDesktop=typeof window.__mwNative==='function';
 const evaluateOnly=globalThis.__mw3GeometryMode===true;
 const stage=new Stage3.Stage(canvas,evaluateOnly);
 let doc=Studio3.validate(INITIAL||Studio3.preset()),selected='scene',shotId=null,tab='动作';
 let t=0,busy=false,ready=false,playing=false,retired=evaluateOnly,rendering=false;
 let repeat=true,speed=1,muted=true,dirty=true,tool='pick',selectedArm='r';
 let topClock=0,drawClock=0,ticks=[],startTime=0,zoom=1,screenW=0,screenH=0,pixelW=0,revision=0,lastFrame=0;
 let hold=null,move=null,trackDrag=null,armDots=null,timeout,exportTask=null;
 let snapshot=null,lastSaved='',undo=[],redo=[],shelfState='',fold={},pickCache=[];
 const audio=new Sound3();
 const dataKey='MiniatureWorld.'+(LIB.major||3)+'.working.'+location.pathname;
 const remember=()=>{
  const project={...doc,frame:Math.round(t)};
  if(isDesktop){nativeOp({op:'remember',doc:project}).catch(e=>message('未能自动恢复，请先保存工程。'+e.message,true));return}
  try{localStorage.setItem(dataKey,JSON.stringify(project))}catch{}
 };
 const priorLocal=()=>{try{return JSON.parse(localStorage.getItem(dataKey)||'null')}catch{return null}};
 let recovery=isDesktop?globalThis.__mwLastProject??null:priorLocal();
 const current=()=>subject(doc,selected),currentShot=()=>current()?.shots?.find(k=>k.id===shotId)||current()?.shots?.[0];
 const active=()=>stage.actors.find(v=>v.person.id===selected&&!v.partner);
 const allKeys=()=>LIB.major===4&&current()?.kind==='human'&&tab==='表演'?Panel4.keys(current()):current()?.kind==='human'&&tab==='表情'?current().faces:current()?.keys||doc.camera.keys;
 const sourceTime=()=>stage.clock?stage.clock.physical(t/FPS)*FPS:0;
 const src=()=>Math.round(sourceTime());
 const disp=f=>stage.clock.display(f/FPS)*FPS;
 const count=()=>stage.clock?.frames||doc.frames;
 const state=()=>({doc:copy(doc),selected,tab,shotId,frame:t});
 const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
 const strip=o=>JSON.stringify(o).replace(/\s+/g,' ');
 const canEdit=()=>ready&&!retired&&!busy&&!rendering;
 const setIcon=(el,k)=>{el.innerHTML=icon(k);el.dataset.icon=k};
 $$('[data-icon]').forEach(el=>el.insertAdjacentHTML('afterbegin',icon(el.dataset.icon)));
 $$('[data-i]').forEach(el=>el.innerHTML=icon(el.dataset.i,14));
 function source(id,fn){$(id).onclick=fn}
 function message(s,error=false,delay=2400){
  clearTimeout(timeout);const q=$('toast');q.textContent=s;q.className=error?'error':'';q.hidden=false;
  if(delay)timeout=setTimeout(()=>q.hidden=true,delay)
 }
 function fail(e){
  console.error(e.stack||e);busy=false;$('busy').hidden=true;stop();
  message(e.message||String(e),true,5200);if(!ready)window.previewFailure=e.message||String(e)
 }
 function status(){
  const info=stage.data;if(!info)return;
  const s=info.scene.stats;
  let caption=(s.released?('脱落 '+s.released+' 块'):s.cloths?.length?('布料与绳索 '+s.cloths.length+' 件'):s.water?.length?'双向浅水':'姿态就绪');
  $('statusText').textContent=caption+'  ·  '+(info.cached?'已复用模拟':Math.round(info.elapsed)+' ms');
  $('projectTitle').textContent=doc.name;document.title=doc.name+' · 微缩世界 '+(LIB.major||3)+'.0';
  $('undo').disabled=busy||!undo.length;$('redo').disabled=busy||!redo.length;
  $('export').disabled=!ready||busy||rendering;
  $('duplicate').disabled=!current()||busy||locked(doc,current());$('remove').disabled=!current()||busy;
  $('split').disabled=!currentShot()||clipsTogether(current()||{shots:[]})||locked(doc,current());
  $('slow').classList.toggle('selected',!!doc.tempo)
 }
 function showBusy(label){
  busy=true;$('busyText').textContent=label;
  $('busy').hidden=ready;
  if(ready)setTimeout(()=>{if(busy)$('busy').hidden=false},124);
  status()
 }
 function stop(){
  playing=false;setIcon($('play'),'play');audio.stop();
  $('play').title='播放 · 空格';dirty=true
 }
 function seek(i,force=true){
  t=clamp(i,0,count()-1);
  if(force)stop();
  dirty=true
 }
 function locate(f){seek(disp(clamp(f,0,doc.frames-1)))}
 function play(){
  if(!canEdit())return;
  if(playing){stop();refreshAt();return}
  if(t>=count()-1)t=0;
  setIcon($('play'),'pause');playing=true;startTime=performance.now()-t*1000/FPS/speed;
  $('play').title='暂停 · 空格';if(!muted)audio.play(t/FPS,speed).catch(fail);
  dirty=true
 }
 function syncData(){audio.set(stage);window.miniWorld.render.meta={frames:stage.clock.frames,fps:FPS}}
 async function install(next,opts={}){
  const seq=++revision;
  let p=next.doc;
  Studio3.validate(p);stop();showBusy(opts.label||'计算运动与接触');
  try{
   const ok=await stage.setup(p);
   if(!ok||seq!==revision)return false;
   busy=false;ready=true;window.miniWorld.ready=true;window.previewFailure=null;$('busy').hidden=true;
   doc=p;t=clamp(next.frame??p.frame??0,0,count()-1);
   selected=next.selected||'scene';tab=next.tab||'动作';shotId=next.shotId||null;
   if(!current()&&!nameOf[selected])selected='scene';
   if(!shotId)shotId=currentShot()?.id||null;
   syncData();snapshot=state();
   if(opts.remember)remember();
   if(!retired){
    size();paintUI(!opts.preserve);paint();dirty=false;
    if(opts.text)message(opts.text)
   }
   return true
  }catch(e){if(seq===revision){busy=false;$('busy').hidden=true}throw e}
 }
 function commitHistory(prior){
  if(!prior)return;
  undo.push(prior);if(undo.length>65)undo.shift();redo=[];status()
 }
 function restoreUI(){
  if(!snapshot)return;
  doc=copy(snapshot.doc);selected=snapshot.selected;tab=snapshot.tab;shotId=snapshot.shotId;
  stage.update(doc);paintUI();dirty=true
 }
 async function saveChange(mode='build',opts={}){
  if(rendering||retired)return;
  stop();const before=snapshot;
  try{
   Studio3.validate(doc);
   if(before&&eq(before.doc,doc)&&!opts.force){if(opts.panel)paintUI();return}
   const adjusted=state();if(opts.frame!=null)adjusted.frame=opts.frame;
   if(mode==='build'){
    if(!await install(adjusted,{remember:true,preserve:!opts.reset,label:opts.label}))return
   }else{
    const start=sourceTime();
    stage.update(doc);t=clamp(disp(start),0,count()-1);
    if(mode==='audio'||mode==='clock'||mode==='camera'||!eq(before?.doc?.camera,doc.camera))syncData();
    snapshot=state();remember();paintUI(!!opts.reset);dirty=true
   }
   commitHistory(before);if(opts.text)message(opts.text)
  }catch(e){restoreUI();fail(e)}
 }
 const edit=(fn,mode='build',opts={})=>{
  if(!canEdit())return;
  if(snapshot){snapshot.selected=selected;snapshot.shotId=shotId;snapshot.tab=tab;snapshot.frame=t}
  try{fn();return saveChange(mode,opts)}catch(e){restoreUI();fail(e)}
 };
 async function history(step){
  if(!canEdit())return;
  const src=step<0?undo:redo,dst=step<0?redo:undo;if(!src.length)return;
  const back=state(),target=src.at(-1);
  try{if(await install(copy(target),{remember:true,preserve:true})){src.pop();dst.push(back);status()}}catch(e){fail(e)}
 }
 function size(){
  if(retired||rendering)return;
  const width=Math.max(16,Math.min(frame.clientWidth,frame.clientHeight*16/9)),height=width*9/16;
  screenW=width;screenH=height;
  const m=$('monitor');m.style.width=width+'px';m.style.height=height+'px';
  const dpr=Math.min(2,devicePixelRatio||1);
  overlay.width=Math.round(width*dpr);overlay.height=Math.round(height*dpr);pen.setTransform(dpr,0,0,dpr,0,0);
  pixelW=Math.max(160,Math.round(Math.min(2208,width*dpr)/16)*16);
  dirty=true
 }
 function photo(n,w,h,s=1,shutter=doc.effects.shutter){
  return stage.capture(n,w,h,s,shutter)
 }
 function paint(){
  if(!ready||busy||retired||rendering)return;
  let mode=$('detail').value;
  const fast=playing||hold||move||trackDrag;
  const limit=mode==='draft'?752:mode==='auto'&&fast?1056:mode==='full'?2160:1440;
  const w=Math.min(limit,pixelW);
  try{
   photo(t,w,w*9/16,fast?1:mode==='draft'?1:mode==='full'?4:2,0);
   drawOverlay();updateClock();
   $('renderInfo').textContent='WebGL 2  ·  '+w+' × '+(w*9/16);
  }catch(e){dirty=false;fail(e);dirty=false}
 }
 function tick(now){
  if(retired)return;
  if(playing){
   let next=(now-startTime)*FPS/1000*speed;
   if(next>=count()){
    if(repeat){next=next%count();startTime=now-next*1000/FPS/speed;if(!muted)audio.play(next/FPS,speed).catch(fail)}
    else{stop();next=count()-1;t=next;refreshAt()}
   }
   if(Math.floor(next)!==Math.floor(t))dirty=true;
   t=Math.min(count()-1,next)
  }
  if(dirty&&!busy&&ready&&!rendering){
   dirty=false;paint();ticks.push(now);
   while(ticks.length&&ticks[0]<now-1000)ticks.shift()
  }
  if(now-drawClock>370){drawClock=now;$('fps').textContent=playing?Math.min(FPS*speed,ticks.length)+' fps':'30 fps'}
  requestAnimationFrame(tick)
 }
 function select(k,section,shot){
  if(!canEdit())return;
  selected=k;tab=section||(LIB.major===4&&current()?.kind==='human'?'表演':'动作');shotId=shot||current()?.shots?.findLast(s=>s.at<=src())?.id||currentShot()?.id||null;
  if(!current()&&!(k in nameOf))selected='scene';
  if(!current())chooseTool('pick');
  paintUI(true);
  $('sidebar').classList.remove('show');
  if(window.innerWidth<=860)$('properties').classList.add('show')
 }
 function paintUI(reset=false){
  status();outliner();inspector(reset);timeline();updateClock();dirty=true
 }
 function outliner(){
  const layer=(k,title,iconName,vis=null,kind=k)=>{
   const chosen=selected===k;
   return '<div class="objectItem '+(chosen?'chosen':'')+(vis===false?' faint':'')+'" data-kind="'+kind+'"><button data-node="'+k+'" title="'+html(title)+'">'+icon(iconName)+'<span>'+html(title)+'</span></button>'+
    (vis==null?'':'<button data-eye="'+k+'" class="icon tiny '+(!vis?'hiddenItem':'')+'" title="'+(vis?'隐藏':'显示')+'">'+icon(vis?'eye':'off',14)+'</button>')+'</div>'
  };
  const filter=$('search').value.trim().toLowerCase();
  const group=(label,count)=>'<div class="treeGroup">'+icon('down',13)+label+'<em>'+count+'</em></div>';
  let data=group('舞台',3)+layer('scene',presets[doc.preset][0],presets[doc.preset][1],doc.environment)+layer('camera','主摄影机','camera')+layer('look','灯光与氛围','sun');
  const units=doc.units.filter(o=>!filter||o.name.toLowerCase().includes(filter));
  data+=group('对象',units.length)+units.map(o=>layer(o.id,o.name,objects[o.kind][1],o.visible,o.kind)).join('');
  if(!units.length)data+='<div class="empty" style="padding:4px 10px">'+(filter?'未找到匹配对象':'从资源库添加对象')+'</div>';
  data+=group('输出',2)+layer('fx','画面效果','spark')+layer('sound','声音混合','sound');
  $('tree').innerHTML=data;
  if(!$('shelf').children.length)$('shelf').innerHTML=['human','crate','ball','lamp','wall','vfx'].map(k=>asset(k,true)).join('')
 }
 function asset(kind,quick=false){
  const [title,name]=objects[kind];
  const colors={human:'#b4a9df',crate:'#e5ad72',lamp:'#e1cd90',ball:'#81cfbc',wall:'#99aebf',vfx:'#c3b2ec'};
  return '<button class="assetButton" draggable="'+(quick===true)+'" data-asset="'+kind+'" title="'+(quick===true?'点击或拖入画面':'点击添加')+' · '+title+'"><i style="color:'+(colors[kind]||'#86b7c5')+'">'+icon(name,24)+'</i><span>'+title+'</span></button>'
 }
 function modal(title,layout,content){
  stop();$('pickerTitle').textContent=title;pop.className=layout;body.innerHTML=content;
  if(!pop.open)pop.showModal();pop.scrollTop=0
 }
 function gallery(){
  if(!canEdit())return;
  const variations=(LIB.variations||[]).map(({doc:d,cover,brief},i)=>{
   const card=cover?'<img src="data:image/webp;base64,'+html(cover)+'" alt="">':'<div class="cover">'+icon('team',48)+'</div>';
   return '<button class="poster" data-variation="'+i+'">'+card+'<b>'+html(d.name)+'<em>'+(d.frames/FPS).toFixed(1)+' s</em></b><small>'+html(brief||'')+'</small></button>'
  }).join('');
  const tiles=Object.entries(presets).map(([k,[title,mark,hint,n]])=>{
   const cover=LIB.thumbs?.[k]?'<img src="data:image/webp;base64,'+LIB.thumbs[k]+'" alt="">':'<div class="cover">'+icon(mark,48)+'</div>';
   return '<button class="poster" data-preset="'+k+'">'+cover+'<b>'+title+'<em>'+(n/FPS).toFixed(1)+' s</em></b><small>'+hint+'</small></button>'
  }).join('');
  const extra=variations?'<div class="note">随附场景 · 切换后可撤销</div><div id="variations">'+variations+'</div><div class="note">内置场景</div>':'';
  modal(variations?'切换场景或新建工程':'新建工程','wide',extra+'<div id="gallery">'+tiles+'</div><div class="panelFoot">'+
   (recovery?'<button class="secondary" data-do="recover">恢复上次编辑</button>':'')+'<button class="secondary" data-do="open">'+icon('open')+'打开本地工程</button></div>')
 }
 function assets(){
  if(!canEdit())return;
  modal('添加到场景','assets','<div id="libraryGrid">'+Object.keys(objects).map(asset).join('')+'</div>'+
    '<p class="note">点击添加到镜头前，选中后按 W 移动。左侧资源库里的物件也可以直接拖入画面。</p>')
 }
 const selectedFace=o=>LIB.face.presets[o.face]?.[0]||'动捕原表情';
 function addObject(kind,point=null){
  if(pop.open)pop.close();
  if(!canEdit())return;
  const cam=stage.camera(sourceTime()),ground=stage.world.floorZ;
  const p=point||[cam.aim[0]+.52,cam.aim[1]-.58,ground];
  if(!point&&doc.preset==='soil'&&Math.abs(p[1])<1.8&&p[0]>-1.6&&p[0]<9.2)p[2]=0;
  if(!point&&doc.preset==='pier'&&Math.abs(p[1])<.92)p[2]=0;
  edit(()=>{
   const next=Studio3.unitFor(kind,p,objects[kind][0]+' '+(doc.units.filter(o=>o.kind===kind).length+1));
   if(kind==='human'&&doc.preset==='pier')next.reaction='auto';
   if(kind==='human'&&['route','soil'].includes(doc.preset))next.reaction='step';
   if(kind==='vfx'){next.start=src();next.end=Math.min(doc.frames-1,next.start+64)}
   doc.units.push(next);selected=next.id;shotId=next.shots?.[0]?.id;tab='动作';chooseTool('move')
  },'build',{reset:true,text:'已添加'+objects[kind][0]})
 }
 function remove(){
  const u=current();if(!u)return;
  edit(()=>{
   doc.units=doc.units.filter(o=>o.id!==selected);if(doc.camera.anchor===selected)doc.camera.anchor='world';
   selected='scene';shotId=null
  },'build',{reset:true,text:'已移除，可撤销'})
 }
 function duplicate(){
  const u=current();if(!u||locked(doc,u))return;
  edit(()=>{
   const next=copy(u);next.id=Studio3.id('dup');next.name=u.name.slice(0,79)+' 副本';
   next.position[1]+=.82;for(let k of next.shots||[])k.id=Studio3.id('shot');
   for(let k of next.keys||[])k.position[1]+=.82;
   doc.units.push(next);selected=next.id;shotId=next.shots?.[0]?.id;chooseTool('move')
  },'build',{reset:true})
 }
 function download(blob,name){
  const a=document.createElement('a'),url=URL.createObjectURL(blob);
  a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),40000)
 }
 function save(){
  if(!canEdit())return;
  const data=JSON.stringify({...doc,frame:Math.round(t)},null,2);
  download(new Blob([data],{type:'application/json'}),safeName(doc.name)+'.mw'+doc.version+'.json');
  lastSaved=JSON.stringify(doc);remember();message('已保存可编辑工程')
 }
 async function loadData(data,name='打开工程'){
  if(isDesktop&&data?.format==='MiniatureStudio'&&Array.isArray(data.units)&&data.units.length<=128){
   for(let v of data.units){
    if(v?.kind!=='human'||LIB.actors.some(a=>a.id===v.model)||!/^model-[a-f0-9]{12}$/.test(v.model))continue;
    const model=await nativeOp({op:'load',id:v.model});
    if(model.id!==v.model)throw Error('角色包与工程不符，请重新导入');
    LIB.actors.push(model)
   }
  }
  Studio3.validate(data);const old=state();
  if(pop.open)pop.close();
  const ok=await install({doc:data,selected:'scene',frame:data.frame??0},{remember:true,label:name});
  if(ok){commitHistory(old);message('已打开 '+doc.name)}
 }

 // Controls are bound to the current document only. Reload/undo rebuild these
 // bindings so a stale slider can never modify the previous document.
 let binding=[],clicks=[];
 const block=(title,content,isOpen=true)=>'<details data-section="'+html(title)+'" '+((fold[title]??isOpen)?'open':'')+'><summary>'+html(title)+'</summary>'+content+'</details>';
 const note=s=>'<p>'+html(s)+'</p>';
 const row=(title,v)=>'<div class="row"><label>'+html(title)+'</label>'+v+'</div>';
 const metric=(k,x)=>row(k,'<span class="metric">'+html(x)+'</span>');
 const cluster=(...buttons)=>'<div class="cluster">'+buttons.join('')+'</div>';
 const act=(s,fn,i,selected=false,disabled=false)=>{
  const idx=clicks.push(fn)-1;
  return '<button class="'+(selected?'current':'')+'" data-act="'+idx+'" '+(disabled?'disabled':'')+'>'+(i?icon(i,15):'')+html(s)+'</button>'
 };
 function field(obj,key,type,label,opt={}){
  const {mode='build',after,preview,min,max,step,unit='',factor=1,values}=opt;
  const x=obj[key],n=binding.push({obj,key,type,label,mode,after,preview,min,max,step,factor})-1;
  const tag=' data-bind="'+n+'" aria-label="'+html(label)+'" title="'+html(label)+'"';
  if(type==='bool')return row(label,'<input type="checkbox"'+tag+(x?' checked':'')+'>');
  if(type==='text')return '<input type="text" maxlength="56"'+tag+' value="'+html(x)+'">';
  if(type==='color')return row(label,'<input type="color"'+tag+' value="'+rgb(x)+'">');
  if(type==='list')return row(label,'<select'+tag+'>'+values.map(([k,s])=>'<option value="'+html(k)+'"'+(String(x)===String(k)?' selected':'')+'>'+html(s)+'</option>').join('')+'</select>');
  const val=fmt(x*factor,step===1?0:step>=.1?1:step>=.01?2:3);
  const range=tag+' min="'+min+'" max="'+max+'" step="'+step+'" value="'+val+'"';
  if(type==='number')return '<input type="number"'+range+'>';
  const pct=clamp((x*factor-min)/(max-min)*100,0,100);
  return '<div class="row slider"><label>'+html(label)+'</label><input type="range"'+range+' style="--percent:'+pct+'%"><span class="meter"><input type="number"'+range+'><span>'+html(unit)+'</span></span></div>'
 }
 const slider=(obj,k,s,min,max,step,unit='',mode='build',opt={})=>field(obj,k,'range',s,{min,max,step,unit,mode,...opt});
 const flag=(obj,k,s,mode='build',opt={})=>field(obj,k,'bool',s,{mode,...opt});
 const choose=(obj,k,s,values,mode='build',opt={})=>field(obj,k,'list',s,{values,mode,...opt});
 const paintColor=(obj,k,s)=>field(obj,k,'color',s);
 const colorValue=(s,k)=>parseInt(k.slice(1),16);
 const triple=(o,k,title,min=-60,max=60,mode='build',extra={})=>row(title,'<div class="axes">'+o[k].map((v,i)=>'<span><i>'+('XYZ'[i])+'</i>'+field(o[k],i,'number',title+' '+'XYZ'[i],{min,max,step:.01,mode,...extra})+'</span>').join('')+'</div>');
 function bindField(el,change){
  const v=binding[+el.dataset.bind];if(!v||!canEdit())return;
  const {type,obj,key,mode,after,preview}=v;
  if(!change&&type!=='range')return;
  let val=el.value;
  if(type==='bool')val=el.checked;
  else if(type==='color')val=parseInt(val.slice(1),16);
  else if(type==='text')val=val.trim()||obj[key];
  else if(type==='range'||type==='number'){
   let number=Number(val);
   if(!Number.isFinite(number)||val===''){if(change)inspector();return}
   number=clamp(number,v.min,v.max);
   if(v.step===1)number=Math.round(number);
   val=number/v.factor;
   for(let other of panel.querySelectorAll('[data-bind="'+el.dataset.bind+'"]')){
    if(other!==el)other.value=number;
    if(other.type==='range')other.style.setProperty('--percent',100*(number-v.min)/(v.max-v.min)+'%')
   }
  }
  if(!change&&el.type==='number')return;
  if(!change&&mode==='build'&&!preview)return;
  const update=()=>{
   obj[key]=val;
   if(change&&after)after(val);
   if(preview)preview(val);
   if(mode==='camera'&&obj===doc.camera)stage.preview=false
  };
  if(!change){
   update();if(mode!=='build'&&mode!=='audio'&&mode!=='clock'){stage.update(doc);if(mode==='camera')stage.preview=false;dirty=true}
  }else{
   edit(()=>{update();if(mode==='camera')commitView()},mode)
  }
 }
 function performanceUI(){
  return {doc,stage,block,note,metric,cluster,act,field,row,html,slider,flag,choose,edit,select,src,locate,disp,$,modal,download,safeName,message,nativeOp,isDesktop,resizeDoc,stop,
    refresh(){inspector();timeline();dirty=true}}
 }
 function personPanel(o){
  const lockedPose=locked(doc,o),grip=clipsTogether(o);
  const spec=LIB.actors.find(x=>x.id===o.model);
  let h='<div class="tabs">'+(LIB.major===4?['表演','动作','外观','表情','调姿']:['动作','外观','表情','调姿']).map(k=>act(k,()=>{tab=k;inspector(true);timeline();dirty=true},null,k===tab)).join('')+'</div>';
  if(LIB.major===4&&tab==='表演')return h+Panel4.actor(performanceUI(),o);
  if(tab==='动作'){
   if(LIB.major===4&&Panel4.full(o)){
    h+=block('当前动作',metric('表演',o.performance.routine?'双人过招':Panel4.labels[o.performance.mode])+note('这段动作由表演参数生成。切回原动作可继续编辑动捕片段。')+
     cluster(act('编辑表演',()=>select(o.id,'表演'),'user'),act('切回动捕',()=>edit(()=>{if(o.performance?.routine){const other=doc.units.find(a=>a.id===o.performance.partner);if(other?.performance?.partner===o.id)other.performance=Studio4.motion('source');delete doc.linePlan}o.performance=Studio4.motion('source')}),'walk')));
    return h+block('位置与朝向',triple(o,'position','位移 m')+slider(o,'yaw','朝向',-360,360,1,'°'))
   }
   const shot=currentShot(),source=LIB.actions.find(a=>a.id===shot.action);
   const actions=LIB.actions.filter(v=>v.id==='team'?spec.team:spec.clips[v.id]).filter(v=>o.shots.length===1||!['team','carry','haul','sand'].includes(v.id));
   let list=o.shots.length>1?choose({index:shot.id},'index','编辑片段',o.shots.map((k,i)=>[k.id,(i+1)+' · '+titleAction(k.action)]),'ui',{after:value=>{shotId=value;inspector();timeline()}}):'';
   let parts=lockedPose?metric('动作','快跑急停')+note('此测试保留原始脚部轨迹。球的质量、位置及回弹在舞台参数中调节。'):
    list+choose(shot,'action','动作片段',actions.map(a=>[a.id,a.title]),'build',{after:k=>{
      const target=LIB.actions.find(a=>a.id===k);
      shot.from=0;shot.speed=1;shot.frames=target.count;
      if(o.shots.length===1&&doc.units.filter(x=>x.kind==='human').length===1&&['blank','duo','portrait'].includes(doc.preset))resizeDoc(target.count+shot.at);
      else resizeDoc(Math.max(doc.frames,shot.at+shot.frames));
      if(clipsTogether(o)){o.reaction='off';o.arms=[]}
    }})+slider(shot,'at','开始',0,doc.frames-1,1,'f')+
    slider(shot,'from','源起点',0,source.count-1,1,'f')+slider(shot,'frames','长度',1,doc.frames,1,'f')+
    slider(shot,'speed','动作速度',.2,2.8,.05,'×','build',{after:rate=>{
      const stop=Math.ceil((source.count-shot.from)/rate);
      shot.frames=clamp(stop,1,1800-shot.at);resizeDoc(Math.max(doc.frames,shot.at+shot.frames))
    }})+(o.shots.indexOf(shot)>0?flag(shot,'plant','按落脚衔接')+slider(shot,'blend',shot.plant?'过渡最短':'过渡时长',0,30,1,'f')+slider(shot,'turn','衔接转向',-175,175,1,'°'):'')+
    cluster(act('接动作',()=>moreAction(o),'plus',false,grip),act('移除片段',()=>dropShot(o),'minus',false,o.shots.length<2));
   if(!lockedPose&&(shot.at+shot.frames>doc.frames||shot.from+(shot.frames-1)*shot.speed>source.count))
    parts+=note(shot.at+shot.frames>doc.frames?'当前工程会裁短本段，增加工程时长可查看余下动作。':'此段超出源动作长度，末尾将保持最后一帧。');
   h+=block('动作片段',parts);
   if(!lockedPose){
    h+=block('受力与地面',grip?note('握持段由把手约束共同驱动。切换到自由动作后可设置步态。'):
     choose(o,'reaction','身体响应',[['off','原动作'],['auto','根据落脚点判断'],['fall','失衡与起身'],['stumble','踉跄'],['step','适应台阶'],['gap','跨越缺口'],['ice','打滑']])+
     (o.reaction==='off'?'':slider(o,'power','响应幅度',0,1.5,.05,'×')+
       (!['auto','step','gap'].includes(o.reaction)&&doc.preset!=='ice'?slider(o,'second','触发时刻',0,(doc.frames-1)/FPS,.01,'s'):'')+
       (o.model==='winter'&&o.reaction==='fall'?note('冬装深屈髋可能穿插，平地推荐踉跄。'):''))+
     choose(o,'contact','推开道具',[['','关闭'],['feet','脚部'],['hands','手与脚']]));
    if(!grip)h+=block('动作细节',slider(o,'articulation','关节联动',0,1,.05,'×')+
      note('肩背、腰胯和手指随动作联动。手臂的手动调姿最后生效。'));
    h+=block('位置与朝向',triple(o,'position','位移 m')+slider(o,'yaw','朝向',-360,360,1,'°'))
   }
  }
  if(tab==='外观'){
   let models=LIB.actors.filter(m=>o.shots.every(x=>x.action==='team'?m.team:m.clips[x.action]));
   const preserve=()=>{if(LIB.major===4&&active())Casting4.remember(o,active().body.rig)};
   h+=block('造型',(lockedPose?metric('角色',spec.title):choose(o,'model','模型',models.map(a=>[a.id,a.title+'  ·  '+Math.round(a.height*100)+' cm']),'build',{after:preserve}))+
    metric('骨骼',(active()?.body.rig.names.length??'—')+' 个')+(!spec.external||active()?.body.info.human4?paintColor(o,'garment','衣物叠色'):'')+
    choose(o,'hat','头部配件',[['none','无'],['safety','安全帽'],['cap','鸭舌帽']])+(o.hat!=='none'?paintColor(o,'accent','配件颜色'):''));
   h+=block('眼睛',choose(o,'iris','虹膜',Object.entries(LIB.face.irises).map(([k,v])=>[k,v[0]]))+slider(o,'glow','眼睛发光',0,3,.02,'×'));
   if(LIB.major===4&&active()?.body.info.model?.style){
    const dims=Casting4.measure(active().body.rig);
    h+=block('人体底模',metric('臂长',fmt(dims.arm*100,1)+' cm')+metric('腿长',fmt(dims.leg*100,1)+' cm')+
     cluster(act('从此底模换装或调比例',()=>$('create4').click(),'user',false,lockedPose))+
     note('臂长从肩量到腕，腿长从髋量到踝。换角保留原动作，固定的接触位置不随身材缩放。'))
   }
   h+=block('模型信息',metric('身高',fmt(spec.height*100,1)+' cm')+metric('三角面',active()?.body.info.triangles?.toLocaleString()||'—')+
     note(spec.external&&/^model-/.test(spec.id)?'来自外部角色包。工程文件只保存对这个角色包的引用。':'身材、肩宽和腿长各自适配动捕。更换体型后请核对触地。'))
  }
  if(tab==='表情'){
   const faces=[['source','动捕原表情'],...Object.entries(LIB.face.presets).map(([k,v])=>[k,v[0]])];
   const at=src(),mark=o.faces.find(k=>k.frame===at);
   const source=mark?{face:mark.face,expression:mark.amount}:o;
   const up=()=>{if(mark){mark.face=source.face;mark.amount=source.expression}
    else if(o.faces.length)markFace(o,at)};
   h+=block('表情表演',choose(source,'face','状态',faces,'build',{after:up})+
    slider(source,'expression','力度',0,1,.01,'×','build',{after:up})+
    cluster(act(mark?'更新':'记录表情',()=>edit(()=>markFace(o,at,source)),'key'),act('移除',()=>edit(()=>{o.faces=o.faces.filter(v=>v.frame!==at)}),'minus',false,!mark))+
    note('表情之间自动过渡，眨眼与服装形变保留。'));
   h+=block('表情关键帧',o.faces.length?o.faces.map(x=>cluster(act(pad(x.frame+1)+' f · '+(LIB.face.presets[x.face]?.[0]||'动捕'),()=>{locate(x.frame);inspector()},'diamond',x===mark))).join(''):note('在时间轴上换一个位置再记录，可做表情过渡。'))
  }
  if(tab==='调姿'){
   if(grip)return h+block('手臂调姿',note('握持动作会锁定把手，切换到自由动作即可调节手腕。'));
   let n=src(),s=selectedArm,m=o.arms.find(a=>a.side===s&&Math.round(a.second*FPS)===n);
   let draft=copy(m||{side:s,second:n/FPS,radius:.31,elbow:0,roll:0,offset:[0,0,0]});
   const after=()=>{if(m)Object.assign(m,draft);else o.arms.push(copy(draft))};
   const sliders=[['前后',0],['左右',1],['高度',2]].map(([k,j])=>slider(draft.offset,j,k,-55,55,1,'cm','build',{factor:100,after})).join('');
   h+=block('手臂调姿',cluster(act('左手',()=>{selectedArm='l';inspector();dirty=true},null,s==='l'),act('右手',()=>{selectedArm='r';inspector();dirty=true},null,s==='r'))+
    note('暂停后直接拖动手腕圆环。切换机位可以调整深度。')+sliders+
    slider(draft,'elbow','肘向',-105,105,1,'°','build',{after})+slider(draft,'roll','扭腕',-90,90,1,'°','build',{after})+
    slider(draft,'radius','过渡半径',.06,1.5,.01,'s','build',{after})+
    metric('修正点',o.arms.length+' 个')+cluster(act('移除本帧',()=>edit(()=>{o.arms=o.arms.filter(k=>k!==m)}),'minus',false,!m),act('清空',()=>edit(()=>o.arms=[]),'trash',false,!o.arms.length)))
  }
  return h
 }
 function resizeDoc(n){
  doc.frames=clamp(Math.round(n),15,1800);
  const last=doc.frames-1;
  if(doc.tempo&&doc.tempo.center*FPS>last)doc.tempo=null;
  for(let o of doc.units)if(o.kind==='human'){
   o.arms=o.arms.filter(m=>m.second*FPS<=last+.00001);
   if(LIB.major===4&&o.performance){
    const p=o.performance;p.start=Math.min(p.start,last);
    if(p.gesture)p.gesture.at=Math.min(p.gesture.at,last);
    for(const tr of [...Object.values(p.targets||{}),p.gaze])if(tr?.keys){
     tr.keys=tr.keys.filter((k,i)=>i===0||k.frame<=last);
     tr.keys[0].frame=Math.min(tr.keys[0].frame,last)
    }
   }
  }
  doc.frame=clamp(doc.frame,0,last);
  doc.camera.keys=doc.camera.keys.filter(k=>k.frame<=last)
 }
 function scenePanel(){
  const v=doc.stage,k=doc.preset,parameters=params[k]||{};
  const rows=Object.entries(parameters).map(([id,[s,u,a,b,step]])=>slider(v,id,s,a,b,step,u,'build',{after:value=>{
   if(id==='floors'&&doc.camera.anchor==='world'&&!doc.camera.keys.length){
    doc.camera.dist=10.47+Math.max(0,value-3)*2.33;doc.camera.pan[2]=1.32+(value-3)*.488
   }
  }})).join('');
  let summary='';
  const q=stage.data.scene.stats,w=q.water?.[0],c=q.cloths?.[0],actor=stage.actors[0];
  const loss=stage.events.find(e=>e.type==='detach'&&e.id==='deck');
  if(k==='pier')summary=flag(v,'water','桥下蓄水')+metric('板面脱离',loss?loss.second.toFixed(3)+' s':'保持支撑')+metric('实际落脚',stage.input.loads?.length+' 次')+
   note('脚步踩上桥板才加载。把角色沿 Y 轴移出栈桥，或提高承重强度，再对照。');
  if(k==='soil')summary=Object.entries(Terrain3.report(stage)).map(([k,v])=>metric(k,v)).join('')+
    note('把落球质量设为零，比较青绿色测量球在平地和旧坑里的轨迹。');
  if(k==='tank'&&w){
   const b=w.bodies?.find(v=>v.id==='float');
   if(b)summary=metric('浮箱横移',(b.peakDrift_m*100).toFixed(2)+' cm')+metric('浮箱倾斜',b.peakTilt_deg.toFixed(2)+'°')
  }
  if(k==='sail'&&c)summary=metric('布面顶点',c.vertices+' 个')+metric('接触次数',String(c.touches));
  if(k==='tower'||k==='relay')summary=metric('脱落碎块',q.released+' / '+stage.data.scene.panels.reduce((n,a)=>n+a.cells.length,0));
  if(actor?.metrics?.mode)summary+=metric('身体响应',({fall:'撑地起身',step:'跨越台阶',ice:'打滑',stumble:'踉跄',auto:'正常步行',none:'无'})[actor.metrics.mode]||actor.metrics.mode);
  return block('工程设置',row('名称',field(doc,'name','text','工程名称',{mode:'ui'}))+
    slider(doc,'frames','总帧数',15,Math.max(600,doc.frames),1,'f','build',{after:resizeDoc})+
    metric('成片时长',(count()/FPS).toFixed(2)+' s · 30 fps')+
    choose(doc,'scenery','环境',[['dock','港口仓库'],['yard','工业货场'],['studio','摄影棚']])+
    flag(doc,'environment','显示布景')+
    (LIB.major===4&&doc.scenery==='studio'?choose(doc,'studioSet','摄影棚',[['plain','素色影棚'],['workshop','04 号工坊'],['pavilion','南风馆']]):''))+
    (rows||summary?block('场景参数',rows+summary):'')+
    block('时间与求解',cluster(act('局部慢放',tempoPanel,'speed',!!doc.tempo),act('接触记录',stats,'layers'))+note('对象位置、质量或动作改变时重算受影响的物理。仅改机位和灯光时复用结果。'))
 }
 function objectPanel(o){
  const dynamic=Studio3.isProp(o)&&o.mode==='dynamic',fx=o.kind==='vfx';
  const keyed=!dynamic&&o.keys?.length&&!['flag','platform','wall'].includes(o.kind);
  const view=keyed?Props3.pose(o,src()):o;
  const opt=keyed?{after:()=>objectKey(o,view)}:{};
  let details=triple(view,'position','位置 m',-60,60,'build',opt)+slider(view,'yaw','旋转',-360,360,1,'°','build',opt);
  if(!fx&&o.kind!=='light'){
   if(o.kind==='ball')details+=slider(o.size,0,'直径',.08,2,.01,'m','build',{after:v=>o.size=[v,v,v]});
   else details+=triple(o,'size','尺寸 m',.025,12)
  }
  if(!dynamic&&!['flag','platform','wall'].includes(o.kind)){
   let mark=o.keys.find(q=>q.frame===src());
   details+=cluster(act('记录位置',keyframe,'key',!!mark),act('移除关键帧',()=>edit(()=>o.keys=o.keys.filter(x=>x.frame!==src())),'minus',false,!mark))
  }
  let h=block('变换',details);
  if(Studio3.isProp(o)){
   h+=block('刚体',choose(o,'mode','运动类型',[['static','固定 / 关键帧'],['dynamic','重力与碰撞']])+
    (dynamic?slider(o,'mass','质量',.1,140,.1,'kg')+slider(o,'release','自由落体',0,doc.frames/FPS,.01,'s')+
      triple(o,'velocity','初速 m/s',-30,30)+note('刚体从当前位置释放，起始位置与速度由这里决定。'):
       note('存在动态物体时，未设置关键帧的方块、箱体和球参与静态碰撞。')))
  }else if(o.kind==='wall')h+=block('材料与破坏',choose(o,'mode','材料',[['brick','砖块'],['timber','木板'],['glass','玻璃']])+slider(o,'bond','接缝强度',.2,3,.05,'×'));
  if(['light','lamp'].includes(o.kind))h+=block('局部灯光',slider(o,'brightness','功率',0,10,.05,'×','live')+slider(o,'range','范围',.5,16,.1,'m','live'));
  if(o.kind==='flag')h+=block('旗布',slider(o,'wind','风速',0,10,.1,'m/s'));
  if(fx)h+=block('粒子属性',choose(o,'mode','预设',[['spark','火花'],['mist','蒸汽'],['spray','飞溅'],['rain','雨丝'],['dust','尘雾']],'build',{after:key=>{
   const options={spark:[0xffb452,2.7,1.2],mist:[0xe3eeef,.95,3.6],spray:[0x91dbea,3.72,1.4],rain:[0xa7d2ef,4.27,1.8],dust:[0xbc9972,1.42,1.42]};
   [o.color,o.burst,o.lifetime]=options[key];if(key==='rain'){o.position[2]=3.18;o.spread=3;o.amount=910}
  }})+
   slider(o,'start','起点',0,doc.frames-1,1,'f','build',{after:v=>o.end=Math.max(v,o.end)})+
   slider(o,'end','终点',0,doc.frames-1,1,'f','build',{after:v=>o.start=Math.min(v,o.start)})+
   slider(o,'amount','数量',1,2500,1,'粒')+slider(o,'spread','扩散',.01,6,.01,'')+
   slider(o,'burst','速度',0,12,.1,'m/s')+slider(o,'lifetime','寿命',.1,6,.05,'s'));
  return h+block('表面',paintColor(o,'color','颜色')+
    (o.kind==='box'&&!dynamic?choose(o,'material','材质',[[0,'石料'],[3,'金属'],[4,'烤漆'],[5,'发光'],[6,'哑光'],[7,'木纹'],[11,'橡胶']],'build',{after:v=>o.material=+v}):''))
 }

 function cameraPanel(){
  const c=doc.camera,view=stage.pose(sourceTime());
  const choices=[['world','固定位置'],...doc.units.filter(o=>o.visible).map(u=>[u.id,u.name])];
  const setKey=()=>{Object.assign(c,view);stage.preview=false};
  let marked=c.keys.some(k=>k.frame===src());
  return block('构图与跟随',
   choose(c,'anchor','跟随目标',choices,'camera',{after:v=>{c.pan=v==='world'?[0,0,.95]:currentTarget(v)}})+
   (c.anchor==='world'?'':slider(c,'tracking','跟随量',0,1,.01,'×','live'))+
   (subject(doc,c.anchor)?.kind==='human'?choose(c,'framing','跟拍方式',[['off','原始跟随'],['body','全身稳拍'],['portrait','人像稳拍']],'live'):'')+
   slider(view,'dist','距离',.24,34,.01,'m','camera',{preview:setKey})+
   slider(view,'yaw','方位',-360,360,.1,'°','camera',{factor:1/rad,preview:setKey})+
   slider(view,'pitch','仰角',-74,84,.1,'°','camera',{factor:1/rad,preview:setKey})+
   triple(view,'pan','偏移 m',-80,80,'camera',{preview:setKey}))+
   block('镜头',slider(view,'mm','焦距',14,135,.5,'mm','camera',{preview:setKey})+
    slider(c,'fstop','光圈',.8,22,.1,'ƒ','live')+
    slider(c,'scale','微缩倍率',.1,38,.1,'×','live')+
    slider(view,'focus','焦点',0,32,.01,'m','camera',{preview:setKey})+
    note('焦点设为 0 自动对焦。近景优先眼睛，远景对准构图中心。'))+
   block('摄影机轨迹',metric('已记录',c.keys.length+' 个机位')+cluster(act(marked?'更新机位':'记录机位',cameraKey,'key',marked),act('移除',()=>deleteKey(c.keys,src()),'minus',false,!marked))+
    cluster(act('轨迹预览',viewType,'camera',!!(c.keys.length&&stage.preview)),act('重置镜头',defaultLens,'reset')))
 }
 function lookPanel(){
  const light=doc.look;
  const ranges=[['azimuth','灯光方位',-179,180,1,'°'],['elevation','太阳高度',3,89,1,'°'],['key','主光',0,3,.02,'×'],['fill','环境光',0,3,.02,'×'],['rim','轮廓光',0,3,.02,'×'],
   ['exposure','曝光',-3,3,.05,'EV'],['contrast','对比度',.5,1.6,.01,''],['saturation','饱和度',0,2,.01,'×'],['softness','阴影柔化',.05,2.5,.05,'×'],
   ['fog','空气雾',0,.12,.001,''],['bloom','辉光',0,1,.01,''],['grain','胶片颗粒',0,1,.01,''],['vignette','暗角',0,1,.01,'']];
  const controls=(a,b)=>ranges.slice(a,b).map(([k,s,min,max,step,u])=>slider(light,k,s,min,max,step,u,'live')).join('');
  return block('光照风格',choose(light,'look','预设',[['studio','影棚'],['sunset','暖阳'],['blue','蓝调时刻'],['cloud','阴天']],'live',{after:k=>doc.look=Studio3.defaultLook(k)})+
   choose(light,'ground','地面',[['concrete','水泥'],['wet','湿地反光'],['dark','暗面'],['grid','标尺网格']],'live')+controls(0,2))+
   block('光源',controls(2,5)+cluster(act('添加局部光',()=>addObject('light'),'plus')))+
   block('影调',controls(5,9))+block('空气与光学',controls(9))
 }
 function inspector(reset=false){
  const y=panel.scrollTop;
  binding=[];clicks=[];
  const o=current(),k=selected;
  const title=selTitle(doc,k);
  let h='<h2>'+icon(o?objects[o.kind][1]:nameOf[k])+(o?field(o,'name','text','对象名',{mode:'ui'}):html(title))+'<span class="space"></span><em>'+(k==='scene'?(LIB.major||3)+'.0':'')+'</em></h2>';
  if(k==='scene')h+=(LIB.major===4?Panel4.scene(performanceUI()):'')+scenePanel();
  else if(k==='camera')h+=cameraPanel();
  else if(k==='look')h+=lookPanel();
  else if(k==='fx'){
   const q=doc.effects;
   h+=block('渲染',slider(q,'dof','景深',0,2,.01,'×','live')+slider(q,'ao','接触阴影',0,2,.01,'×','live')+
    slider(q,'shutter','运动快门',0,1.5,.01,'f','live')+note('运动快门在多采样视频导出时生效。'))+
    block('环境特效',flag(q,'dust','飞沫与粒子','live')+flag(q,'water','水面与水域')+slider(q,'mist','背景蒸汽',0,1,.02,'×')+
     cluster(act('添加粒子',()=>addObject('vfx'),'spark')))+
    block('时间',metric('局部慢放',doc.tempo?doc.tempo.rate+'×':'关闭')+cluster(act('设置慢放',tempoPanel,'speed')))
  }
  else if(k==='sound'){
   const a=doc.sound;
   h+=block('声道',slider(a,'level','总输出',0,1.5,.01,'×','audio')+slider(a,'foley','步伐衣料',0,1.5,.01,'×','audio')+
    slider(a,'fx','接触效果',0,1.5,.01,'×','audio')+slider(a,'ambience','环境声',0,1.5,.01,'×','audio')+
    slider(a,'space','空间听感',0,1,.01,'×','audio')+slider(a,'reverb','反射',0,.6,.01,'×','audio')+
    note('空间听感跟随机位，计算声源的左右、远近和箱体遮挡。设为 0 可关闭。')+
    cluster(act(muted?'开启声音':'静音',toggleSound,muted?'mute':'sound'),act('导出混音',saveWav,'download'))+
    note('预览静音只控制播放。导出时使用以上音量和当前时间映射。'))
  }
  else if(o)h+=o.kind==='human'?personPanel(o):objectPanel(o);
  panel.innerHTML=h;
  panel.querySelectorAll('details').forEach(el=>el.ontoggle=()=>{fold[el.dataset.section]=el.open});
  panel.scrollTop=reset?0:y
 }
 function moreAction(o){
  if(clipsTogether(o))return;
  const model=LIB.actors.find(a=>a.id===o.model),last=o.shots.at(-1);
  let h=LIB.actions.filter(k=>model.clips[k.id]&&!['sand','team','carry','haul'].includes(k.id));
  modal('接入下一段动作','assets','<div id="libraryGrid">'+h.map(a=>'<button class="assetButton" data-addshot="'+a.id+'">'+icon('walk')+html(a.title)+'<small>'+(a.count/FPS).toFixed(1)+' s</small></button>').join('')+'</div><p class="note">从上一段动作的结束位置继续，衔接时自动混合骨骼和重心。</p>')
 }
 function dropShot(o){
  if(o.shots.length<2)return;
  edit(()=>{o.shots=o.shots.filter(s=>s!==currentShot());shotId=o.shots.at(-1).id})
 }
 function split(){
  const o=current(),part=currentShot(),at=src();
  if(!o||!part||locked(doc,o)||clipsTogether(o)||LIB.major===4&&Panel4.full(o))return;
  if(at<=part.at+1||at>=part.at+part.frames-1)return message('把播放头移到动作片段内');
  edit(()=>{
   const delta=at-part.at;
   let next={...part,id:Studio3.id('shot'),at,frames:part.frames-delta,turn:0,from:part.from+part.speed*delta,blend:0};
   if(next.from>=LIB.actions.find(v=>v.id===part.action).count)return message('保持段不能继续切分');
   part.frames=delta;o.shots.splice(o.shots.indexOf(part)+1,0,next);shotId=next.id
  })
 }
 function setMark(keys,k){
  const index=keys.findIndex(q=>q.frame===k.frame);
  if(index>=0)keys.splice(index,1,k);else keys.push(k);
  keys.sort((x,y)=>x.frame-y.frame)
 }
 function markFace(o,frame=src(),p=o){setMark(o.faces,{frame,face:p.face,amount:p.expression})}
 function commitView(){if(doc.camera.keys.length&&!stage.preview)setMark(doc.camera.keys,{frame:src(),...poseOf(doc.camera)})}
 function deleteKey(keys,n){
  edit(()=>{const k=keys.findIndex(v=>v.frame===n);if(k>=0)keys.splice(k,1)},keys===doc.camera.keys?'camera':'build')
 }
 function viewType(){
  if(!canEdit())return;
  if(!doc.camera.keys.length){select('camera');message('按 K 记录机位后即可预览轨迹');return}
  stage.preview=!stage.preview;dirty=true;if(selected==='camera')inspector()
 }
 function cameraKey(){
  const pose=stage.keyPose(sourceTime()),frame=src();
  edit(()=>{Object.assign(doc.camera,pose);setMark(doc.camera.keys,{frame,...copy(pose)});stage.preview=true},'camera',{text:'已记录第 '+(frame+1)+' 帧机位'})
 }
 function objectKey(o,v=Props3.pose(o,src())){
  o.position=v.position.slice();o.yaw=v.yaw;
  setMark(o.keys,{frame:src(),position:v.position.slice(),yaw:v.yaw})
 }
 function keyframe(){
  const o=current();
  if(LIB.major===4&&o?.kind==='human'&&tab==='表演')return Panel4.record(performanceUI(),o);
  if(o?.kind==='human'&&tab==='表情'){
   edit(()=>{const value=o.faces.find(k=>k.frame===src());
    markFace(o,src(),value?{face:value.face,expression:value.amount}:o)});return
  }
  if(o?.keys&&!['flag','platform','wall'].includes(o.kind)&&o.mode!=='dynamic'){
   edit(()=>objectKey(o),'build',{text:'已记录道具位置'});return
  }
  cameraKey()
 }
 function currentTarget(id){
  const q=subject(doc,id);if(!q)return [0,0,.9];
  return q.kind==='human'?[0,0,.87]:[0,0,0]
 }
 function focusObject(){
  const o=current();
  if(!o){
   if(doc.camera.keys.length){select('camera');message('按 K 添加机位。重置镜头会清空轨迹，可以撤销。');return}
   defaultLens();return
  }
  edit(()=>{
   let d=o.kind==='human'?(o.shots[0].action==='team'?5.7:5.07):Math.max(1.6,Math.max(...o.size)*2.9);
   const c=doc.camera,here=stage.pose(sourceTime());
   const aims=c.keys.map(k=>add(stage.anchor(k.frame),k.pan));
   Object.assign(c,here,{anchor:selected,pan:currentTarget(selected),tracking:1,dist:d,mm:44,focus:0});
   if(c.keys.length){
    c.keys.forEach((k,i)=>k.pan=sub(aims[i],stage.anchor(k.frame)));
    setMark(c.keys,{frame:src(),...poseOf(c)})
   }
  },'camera')
 }
 function defaultLens(){edit(()=>{doc.camera=Studio3.preset(doc.preset).camera},'camera',{text:'已重置当前机位与轨迹，可撤销'})}
 function tempoPanel(){
  if(!canEdit())return;
  const f=src(),q=doc.tempo||{center:f/FPS,rate:.32,width:.42,fade:.18};
  const slider=(id,name,value,a,b,step)=>'<div class="row"><label>'+name+'</label><input type="range" id="'+id+'" min="'+a+'" max="'+b+'" step="'+step+'" value="'+value+'"><output style="min-width:72px;text-align:right"></output></div>';
  modal('局部慢放','',slider('tempoAt','中心帧',Math.round(q.center*FPS)+1,1,doc.frames,1)+slider('tempoRate','速度',q.rate,.125,1,.005)+slider('tempoWidth','范围',q.width,.04,4,.01)+slider('tempoFade','缓入缓出',q.fade,0,1.6,.01)+
   '<p id="tempoDuration" class="note"></p><div class="panelFoot"><button data-close>取消</button><button id="tempoOff" class="secondary">关闭慢放</button><button id="tempoOn" class="primary">应用</button></div>');
  const settings=()=>({center:(+$('tempoAt').value-1)/FPS,rate:+$('tempoRate').value,width:+$('tempoWidth').value,fade:+$('tempoFade').value});
  const apply=()=>{
   for(let [name,unit]of [['tempoAt',' 帧'],['tempoRate',' ×'],['tempoWidth',' s'],['tempoFade',' s']]){
    const el=$(name);el.nextElementSibling.textContent=el.value+unit;
    el.style.setProperty('--percent',(el.value-el.min)/(el.max-el.min)*100+'%')
   }
   const c=new ShotClock(doc.frames,FPS,settings());
   $('tempoDuration').textContent='源时长 '+(doc.frames/FPS).toFixed(2)+' s　→　成片 '+(c.frames/FPS).toFixed(2)+' s。动作、粒子、声音和摄影机同步。'
  };
  body.oninput=apply;pop.addEventListener('close',()=>body.oninput=null,{once:true});apply();
  $('tempoOn').onclick=()=>{let v=settings();pop.close();edit(()=>doc.tempo=v,'clock')};
  $('tempoOff').onclick=()=>{pop.close();edit(()=>doc.tempo=null,'clock')}
 }

 const eventNames={contact4:'格挡拟音',legPass4:'起腿破风',sleeve:'衣袖',highfive:'击掌',switch:'按键',keyup:'回弹',glide:'滑行',jointBreak:'轨道脱扣',landing:'落地',footstep:'脚步',contact:'接触',load:'载荷',supportLost:'支撑失效',brace:'掌根撑地',knee:'屈膝触地',rise:'起身',regain:'恢复平衡',impact:'碰撞',crack:'开裂',detach:'脱离',splash:'入水',dent:'地面沉陷',free:'释放',grasp:'握紧',release:'松手',lift:'提起',settle:'落稳',fabric:'布面受力',spark:'火花',rain:'雨丝',mist:'蒸汽',dust:'扬尘',spray:'飞溅',slide:'打滑',slip:'打滑',stumble:'踉跄',step:'步伐'};
 function stats(){
  const q=stage.data.scene.stats,summary={...q};
  let metrics=[['源动作',doc.frames+' 帧'],['成片',count()+' 帧'],['本次模拟',stage.data.cached?'复用':Math.round(stage.data.elapsed)+' ms'],['碰撞体',q.colliders??0],['参与角色',stage.actors.length],['脱离碎块',q.released||0]];
  const wet=q.water?.[0]?.bodies?.find(v=>v.id==='float');
  if(wet)metrics.push(['浮箱横移',(wet.peakDrift_m*100).toFixed(2)+' cm'],['浮箱升沉',(wet.peakHeave_m*100).toFixed(2)+' cm']);
  const list=stage.events.filter(e=>eventNames[e.type]);
  modal('接触记录','',
   '<div class="stats">'+metrics.map(([name,value])=>'<div>'+html(name)+'<b>'+html(value)+'</b></div>').join('')+'</div>'+
   '<p class="note">点击可跳到对应的成片时间。</p><div class="events">'+
   list.slice(0,360).map(e=>'<button data-jump="'+fmt(disp(e.second*FPS),4)+'"><time>'+timecode(disp(e.second*FPS))+'</time>'+eventNames[e.type]+'<small>'+html(e.id||e.side||'')+'</small></button>').join('')+
   (!list.length?'<p class="note">这段没有碰撞记录。</p>':'')+'</div><div class="panelFoot"><button class="secondary" id="dumpEvents">导出接触记录</button><button class="primary" data-close>完成</button></div>');
  $('dumpEvents').onclick=()=>download(new Blob([JSON.stringify({stats:summary,frames:count(),fps:FPS,events:stage.events.map(e=>({...e,outputSecond:stage.clock.display(e.second)}))},null,2)],{type:'application/json'}),safeName(doc.name)+'-events.json')
 }
 const tones={motion:'#58d9bb',motion2:'#97aefa',camera:'#ad97eb',sound:'#72aee4',fx:'#da91c0',contact:'#efb15a'};
 const pct=f=>clamp(disp(f)/count()*100,0,100);
 const tickPct=i=>clamp(i/count()*100,0,100);
 function timeline(){
  const lanes=$('lanes'),tracks=$('tracks'),header=$('trackLabels'),n=count(),w=tracks.clientWidth*zoom;
  let step=[1,2,3,5,6,10,15,30,60,90,150,300,450].find(v=>v*w/n>=50)||600;
  const marker=(f,color,title,mode,index)=>'<button title="'+html(title)+'" data-point="'+mode+'" data-index="'+index+'" class="marker" style="--tone:'+color+';left:'+clamp(pct(f),.6,99.4)+'%"></button>';
  const line=color=>'<div class="trackline" style="--tone:'+color+'"></div>';
  let txt='<div class="ruler">';
  for(let i=0;i<n;i+=step){
   const label=step<FPS&&i%FPS?Math.floor(i/FPS)+'s '+i%FPS+'f':(i/FPS).toFixed(i%FPS?1:0)+'s';
   if(i*w/n+29<w)txt+='<span style="left:'+tickPct(i)+'%">'+label+'</span>'
  }
  txt+='</div>';
  let head='<button class="counter" title="输入帧号定位"><b id="counter"></b></button>';
  const oldscroll=tracks.scrollTop;
  function lane(key,name,mark,col,x,active=selected===key){
   head+='<button data-lane="'+key+'" class="'+(active?'selected':'')+'"><i style="color:'+col+'">'+icon(mark)+'</i><span>'+html(name)+'</span></button>';
   txt+='<div data-lane="'+key+'" class="lane '+(active?'active':'')+'">'+x+'</div>'
  }
  const block=(id,label,mark,at,last,color,fixed=false,idx='')=>{
   const l=pct(at),width=pct(last)-l,trim=fixed?'':'<i class="trim" data-edge="a"></i><i class="trim right" data-edge="b"></i>';
   return '<button data-clip="'+id+'" data-id="'+idx+'" class="block '+(currentShot()?.id===id?' active':'')+(fixed?' fixed':'')+'" style="left:'+l+'%;width:'+Math.max(.2,width)+'%;--tone:'+color+'" title="'+html(label)+'">'+trim+icon(mark,14)+'<span>'+html(label)+'</span><small>'+fmt((disp(last)-disp(at))/FPS,2)+'s</small></button>'
  };
  let j=0;
  for(let o of doc.units.filter(q=>q.kind==='human')){
   const tone=!o.visible?'#747d88':j++%2?tones.motion2:tones.motion;
   if(LIB.major===4&&o.performance?.mode==='duet'&&o.performance.routine)
    lane(o.id,o.name,'user',tone,ScorePanel4.lane(o,stage.nodes.get(o.id),tone,pct,disp,html,doc.frames,w));
   else if(LIB.major===4&&Panel4.full(o))lane(o.id,o.name,'user',tone,block(o.shots[0].id,Panel4.labels[o.performance.mode],'user',0,doc.frames,tone,true,o.id));
   else lane(o.id,o.name,'user',tone,o.shots.map(s=>block(s.id,titleAction(s.action),s.action==='team'?'team':'walk',s.at,s.at+s.frames,tone,locked(doc,o),o.id)).join(''));
   if(o.faces.length||selected===o.id&&tab==='表情')lane(o.id,'表情','face',tones.fx,line(tones.fx)+o.faces.map((k,i)=>marker(k.frame,tones.fx,LIB.face.presets[k.face]?.[0]||'原表情','face',i)).join(''),selected===o.id&&tab==='表情');
   if(o.arms.length||selected===o.id&&tab==='调姿')lane(o.id,'手腕修正','bone',tones.fx,line(tones.fx)+o.arms.map((k,i)=>marker(k.second*FPS,tones.fx,k.side==='l'?'左手':'右手','arm',i)).join(''))
  }
  const cams=doc.camera.keys;
  lane('camera','主摄影机','camera',tones.camera,block('view',cams.length?'镜头轨迹 · '+cams.length+' 个机位':doc.camera.anchor==='world'?'固定机位':'平滑跟拍','camera',0,doc.frames,tones.camera,true)+cams.map((k,i)=>marker(k.frame,tones.camera,'机位 '+(i+1),'camera',i)).join(''));
  for(const u of doc.units.filter(o=>o.keys?.length||o.kind==='vfx')){
   const a=u.kind==='vfx';
   lane(u.id,u.name,a?'spark':'cube',tones.fx,(a?block('fx'+u.id,'粒子','spark',u.start,u.end+1,tones.fx,false,u.id):line(tones.fx))+u.keys.map((k,i)=>marker(k.frame,tones.fx,'变换 '+(i+1),'object',i)).join(''))
  }
  const seen=[];
  let dots=line(tones.contact);
  for(const [i,e]of stage.events.entries()){
   if(!eventNames[e.type]||e.second>doc.frames/FPS)continue;
   const at=e.second*FPS;
   if(seen.length&&disp(at)-disp(seen.at(-1))<Math.max(1.25,9*n/w))continue;
   seen.push(at);dots+=marker(at,tones.contact,(e.second).toFixed(3)+' s  '+eventNames[e.type],'event',i)
  }
  lane('scene','接触事件','layers',tones.contact,dots,false);
  lane('sound','声音','music',tones.sound,'<canvas class="wave" id="wave"></canvas>');
  if(doc.tempo){
   const {center,width}=doc.tempo,l=pct((center-width*.5)*FPS),r=pct((center+width*.5)*FPS);
   txt+='<i title="局部慢放" id="slowZone" style="left:'+l+'%;width:'+(r-l)+'%"></i>'
  }
  lanes.style.width=zoom*100+'%';lanes.style.setProperty('--minor',(step/n*100/5)+'%');
  lanes.innerHTML=txt+'<i id="needle"></i>';header.innerHTML=head;
  tracks.scrollTop=header.scrollTop=oldscroll;
  $('duration').textContent=timecode(n);$('zoom').value=zoom;$('zoom').style.setProperty('--percent',(zoom-1)/7*100+'%');
  drawSound();updateClock()
 }
 function drawSound(){
  const c=$('wave');if(!c)return;
  const w=c.width=Math.max(40,Math.round($('lanes').offsetWidth)),h=c.height=24,ctx=c.getContext('2d');
  ctx.fillStyle='#79aedc';
  const levels=audio.envelope(w,count()/FPS);
  for(let j=0;j<w;j+=3){let a=Math.max(.7,levels[j]*10);ctx.fillRect(j,12-a,1.65,a*2)}
 }
 function updateClock(){
  const a=Math.round(t),n=count(),f=src();
  $('tc').textContent=timecode(a);
  if(LIB.major===4&&doc.linePlan){
   for(let b of panel.querySelectorAll('[data-cue4]'))b.classList.toggle('current',+b.dataset.cue4<=f&&f<+b.dataset.stop4)
  }
  if($('counter'))$('counter').textContent='F '+String(a+1).padStart(3,'0')+' / '+n;
  if($('needle'))$('needle').style.left=tickPct(t)+'%';
  if(playing&&zoom>1){
   const lane=$('lanes'),track=$('tracks'),x=lane.offsetWidth*t/n;
   if(x<track.scrollLeft||x>track.scrollLeft+track.clientWidth-18)track.scrollLeft=Math.max(0,x-24)
  }
  $('key').classList.toggle('marked',allKeys().some(v=>v.frame===f));
  const v=stage.preview&&doc.camera.keys.length?'镜头轨迹':!stage.preview&&doc.camera.keys.length?'自由视角':doc.camera.anchor==='world'?'固定机位':'跟随机位';
  $('cameraLabel').textContent=v;$('viewType').classList.toggle('manual',!stage.preview)
 }
 function refreshAt(){
  if(!ready||rendering)return;
  if(selected==='camera'||current()?.keys||['表情','调姿','表演'].includes(tab))inspector();
  updateClock();dirty=true
 }
 function pointerFrame(e){
  const b=$('lanes').getBoundingClientRect();
  return clamp((e.clientX-b.left)/b.width*count(),0,count()-1)
 }
 let lastMark=null;
 function startDrag(e){
  if(!canEdit()||e.button!==0)return;
  stop();e.preventDefault();
  const button=e.target.closest('[data-clip]'),lane=e.target.closest('.lane')?.dataset.lane,hit=e.target.closest('[data-point]');
  const at=Math.round(pointerFrame(e));
  if(hit){
   const o=subject(doc,lane),kind=hit.dataset.point,i=Number(hit.dataset.index);
   const entries={arm:o?.arms,face:o?.faces,camera:doc.camera.keys,event:stage.events,object:o?.keys}[kind];
   const m=entries[i],f=kind==='arm'||kind==='event'?m.second*FPS:m.frame;
   locate(f);
   if(kind!=='event'){
    selected=lane;tab=kind==='face'?'表情':kind==='arm'?'调姿':'动作';
    if(kind==='arm')selectedArm=m.side;
    trackDrag={type:'key',lane,kind,m,entries,before:copy(m),hit,px:e.clientX,alt:e.altKey}
   }else{message(eventNames[m.type]+' · '+m.second.toFixed(3)+' s');refreshAt()}
  }else if(LIB.major===4&&button&&Panel4.full(subject(doc,button.dataset.id))){
   select(button.dataset.id,'表演');seek(at);refreshAt();trackDrag={type:'seek'}
  }else if(button&&!button.classList.contains('fixed')){
   const key=button.dataset.id,o=subject(doc,key);selected=key;tab='动作';
   let clip=o.shots?.find(s=>s.id===button.dataset.clip);
   if(clip)shotId=clip.id;
   trackDrag={type:'block',x:e.clientX,from:Math.round(stage.clock.physical(at/FPS)*FPS),o,clip,button,edge:e.target.dataset.edge,original:copy(clip||o)};
   seek(at)
  }else{trackDrag={type:'seek'};seek(at)}
  if(trackDrag)$('tracks').setPointerCapture(e.pointerId)
 }
 function dragTrack(e){
  if(!trackDrag)return;
  const t1=Math.round(pointerFrame(e)),f=clamp(Math.round(stage.clock.physical(t1/FPS)*FPS),0,doc.frames-1),q=trackDrag;
  if(q.type==='seek'){seek(t1);return}
  if(q.type==='key'){
   if(Math.abs(q.px-e.clientX)<3)return;
   q.target=f;q.hit.style.left=pct(f)+'%';locate(f);return
  }
  if(Math.abs(e.clientX-q.x)<3)return;
  const b=q.original,D=f-q.from,start=q.clip?b.at:b.start,len=q.clip?b.frames:b.end-b.start+1;
  let a=start,r=start+len,trim=0;
  if(q.edge==='a'){a=clamp(start+D,q.clip?Math.max(0,start-Math.floor(b.from/b.speed)):0,r-1);trim=a-start}
  else if(q.edge==='b')r=clamp(r+D,a+1,doc.frames);
  else{a=clamp(a+D,0,Math.max(0,doc.frames-len));r=a+len}
  q.result=q.clip?{at:a,frames:r-a,from:Math.max(0,b.from+trim*b.speed)}:{start:a,end:r-1};
  q.button.style.left=pct(a)+'%';q.button.style.width=(pct(r)-pct(a))+'%';locate(f)
 }
 function dropTrack(e,cancel=false){
  if(!trackDrag)return;
  let q=trackDrag;trackDrag=null;
  if(cancel){timeline();return}
  if(q.type==='key'&&q.target==null){
   const now=performance.now(),key=[q.lane,q.kind,q.entries.indexOf(q.m)].join('|');
   if(lastMark?.m===q.m&&lastMark.key===key&&now-lastMark.time<430){
    lastMark=null;
    edit(()=>q.entries.splice(q.entries.indexOf(q.m),1),q.kind==='camera'?'camera':'build',{text:'已移除关键帧'});
    return
   }
   lastMark={key,m:q.m,time:now}
  }else lastMark=null;
  if(q.type==='key'&&q.target!=null){
   const isArm=q.kind==='arm';
   if(q.entries.some(k=>k!==q.m&&(isArm?k.side===q.m.side&&Math.round(k.second*FPS)===q.target:k.frame===q.target))){
    timeline();message('这个位置已有关键帧');return
   }
   edit(()=>{if(isArm)q.m.second=q.target/FPS;else q.m.frame=q.target;
    q.entries.sort((a,b)=>isArm?a.second-b.second:a.frame-b.frame)
   },q.kind==='camera'?'camera':'build')
  }else if(q.type==='block'&&q.result){
   edit(()=>{Object.assign(q.clip||q.o,q.result);q.o.shots?.sort((a,b)=>a.at-b.at)})
  }else if(q.type!=='seek')paintUI(true);else refreshAt()
 }

 function chooseTool(k){
  tool=k;
  $$('[data-tool]').forEach(b=>b.classList.toggle('selected',b.dataset.tool===k));
  canvas.style.cursor=k==='pick'?'grab':'crosshair';dirty=true
 }
 function viewAxes(){
  const c=stage.camera(sourceTime()),forward=unit(sub(c.aim,c.eye)),right=unit(ArmLayer.cross(forward,[0,0,1])),up=ArmLayer.cross(right,forward);
  const factor=36/(c.mm*screenW);
  return {...c,forward,right,up,factor}
 }
 function cursor(e){
  const b=canvas.getBoundingClientRect();return [e.clientX-b.left,e.clientY-b.top]
 }
 function groundPoint(x,y,z=stage.world.floorZ){
  const k=viewAxes();
  let ray=add(k.forward,add(scale(k.right,(x-screenW*.5)*k.factor),scale(k.up,(screenH*.5-y)*k.factor)));
  if(Math.abs(ray[2])<.0001)return [k.aim[0],k.aim[1],z];
  const t=(z-k.eye[2])/ray[2];
  const p=add(k.eye,scale(ray,clamp(t,.08,140)));
  if(doc.preset==='soil'&&Math.abs(p[1])<1.8&&p[0]>-1.6&&p[0]<9.2&&z!==0)return groundPoint(x,y,0);
  if(doc.preset==='pier'&&Math.abs(p[1])<.912&&z!==0)return groundPoint(x,y,0);
  return p
 }
 const project=p=>stage.world.project(p,screenW,screenH);
 function dot2(p,r,fill,stroke){
  if(!p)return;pen.beginPath();pen.arc(p[0],p[1],r,0,Math.PI*2);
  if(fill){pen.fillStyle=fill;pen.fill()}if(stroke){pen.strokeStyle=stroke;pen.stroke()}
 }
 function route(a,b,color,w){
  if(!a||!b)return;
  pen.lineWidth=w;pen.strokeStyle=color;pen.beginPath();pen.moveTo(a[0],a[1]);pen.lineTo(b[0],b[1]);pen.stroke()
 }
 function position(o){
  const a=stage.nodes.get(o.id);
  if(a)return a.body.point('pelvis');
  if(stage.override?.id===o.id)return stage.override.position;
  if(o.mode==='dynamic'){
   const i=stage.world.propIds[o.id]*8,q=stage.world.stage.rows;
   if(Number.isFinite(i))return Array.from(q.subarray(i+4,i+7))
  }
  return Props3.transform(o,sourceTime()).slice(0,3)
 }
 function drawOverlay(){
  const w=screenW,h=screenH,ctx=pen;
  ctx.clearRect(0,0,w,h);armDots=null;pickCache=[];
  if($('grid').classList.contains('selected')){
   ctx.save();ctx.setLineDash([6,5]);ctx.strokeStyle='#ffffff62';ctx.lineWidth=1;ctx.strokeRect(.06*w,.06*h,.88*w,.88*h);
   for(let i of [1,2]){
    route([i*w/3,0],[i*w/3,h],'#fbfbfb66',1);route([0,i*h/3],[w,i*h/3],'#fbfbfb66',1)
   }
   ctx.restore()
  }
  if($('bones').classList.contains('selected')){
   for(let a of stage.actors){
    const q=a.body,pt=k=>project(q.point(k));
    for(const k of q.rig.names){
     let p=q.rig.parents[k];
     if(!p||p==='Root'||k.includes('twist')||k.includes('eye')||k.includes('thumb')||k.includes('middle')||k.includes('pinky')||k.includes('ring')||k.includes('index'))continue;
     route(pt(k),pt(p),'#10232caa',4);route(pt(k),pt(p),'#8bf6e2',1.8);dot2(pt(k),2.6,'#ffffffb0','#2f8c83')
    }
   }
  }
  if(LIB.major===4)Panel4.draw(stage,ctx,project,dot2,route,sourceTime(),selected);
  const a=active(),o=current();
  for(let item of doc.units.filter(n=>n.visible)){
   let pos=position(item),point=project(pos);if(!point)continue;
   const h0=item.kind==='human'?1.56:item.size[2],dx=item.kind==='human'?.48:item.size[0];
   let p1=project(add(pos,[0,0,h0/2])),p2=project(add(pos,[dx/2,0,0]));
   const rx=clamp(p2?Math.abs(p2[0]-point[0]):26,14,w*.38),ry=clamp(p1?Math.abs(p1[1]-point[1]):40,14,h*.46);
   pickCache.push({point,rx,ry,pos,id:item.id})
  }
  if(!playing&&o&&o.visible&&tool!=='pick'&&tab!=='调姿'){
   const p=project(position(o));if(p){
    ctx.save();ctx.lineWidth=2;
    if(tool==='move'){
     const A=position(o),s=length(sub(A,stage.camera(sourceTime()).eye))*36/(stage.camera(sourceTime()).mm*w)*62;
     for(let k=0;k<3;k++){
      const dir=[0,0,0];dir[k]=s;const to=project(add(A,dir)),c=['#ff9688','#7eeee1','#9dbdff'][k];
      if(to){route(p,to,c,2);dot2(to,5,c,'#131b2177');ctx.fillStyle=c;ctx.font='bold 11px Segoe UI';ctx.fillText('XYZ'[k],to[0]+8,to[1]-2)}
     }
    }else dot2(p,36,null,'#f0c889');
    dot2(p,6,'#101921','#fff');ctx.restore()
   }
  }
  if(!playing&&tab==='调姿'&&a&&!clipsTogether(o)){
   armDots={};
   for(let side of ['l','r']){
    const pos=k=>project(a.body.point(k+'_'+side));
    const c=side===selectedArm?'#ffc38a':'#e4f1ff';
    route(pos('upperarm'),pos('lowerarm'),c,1.7);route(pos('lowerarm'),pos('hand'),c,1.7);dot2(pos('lowerarm'),3,c);
    const p=armDots[side]=pos('hand');if(!p)continue;
    dot2(p,14,'#18232ccd',c);ctx.fillStyle=c;ctx.font='12px Microsoft YaHei';ctx.textAlign='center';ctx.fillText(side==='l'?'左':'右',p[0],p[1]+4)
   }
  }
  if(move&&move.kind==='object'&&move.preview){
   const p=project(move.preview);if(p){route(project(move.startWorld),p,'#fff7a8',1);dot2(p,8,'#eeb05a','#483722')}
  }
 }
 function hit(x,y){
  let best=Infinity,which=null;
  for(let p of pickCache){
    const r=Math.hypot((x-p.point[0])/p.rx,(y-p.point[1])/p.ry);
    if(r<1.38&&r<best){best=r;which=p.id}
  }
  return which
 }
 function startView(e){
  if(!canEdit())return;
  stop();canvas.setPointerCapture(e.pointerId);
  const [x,y]=cursor(e),axes=viewAxes(),left=e.button===0;
  const item=current();
  if(armDots&&left){
   for(let s of ['l','r']){
    const h=armDots[s];if(!h||Math.hypot(x-h[0],y-h[1])>20)continue;
    selectedArm=s;
    const n=src(),entry=item.arms.find(k=>Math.round(k.second*FPS)===n&&k.side===s);
    const base=copy(entry||{side:s,second:n/FPS,offset:[0,0,0],radius:.31,elbow:0,roll:0});
    const actor=active();
    let clone=Motion3.clone(actor.base);
    if(actor.person.reaction!=='off'||item.articulation>0)clone=Motion3.rigLayer({...item,arms:[]},actor.body,actor.base,stage.data.scene,doc).clip;
    const track=new ArmTrack(clone,actor.body.rig,actor.body.info.morphs);
    move={kind:'arm',actor,base,entry,x,y,axes,track,clip:clone,initial:actor.clip,origin:actor.body.point('hand_'+s)};
    return
   }
  }
  let clicked=hit(x,y);
  if(left&&tool!=='pick'&&!e.altKey&&item&&item.visible&&!locked(doc,item)){
   if(tool==='scale'&&(item.kind==='human'||item.kind==='light'||item.kind==='vfx'))return message('人物的身材在外观里选择，灯光和粒子在属性里调节');
   let A=position(item),p=project(A),axis=null;
   if(tool==='move'&&p){
    const s=length(sub(A,axes.eye))*axes.factor*62;
    for(let k=0;k<3;k++){
     let d=[0,0,0];d[k]=s;let b=project(add(A,d));
     if(b&&Math.hypot(x-b[0],y-b[1])<14)axis={i:k,dx:b[0]-p[0],dy:b[1]-p[1],s}
    }
   }
   const animated=item.mode!=='dynamic'&&item.keys?.length&&!['flag','platform','wall'].includes(item.kind);
   const sampled=animated?Props3.pose(item,src()):{position:item.position.slice(),yaw:item.yaw};
   const cast=item.kind==='human'?stage.actors.filter(a=>a.person.id===item.id).map(a=>[a,a.clip]):[];
   move={kind:'object',item,before:copy(item),sampled,startWorld:A,axes,x,y,axis,pressed:clicked,cast,animated};return
  }
  hold={x,y,axes,start:stage.pose(sourceTime()),before:copy(doc.camera),pan:!left||e.shiftKey,clicked:left?clicked:null,changed:false}
 }
 function screenDelta(axes,x,y,pos){
  const depth=ArmLayer.dot(sub(pos,axes.eye),axes.forward);
  return scale(add(scale(axes.right,x),scale(axes.up,-y)),depth*axes.factor)
 }
 function animMove(e){
  if(!canEdit())return;
  const [x,y]=cursor(e);
  if(move){
   const q=move,dx=x-q.x,dy=y-q.y;
   if(Math.hypot(dx,dy)<3&&!q.changed)return;
   q.changed=true;
   if(q.kind==='arm'){
    const delta=screenDelta(q.axes,dx,dy,q.origin),target=add(q.base.offset,delta).map(v=>clamp(v,-.55,.55));
    q.after={...q.base,offset:target};
    const marks=current().arms.filter(k=>k!==q.entry).concat(q.after);
    q.track.apply(marks);
    q.actor.clip=q.clip;
    if(q.actor===stage.actors[0])stage.world.clip=q.clip;
   }else{
    const o=q.item,s=q.before;
    if(q.animated&&tool!=='scale')Object.assign(o,copy(q.sampled));
    if(tool==='move'){
     const a=groundPoint(q.x,q.y,q.startWorld[2]),b=groundPoint(x,y,q.startWorld[2]);
     let d=e.shiftKey?[0,0,-dy*length(sub(q.startWorld,q.axes.eye))*q.axes.factor]:sub(b,a);
     if(q.axis){
      const {dx:u,dy:v,s:step,i}=q.axis;d=[0,0,0];d[i]=(dx*u+dy*v)*step/Math.max(u*u+v*v,1)
     }
     o.position=add(q.sampled.position,d).map(v=>clamp(e.ctrlKey?Math.round(v*10)/10:v,-100,100));q.preview=add(q.startWorld,d)
    }else if(tool==='turn'){o.yaw=(q.sampled.yaw+dx*.6)%360}
    else if(tool==='scale'){
     const factor=Math.exp((dx-dy)*.005);o.size=s.size.map(x=>clamp(x*factor,.04,8))
    }
    if(tool!=='scale')stage.override={...o,keys:[]};
    for(let [member,initial] of q.cast){
     member.clip=Motion3.preview(initial,q.before,o);
     if(member===stage.actors[0])stage.world.clip=member.clip
    }
   }
   dirty=true;return
  }
  if(!hold)return;
  const q=hold,dx=x-q.x,dy=y-q.y;
  if(!q.changed&&Math.hypot(dx,dy)<3)return;
  q.changed=true;Object.assign(doc.camera,copy(q.start));
  if(q.pan)doc.camera.pan=sub(q.start.pan,screenDelta(q.axes,dx,dy,q.axes.aim)).map(x=>clamp(x,-120,120));
  else{
   doc.camera.yaw=q.start.yaw-dx*.006;
   doc.camera.pitch=clamp(q.start.pitch+dy*.006,-1.42,1.48)
  }
  stage.preview=false;dirty=true
 }
 function endView(e,cancel=false){
  if(move){
   const q=move;move=null;stage.override=null;
   for(let [member,initial] of q.cast||[]){
    member.clip=initial;
    if(member===stage.actors[0])stage.world.clip=initial
   }
   if(q.kind==='arm'){
    q.actor.clip=q.initial;if(q.actor===stage.actors[0])stage.world.clip=q.initial;
    if(!cancel&&q.changed)edit(()=>{if(q.entry)Object.assign(q.entry,q.after);else current().arms.push(q.after)});
    else{inspector();dirty=true}
   }else if(cancel)Object.assign(q.item,q.before);
   else if(q.changed)edit(()=>{if(q.animated&&tool!=='scale')objectKey(q.item,q.item)});
   else if(q.pressed)select(q.pressed);
   dirty=true;return
  }
  if(!hold)return;
  const q=hold;hold=null;
  if(cancel){doc.camera=q.before;stage.preview=true;dirty=true;return}
  if(q.changed){commitView();saveChange('camera');return}
  if(q.clicked)select(q.clicked)
 }
 function wheel(e){
  e.preventDefault();if(!canEdit())return;stop();
  Object.assign(doc.camera,stage.pose(sourceTime()));
  doc.camera.dist=clamp(doc.camera.dist*Math.exp(e.deltaY*.001),.23,72);
  stage.preview=false;dirty=true;
  clearTimeout(topClock);topClock=setTimeout(()=>{if(!stage.preview){commitView();saveChange('camera')}},180)
 }

 async function toggleSound(){
  muted=!muted;setIcon($('mute'),muted?'mute':'sound');$('mute').title=muted?'开启声音':'静音';
  if(muted)audio.stop();
  else{
   try{await audio.enable();drawSound();if(playing)await audio.play(t/FPS,speed);else play()}
   catch(e){muted=true;setIcon($('mute'),'mute');fail(e)}
  }
 }
 async function saveWav(){
  if(!canEdit())return;
  try{
   const wav=await audio.wav();download(new Blob([wav],{type:'audio/wav'}),safeName(doc.name)+'.wav');message('已保存 48 kHz 立体声混音')
  }catch(e){fail(e)}
 }
 async function screenshot(){
  if(!canEdit())return;
  stop();const i=Math.round(t);
  try{photo(i,1920,1080,4,0);const file=await new Promise(resolve=>canvas.toBlob(resolve));
   if(!file)throw Error('保存画面失败');download(file,safeName(doc.name)+'-'+String(i+1).padStart(4,'0')+'.png');message('已保存 1920 × 1080 画面')
  }catch(e){fail(e)}finally{dirty=true}
 }
 async function nativeOp(arg){
  const reply=await window.__mwNative(arg);
  if(reply.error)throw Error(reply.error);
  return reply.value
 }
 async function importModel(file){
  if(!file||!canEdit())return;
  if(file.size>256*1024*1024)return message('请选择 256 MiB 以内的 GLB 或角色包',true);
  stop();showBusy('读取角色包');let model;
  try{
   await nativeOp({op:'start',size:file.size,name:file.name});
   for(let k=0;k<file.size;k+=3145728){
    const bytes=new Uint8Array(await file.slice(k,k+3145728).arrayBuffer());
    await nativeOp({op:'chunk',chunk:StudioBake.base64(bytes)})
   }
   $('busyText').textContent='匹配骨骼、材质和动作…';
   model=await nativeOp({op:'finish'});
   if(!LIB.actors.some(q=>q.id===model.id))LIB.actors.push(model)
  }catch(e){fail(e);return}
  finally{busy=false;$('busy').hidden=true;status()}
  offerModel(model)
 }
 function offerModel(model){
  const o=current(),canReplace=o?.kind==='human'&&!locked(doc,o)&&o.shots.every(s=>model.clips[s.action]);
  modal('角色已导入','',metric('模型',model.title)+metric('身高',Math.round(model.height*100)+' cm')+
   metric('可用动作',Object.keys(model.clips).length+' 组')+
   '<p class="note">模型会保留在这台电脑的工作室缓存中。把含新角色的工程分享给别人时，在导出面板选择“带角色的离线包”。</p>'+
   '<div class="panelFoot"><button data-close>暂不放入</button>'+
   (canReplace?'<button class="secondary" id="useModel">替换选中角色</button>':'')+
   '<button id="putModel" class="primary">添加到场景</button></div>');
  if(canReplace)source('useModel',()=>{pop.close();edit(()=>{
   if(LIB.major===4&&active())Casting4.remember(o,active().body.rig);
   o.model=model.id;tab='外观'
  },'build',{text:'已保留原动作和机位'})});
  source('putModel',()=>{
   pop.close();
   edit(()=>{
    const cam=stage.camera(sourceTime()),p=[cam.aim[0],cam.aim[1]-.62,stage.world.floorZ];
    if(['pier','soil'].includes(doc.preset))p[2]=0;
    if(!doc.units.some(q=>q.kind==='human'))p[1]=cam.aim[1];
    const a=Studio3.actor(model.id,'walk',p,model.title.slice(0,55)||'导入角色');
    if(['soil','route'].includes(doc.preset))a.reaction='step';
    doc.units.push(a);selected=a.id;tab='外观';shotId=a.shots[0].id;chooseTool('move')
   },'build',{reset:true})
  })
 }
 async function nativeRender(button){
  if(rendering){
   if(button.dataset.render==='movie'&&!button.disabled){
    button.disabled=true;button.textContent='正在停止';
    await nativeOp({op:'stop'}).catch(()=>{})
   }
   return
  }
  if(!canEdit())return;
  const info=$('exportInfo'),bar=body.querySelector('.exportBar'),title=button.textContent;
  delete info.dataset.done;
  const op=button.dataset.render,frame=clamp(Math.round(t),0,count()-1);
  const input={op,fps:op==='movie'?+($('outputFPS')?.value||30):30,doc:{...doc,frame},tier:$('rayTier').value,exr:$('rayTier').value==='cinema'&&$('rayExr').checked,width:+$('size').value,samples:+$('raySamples').value,denoise:$('rayDenoise').value,adaptive:$('rayAdapt').checked,shutter:$('rayShutter').checked?doc.effects.shutter:0,sound:$('outSound').checked};
  if(op==='still'&&!stage.preview)input.doc={...input.doc,camera:{...doc.camera,keys:[],framing:'off'}};
  const progress=e=>{
   const {done,total,cached,remaining,encoding}=e.detail;
   if(op!=='movie'||!total)return;
   bar.firstElementChild.style.width=100*done/total+'%';
   const estimate=remaining>=60?Math.floor(remaining/60)+' 分 '+remaining%60+' 秒':remaining+' 秒';
   const label=input.tier==='cinema'?'电影级光追':'标准光追';
   info.textContent=label+'　'+done+' / '+total+' 帧'+(cached?'　已复用 '+cached+' 帧':'')+
    (encoding?'　正在合成成片':remaining?'　渲染约剩 '+estimate:'　正在估算耗时')
  };
  rendering=true;
  info.textContent=({movie:'正在准备整段光追…',cycles:'正在调用 Cycles，准备路径追踪…',offline:'正在打包场景与角色…',blend:'正在生成可编辑的 Blender 工程…',still:'正在追踪当前帧的光线…'})[op];
  body.querySelectorAll('select,input,button').forEach(el=>el.disabled=true);
  if(op==='movie'){
   button.disabled=false;button.textContent='停止光追';
   bar.hidden=false;bar.firstElementChild.style.width='0%';
   requestAnimationFrame(()=>{if(pop.open)info.scrollIntoView({block:'center',behavior:'instant'})});
  }
  window.addEventListener('mw3-status',progress);
  try{
   const answer=await nativeOp({op:'render',input});
   info.textContent='已完成　'+answer.path;
   if(op==='still'&&answer.png&&pop.open){
    try{
     await Proof3.accept(answer,input,photo,(token,op='proof',offset=0)=>nativeOp({op,token,offset}));
     $('showProof').hidden=false;
     Proof3.open()
    }catch(err){message('静帧已保存，未能打开对照。'+err.message,true)}
   }
   info.dataset.done=op;
   if(op==='movie'){bar.firstElementChild.style.width='100%';if(pop.open)info.scrollIntoView({block:'center',behavior:'instant'})}
  }catch(e){info.textContent=e.message;info.dataset.done='error'}
  finally{
   window.removeEventListener('mw3-status',progress);button.textContent=title;
   body.querySelectorAll('select,input,button').forEach(el=>el.disabled=false);
   $('rayShutter').disabled=doc.effects.shutter<=0;
   rendering=false;dirty=true
  }
 }
 function exportOptions(){
  if(!canEdit())return;
  modal('导出镜头','',row('画面','<select id="size"><option value="1920">1920 × 1080</option><option value="1280">1280 × 720</option><option value="2560">2560 × 1440</option><option value="3840">3840 × 2160</option></select>')+
    row('实时采样','<select id="samples"><option value="1">单次 · 快速预演</option><option value="2" selected>2 次 · 动作预览</option><option value="4">4 次 · 精细运动</option><option value="8">8 次 · 高质量</option></select>')+
    row('包含声音','<input type="checkbox" id="outSound" checked>')+
    (LIB.major===4?row('整段帧率','<select id="outputFPS" aria-label="整段帧率">'+[24,30,48,60].map(n=>'<option value="'+n+'" '+(n===30?'selected':'')+'>'+n+' fps</option>').join('')+'</select>')+row('预计帧数','<span class="metric" id="outputFrames"></span>')+note('用于实时 MP4 和自研光追整段。编辑、当前帧与 Blender 仍按 30 fps。'):metric('预计帧数',count()+' 帧 · '+(count()/FPS).toFixed(2)+' s'))+
    '<p class="note">实时 MP4 使用 WebGL。'+(isDesktop?'电影级出片请点本机渲染里的「电影级光追整段」。':'自研光追请保存光追帧，交给本机 StudioRay 渲染。')+'</p>'+
    '<details class="rayOptions"'+(isDesktop?' open':'')+'><summary>'+(isDesktop?'本机渲染':'自研光追 · 第 '+(1+Math.round(t))+' 帧')+'</summary>'+
    row('光追档位','<select id="rayTier" aria-label="自研光追档位"><option value="standard">标准光追 · 最多 5 层</option><option value="cinema">电影级光追 · 最多 12 层</option></select>')+
   row('每像素采样','<select id="raySamples" aria-label="每像素采样"></select>')+
   row('降噪','<select id="rayDenoise"><option value="film" selected>成片 · OIDN 和辅助通道</option><option value="oidn">标准 · OIDN</option><option value="native">预览 · 引擎内置</option></select>')+
    '<div class="raySwitches"><label><input type="checkbox" id="rayAdapt"><span id="rayAdaptText">小模型分配采样</span></label>'+
    '<label><input type="checkbox" id="rayShutter"'+(doc.effects.shutter>0?'':' disabled')+'>快门 '+fmt(doc.effects.shutter,2)+' 帧</label>'+
   '<label id="rayArchive" hidden><input type="checkbox" id="rayExr">保存 EXR</label></div>'+
   '<p class="note" id="rayHint" aria-live="polite"></p>'+
    (isDesktop?'<div class="localJobs"><button data-render="still">光追当前帧</button><button data-render="movie">光追整段</button><button data-render="cycles">Cycles 光追整段</button><button data-render="blend">Blender 工程</button><button data-render="offline">带角色的离线包</button></div><p class="note">光追档位只影响自研光追。Cycles 按工程快门渲染，需要 Blender。</p>':
      '<p class="note">在本机将 .mwrt 拖到 StudioRay.exe 即可生成 PNG 和选中的 EXR。需要 DXR 1.1 显卡。没有 OIDN 库时请选择引擎内置降噪。</p>')+
    '<button class="secondary" id="rayOut">'+icon('cube')+'保存光追帧</button></details>'+
    '<div class="exportBar" hidden><span></span></div><div id="exportInfo" class="note"></div><button id="showProof" hidden>查看同帧对照</button>'+ 
    '<div class="panelFoot" id="outputBtns"><button data-do="still">当前帧</button><button data-do="mix">混音 WAV</button><button id="jsonOut" class="secondary">保存工程</button><button id="doVideo" class="primary">'+icon('export')+'导出实时 MP4</button></div>');
  const presets={
   standard:{choices:[[12,'快速'],[32,'标准'],[64,'清晰'],[128,'精细']],spp:32,adaptive:false,shutter:false},
   cinema:{choices:[[64,'试光'],[128,'审片'],[192,'成片'],[256,'精细'],[512,'高采样'],[1024,'静帧精修']],spp:192,adaptive:false,shutter:doc.effects.shutter>0}
  };
  let last=null;
  function describeTier(){
   const cinema=$('rayTier').value==='cinema',hdr=cinema&&$('rayExr').checked;
   const mb=(+$('size').value)**2*9/16*16/1e6;
   const rate=+($('outputFPS')?.value||30),total=Media3.frames(stage,rate);
   if($('outputFrames'))$('outputFrames').textContent=total+' 帧 · '+(total/rate).toFixed(3)+' s';
   $('rayArchive').hidden=!cinema;
   if(isDesktop){
    body.querySelector('[data-render="still"]').textContent=cinema?'电影级光追当前帧':'光追当前帧';
    body.querySelector('[data-render="movie"]').textContent=cinema?'电影级光追整段':'光追整段'
   }
   $('rayAdaptText').textContent=cinema?'按方差分配采样':'小模型分配采样';
   $('rayHint').textContent=hdr?'另存线性 RGB 和相机深度 Z。每帧约 '+mb.toFixed(1)+' MB，整段约 '+(mb*total/1000).toFixed(2)+' GB。':
    cinema?'追踪多次反光、发光表面、空气散射与水下焦散。先用当前帧试光，确认后再渲整段。':
    '日常出片。打开快门会在同一采样预算下计算多个时刻的三维姿态。'
  }
  function applyTier(){
   if(last)Object.assign(last,{spp:+$('raySamples').value,adaptive:$('rayAdapt').checked,shutter:$('rayShutter').checked});
   const q=last=presets[$('rayTier').value];
   $('raySamples').replaceChildren(...q.choices.map(([n,title])=>new Option(n+' · '+title,n,false,q.spp===n)));
   $('rayAdapt').checked=q.adaptive;$('rayShutter').checked=q.shutter;
   describeTier()
  }
  if($('outputFPS'))$('outputFPS').onchange=describeTier;
  $('rayTier').onchange=applyTier;$('rayExr').onchange=describeTier;$('size').onchange=describeTier;applyTier();
  source('jsonOut',()=>{pop.close();save()});
  source('showProof',Proof3.open);pop.addEventListener('close',Proof3.release,{once:true});
  if(isDesktop)body.querySelectorAll('[data-render]').forEach(el=>el.onclick=()=>nativeRender(el));
  source('rayOut',async()=>{
   if(!canEdit())return;
   const frame=1+Math.round(t),width=+$('size').value,samples=+$('raySamples').value,adaptive=$('rayAdapt').checked;
   const info=$('exportInfo');info.textContent='正在读取场景和蒙皮…';rendering=true;
   body.querySelectorAll('select,input,button').forEach(el=>el.disabled=true);
   try{
    const bytes=await Direct3.packet(stage,{frame,width,samples,adaptive,tier:$('rayTier').value,exr:$('rayTier').value==='cinema'&&$('rayExr').checked,denoise:$('rayDenoise').value,shutter:$('rayShutter').checked?doc.effects.shutter:0});
    download(bytes,safeName(doc.name)+'-'+String(frame).padStart(4,'0')+'.mwrt');
    info.textContent=($('rayTier').value==='cinema'?'已保存电影级光追帧，大小 ':'已保存标准光追帧，大小 ')+(bytes.size/1e6).toFixed(1)+' MB'
   }catch(e){info.textContent='保存失败。'+e.message}finally{
    rendering=false;dirty=true;body.querySelectorAll('select,input,button').forEach(el=>el.disabled=false);
    $('rayShutter').disabled=doc.effects.shutter<=0
   }
  });
  source('doVideo',async()=>{
   if(exportTask){exportTask.cancel=true;return}
   const info=$('exportInfo'),bar=body.querySelector('.exportBar');
   const fps=+($('outputFPS')?.value||30),countFrames=Media3.frames(stage,fps),width=Number($('size').value),samples=+$('samples').value,include=$('outSound').checked;
   stage.preview=true;
   const start=performance.now();rendering=true;exportTask={cancel:false};bar.hidden=false;
   body.querySelectorAll('select,input,button:not(#doVideo)').forEach(el=>el.disabled=true);
   $('doVideo').textContent='停止';info.textContent='准备编码器…';
   const report=i=>{
    bar.firstElementChild.style.width=(i/countFrames*100)+'%';
    const elapsed=(performance.now()-start)*.001;
    info.textContent=i+' / '+countFrames+' 帧　'+elapsed.toFixed(1)+' s'
   };
   try{
    const file=await Media3.encode({stage,fps,audio:include?audio:null,width,samples,shutter:doc.effects.shutter,report,task:exportTask});
    if(file){report(countFrames);download(file,safeName(doc.name)+'.mp4');info.textContent+='　已生成 '+(file.size/1e6).toFixed(1)+' MB'}else info.textContent='已停止导出'
   }catch(e){info.textContent='导出失败。'+e.message}
   finally{
    rendering=false;exportTask=null;
    body.querySelectorAll('select,input,button').forEach(el=>el.disabled=false);
    $('doVideo').textContent='导出实时 MP4';size();dirty=true
   }
  })
 }
 function goFrame(){
  modal('定位到成片帧','',row('帧号','<input id="jumpTo" type="number" min="1" max="'+count()+'" value="'+(1+Math.round(t))+'">')+'<div class="panelFoot"><button data-close>取消</button><button class="primary" id="confirmFrame">定位</button></div>');
  source('confirmFrame',()=>{seek((+$('jumpTo').value||1)-1);pop.close();refreshAt()});
  $('jumpTo').onkeydown=e=>{if(e.key==='Enter')$('confirmFrame').click()};$('jumpTo').select()
 }
 function switchView(){
  $('shell').classList.toggle('enlarge');size();timeline();dirty=true
 }
 function chooseFile(){if(pop.open)pop.close();$('reader').value='';$('reader').click()}
 function readFile(file){
  if(!file)return;
  if(isDesktop&&/\.(glb|bin)$/i.test(file.name))return importModel(file);
  if(!/\.json$/i.test(file.name)||file.size>8e6)return message('请选择不超过 8 MB 的工作室工程 JSON',true);
  file.text().then(s=>loadData(JSON.parse(s.replace(/^\uFEFF/,'')))).catch(e=>{restoreUI();fail(e)})
 }
 const on=(q,type,fn)=>$(q).addEventListener(type,fn);
 function listen(){
  if(LIB.major===4)source('create4',()=>{if(canEdit())Creator4.form({$,modal,html,doc,stage,actor:active(),nativeOp,isDesktop,register:offerModel,download})});
  source('first',()=>{seek(0);refreshAt()});source('last',()=>{seek(count()-1);refreshAt()});
  source('play',play);source('prev',()=>{seek(Math.round(t)-1);refreshAt()});source('next',()=>{seek(Math.round(t)+1);refreshAt()});
  source('mute',toggleSound);source('loop',()=>{repeat=!repeat;$('loop').classList.toggle('selected',repeat)});
  source('clock',goFrame);
  on('speed','change',()=>{const p=playing;speed=+$('speed').value;stop();if(p)play()});
  source('undo',()=>history(-1));source('redo',()=>history(1));source('newFile',gallery);source('projectMenu',gallery);
  if(isDesktop){
   $('importModel').hidden=false;
   source('importModel',()=>{$('modelReader').value='';$('modelReader').click()});
   on('modelReader','change',e=>importModel(e.target.files[0]));
   document.querySelector('.run b').textContent='本机工作室'
  }
  source('openFile',chooseFile);source('saveFile',save);source('export',exportOptions);source('capture',screenshot);source('simStats',stats);
  on('reader','change',e=>readFile(e.target.files[0]));
  source('viewType',viewType);source('duplicate',duplicate);source('remove',remove);
  source('insert',assets);source('allAssets',assets);
  source('leftClose',()=>$('sidebar').classList.remove('show'));
  source('rightClose',()=>$('properties').classList.remove('show'));
  source('objectsPanel',()=>{$('sidebar').classList.toggle('show');$('properties').classList.remove('show')});
  source('propertyPanel',()=>{$('properties').classList.toggle('show');$('sidebar').classList.remove('show')});
  source('find',()=>{const el=$('search');el.parentElement.hidden=!el.parentElement.hidden;el.value='';outliner();if(!el.parentElement.hidden)el.focus()});
  on('search','input',outliner);
  for(const key of ['help','shortcuts'])source(key,()=>{stop();$('notes').showModal()});
  for(const key of ['grid','bones'])source(key,()=>{$(key).classList.toggle('selected');dirty=true});
  source('frameObject',focusObject);source('expand',switchView);source('split',split);
  source('slow',tempoPanel);source('key',keyframe);
  on('detail','change',()=>{size();dirty=true});
  source('tools',e=>{const b=e.target.closest('[data-tool]');if(b)chooseTool(b.dataset.tool)});
  source('tree',e=>{
   let b=e.target.closest('button');if(!b)return;
   if(b.dataset.node)select(b.dataset.node);
   if(b.dataset.eye)edit(()=>{let id=b.dataset.eye;if(id==='scene')doc.environment=!doc.environment;else{let u=subject(doc,id);u.visible=!u.visible}})
  });
  on('inspector','click',e=>{let b=e.target.closest('[data-act]');if(b&&canEdit())clicks[+b.dataset.act]()});
  for(let type of ['input','change'])on('inspector',type,e=>{if(e.target.dataset.bind!=null)bindField(e.target,type==='change')});
  pop.addEventListener('cancel',e=>{if(rendering){e.preventDefault();return}});
  document.addEventListener('click',e=>{
   const b=e.target.closest('button');if(!b||rendering)return;
   if(b.hasAttribute('data-close'))b.closest('dialog').close();
   if(b.dataset.asset)addObject(b.dataset.asset);
   if(b.dataset.preset)loadData(Studio3.preset(b.dataset.preset),'构建新场景').catch(fail);
   if(b.dataset.variation!=null&&canEdit()){
    const item=LIB.variations?.[Number(b.dataset.variation)];
    if(item)loadData(structuredClone(item.doc),'切换随附场景').catch(fail)
   }
   if(b.dataset.jump!=null){seek(+b.dataset.jump);pop.close();refreshAt()}
   if(b.dataset.addshot){
    pop.close();const o=current(),last=o.shots.at(-1);
    const next=makeShot(b.dataset.addshot,last.at+last.frames);
    if(next.at+next.frames>1800)return message('超过 60 秒，请缩短当前段落',true);
    edit(()=>{o.shots.push(next);shotId=next.id;resizeDoc(Math.max(doc.frames,next.at+next.frames))},'build',{frame:disp(next.at),text:'已按上段结束位置接入'})
   }
   if(b.dataset.do==='open')chooseFile();
   if(b.dataset.do==='recover'&&recovery)loadData(copy(recovery)).catch(fail);
   if(b.dataset.do==='still'){pop.close();screenshot()}
   if(b.dataset.do==='mix'){pop.close();saveWav()}
  });
  document.addEventListener('dragstart',e=>{
   const btn=e.target.closest('[data-asset]');if(!btn)return;
   e.dataTransfer.setData('text/mini',btn.dataset.asset);
   e.dataTransfer.effectAllowed='copy'
  });
  canvas.ondragover=e=>e.preventDefault();
  canvas.ondrop=e=>{
   e.preventDefault();if(!canEdit())return;
   if(e.dataTransfer.files.length){readFile(e.dataTransfer.files[0]);return}
   const k=e.dataTransfer.getData('text/mini');if(Object.hasOwn(objects,k))addObject(k,groundPoint(...cursor(e)))
  };
  canvas.oncontextmenu=e=>e.preventDefault();canvas.onpointerdown=startView;canvas.onpointermove=animMove;
  canvas.onpointerup=e=>endView(e);canvas.onpointercancel=e=>endView(e,true);
  canvas.addEventListener('wheel',wheel,{passive:false});
  canvas.addEventListener('dblclick',focusObject);
  on('tracks','pointerdown',startDrag);on('tracks','pointermove',dragTrack);
  on('tracks','pointerup',e=>dropTrack(e));on('tracks','pointercancel',e=>dropTrack(e,true));
  on('tracks','scroll',()=>{$('trackLabels').scrollTop=$('tracks').scrollTop});
  $('trackLabels').onwheel=e=>{$('tracks').scrollTop+=e.deltaY};
  source('trackLabels',e=>{const q=e.target.closest('button');if(!q)return;if(q.dataset.lane)select(q.dataset.lane);else goFrame()});
  function zoomAt(n){
   zoom=clamp(n,1,8);timeline();
   const v=$('tracks');v.scrollLeft=t/count()*$('lanes').offsetWidth-v.clientWidth/2
  }
  source('zoomIn',()=>zoomAt(zoom+.5));source('zoomOut',()=>zoomAt(zoom-.5));on('zoom','input',()=>zoomAt(+$('zoom').value));
  $('splitHeight').onpointerdown=e=>{
   const y=e.clientY,h=$('timeline').clientHeight,bar=e.currentTarget;bar.setPointerCapture(e.pointerId);
   bar.onpointermove=v=>document.documentElement.style.setProperty('--tl',clamp(h+y-v.clientY,122,innerHeight*.57)+'px');
   bar.onpointerup=bar.onpointercancel=()=>bar.onpointermove=null
  };
  document.addEventListener('keydown',e=>{
   if(pop.open||$('notes').open||!canEdit())return;
   if(/INPUT|SELECT|TEXTAREA/.test(e.target.tagName)){
    if(e.key==='Enter')e.target.blur();else if(e.key==='Escape'){inspector();canvas.focus()}return
   }
   const k=e.key.toLowerCase(),cmd=e.ctrlKey||e.metaKey;
   let fn=cmd?{z:()=>history(e.shiftKey?1:-1),y:()=>history(1),d:duplicate,o:chooseFile,s:save}[k]:
    {' ':play,arrowleft:()=>$('prev').click(),arrowright:()=>$('next').click(),home:()=>$('first').click(),end:()=>$('last').click(),k:keyframe,f:focusObject,g:()=>$('grid').click(),b:()=>$('bones').click(),tab:switchView,delete:remove,backspace:remove,q:()=>chooseTool('pick'),w:()=>chooseTool('move'),e:()=>chooseTool('turn'),r:()=>chooseTool('scale'),s:split,
     escape:()=>{if($('shell').classList.contains('enlarge'))switchView();else{$('sidebar').classList.remove('show');$('properties').classList.remove('show');chooseTool('pick')}}}[k];
   if(fn){e.preventDefault();fn()}
  });
  let timer;
  new ResizeObserver(()=>{size();clearTimeout(timer);timer=setTimeout(()=>{if(ready&&!retired)timeline()},90)}).observe(frame);
  canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();stop();message('显卡上下文丢失，正在等待恢复。',true,0)});
  canvas.addEventListener('webglcontextrestored',()=>{location.reload()});
  document.addEventListener('visibilitychange',()=>{if(document.hidden&&!retired&&!rendering&&playing){stop();refreshAt()}})
 }
 const api=window.miniWorld={
  ready:false,watching:true,render:{g:stage.world.g,meta:{frames:doc.frames,fps:FPS},capture:photo},
  async choose(flag){
   retired=!flag;this.watching=flag;
   if(!flag){stop();stage.preview=true}
   else{size();requestAnimationFrame(tick)}
  }
 };
 window.studio3={stage,audio,get doc(){return doc},get state(){return {ready:canEdit(),playing,busy,selected,tab,shotId,mode:tool,frame:t,source:sourceTime(),dirty,undo:undo.length,redo:redo.length}},
  seek(i){seek(i);paint();refreshAt()},play,pause(){stop();refreshAt()},load:loadData,select,
  async open(value){return install({doc:value,frame:value.frame??0,selected:'scene'})},
  async preset(k){return this.open(Studio3.preset(k))},
  ray(opts){return Direct3.capture(stage,opts)},async packed(){return StudioBake.extract(stage,audio)},close(){retired=true;audio.stop();stage.close()}
 };
 if(LIB.major===4)window.studio4=Studio4.api(window.studio3);
 listen();size();
 install({doc,frame:doc.frame,selected:'scene'},{label:'准备模型与接触'}).then(()=>{
   if(!retired){requestAnimationFrame(tick);audio.mix().then(drawSound).catch(console.warn)}
 }).catch(fail)
})();

