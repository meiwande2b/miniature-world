'use strict';
(()=>{
 const $=id=>document.getElementById(id);
 const parse=id=>{const node=$(id);const obj=JSON.parse(node.textContent);node.remove();return obj};
 const meta=parse('manifest');
 const video=$('video'),canvas=$('canvas'),bar=$('scrub'),stage=$('stage');
 const N=meta.frames,F=meta.fps,T=N/F;
 const clamp=(n,a,b)=>Math.min(b,Math.max(a,n));
 const step=i=>clamp(Math.round(i),0,N-1);
 const stamp=s=>s.toFixed(2).padStart(5,'0');
 const map=(a,b,t)=>Array.isArray(a)?a.map((k,i)=>map(k,b[i],t)):a*(1-t)+b*t;
 const $text=(id,v)=>{if($(id).textContent!==String(v))$(id).textContent=v};
 const round=n=>Math.round(n*100000)/100000;
 const copy=o=>JSON.parse(JSON.stringify(o));
 let render=null,lazy=null,frame=0,film=!!meta.video,available=film,booted=false,now=0,started=0,isPlaying=false,loop=false,muted=false;
 let queued=0,focus='original',detached=null,keys=[],angle=0,elevation=0,drag=null,flashTimer;
 const status=(s)=>{$('progress').hidden=!s;if(s)$text('progress',s)};
 function toast(s){clearTimeout(flashTimer);$('toast').hidden=false;$text('toast',s);flashTimer=setTimeout(()=>$('toast').hidden=true,2300)}
 const source=new Audio();
 if(meta.sound){source.preload='auto';source.src=meta.sound}
 if(meta.poster){$('still').src=meta.poster;$('still').hidden=false;video.poster=meta.poster}
 $('filmMode').hidden=!available;bar.max=N-1;
 $text('duration',stamp(T));$text('people',meta.actors.length);$text('frameRate',F+' fps  ·  '+N+' 帧');
 const titles={'第一声呼救':'市场里传来呼救','人流涌出':'人群冲出市场','骑手掉头':'骑手掉头','货车刹车':'货车急刹','木筐落地':'橘子翻落','厢车倒车':'厢车倒退','碰到车架':'单车连倒'};
 let marks=[],active=null,seen=new Set(),who=[];
 const favs=meta.config.keyCast||[];
 for(const a of favs)if(meta.actors.includes(a))who.push(a);
 for(const e of meta.events)if(e.target&&meta.actors.includes(e.target)&&!who.includes(e.target))who.push(e.target);
 function addMark(t,label){
  const i=step(t*F),btn=document.createElement('button');
  btn.className='event';btn.dataset.frame=i;
  const bullet=document.createElement('i'),span=document.createElement('span'),time=document.createElement('time');
  span.textContent=label;time.textContent=stamp(i/F);btn.append(bullet,span,time);
  btn.onclick=()=>{stop();seek(i)};
  $('events').append(btn);
  const tick=document.createElement('i');tick.className='tick';tick.style.left=(i*100/(N-1))+'%';$('ticks').append(tick);
  marks.push({i,btn});
 }
 addMark(0,'开场');
 const safeTrack=new Map();
 function interval(name){
  if(safeTrack.has(name))return safeTrack.get(name);
  let low=Infinity,high=-Infinity;
  const [x0,y0,x1,y1]=meta.config.bounds||[-1e3,-1e3,1e3,1e3];
  if(!render?.ready)return [0,N-1];
  for(let i=0;i<N;i++){
   const a=render.character(i,name);
   if(a&&a[0]>x0&&a[0]<x1&&a[1]>y0&&a[1]<y1){low=Math.min(i,low);high=Math.max(i,high)}
  }
  const valid=low<=high?[low,high]:null;
  safeTrack.set(name,valid);return valid;
 }
 const cueList=meta.events.slice();
 if(meta.config.voiceStyle!=='first')titles['第一声呼救']='白衣人冲出大门';
 for(const v of meta.voices||[])cueList.push({t:v.time,type:'开口',actor:v.actor,label:v.label||v.actor+'发声'});
 cueList.sort((a,b)=>a.t-b.t);
 for(const e of cueList){
  if(e.t<0||e.t>=T)continue;
  let name=e.label||titles[e.type];
  if(e.type==='扑倒')name=e.target+'被扑倒';
  else if(e.type==='再起'&&e.t>T*.8)name=e.actor+'重新站起';
  if(name&&!seen.has(name)){addMark(e.t,name);seen.add(name)}
 }
 if(marks.length===1)for(const e of meta.events.slice(0,13))if(e.t>0&&e.t<T)addMark(e.t,e.type);
 $('follow').add(new Option('跟随人物','people',false,false));$('follow').lastChild.disabled=true;
 for(const a of who)$('follow').add(new Option('跟随 · '+a,'track/'+a));
 const group=document.createElement('optgroup');group.label='其他角色';
 for(const a of meta.actors)if(!who.includes(a))group.append(new Option(a,'track/'+a));
 if(group.children.length)$('follow').append(group);
 function original(i=frame){
  const c=meta.camera[i];
  return {eye:c.slice(0,3),aim:c.slice(3,6),focus:c.slice(6,9),mm:c[9],fstop:c[10],scale:meta.scale,shift:c.slice(11)};
 }
 function keysAt(i){
  if(!keys.length)return original(i);
  const right=keys.findIndex(k=>k.f>i+1);
  if(right<0)return copy(keys.at(-1).camera);
  if(!right)return copy(keys[0].camera);
  const a=keys[right-1],b=keys[right],t=(i+1-a.f)/(b.f-a.f),r=t*t*(3-2*t);
  const result={};for(const k of ['eye','aim','focus','mm','fstop','scale','shift'])result[k]=map(a.camera[k]??[0,0],b.camera[k]??[0,0],r);
  return result;
 }
 function camera(i=frame){
  if(focus==='original')return original(i);
  if(focus==='keys')return keysAt(i);
  if(focus.startsWith('track/')&&render?.ready){
   const name=focus.slice(6),a=[0,0,0],range=interval(name);let s=0;
   if(!range)return original(i);
   const [lo,hi]=range,centre=clamp(i,lo,hi);
   for(let j=-6;j<=6;j++){const w=7-Math.abs(j),p=render.character(clamp(centre+j,lo,hi),name);if(!p)continue;
    for(let k=0;k<3;k++)a[k]+=p[k]*w;s+=w}
   if(!s)return original(i);
   for(let j=0;j<3;j++)a[j]/=s;
   a[2]=Math.max(.74,a[2]);
   const shift=detached?.offset||[6.1,-18.2,14.3];
   const pose={eye:shift.map((x,k)=>x+a[k]),aim:a,focus:a.slice(),mm:detached?.mm||69,scale:detached?.scale||42,fstop:detached?.fstop||6.4,shift:[0,0]};
   // Move back to the master camera when a tracked character leaves the playable block.
   const u=clamp(Math.abs(centre-i)/(.81*F),0,1);
   if(u>.0001){
    const base=original(i);
    for(let k of ['eye','aim','focus','mm','scale','fstop'])pose[k]=map(pose[k],base[k],u*u*(3-2*u))
   }
   return pose;
  }
  return detached||original(i);
 }
 function updateDisplay(){
  const cam=film?original():camera();
  const f=now>=T?T:frame/F;
  $text('lineTime',stamp(f));$text('counter',String(frame+1).padStart(3,'0')+' / '+N);
  $text('scale','1 : '+Math.round(cam.scale));$text('focal',cam.mm.toFixed(1)+' mm');$text('stop','f/'+cam.fstop.toFixed(1));
  if(!$('controls').hidden){
   for(let [id,n,label] of [['mm',cam.mm,cam.mm.toFixed(1)+' mm'],['fstop',cam.fstop,'f/'+cam.fstop.toFixed(1)],['size',cam.scale,'1 : '+Math.round(cam.scale)]]){
    $(id).value=n;$text(id+'Val',label)
   }
   $text('expoVal',Number($('expo').value).toFixed(2)+' EV');$('unmark').disabled=!keys.some(k=>k.f===frame+1);
  }
  bar.value=frame;$('played').style.width=(frame*100/(N-1))+'%';
  const m=marks.findLast(k=>k.i<=frame);
  if(m!==active){active?.btn.classList.remove('active');active=m;m?.btn.classList.add('active')}
  $('prev').disabled=frame===0;$('next').disabled=frame===N-1;
 }
 function options(){return {fast:$('speed').checked,hideLeaves:$('hide').checked,exposure:Number($('expo').value)+(meta.config.exposure??.25)-.25}}
 function draw(){
  if(!film&&render?.ready){
   render.draw(frame,camera(),options());
  }
  updateDisplay()
 }
 function resize(){
  if(!render?.ready)return;
  const h=stage.clientHeight;
  const w=Math.min(stage.clientWidth,h*16/9)*Math.min(devicePixelRatio,1.75);
  const width=Math.max(480,16*Math.round(($('speed').checked?Math.min(w,1088):Math.min(w*(isPlaying?1.18:1.91),isPlaying?1700:2768))/16));
  render.resize(width,width*9/16);draw()
 }
 const media=()=>film?video:(meta.sound?source:null);
 function show(){
  $('filmMode').classList.toggle('is-on',film);$('threeMode').classList.toggle('is-on',!film);
  video.hidden=!film;canvas.hidden=film||!render?.ready;
  $('still').hidden=film||!meta.poster||render?.ready;
  $text('renderMode',film?(video.videoWidth?video.videoWidth+' × '+video.videoHeight:'MP4'):'WebGL 2');
  $text('help',film?'点击画面播放 · 选择动作节点跳转':'左键环绕 · 右键平移 · 滚轮推拉 · 双击对焦');
  if(film||render?.ready)status('');
  $('sound').disabled=!media();$('play').disabled=!film&&!render?.ready;
  updateDisplay();
 }
 function statusPlay(){
  $('playIcon').setAttribute('d',isPlaying?'M5 4H10V20H5zM14 4H19V20H14z':'M6 3l15 9-15 9z');$('play').setAttribute('aria-label',isPlaying?'暂停':'播放');
 }
 function stop(){
  if(isPlaying){media()?.pause();isPlaying=false;cancelAnimationFrame(queued);if(!film)resize()}
  statusPlay();
 }
 function seek(i){
  frame=step(i);now=frame/F;
  const audio=media();if(audio){audio.currentTime=now;audio.playbackRate=Number($('rate').value)}
  started=performance.now()-now*1000/Number($('rate').value);draw()
 }
 function tick(){
  if(!isPlaying)return;
  const audio=media();
  now=audio?audio.currentTime:(performance.now()-started)*.001*Number($('rate').value);
  if((audio&&audio.ended)||now>=T-.001){
   if(loop){
    seek(0);if(audio)audio.play().catch(()=>stop());
   }else{
    stop();frame=N-1;now=T;draw();return;
   }
  }
  const i=step(Math.floor(now*F+.001));
  if(frame!==i){frame=i;draw()}
  queued=requestAnimationFrame(tick)
 }
 async function play(){
  if(isPlaying){stop();return}
  if(!film&&!render?.ready)return;
  if(frame===N-1)seek(0);
  const audio=media();isPlaying=true;statusPlay();if(!film)resize();
  if(audio){
   audio.muted=muted;audio.playbackRate=Number($('rate').value);
   if(Math.abs(audio.currentTime-frame/F)>.042)audio.currentTime=frame/F;
   try{await audio.play()}catch(err){if(isPlaying){stop();toast('播放未开始，请再次点击播放')}return}
  }else started=performance.now()-now*1000/Number($('rate').value);
  if(isPlaying)tick();
 }
 function init(){
  if(lazy)return lazy;
  if(!film)status('载入三维模型');
  lazy=(async()=>{
   try{
    const r=new Miniature.Monitor(canvas,meta);
    await r.load(parse('pack'),parse('tex'),percent=>{if(!film)status('载入三维模型 · '+percent+'%')});
    render=r;show();resize();booted=true;
    return r;
   }catch(e){
    console.error(e);window.previewFailure=String(e.message);
    if(!film)status('三维预演不可用 · '+e.message);return null
   }
  })();
  return lazy;
 }
 function tab(cam){
  $('markers').hidden=cam;$('controls').hidden=!cam;$('cameraTab').classList.toggle('active',cam);$('eventsTab').classList.toggle('active',!cam);updateDisplay()
 }
 async function choose(watch){
  if(watch&&!available)return;
  const restart=isPlaying;stop();film=watch;
  if(watch)tab(false);
  if(!watch&&!render?.ready)status('载入三维模型');
  show();
  if(!watch){await init();if(!render?.ready){status(window.previewFailure||'此设备无法显示三维场景');return}}
  if(film===watch){seek(frame);if(restart)play()}
 }
 function select(key){
  if(key==='keys'&&keys.length===0){toast('先记录至少一个镜头关键帧');$('follow').value=focus;return}
  if(key.startsWith('track/')){
   const range=interval(key.slice(6));
   if(!range){toast('这个角色在本段没有进入街区');$('follow').value=focus;return}
   if(frame<range[0]||frame>range[1]){
    stop();seek(Math.round((range[0]+range[1])*.5));
    toast('已跳到角色出场的时段')
   }
  }
  const cam=camera();
  detached=null;
  if(key==='over'){detached={eye:[.2,-5,57.5],aim:[.5,.3,.5],focus:[.5,0,.8],mm:58,scale:85,fstop:5.88,shift:[0,0]}}
  if(key==='west'){detached={eye:[-22.7,-42.3,32.85],aim:[-.5,.36,1.02],focus:[.6,-1.13,.94],mm:72.8,scale:83,fstop:5.28,shift:[0,0]}}
  if(meta.config.views?.[key])detached={shift:[0,0],...copy(meta.config.views[key])};
  if(key==='free')detached=copy(cam);
  focus=key;$('follow').value=key;draw()
 }
 function free(){
  if(focus!=='free'){detached=copy(camera());focus='free';$('follow').value=focus}
  return detached;
 }
 function pointAt(x,y,centre=false){
  if(!render?.ready||film)return;
  stop();const cam=free(),p=render.pick(x,y,cam);
  if(!p){toast('这里没有可对焦的物体');return}
  cam.focus=p;
  if(centre)cam.aim=p.slice();
  const mark=$('ping');mark.hidden=false;mark.style.left=x*100+'%';mark.style.top=y*100+'%';mark.style.animation='none';
  void mark.offsetWidth;mark.style.animation='focus .8s ease both';draw()
 }
 function keyUI(){
  const host=$('anchors');host.replaceChildren();$('points').replaceChildren();
  for(const {f}of keys){
   const btn=document.createElement('button');btn.textContent=String(f).padStart(3,'0')+' f';
   btn.onclick=()=>{stop();select('keys');seek(f-1)};host.append(btn);
   const dot=document.createElement('i');dot.className='key';dot.style.left=(f-1)*100/(N-1)+'%';$('points').append(dot)
  }
  $text('anchor',keys.length?'镜头关键帧 · '+keys.length:'镜头关键帧');updateDisplay();
 }
 function exportLens(){
  // The lens file is a complete replacement: no old tracking keys survive a static export.
  const lens=keys.length?copy(keys[0].camera):copy(camera());
  if(keys.length>1){
   lens.track=keys.map(k=>({f:k.f,eye:k.camera.eye,aim:k.camera.aim,focus:k.camera.focus,mm:k.camera.mm,fstop:k.camera.fstop*lens.scale/k.camera.scale}));
  }else if(!keys.length&&(focus==='original'||focus.startsWith('track/'))){
   lens.track=[];
   for(let i=0;i<N;i++){const c=camera(i);lens.track.push({f:i+1,eye:c.eye,aim:c.aim,focus:c.focus,mm:c.mm,fstop:c.fstop*lens.scale/c.scale})}
  }
  return JSON.parse(JSON.stringify(lens,(k,v)=>typeof v==='number'?round(v):v))
 }
 $('export').onclick=()=>{
  const s=JSON.stringify({lens:exportLens(),exposure:Number($('expo').value)},null,1);
  const href=URL.createObjectURL(new Blob([s],{type:'application/json'}));
  const a=document.createElement('a');a.href=href;a.download=meta.title+'-镜头.json';a.click();setTimeout(()=>URL.revokeObjectURL(href),10000);
  toast(keys.length?'已导出记录的机位':'已导出当前机位')
 };
 $('mark').onclick=()=>{stop();keys=keys.filter(k=>k.f!==frame+1);keys.push({camera:copy(camera()),f:frame+1});keys.sort((a,b)=>a.f-b.f);keyUI();toast('已记录第 '+(frame+1)+' 帧')};
 $('unmark').onclick=()=>{keys=keys.filter(k=>k.f!==frame+1);if(focus==='keys'&&!keys.length)select('original');keyUI();draw()};
 $('follow').onchange=e=>select(e.target.value);
 $('reset').onclick=()=>{$('hide').checked=false;$('expo').value=0;select('original')};
 $('centre').onclick=()=>pointAt(.5,.5);
 $('cameraTab').onclick=()=>{tab(true);if(film)choose(false)};
 $('eventsTab').onclick=()=>tab(false);
 $('threeMode').onclick=()=>{if(film)choose(false)};
 $('filmMode').onclick=()=>{if(!film)choose(true)};
 $('play').onclick=play;video.onclick=play;
 for(const id of ['mm','fstop','size']){
  $(id).oninput=e=>{
   const prop=id==='size'?'scale':id;
   if(focus.startsWith('track/')){detached??={};detached[prop]=Number(e.target.value)}
   else free()[prop]=Number(e.target.value);
   draw();
  }
 }
 $('expo').oninput=draw;$('hide').onchange=draw;$('speed').onchange=resize;
 $('prev').onclick=()=>{stop();seek(frame-1)};$('next').onclick=()=>{stop();seek(frame+1)};
 $('rate').onchange=()=>{const a=media();if(a)a.playbackRate=Number($('rate').value);else started=performance.now()-now*1000/Number($('rate').value)};
 $('loop').onclick=()=>{loop=!loop;$('loop').classList.toggle('is-on',loop);$('loop').setAttribute('aria-pressed',loop)};
 $('sound').onclick=()=>{
  muted=!muted;source.muted=video.muted=muted;
  $('soundIcon').setAttribute('d',muted?'M16 9l6 6m0-6-6 6':'M15.5 8a6 6 0 0 1 0 8m3.2-11a9.5 9.5 0 0 1 0 14');$('sound').setAttribute('aria-pressed',muted)
 };
 $('full').onclick=()=>document.fullscreenElement?document.exitFullscreen():stage.requestFullscreen();
 $('fullExit').onclick=$('full').onclick;
 bar.oninput=()=>{stop();seek(Number(bar.value))};
 canvas.oncontextmenu=e=>e.preventDefault();
 canvas.onwheel=e=>{e.preventDefault();stop();const c=free();c.mm=clamp(c.mm*Math.exp(-e.deltaY*.00106),24,150);draw()};canvas.addEventListener('wheel',e=>e.preventDefault(),{passive:false});
 canvas.onpointerdown=e=>{
  if(!render?.ready)return;
  canvas.setPointerCapture(e.pointerId);drag={x:e.clientX,y:e.clientY,mode:e.shiftKey||e.button!==0,cam:copy(camera())};
 };
 canvas.onpointermove=e=>{
  if(!drag)return;
  const dx=e.clientX-drag.x,dy=e.clientY-drag.y;
  if(Math.abs(dx)+Math.abs(dy)<2)return;
  stop();const v=drag.cam,cam=free();
  const a=v.eye.map((x,k)=>x-v.aim[k]),r=Math.hypot(...a),theta=Math.atan2(a[1],a[0]);
  if(drag.mode){
   const s=(36/v.mm)*r/canvas.clientWidth,side=[-Math.sin(theta),Math.cos(theta),0],front=[-Math.cos(theta),-Math.sin(theta),0];
   const offset=(x,k)=>x+s*(-dx*side[k]+dy*front[k]);
   cam.aim=v.aim.map(offset);cam.eye=v.eye.map(offset);cam.focus=v.focus.map(offset);
  }else{
   const t=theta-dx*.0061,z=clamp(Math.asin(a[2]/r)+dy*.0046,.128,1.552);
   cam.eye=[Math.cos(t)*Math.cos(z),Math.sin(t)*Math.cos(z),Math.sin(z)].map((x,k)=>x*r+v.aim[k]);
  }
  draw()
 };
 canvas.onpointerup=canvas.onpointercancel=canvas.onlostpointercapture=()=>{drag=null};
 canvas.ondblclick=e=>{const r=canvas.getBoundingClientRect();pointAt((e.clientX-r.left)/r.width,(e.clientY-r.top)/r.height,e.altKey)};
 window.onkeydown=e=>{
  if(e.ctrlKey||e.altKey||e.metaKey||e.target.tagName==='SELECT')return;
  const fn={Space:play,ArrowLeft:()=>{stop();seek(frame-(e.shiftKey?10:1))},ArrowRight:()=>{stop();seek(frame+(e.shiftKey?10:1))},KeyM:$('sound').onclick,KeyF:$('full').onclick,Home:()=>{stop();seek(0)},End:()=>{stop();seek(N-1)}}[e.code];
  if(fn){e.preventDefault();fn()}
 };
 window.addEventListener('resize',resize);document.addEventListener('fullscreenchange',resize);
 document.addEventListener('visibilitychange',()=>{if(document.hidden&&isPlaying)stop()});
 canvas.onwebglcontextlost=e=>{e.preventDefault();stop();status('显卡上下文已重置，请重新打开文件')};
 window.renderFrame=async t=>{stop();if(film)await choose(false);else await init();seek(t*F);return frame};
 window.miniWorld={get frame(){return frame},get playing(){return isPlaying},get ready(){return booted},get render(){return render},get watching(){return film},get keys(){return keys},camera,choose,seek,stop,play,exportLens,select};
 if(film){
  video.onloadedmetadata=()=>{if(film){show();seek(frame)}};
  video.onerror=()=>{available=false;video.onloadedmetadata=null;$('filmMode').hidden=true;if(film){film=false;show();init()}};
  video.src=meta.video;
 }else init();
 show();
})();

