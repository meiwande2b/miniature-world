'use strict';
// Local path authoring for the optional inbetweening process. The desktop
// accepts only numbers and a small JSON schema. A compiled project embeds its
// trajectory so seeking, preview and final output need no model runtime.
const Path4=(()=>{
 const M=Rig4;
 const number=(x,a,b,defaultValue=0)=>M.clamp(Number.isFinite(x)?x:defaultValue,a,b);
 const normalize=data=>{
  if(!Array.isArray(data?.keys)||data.keys.length<2||data.keys.length>32)throw Error('需要 2 至 32 个姿势');
  const numeric=(v,lo,hi,d)=>{if(v==null)return d;if(!Number.isFinite(v)||v<lo||v>hi)throw Error('姿势参数超出范围');return v};
  return {gait:data.gait==='walk'?'walk':'auto',keys:data.keys.map((v,i)=>{
   const position=v.position??[0,0,0];
   if(!M.isVec(position)||position.some(x=>Math.abs(x)>10))throw Error('姿势坐标无效');
   const frames=v.frames??34;
   if(i>0&&(!Number.isInteger(frames)||(frames-18)%4||frames<18||frames>58))throw Error('段长可选 18、22 至 58 帧');
   const hands={};
   if(v.hands!=null)for(let s of M.sides)if(v.hands[s]){
    if(!M.isVec(v.hands[s]))throw Error('手腕位置无效');
    hands[s]=v.hands[s].slice()
   }
   return {position:position.slice(),yaw:numeric(v.yaw,-720,720,0),lean:numeric(v.lean,-24,55,2),twist:numeric(v.twist,-62,62,0),
     crouch:numeric(v.crouch,0,.32,.018),stance:numeric(v.stance,.14,.65,.283),roll:numeric(v.roll,-27,27,0),
     stride:numeric(v.stride,-.46,.46,.077),look:numeric(v.look,-80,80,0),hands,...(i?{frames}:{})}
  })}
 };
 const examples=[
  ['转身出发',PATH4],
  ['向侧面让位',{gait:'walk',keys:[
    {look:14,stride:.112},{position:[-.085,-.462,0],yaw:18,twist:-11,look:-24,stride:-.128,crouch:.054,frames:30},
    {position:[.29,-.806,0],yaw:1,twist:-2,look:-9,stride:.123,frames:30}
  ]}],
  ['收步抬手',{gait:'walk',keys:[
    {look:17,stride:.092},{position:[.494,.034,0],yaw:4,twist:18,look:6,stride:-.172,frames:30},
    {position:[.718,.075,0],yaw:-9,stride:.125,twist:16,look:-14,hands:{r:[.39,-.083,.088]},frames:26}
  ]}]
 ];
 const labels=(values,current)=>values.map(([v,name])=>'<option value="'+v+'"'+(String(v)===String(current)?' selected':'')+'>'+name+'</option>').join('');
 const wrap=(tag,el)=>'<label><span>'+tag+'</span>'+el+'</label>';
 const select=(title,id,list,v)=>wrap(title,'<select id="'+id+'">'+labels(list,v)+'</select>');
 const field=(title,key,min,max,step,value)=>wrap(title,'<input id="p4_'+key+'" type="number" value="'+value+'" min="'+min+'" max="'+max+'" step="'+step+'">');
 const value=(q,n=2)=>Number(q.toFixed(n));
 const total=data=>1+data.keys.slice(1).reduce((n,k)=>n+k.frames-1,0);
 function form(c,o){
  const {$,doc,modal,edit,isDesktop,nativeOp}=c,original=o.performance;
  let recipe=normalize(original.recipe??PATH4),active=1,updating=false;
  const defaults=examples.map(([name],i)=>[i,name]);
  const presets='<select id="path4_type" aria-label="动作起点"><option value="-1">当前参数</option>'+labels(defaults,-1)+'</select>';
  modal('动作衔接','path4','<div class="p4Tools">'+presets+'<span></span><button class="secondary" id="path4_import">读取姿势</button>'+
    '<button class="secondary" id="path4_save">保存姿势</button></div>'+
    '<section class="p4layout"><div><div class="p4board"><svg id="path4_plan" viewBox="0 0 444 304" aria-label="角色行进路线，前方朝右"></svg></div>'+
    '<p class="note">拖动圆点改站位。箭头指向该姿势的朝向，坐标以角色出发时的前方与左侧为准。</p>'+
    '<div id="path4_keys" class="p4keys"></div><div class="p4Tools"><button id="path4_plus">＋ 加一个姿势</button><button id="path4_minus">移除此姿势</button></div></div>'+
    '<div class="p4values" id="path4_inputs"></div></section>'+
    '<div class="p4meter"><span id="path4_summary"></span>'+select('支撑','path4_gait',[['auto','按模型预测'],['walk','步行 · 保持承重']],recipe.gait)+'</div>'+
    '<p class="note" role="status" id="path4_note"></p><div class="panelFoot"><button class="secondary" data-close>取消</button>'+
    (isDesktop?'<button id="path4_apply" class="primary">本机生成并应用</button>':'<button id="path4_apply" class="primary">导出姿势文件</button>')+'</div>');
  const dialog=$('picker'),plan=$('path4_plan'),note=$('path4_note');
  const info=isDesktop?'用本机 MotionBricks 插入中间动作，保留编辑过的首尾姿势。生成后可以撤销。':
   '离线页可编辑姿势。用本机工作室直接生成，或通过 studio4 inbetween 生成再导入。';
  note.textContent=info;
  let zoom,x0,y0,drag=null;
  const clampPos=x=>value(number(x,-10,10));
  const editable=()=>{if(!updating)$('path4_type').value='-1'};
  function draw(fit=true){
   const keys=recipe.keys;
   if(fit){
    let x=keys.map(k=>k.position[0]),y=keys.map(k=>k.position[1]);
    zoom=Math.min(162,310/Math.max(.1,Math.max(...x)-Math.min(...x)),185/Math.max(.1,Math.max(...y)-Math.min(...y)));
    x0=220-(Math.max(...x)+Math.min(...x))*.5*zoom;
    y0=151+(Math.max(...y)+Math.min(...y))*.5*zoom
   }
   const point=k=>[x0+k.position[0]*zoom,y0-k.position[1]*zoom],grid=zoom*(zoom>70?.25:zoom>20?1:2);
   let plot='<defs><pattern id="p4grid" x="'+(x0%grid)+'" y="'+(y0%grid)+'" width="'+grid+'" height="'+grid+'" patternUnits="userSpaceOnUse"><path d="M0 '+grid+'V0H'+grid+'" fill="none" stroke="#354659" stroke-width="1"/></pattern></defs>';
   plot+='<rect width="444" height="304" fill="url(#p4grid)"/><path d="M0 '+y0+'H444M'+x0+' 0V304" stroke="#394f62" stroke-width="1.25"/>';
   plot+='<polyline points="'+keys.map(point).map(p=>p.join(',')).join(' ')+'" stroke="#7795a9" stroke-width="2" stroke-dasharray="5 5" fill="none"/>';
   plot+='<g fill="#95a8b8" font-size="12"><text x="15" y="21">＋Y 左</text><text x="380" y="288">＋X 前</text></g>';
   keys.forEach((k,i)=>{
    const [x,y]=point(k),color=active===i?'#78ebce':'#c4d5e4';
    plot+='<g transform="translate('+x+','+y+')" data-index="'+i+'"><g transform="rotate('+(-k.yaw)+')"><path stroke="'+color+'" stroke-width="2.5" d="M15 0h19m-6-6l6 6-6 6" fill="none"/></g>'+
     '<circle r="14" fill="'+(active===i?'#78ebce':'#1f3346')+'" stroke="'+color+'" stroke-width="2"/><text x="0" y="4" text-anchor="middle" font-family="monospace" font-size="12" font-weight="600" fill="'+(active===i?'#14232a':'#eaf4ff')+'">'+(i+1)+'</text></g>'
   });
   plan.innerHTML=plot;
   const n=total(recipe);
   $('path4_summary').textContent=keys.length+' 个姿势 · '+n+' 帧 · '+(n/30).toFixed(2)+' 秒'+
      (Math.ceil(n/original.rate)+original.start>doc.frames?' · 自动延长工程':'');
  }
  function fields(){
   const k=recipe.keys[active],space=$('path4_inputs');
   const handKind=k.hands.r&&k.hands.l?'both':k.hands.r?'r':k.hands.l?'l':'relax';
   space.innerHTML='<h3>姿势 '+(active+1)+'</h3>'+
     field('前移 m','x',-10,10,.01,k.position[0])+field('左移 m','y',-10,10,.01,k.position[1])+
     field('朝向 °','yaw',-720,720,1,k.yaw)+field('重心降低 cm','crouch',0,32,.1,value(100*k.crouch))+
     field('前后脚距 cm','stride',-46,46,.1,value(k.stride*100))+field('左右脚距 cm','stance',14,65,.1,value(k.stance*100))+
     field('前倾 °','lean',-24,55,1,k.lean)+field('转肩 °','twist',-62,62,1,k.twist)+field('转头 °','look',-80,80,1,k.look)+
     select('手部','path4_hands',[['relax','放松'],['r','抬右手'],['l','抬左手'],['both','双手抬起']],handKind)+
     (active>0?select('衔接长度','path4_length',Array.from({length:11},(_,i)=>[18+4*i,(18+4*i)+' 帧']),k.frames):'<small>初始姿势</small>');
   space.querySelectorAll('input').forEach(el=>{el.onchange=()=>{
    const name=el.id.slice(3);
    const v=number(el.valueAsNumber,+el.min,+el.max);el.value=String(v);
    if(name==='x'||name==='y')k.position[name==='x'?0:1]=v;
    else k[name]=['crouch','stride','stance'].includes(name)?v/100:v;
    editable();draw()
   }});
   $('path4_hands').onchange=e=>{
    k.hands={};for(let s of M.sides)if(['both',s].includes(e.target.value))k.hands[s]=[.39,M.sign(s)*.083,.088];
    editable()
   };
   if(active>0)$('path4_length').onchange=e=>{k.frames=+e.target.value;editable();draw()};
   $('path4_keys').innerHTML=recipe.keys.map((q,i)=>'<button class="'+(i===active?'p4sel':'')+'" data-pose="'+i+'">'+(i+1)+'</button>').join('');
   $('path4_keys').querySelectorAll('button').forEach(el=>el.onclick=()=>{active=+el.dataset.pose;fields();draw()});
   $('path4_minus').disabled=recipe.keys.length<=2;
   $('path4_plus').disabled=recipe.keys.length>=32;
   $('path4_gait').value=recipe.gait
  }


  function choose(data,i=1){
   recipe=normalize(data);
   active=Math.min(i,recipe.keys.length-1);
   fields();draw();note.textContent=info
  }
  $('path4_type').onchange=e=>choose(+e.target.value<0?original.recipe??PATH4:examples[+e.target.value][1]);
  $('path4_gait').onchange=e=>{recipe.gait=e.target.value;editable()};
  $('path4_plus').onclick=()=>{
   const k=structuredClone(recipe.keys[active]),v=recipe.keys[active+1];
   if(v)k.position=M.mix(k.position,v.position,.5).map(clampPos);
   else{
    k.position[0]=clampPos(k.position[0]+.56*Math.cos(k.yaw*M.D));
    k.position[1]=clampPos(k.position[1]+.56*Math.sin(k.yaw*M.D))
   }
   if(!k.frames)k.frames=34;
   recipe.keys.splice(active+1,0,k);active++;fields();draw();editable()
  };
  $('path4_minus').onclick=()=>{
   if(recipe.keys.length<=2)return;
   recipe.keys.splice(active,1);delete recipe.keys[0].frames;
   active=Math.min(recipe.keys.length-1,active);fields();draw();editable()
  };
  plan.onpointerdown=e=>{
   const item=e.target.closest('[data-index]');if(!item||updating)return;
   const id=active=+item.dataset.index;
   const k=recipe.keys[id];
   drag={x:e.clientX,y:e.clientY,start:k.position.slice(),which:e.pointerId};
   plan.setPointerCapture(e.pointerId);fields();draw(false)
  };
  plan.onpointermove=e=>{
   if(!drag||drag.which!==e.pointerId)return;
   const scale=444/(plan.getBoundingClientRect().width*zoom);
   const point=recipe.keys[active].position;
   point[0]=clampPos(drag.start[0]+(e.clientX-drag.x)*scale);
   point[1]=clampPos(drag.start[1]-(e.clientY-drag.y)*scale);
   $('p4_x').value=String(point[0]);$('p4_y').value=String(point[1]);editable();draw(false)
  };
  plan.onlostpointercapture=()=>{drag=null;draw()};
  const save=()=>c.download(new Blob([JSON.stringify(recipe,null,2)],{type:'application/json'}),c.safeName(o.name)+'-姿势.keys.json');
  $('path4_save').onclick=save;
  $('path4_import').onclick=()=>{
   const input=document.createElement('input');input.type='file';input.accept='.json,application/json';
   input.onchange=async()=>{
    const file=input.files?.[0];if(!file)return;
    try{
     if(file.size>65536)throw Error('此处读取姿势参数，人体轨迹请从表演面板导入');
     choose(JSON.parse(await file.text()));editable()
    }catch(e){note.textContent=e.message}
   };
   input.click()
  };
  $('path4_apply').onclick=!isDesktop?save:async()=>{
   const busy=Array.from(dialog.querySelectorAll('button,input,select'),el=>[el,el.disabled]);
   const hold=e=>e.preventDefault();
   if(updating)return;
   try{
    const input=normalize(recipe);
    if(Math.ceil(total(input)/original.rate)+original.start>1800)throw Error('动作超出工程时长上限，请缩短路径或加快动作');
    updating=true;
    busy.forEach(([el])=>el.disabled=true);dialog.addEventListener('cancel',hold);
    note.textContent='正在本机补全姿势并计算左右脚的着地时段…';
    const track=Flow4.validate(await nativeOp({op:'motionBetween4',recipe:input}));
    if(!dialog.open||!plan.isConnected||c.stage.doc!==doc||o.performance!==original)return;
    const len=Math.ceil(track.frames.length/original.rate)+original.start;
    dialog.close();
    await edit(()=>{
     Object.assign(original,{source:track,recipe:input,footLock:true,gait:input.gait});
     if(doc.frames<len)c.resizeDoc(len)
    },'build',{label:'匹配角色与支撑脚',frame:original.start});
    c.message('已生成 '+track.frames.length+' 帧，可在表演页检查落脚与骨长')
   }catch(e){note.textContent='未生成动作。'+e.message}
   finally{updating=false;dialog.removeEventListener('cancel',hold);busy.forEach(([el,state])=>el.disabled=state)}
  };
  fields();draw()
 }
 return {form,normalize,examples,total}
})();

