'use strict';
// Read the immutable solved clip, never the last camera or the current GL pose.
// Tracks use editor frame numbers and SI units. Ranges are half-open.
const Chart4=(()=>{
 const sides=['l','r'],col=['#ffbd7a','#67e2c7'];
 const contactLabels={meet:'触掌',tap:'按下',grip:'握持',salute:'到位'};
 const round=n=>Math.round(n*1e5)/1e5;
 function spans(all,test){
  const out=[];
  all.forEach((p,i)=>{
   if(!test(p))return;
   const a=out.at(-1);
   if(a&&a[1]===i)a[1]++;else out.push([i,i+1])
  });
  return out
 }
 function profile(a){
  if(!a?.body?.rig||!a.clip)throw Error('请选择有已求解动作的角色');
  const {clip,motion4:aux}=a,n=clip.length,fps=clip.fps;
  const samples=(aux?.report??Studio4.report(a,true)).samples;
  const rows=new PoseRows(clip,a.body.rig);
  const points=samples.map((v,f)=>{
   const get=rows.read(f);
   return [...sides.map(s=>get('hand_'+s).p),...sides.map(s=>get('foot_'+s).p)]
  });
  const data=samples.map((v,f)=>{
   const i=Math.max(0,f-1),j=Math.min(n-1,f+1);
   const speed=k=>round(Rig4.dist(points[i][k],points[j][k])*fps/Math.max(1,j-i));
   const support=s=>!!clip.info.support?.[s]?.some(([l,r])=>l<=f&&f<r);
   const touch=[];
   for(const pin of aux?.frames[f]?.targets||[]){
    if(!Object.hasOwn(contactLabels,pin.type)||!pin.actual||!pin.desired)continue;
    if(Rig4.dist(pin.actual,pin.desired)<=Inspect4.defaults[pin.type]&&!touch.includes(pin.type))touch.push(pin.type)
   }
   return {frame:f,com:v.com.slice(),leftSpeed:speed(0),rightSpeed:speed(1),leftFootSpeed:speed(2),rightFootSpeed:speed(3),left:support('l'),right:support('r'),touch}
  });
  const peak=(fn)=>data.reduce((a,b)=>fn(b)>fn(a)?b:a).frame;
  const contacts={};
  for(const k in contactLabels){
   const marks=spans(data,v=>v.touch.includes(k));
   if(marks.length)contacts[k]=marks
  }
  return {actor:a.person.id,name:a.person.name,frames:n,fps,lowest:peak(x=>-x.com[2]),fastest:peak(x=>Math.max(x.leftSpeed,x.rightSpeed)),fastestFoot:peak(x=>Math.max(x.leftFootSpeed,x.rightFootSpeed)),
    supports:{l:spans(data,v=>v.left),r:spans(data,v=>v.right)},contacts,samples:data}
 }
 function open(c,first,legs=!!first?.person.performance?.routine,initialFrame){
  const {stage,html,$}=c,cast=stage.actors.filter(a=>!a.partner&&a.clip&&a.body?.rig);
  if(!cast.length)return;
  const anchor=first&&cast.includes(first)?first:cast[0],other=cast.find(a=>a.person.id===anchor.person.performance?.partner)||cast.find(a=>a!==anchor);
  const set=other?[anchor,other]:[anchor];
  const tracks=set.map(profile);
  const n=Math.max(...tracks.map(t=>t.frames)),last=n-1,firstFrame=Rig4.clamp(initialFrame??c.src(),0,last);
  const left=legs?'leftFootSpeed':'leftSpeed',right=legs?'rightFootSpeed':'rightSpeed';
  const l=74,w=648,W=l+w+18,band=169,H=band*tracks.length+32;
  const x=t=>l+(t+.5)*w/n,round1=t=>t.toFixed(1);
  const line=(t,d,stroke,y,b=1.5)=>'<path stroke="'+stroke+'" stroke-width="'+b+'" fill="none" stroke-linejoin="round" d="'+
    t.samples.map((p,i)=>(i?'L':'M')+round1(x(i))+' '+round1(y(d(p)))).join('')+'"/>';
  const txt=(a,b,s,fill='#9faebf')=>'<text x="'+a+'" y="'+b+'" fill="'+fill+'">'+s+'</text>';
  const blocks=(ranges,y,h,color,o=1)=>ranges.map(([a,b])=>'<rect x="'+round1(x(a-.5))+'" y="'+y+'" width="'+round1(Math.max(1,(b-a)*w/n))+'" height="'+h+'" fill="'+color+'" fill-opacity="'+o+'" rx="2"/>').join('');
  const maxSpeed=Math.max(1,...tracks.map(t=>Math.max(...t.samples.map(s=>Math.max(s[left],s[right])))));
  const maxDist=Math.max(.035,...tracks.map(t=>Math.max(...t.samples.map(s=>Math.abs(s.com[2]-t.samples[0].com[2])))));
  const ySpeed=(j,p)=>band*j+82-40*p/maxSpeed;
  const yHeight=(j,p)=>band*j+115-22*p/maxDist;
  let grid='',curves='',buttons='';
  for(let k=0;k<=6;k++){
   const frame=Math.round(last*k/6),p=x(frame);
   grid+='<path d="M'+p+' 10V'+(H-28)+'" stroke="#283c4b" stroke-dasharray="2 4"/>'+
    txt(Rig4.clamp(p-11,l-3,W-39),H-8,'F'+(frame+1))
  }
  tracks.forEach((t,i)=>{
   const y=i*band,root=t.samples[0].com[2];
   curves+=txt(7,y+21,html(t.name.slice(0,6)),'#eef8f8')+'<text id="chart4Read'+i+'" fill="#c5d8df" x="'+l+'" y="'+(y+21)+'"></text>';
   curves+=txt(7,y+65,legs?'踝速':'腕速')+txt(7,y+117,'重心')+txt(7,y+148,'左脚',col[0])+txt(7,y+162,'右脚',col[1]);
   for(let base of [82,115,145,159])curves+='<path d="M'+l+' '+(y+base)+'h'+w+'" stroke="#273a49" stroke-width="'+(base>119?7:1)+'"/>';
   for(const v of Object.values(t.contacts))curves+=blocks(v,y+29,134,'#f6d488',.16);
   curves+=line(t,p=>p[left],col[0],s=>ySpeed(i,s))+line(t,p=>p[right],col[1],s=>ySpeed(i,s))+
    line(t,p=>p.com[2]-root,'#a5b6ff',s=>yHeight(i,s),1.8)+blocks(t.supports.l,y+141.5,7,col[0])+blocks(t.supports.r,y+155.5,7,col[1]);
   for(let k=0;k<3;k++)curves+='<circle id="chart4Dot'+i+k+'" r="3.2" fill="'+(col[k]||'#b0bfff')+'" stroke="#06161d"/>';
   const btn=(label,f)=>'<button type="button" data-profile-jump="'+f+'">'+label+' <small>F'+(f+1)+'</small></button>';
   buttons+='<div><b>'+html(t.name)+'</b>'+btn('重心最低',t.lowest)+(legs?btn('踝速峰值',t.fastestFoot):btn('腕速峰值',t.fastest))+
    Object.entries(t.contacts).map(([key,v])=>btn('首次'+contactLabels[key],v[0][0])).join('')+'</div>'
  });
  c.modal('动作分解','chart4',
    '<div id="chart4Top"><span><i>左'+(legs?'踝':'腕')+'</i><i>右'+(legs?'踝':'腕')+'</i><i>重心起伏</i><i>手部接触</i></span><button id="chart4Swap" type="button">'+(legs?'看手部':'看脚步')+'</button><output id="chart4At"></output></div>'+
    '<svg id="chart4Plot" viewBox="0 0 '+W+' '+H+'" role="img" aria-label="关节速度、重心上下位移和左右脚支撑区间">'+grid+
    '<path id="chart4Cursor" stroke="#cee3ea" opacity=".7" stroke-width="1.3"/>'+curves+'</svg>'+
    '<input id="chart4Seek" type="range" min="0" max="'+last+'" step="1" value="'+firstFrame+'" aria-label="查看动作源帧">'+
    '<div id="chart4Peaks">'+buttons+'</div><p class="note">拖动图表查看同一时刻的动作。重心按身体分段估算，位移相对首帧。脚下色条表示标记的支撑区间，金色底纹表示手部目标进入接触容差。</p>'+
    '<div class="panelFoot"><button type="button" id="chart4Save" class="secondary">导出曲线</button><button data-close>取消</button><button class="primary" id="chart4Go">定位到此帧</button></div>');
  const slider=$('chart4Seek'),plot=$('chart4Plot');
  function draw(f){
   slider.value=f;
   const frame=+slider.value;
   $('chart4At').textContent='F '+(frame+1)+' / '+n+'　·　'+(frame/tracks[0].fps).toFixed(3)+' s';
   $('chart4Cursor').setAttribute('d','M'+x(frame)+' 28V'+(H-25));
   tracks.forEach((t,i)=>{
    const d=t.samples[Math.min(frame,t.frames-1)],z=d.com[2]-t.samples[0].com[2];
    const support=d.left?(d.right?'双脚支撑':'左脚支撑'):d.right?'右脚支撑':'无足部支撑标记';
    $('chart4Read'+i).textContent='左 '+d[left].toFixed(2)+'　右 '+d[right].toFixed(2)+' m/s　　'+(z>0?'+':'')+(100*z).toFixed(1)+' cm　　'+support+'　'+d.touch.map(k=>contactLabels[k]).join(' / ');
    for(const [k,y]of [ySpeed(i,d[left]),ySpeed(i,d[right]),yHeight(i,z)].entries()){
     const dot=$('chart4Dot'+i+k);dot.setAttribute('cx',x(frame));dot.setAttribute('cy',y)
    }
   })
  }
  function pick(e){
   const p=new DOMPoint(e.clientX,e.clientY).matrixTransform(plot.getScreenCTM().inverse());
   draw(Rig4.clamp(Math.floor((p.x-l)*n/w),0,last))
  }
  $('chart4Swap').onclick=()=>open(c,anchor,!legs,+slider.value);
  slider.oninput=()=>draw(slider.value);
  plot.onpointerdown=e=>{plot.setPointerCapture(e.pointerId);pick(e)};
  plot.onpointermove=e=>{if(plot.hasPointerCapture(e.pointerId))pick(e)};
  for(const b of $('chart4Peaks').querySelectorAll('[data-profile-jump]'))b.onclick=()=>draw(+b.dataset.profileJump);
  $('chart4Go').onclick=()=>{$('picker').close();c.locate(+slider.value);c.refresh()};
  $('chart4Save').onclick=()=>c.download(new Blob([JSON.stringify({format:'Studio4MotionChart',version:1,tracks})],{type:'application/json'}),c.safeName(c.doc.name)+'-动作分解.json');
  draw(firstFrame)
 }
 return {open,profile}
})();

