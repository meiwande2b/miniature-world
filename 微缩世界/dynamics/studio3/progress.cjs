'use strict';
// Progress follows committed files. Ignore warm-up for the recent frame
// estimate, retain a short rolling window when the scene cost changes.
function monitor(notify){
 let carry='',cached=0,need=0,last=0,prev=null,slope=null;
 function emit(n,seconds){
  if(n<last||n>need||need+cached<1)return;
  if(prev&&n>last&&seconds>prev.t){
   const step=(seconds-prev.t)/(n-last);
   slope=slope==null?step:slope*.78+step*.22
  }
  if(n)prev={t:seconds};
  last=n;
  notify({done:cached+n,total:need+cached,cached,elapsed:seconds,
    remaining:n>=3&&slope!=null&&n<need?Math.max(1,Math.round((need-n)*slope)):null,
    encoding:n===need})
 }
 return chunk=>{
  carry+=chunk;
  const lines=carry.split(/\r?\n/);carry=lines.pop().slice(-4096);
  for(const line of lines){
   const init=line.match(/^DXR 复用 (\d+) 帧，需渲染 (\d+) 帧/);
   if(init){cached=+init[1];need=+init[2];emit(0,0);continue}
   const seq=line.match(/^DXR (\d+) \/ (\d+) frame \d+ ([\d.]+) s/);
   if(!seq)continue;
   if(!need)need=+seq[2];
   if(need!==+seq[2]||!Number.isFinite(+seq[3]))continue;
   emit(+seq[1],+seq[3])
  }
 }
}
module.exports={monitor};
