'use strict';
// Read our own uncompressed single-part FLOAT RGBZ frames locally. Every
// channel is kept in the original Float32 layout for inspection. No gamma,
// grading or false colour conversion is written to the source file.
const Meter3=(()=>{
 const cap=160*1024*1024;
 const assert=(test,message='需要工作室创建的未压缩 RGBZ EXR')=>{if(!test)throw Error(message)};
 const decoder=new TextDecoder();
 function parse(bytes){
  assert(bytes instanceof Uint8Array&&bytes.length>=256&&bytes.length<=cap);
  const dv=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  const i=at=>dv.getUint32(at,true),f=at=>dv.getFloat32(at,true);
  assert(i(0)===20000630&&i(4)===2);
  let k=8;const m=Object.create(null);
  function word(){
   const end=bytes.indexOf(0,k);assert(end>=k&&end<=k+255);
   const name=decoder.decode(bytes.subarray(k,end));k=end+1;return name
  }
  while(bytes[k]){
   assert(k<65536);const key=word(),type=word(),size=i(k);k+=4;
   assert(k+size<=bytes.length);m[key]={type,p:k,size};k+=size
  }
  k++;
  const get=(name,t,size)=>{const a=m[name];assert(a&&a.type===t&&a.size===size);return a.p};
  assert(bytes[get('compression','compression',1)]===0);
  const channels=get('channels','chlist',73);
  for(const [j,v] of [...'BGRZ'].entries()){
   const p=channels+18*j;
   assert(bytes[p]===v.charCodeAt(0)&&!bytes[p+1]&&i(p+2)===2&&i(p+10)===1&&i(p+14)===1);
  }
  const win=get('dataWindow','box2i',16),w=i(win+8)+1,h=i(win+12)+1;
  assert(!i(win)&&!i(win+4)&&w>0&&h>0&&w<=4096&&h<=2304);
  const start=k+8*h,stride=8+16*w;
  assert(bytes.length===start+stride*h,'EXR 大小不完整');
  const rows=[];
  for(let y=0;y<h;y++){
   const p=start+y*stride;
   assert(i(k+8*y)===p&&!i(k+8*y+4)&&i(p)===y&&i(p+4)===16*w,'EXR 扫描行不完整');
   assert((p+8+bytes.byteOffset)%4===0);
   rows.push(new Float32Array(bytes.buffer,bytes.byteOffset+p+8,4*w))
  }
  let peak=0,deep=0,near=1e6;
  for(let y=0;y<h;y++){
   const r=rows[y];
   for(let x=0;x<w;x++){
    const z=r[x+3*w],hi=Math.max(r[x],r[x+w],r[x+2*w]);
    assert(Number.isFinite(z+hi)&&z>=0&&Math.min(r[x],r[x+w],r[x+2*w])>=0,'EXR 包含异常数值');
    peak=Math.max(peak,hi);
    if(z<1499.99){near=Math.min(z,near);deep=Math.max(z,deep)}
   }
  }
  if(near>deep){near=0;deep=1}
  return {w,h,rows,peak,near,deep,exposure:f(get('mwDisplayExposure','float',4)),frame:i(get('mwFrame','int',4)),spp:i(get('mwSampleLimit','int',4))};
 }
 async function receive(request){
  let expected=0,all;
  while(!all||expected<all.length){
   const part=await request(expected);
   assert(Number.isInteger(part.length)&&part.length>=256&&part.length<=cap&&(!all||all.length===part.length),'EXR 长度异常');
   if(!all)all=new Uint8Array(part.length);
   const data=part.data;
   if(all.setFromBase64){
    const {read,written}=all.subarray(expected).setFromBase64(data);
    assert(read===data.length&&written>0);expected+=written
   }else{
    const raw=atob(data);
    assert(raw.length>0&&expected+raw.length<=all.length);
    for(let i=0;i<raw.length;i++)all[expected++]=raw.charCodeAt(i)
   }
  }
  return all
 }
 const table=new Uint8ClampedArray(65536);
 for(let i=0;i<table.length;i++){
  const v=i/65535;
  table[i]=255*(v<=.0031308?v*12.92:1.055*v**(1/2.4)-.055)
 }
 const palette=new Uint8ClampedArray(768);
 const stops=[[255,235,180],[238,147,82],[157,66,99],[70,52,111],[34,42,75],[17,21,33]];
 for(let i=0;i<256;i++){
  const t=i/255*5,j=Math.min(4,Math.floor(t));
  for(let c=0;c<3;c++)palette[i*3+c]=stops[j][c]+(stops[j+1][c]-stops[j][c])*(t-j)
 }
 function raster(src,output,mode,ev){
  const {w,h,rows,near,deep}=src;
  // The linear preview deliberately clips at the SDR white point. Dial
  // down EV to inspect detail above it. It does not use the cinema curve.
  const scale=65535*Math.pow(2,ev),span=255/Math.max(.0001,deep-near);
  let o=0;
  for(let y=0;y<h;y++){
   const a=rows[y];
   for(let x=0;x<w;x++){
    if(mode==='z'){
     const z=a[x+3*w],idx=3*Math.min(255,Math.max(0,Math.round((z-near)*span)));
     output[o++]=z>=1499.99?0:palette[idx];
     output[o++]=z>=1499.99?0:palette[idx+1];
     output[o++]=z>=1499.99?0:palette[idx+2]
    }else{
     output[o++]=table[Math.min(65535,Math.round(a[x+2*w]*scale))];
     output[o++]=table[Math.min(65535,Math.round(a[x+w]*scale))];
     output[o++]=table[Math.min(65535,Math.round(a[x]*scale))]
    }
    output[o++]=255
   }
  }
 }
 async function open(name,load){
  if(document.querySelector('#meter3'))return;
  const root=document.createElement('dialog');root.id='meter3';
  root.innerHTML='<style>'+
   '#meter3{width:min(96vw,calc((100dvh - 190px)*16/9),1520px);min-width:min(360px,92vw);max-width:none;max-height:95dvh;padding:0;border-radius:12px;background:#11161c;color:#e9edf2;font:13px/1.5 "Microsoft YaHei UI",sans-serif;border:1px solid #364049;box-shadow:0 22px 80px #0006}#meter3::backdrop{background:#04080ecc}'+
   '#meter3 .mh,#meter3 .mc,#meter3 .mf{display:flex;gap:10px;align-items:center;flex-wrap:wrap;padding:12px 15px}#meter3 .mf{color:#b8c2cc;font-size:12px;border-top:1px solid #313a43}'+
   '#meter3 canvas{display:block;width:100%;height:auto;cursor:crosshair;touch-action:none}#meter3 [hidden]{display:none!important}#meter3 .mh strong{font-size:15px;font-weight:600}'+
   '#meter3 button{display:inline-flex;align-items:center;justify-content:center;color:#dbe2ec;background:#212a34;border:1px solid #3b4754;border-radius:6px;padding:6px 11px;cursor:pointer;font:12px/1.35 "Microsoft YaHei UI",sans-serif}#meter3 button[aria-pressed=true]{color:#96e5d1;background:#173635;border-color:#36776b}'+
   '#meter3 .mn{font:12px/1.5 Consolas,monospace;color:#acc1cf}#meter3 .mright{margin-left:auto}#meter3 .mc input{width:clamp(93px,21vw,310px);accent-color:#8de0cc}#meter3 .depthRamp{display:inline-block;width:min(25vw,260px);border-radius:4px;height:8px;background:linear-gradient(to right,#ffebb4,#ee9352,#9d4263,#46346f,#222a4b,#111521)}'+
   '#meter3 .merror{color:#ffc788;padding:6px 16px 17px}#mpos{color:#89dfc8}@media(max-width:640px){#meter3 .mright{margin-left:0}#mname{max-width:86%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}}'+
   '</style><div class="mh"><strong id="mname"></strong><span class="mright mn" id="mspec"></span><button id="mexit">返回</button></div>'+
   '<div class="merror" id="mstatus">正在读取本机 RGBZ 原图…</div><canvas id="mview" hidden></canvas>'+
   '<div class="mc" hidden><button id="mcolor">线性曝光</button><button id="mz">相机深度</button>'+
   '<span id="mexp" class="mn"></span><input id="mev" aria-label="曝光补偿 EV" type="range" min="-8" max="4" step=".125" value="0"><button id="mzero">归零</button>'+
   '<span hidden id="mnear" class="mn"></span><i class="depthRamp" hidden></i><span hidden id="mfar" class="mn"></span>'+
   '<span class="mright mn" id="mpeak"></span></div>'+
   '<div class="mf" hidden><span id="mhelp"></span><span id="mpos" class="mn mright"></span></div>';
  document.body.append(root);
  const el=q=>root.querySelector(q);el('#mname').textContent=name;
  let raf;
  el('#mexit').onclick=()=>root.close();
  root.addEventListener('close',()=>{cancelAnimationFrame(raf);root.remove()},{once:true});
  root.showModal();
  try{
   const bytes=await load();if(!root.isConnected)return;
   const src=parse(bytes),{w,h,rows}=src;
   const canvas=el('canvas'),ev=el('#mev');
   canvas.width=w;canvas.height=h;
   const ctx=canvas.getContext('2d',{alpha:false}),im=ctx.createImageData(w,h);
   el('#mspec').textContent=w+' × '+h+'  /  '+src.spp+' SPP  /  RGBZ 32F';
   el('#mpeak').textContent='原始 RGB 峰值 '+src.peak.toFixed(3);
   el('#mnear').textContent='近 '+src.near.toFixed(2)+' m';
   el('#mfar').textContent='远 '+src.deep.toFixed(2)+' m';
   let mode='color',ix=w>>1,iy=h>>1;
   function inspect(){
    const row=rows[iy],z=row[3*w+ix],rgb=[2,1,0].map(k=>row[w*k+ix].toFixed(3));
    el('#mpos').textContent=ix+', '+iy+'　 RGB '+rgb.join(' / ')+'　 Z '+(z>=1499.99?'背景':z.toFixed(3)+' m')
   }
   function refresh(){
    const z=mode==='z';
    el('#mcolor').setAttribute('aria-pressed',String(!z));el('#mz').setAttribute('aria-pressed',String(z));
    for(const id of ['#mev','#mzero','#mexp'])el(id).hidden=z;
    for(const id of ['#mnear','#mfar','.depthRamp'])el(id).hidden=!z;
    el('#mhelp').textContent=z?'颜色表示到相机的轴向距离。黑色表示无交点。':'向左压低曝光看高光。此处显示原始线性光，不含成片色调和辉光。';
    el('#mexp').textContent=(+ev.value>0?'+':'')+(+ev.value).toFixed(2)+' EV';
    cancelAnimationFrame(raf);
    raf=requestAnimationFrame(()=>{
     raster(src,im.data,mode,+ev.value);ctx.putImageData(im,0,0);
     root.dataset.mode=mode;root.dataset.ev=ev.value;
    });inspect()
   }
   canvas.onpointermove=canvas.onpointerdown=e=>{
    const r=canvas.getBoundingClientRect();
    ix=Math.max(0,Math.min(w-1,Math.floor((e.clientX-r.left)*w/r.width)));
    iy=Math.max(0,Math.min(h-1,Math.floor((e.clientY-r.top)*h/r.height)));inspect()
   };
   el('#mz').onclick=()=>{mode='z';refresh()};el('#mcolor').onclick=()=>{mode='color';refresh()};
   ev.oninput=refresh;el('#mzero').onclick=()=>{ev.value=0;refresh()};
   el('#mstatus').hidden=true;canvas.hidden=el('.mc').hidden=el('.mf').hidden=false;refresh()
  }catch(err){if(root.isConnected)el('#mstatus').textContent='原图查看失败。'+err.message}
 }
 return {open,parse,raster,receive}
})();
