'use strict';
(()=>{
 const $=id=>document.getElementById(id);
 const canvas=$('screen'),stage=$('stage');
 let scene=null,film=null,fabric=[];
 const {fps,frames}=SHOT,range=$('seek'),audio=SHOT.audio?new Audio('data:audio/wav;base64,'+SHOT.audio):null;
 let frame=0,then=0,playing=false,audible=false,drag=null,orbit=[0,0,0],retired=false;
 const {add,sub,scale,unit,clamp,mix}=Dynamics;
 const render={g:null,meta:{fps,frames},capture};
 const host=window.miniWorld={
  ready:false,watching:true,render,
  async choose(active){
    this.watching=!!active;
    if(!active){stop();reset(false);retired=true}
    else{retired=false;resize()}
  }
 };
 const loop=()=>{if(playing){play(frame)}};
 function stop(){
   playing=false;$('start').textContent='播放';
   if(audio)audio.pause()
 }
 function play(at){
   if(!host.ready||retired)return;
   if(at>=frames-1)at=0;
   frame=at;then=performance.now()-1000*frame/fps;
   if(audio&&audible){
    audio.currentTime=frame/fps;
    audio.play().catch(()=>{if(playing){audible=false;labelAudio()}})
   }
   playing=true;$('start').textContent='暂停'
 }
 function labelAudio(){$('sound').textContent=audible?'静音':'开启声音'}
 function preview(t){
   if(!retired&&playing&&host.ready){
     const idx=audio&&audible&&!audio.ended?audio.currentTime*fps:(t-then)*.001*fps;
     if(idx>=frames||audio&&audible&&audio.ended)play(0);
     else frame=Math.max(0,idx);
     paint()
   }
   if(!retired)requestAnimationFrame(preview)
 }
 function scrub(f){stop();frame=clamp(Math.round(f),0,frames-1);paint()}
 function resize(){
   if(retired)return;
   const w=Math.max(16,Math.min(stage.clientWidth,stage.clientHeight*16/9));
   canvas.style.width=w+'px';canvas.style.height=(w*9/16)+'px';
   const d=Math.min(1.65,window.devicePixelRatio||1);
   const width=Math.min(1920,Math.round(w*d/16)*16);
   if(canvas.width!==width){canvas.width=width;canvas.height=width*9/16}
   if(host.ready)paint()
 }
 function camera(i){
    const l=SHOT.lens;
    const a=Math.floor(i),b=Math.min(a+1,l.frames.length-1);
    const q=mix(l.frames[a],l.frames[b],i-a);
    let eye=q.slice(0,3),aim=q.slice(3,6);
    const altered=orbit.some(Math.abs);
    if(altered){
      const off=sub(eye,aim),d=Math.hypot(...off);
      const yaw=Math.atan2(off[1],off[0])+orbit[0],pitch=clamp(Math.asin(off[2]/d)+orbit[1],-1.48,1.48);
      const c=Math.cos(pitch),r=clamp(d*Math.exp(orbit[2]),.24,120);
      eye=add(aim,scale([Math.cos(yaw)*c,Math.sin(yaw)*c,Math.sin(pitch)],r))
    }
    return {eye,aim,mm:q[6],focus:altered?null:q[7],fstop:l.fstop,scale:l.scale,span:l.span}
 }
 function sample(i){
    i=clamp(i,0,frames-1);
    if(SHOT.clock){
      const a=Math.floor(i),b=Math.min(a+1,frames-1);
      i=SHOT.clock[a]+(SHOT.clock[b]-SHOT.clock[a])*(i-a)
    }
    for(let cloth of fabric)cloth.sampleAt(i/fps);
    if(SHOT.scene)scene.seekScene(i/fps);
    else scene.seekClip(i);
    return camera(i)
 }
 function capture(i,w=canvas.width,h=canvas.height,samples=1,shutter=.32){
    if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h}
    return film.render(u=>sample(i+u),{samples,shutter,effects:SHOT.effects})
 }
 function paint(){
   if(!host.ready||retired)return;
   capture(frame);range.value=clamp(Math.round(frame),0,frames-1);
   $('count').textContent=(+range.value+1)+' / '+frames+'　'+fps+' fps'
 }
 function reset(redraw=true){orbit=[0,0,0];if(redraw)paint()}
 function wire(){
   range.max=frames-1;range.oninput=()=>scrub(+range.value);
   $('sound').disabled=!audio;
   if(audio)labelAudio();else $('sound').textContent='无声';
   $('sound').onclick=()=>{
    audible=!audible;labelAudio();
    if(audible)play(frame);else{audio.pause();then=performance.now()-1000*frame/fps}
   };
   $('full').onclick=()=>document.fullscreenElement?document.exitFullscreen():document.body.requestFullscreen();
   $('start').onclick=()=>playing?stop():play(frame);
   $('about').onclick=()=>{stop();$('details').showModal()};
   $('reset').onclick=canvas.ondblclick=()=>reset();
   canvas.onpointerdown=e=>{
    drag=[e.clientX,e.clientY,...orbit];canvas.setPointerCapture(e.pointerId)
   };
   canvas.onpointermove=e=>{
    if(!drag)return;orbit[0]=drag[2]-.006*(e.clientX-drag[0]);
    orbit[1]=drag[3]+.006*(e.clientY-drag[1]);paint()
   };
   canvas.onpointercancel=canvas.onpointerup=()=>{drag=null};
   canvas.onwheel=e=>{e.preventDefault();orbit[2]=clamp(orbit[2]+.001*e.deltaY,-2.7,2.5);paint()};
   document.addEventListener('keydown',e=>{
    if($('details').open||e.ctrlKey||e.metaKey||e.altKey)return;
    if(e.code==='Space')$('start').click();
    else if(e.key==='ArrowLeft'||e.key==='ArrowRight')scrub(frame+(e.key==='ArrowLeft'?-1:1));
    else if(e.key==='Home')scrub(0);else if(e.key==='End')scrub(frames-1);else return;
    e.preventDefault()
   });
   document.onvisibilitychange=()=>{if(document.hidden)stop()};
   new ResizeObserver(resize).observe(stage);
   canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();stop();host.ready=false;$('notice').hidden=false;$('notice').textContent='正在等待显卡恢复'});
   canvas.addEventListener('webglcontextrestored',()=>{init(false).catch(fail)})
 }
 function fail(e){
   window.previewFailure=e.message||String(e);host.ready=false;stop();
   $('notice').hidden=false;$('notice').textContent=window.previewFailure;console.error(e)
 }
 async function init(first){
   document.title=$('name').textContent=SHOT.title+'　·　实时预演';
   $('info').textContent='用空格键播放或暂停，左右方向键逐帧查看。预演和导出共用同一组动作及机位。预演水面采用浅水近似。\n\n'+SHOT.note;
   if(first)wire();
   scene=new Dynamics.World(canvas,{shadow:2048});film=new DynamicsFilm(scene);render.g=scene.g;
   if(SHOT.scene){
    const fields=[];
    for(let field of SHOT.fields){
     let b=new Uint8Array(await Dynamics.decode(field.data));
     const packed=new Float32Array(b.length/3*2);
     for(let i=0,j=0;i<b.length;i+=3){
      packed[j++]=(b[i]*256+b[i+1]-32767.5)*(field.scale/32767.5);
      packed[j++]=b[i+2]/255
     }
     fields.push({...field,packed})
    }
    scene.showScene(SHOT.scene,fields);
    fabric=(SHOT.scene.cloths||[]).map(c=>{
     const data=typeof c.packed==='string'?new Float32Array((Uint8Array.fromBase64?Uint8Array.fromBase64(c.packed):Uint8Array.from(atob(c.packed),s=>s.charCodeAt(0))).buffer):Float32Array.from(c.packed);
     return new Textile3(scene,{...c,packed:data},fps)
    });
    scene.meshes.push(...fabric)
   }
   if(SHOT.cast){
    const cast=[];
    for(let entry of SHOT.cast){
      const body=await Dynamics.Body.create(scene.g,await Dynamics.decode(entry.mesh));
      const clip=new Dynamics.Clip(await Dynamics.decode(entry.clip));
      body.setFace(null,0,entry.iris,entry.light);
      cast.push({body,clip})
    }
    const first=cast.shift();scene.attachBody(first.body);
    if(SHOT.scene)scene.setPerformer(first.clip,cast);
    else scene.showClip(first.clip,cast)
   }
   $('notice').hidden=true;host.ready=true;resize();
   if(!retired){scrub(0);if(first)requestAnimationFrame(preview)}
 }
 init(true).catch(fail)
})();
