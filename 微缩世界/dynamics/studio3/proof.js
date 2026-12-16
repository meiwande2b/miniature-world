'use strict';
// Per-project proofing for an actual DXR still. Keep a single pair of blobs,
// with no dependence on an external file server or display colour conversions.
const Proof3=(()=>{
 let pair=null;
 function release(){
  if(!pair)return;
  URL.revokeObjectURL(pair.rt);
  URL.revokeObjectURL(pair.ray);
  if(pair.standard)URL.revokeObjectURL(pair.standard);
  pair=null
 }
 async function accept(answer,input,draw,compare){
  if(!answer?.png)return;
  const {width,samples,denoise,shutter,adaptive,doc}=input;
  const h=width*9/16,frame=doc.frame;
  const ray=new Blob([await unpack(answer.png)],{type:'image/png'});
  const live=draw(frame,width,h,4,shutter);
  const preview=await new Promise(ok=>live.toBlob(ok,'image/png'));
  if(!preview)throw Error('无法读取同帧预演');
  release();
  pair={rt:URL.createObjectURL(preview),ray:URL.createObjectURL(ray),width,h,frame:frame+1,samples,denoise,shutter,adaptive,name:doc.name,exr:input.exr,
    meter:input.exr&&answer.proofToken?()=>Meter3.receive(offset=>compare(answer.proofToken,'rgbz',offset)):null,
    cinema:answer.cinema,standard:null,useStandard:false,load:answer.proofToken?()=>compare(answer.proofToken):null};
 }
 async function unpack(s){
  if(Uint8Array.fromBase64)return Uint8Array.fromBase64(s);
  const raw=atob(s),p=new Uint8Array(raw.length);
  for(let i=0;i<raw.length;i++)p[i]=raw.charCodeAt(i);
  return p
 }
 function open(){
  if(!pair||document.getElementById('proofView'))return;
  const q=pair,node=document.createElement('dialog');node.id='proofView';
  node.innerHTML='<div class="dialogTitle"><strong id="proofTitle"></strong><span class="space"></span><button id="proofBack" class="secondary">返回导出</button></div>'+
   '<div class="proofCanvas" tabindex="0" role="slider" aria-label="同帧分界线" aria-valuemin="0" aria-valuemax="100">'+
   '<img alt="当前帧的自研光追" class="prRay"><div class="prLeft"><img alt="同机位实时预演" class="prRT"></div>'+
   '<b class="prA">A　实时</b><b class="prB">B　自研光追</b><i></i></div>'+
   '<div class="prBar"><button id="proofA">只看 A</button><button id="proofCenter">对照</button><button id="proofB">只看 B</button>'+
   '<span class="space" id="proofDetails"></span><button id="proofFit">适应窗口</button><button id="proofPixel">原始像素</button><button id="proofTwice">放大 2×</button></div>'+
   '<div class="prHint">左右拖动白线 · 滚轮缩放 · 按住 Shift 拖动画面 · Esc 返回</div>';
  document.body.appendChild(node);
  const el=id=>node.querySelector(id),area=el('.proofCanvas'),a=el('.prRT'),b=el('.prRay');
  el('#proofTitle').textContent=q.name+'　·　第 '+q.frame+' 帧';
  const mode={native:'内置',oidn:'OIDN',film:'OIDN 高质量'}[q.denoise]||'';
  el('#proofDetails').textContent=q.width+' × '+q.h+'　'+q.samples+(q.adaptive?' 采样上限':' 采样')+'　'+mode+(q.shutter?'　快门 '+q.shutter+' 帧':'');
  a.src=q.useStandard?q.standard:q.rt;b.src=q.ray;
  el('.prA').textContent=q.useStandard?'A　标准光追':'A　实时';
  el('.prB').textContent=q.cinema?'B　电影级光追':'B　标准光追';
  if(q.cinema&&q.load){
   const toggle=document.createElement('button');
   toggle.id='proofStandard';toggle.type='button';
   toggle.textContent=q.useStandard?'左侧看实时':'左侧看标准光追';
   if(q.meter){
    const linear=document.createElement('button');
    linear.className='secondary';linear.id='proofLinear';
    linear.textContent='曝光与深度';linear.style.marginRight='8px';
    linear.onclick=()=>Meter3.open(q.name+' · 第 '+q.frame+' 帧',q.meter);
    el('#proofBack').before(linear)
   }
   el('#proofBack').before(toggle);
   const hint=el('.prHint');
   const r=q.cinema;
   const instruction='电影档实际 '+(r.totalRays/1e8).toFixed(2)+' 亿次光线查询　·　每像素 '+r.avgSpp.toFixed(1)+' 条相机光线　·　平均 '+r.avgSegments.toFixed(2)+' 段路径'+(q.exr?'　·　已保存 RGBZ EXR':'');
   hint.textContent=instruction;
   toggle.onclick=async()=>{
    if(toggle.disabled)return;
    toggle.disabled=true;
    try{
     if(!q.standard){
      toggle.textContent='正在计算标准档…';
      const bytes=await unpack(await q.load());
      if(pair!==q)return;
      q.standard=URL.createObjectURL(new Blob([bytes],{type:'image/png'}));
     }
     if(!node.isConnected||pair!==q)return;
     const choose=!q.useStandard;
     a.src=choose?q.standard:q.rt;
     await a.decode();
     if(a.naturalWidth!==q.width||a.naturalHeight!==q.h)throw Error('原图分辨率不同');
     q.useStandard=choose;
     a.alt=choose?'同机位标准光追':'同机位实时预演';
     el('.prA').textContent=choose?'A　标准光追':'A　实时';
     area.dataset.left=choose?'standard':'realtime';
     hint.textContent=instruction
    }catch(e){
     a.src=q.rt;q.useStandard=false;
     el('.prA').textContent='A　实时';
     hint.textContent='标准档对照暂不可用。'+e.message
    }finally{
     toggle.textContent=q.useStandard?'左侧看实时':'左侧看标准光追';toggle.disabled=false
    }
   };
  }
  const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
  let scale=1,x=0,y=0,split=50,drag;
  function show(){
   const rect=area.getBoundingClientRect();
   const dx=(scale-1)*rect.width*.5,dy=(scale-1)*rect.height*.5;
   x=clamp(x,-dx,dx);y=clamp(y,-dy,dy);
   a.style.transform=b.style.transform='translate('+x+'px,'+y+'px) scale('+scale+')';
   area.style.setProperty('--split',split+'%');area.setAttribute('aria-valuenow',String(Math.round(split)));
   el('.prA').hidden=split<16;el('.prB').hidden=split>84;
   el('i').hidden=!split||split===100;
   for(const [id,v]of [['#proofA',100],['#proofCenter',50],['#proofB',0]])el(id).classList.toggle('current',v===split)
  }
  const zoom=(z,px=0,py=0)=>{
   const next=clamp(z,1,10);
   x=px-(px-x)*next/scale;y=py-(py-y)*next/scale;scale=next;show()
  };
  function move(e){
   if(!drag)return;
   const r=area.getBoundingClientRect();
   if(drag.pan){x=drag.x+e.clientX-drag.px;y=drag.y+e.clientY-drag.py}
   else split=clamp((e.clientX-r.left)*100/r.width,0,100);
   show()
  }
  area.onpointerdown=e=>{
   if(e.button!==0)return;
   area.focus({preventScroll:true});area.setPointerCapture(e.pointerId);
   drag={pan:e.shiftKey&&scale>1,x,y,px:e.clientX,py:e.clientY};move(e)
  };
  area.onpointermove=move;area.onpointerup=area.onpointercancel=area.onlostpointercapture=()=>{drag=null};
  area.onwheel=e=>{
   e.preventDefault();const r=area.getBoundingClientRect();
   zoom(scale*Math.exp(-.0015*e.deltaY),e.clientX-r.left-r.width/2,e.clientY-r.top-r.height/2)
  };
  area.onkeydown=e=>{
   if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;
   e.preventDefault();split=e.key==='Home'?0:e.key==='End'?100:clamp(split+(e.key==='ArrowLeft'?-1:1),0,100);show()
  };
  el('#proofA').onclick=()=>{split=100;show()};
  el('#proofB').onclick=()=>{split=0;show()};
  el('#proofCenter').onclick=()=>{split=50;show()};
  el('#proofFit').onclick=()=>zoom(1);
  el('#proofPixel').onclick=()=>zoom(q.width/(area.getBoundingClientRect().width*devicePixelRatio));
  el('#proofTwice').onclick=()=>zoom(2);
  el('#proofBack').onclick=()=>node.close();
  const fit=()=>{area.style.maxWidth=(q.width/devicePixelRatio)+'px';show()};
  node.addEventListener('close',()=>{window.removeEventListener('resize',fit);node.remove()},{once:true});
  node.showModal();fit();node.scrollTop=0;window.addEventListener('resize',fit);
  Promise.all([a.decode(),b.decode()]).then(()=>{
   if(node.isConnected&&a.naturalWidth===b.naturalWidth&&a.naturalHeight===b.naturalHeight&&a.naturalWidth===q.width){
    area.dataset.loaded='true'
   }
  }).catch(()=>{if(node.isConnected)el('.prHint').textContent='请通过导出面板中的路径打开原图。'});
 }
 return {accept,open,release}
})();
