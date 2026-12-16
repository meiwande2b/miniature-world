'use strict';
// Parametric actors are built by a local Python process. The page can also
// save the same body parameters for use with the command-line binder.
const Creator4=(()=>{
 const values=[
  ['height','身高',1.46,2.25,1.79,'cm',100],['shoulders','肩宽',.82,1.24,1.03],
  ['arm_ratio','手臂长度',.84,1.16,1.015],['leg_ratio','腿长',.84,1.16,1],
  ['hand_ratio','手掌大小',.84,1.16,1],['foot_ratio','脚长',.84,1.16,1],
  ['head','头部尺寸',.9,1.14,1.015],['width','体宽',.78,1.27,1],
  ['muscle','肌肉量',-1,1,.46],['definition','胸背轮廓',-1,1,.43],
  ['waist','腰围',-1,1,-.09],['maturity','面部成熟度',-1,1,.18],
  ['jawline','下颌线',-1,1,.14],['cheekbones','颧骨',-1,1,.12]
 ];
 const lists=[
  ['style','基础体型',[['crew','工装 · 男'],['runner','休闲 · 男'],['winter','夹克 · 男'],['track','运动 · 女'],['casual','休闲 · 女']]],
  ['outfit','服装',[['','随基础造型'],['male_worksuit01','短袖背带工装'],['male_casualsuit05','长袖夹克'],['male_casualsuit06','休闲套装 A'],['female_sportsuit01','短袖运动装'],['female_casualsuit01','休闲套装 B']]],
  ['shoes','鞋子',[['','随基础造型'],['shoes02','工装鞋 02'],['shoes04','夹克配鞋 04'],['shoes05','休闲鞋 05'],['shoes06','运动鞋 06']]],
  ['hair','发型',[['','随造型'],['bob01','短发'],['braid01','辫发'],['ponytail01','马尾'],['short01','短发 01'],['short02','短发 02'],['short03','短发 03'],['short04','短发 04']]],
  ['shape','脸型',[['neutral','自然'],['oval','椭圆'],['round','圆脸'],['square','方脸'],['diamond','菱形'],['triangular','三角形']]],
  ['face','面部基型',[['asian','亚洲'],['african','非洲'],['caucasian','欧洲']]]
 ];
 const profiles={
  runner:{height:1.795,shoulders:1.045,arm_ratio:1.03,definition:.59,muscle:.58,head:1.027,shape:'oval',maturity:.19,cheekbones:.06,jawline:.165,hair:'short02'},
  crew:{height:1.812,definition:.57,jawline:.52,cheekbones:.4,maturity:.58,shape:'square',hair:'short04'},
  winter:{height:1.963,shoulders:1.112,arm_ratio:1.038,leg_ratio:1.046,definition:.75,muscle:.81,face:'caucasian',jawline:.58,maturity:.67,shape:'square',hair:'short02'},
  track:{height:1.662,shoulders:.958,arm_ratio:.971,leg_ratio:.977,shape:'oval',cheekbones:.41,hair:'ponytail01'},
  casual:{height:1.719,shoulders:.985,head:1.05,arm_ratio:.916,shape:'oval',jawline:.44,cheekbones:.12,hair:'ponytail01'}
 };
 // Native body files include traits that are not sliders. Carry these
 // through a hair/clothing edit without exposing unsupported fields.
 const kept=['complexion','secondary','eye_light','iris'];
 const identity=v=>Object.fromEntries(kept.filter(k=>k in v).map(k=>[k,v[k]]));
 function checkTraits(v){
  for(const [key,min,max]of [['complexion',.31,1.2],['eye_light',0,8]])
   if(key in v&&(!Number.isFinite(v[key])||v[key]<min||v[key]>max))throw Error('人物外观数值无效');
  if('secondary'in v&&typeof v.secondary!=='boolean')throw Error('次级动作开关无效');
  if('iris'in v&&!['brown','amber','grey','jade','blue','ruby'].includes(v.iris))throw Error('眼睛颜色不可用');
  if((v.reference_arm==null)!==(v.reference_leg==null))throw Error('请同时保留原始臂长和腿长')
 }
 function form(c){
  const {$,isDesktop,modal,html,doc,stage,nativeOp,register,download}=c;
  const active=c.actor,meta=active?.body?.info;
  const start=meta?.model?.style?meta.model:null;
  const input=(key,label,choices)=>'<label><span>'+label+'</span><select id="c4_'+key+'" aria-label="'+label+'">'+
   choices.map(([v,x])=>'<option value="'+v+'">'+x+'</option>').join('')+'</select></label>';
  const sliders=values.map(([key,label,min,max,def,unit='',factor=1])=>
   '<label class="c4range"><span>'+label+'</span><input type="range" id="c4_'+key+'" min="'+min+'" max="'+max+'" step=".001" value="'+def+'" aria-label="'+label+'"><output id="val4_'+key+'"></output></label>').join('');
  modal('角色建模','creator4','<div class="c4footer"><p>'+(start?'以'+html(active.person.name)+'为底模。':'')+'发型、衣鞋和四肢长度可单独调整。</p><button class="secondary" id="base4">恢复基础比例</button></div>'+
   '<div class="c4fields"><label><span>角色名</span><input type="text" maxlength="36" id="c4_name" aria-label="新角色名称" value="'+html(active?.person?.name||'林越')+'"></label>'+
   lists.map(a=>input(...a)).join('')+input('detail','网格精度',[[1,'标准 · 一级细分'],[2,'特写 · 二级细分']])+'</div>'+
   '<div class="c4ranges">'+sliders+'</div>'+
   '<div class="c4note" id="creatorInfo" aria-live="polite">'+(isDesktop?'模型保存在本机角色库。生成后可直接替换所选角色，新工程会引用同一个模型。':'离线页可保存体型参数。本机工作室内可直接建模、绑定和换角。')+'</div>'+
   '<input id="readBody4" type="file" accept=".json" hidden><div class="panelFoot"><button data-close>取消</button><button class="secondary" id="loadBody4">载入底模</button><button class="secondary" id="saveBody4">保存底模</button>'+
   (isDesktop?'<button class="primary" id="makeBody4">生成并绑定</button>':'')+'</div>');
  let reference,unchanged;
  const body=()=>{
   const q={...reference};
   for(const [k] of lists)q[k]=$('c4_'+k).value;
   for(const [k]of values){
    const cur=$('c4_'+k).value;
    q[k]=unchanged[k]?.display===cur?unchanged[k].source:+cur
   }
   return q
  };
  const refresh=()=>{
   for(const [k,,lo,hi,,,factor] of values){
    const el=$('c4_'+k),v=+el.value;
    $('val4_'+k).textContent=factor?Number((100*v).toFixed(1))+' cm':Number(v.toFixed(3)).toString();
    el.style.setProperty('--percent',100*(v-lo)/(hi-lo)+'%')
   }
  };
  const fill=(style,custom={})=>{
   const v={style,...profiles[style],...custom};
   // Existing rigs used whole-body scaling. Migrating in place starts from
   // their own rest dimensions, not the dimensions of an arbitrary preset.
   reference={...identity(custom),reference_arm:custom.reference_arm??custom.arm_ratio??1,
              reference_leg:custom.reference_leg??custom.leg_ratio??1};
   for(const [k,,opts]of lists)$('c4_'+k).value=opts.some(([id])=>id===v[k])?v[k]:opts[0][0];
   unchanged={};
   for(const [k,,,,def] of values){
    const el=$('c4_'+k);el.value=v[k]??def;
    if(Number.isFinite(custom[k]))unchanged[k]={source:custom[k],display:el.value}
   }
   refresh()
  };
  for(const [key]of values)$('c4_'+key).oninput=refresh;
  $('base4').onclick=()=>fill(start?.style||$('c4_style').value,start||{});
  $('c4_style').onchange=()=>fill($('c4_style').value);
  fill(start?.style||'runner',start||{});
  $('c4_detail').value=meta?.detail4===2||LIB.closeup?.includes(active?.person?.model)?'2':'1';
  $('saveBody4').onclick=()=>download(new Blob([JSON.stringify(body(),null,2)],{type:'application/json'}),'人物底模.json');
  $('loadBody4').onclick=()=>$('readBody4').click();
  $('readBody4').onchange=async e=>{
   const f=e.target.files?.[0],note=$('creatorInfo');e.target.value='';
   if(!f)return;
   try{
    if(f.size>32768)throw Error('只读取体型参数文件');
    const raw=JSON.parse((await f.text()).replace(/^\uFEFF/,'')),v=raw?.body||raw;
    if(!v||typeof v.style!=='string')throw Error('没有基础体型');
    const valid=new Set([...lists,...values,['reference_arm'],['reference_leg']].map(a=>a[0]).concat(kept));
    if(Object.keys(v).some(k=>!valid.has(k)))throw Error('含有未知的体型参数');
    checkTraits(v);
    if(v.reference_arm==null){delete v.reference_arm;delete v.reference_leg}
    for(const [key,label,opts]of lists)if(key in v&&!opts.some(([id])=>id===v[key]))throw Error(label+'不可用');
    for(const [key,label,min,max]of [...values,['reference_arm','原臂长',.84,1.16],['reference_leg','原腿长',.84,1.16]])
     if(key in v&&(!Number.isFinite(v[key])||v[key]<min||v[key]>max))throw Error(label+'超出可用范围');
    fill(v.style,v);
    note.textContent='已载入 '+f.name+'。可以继续换发型、调比例或换装。'
   }catch(err){note.textContent='载入失败。'+err.message}
  };
  if(!isDesktop)return;
  $('makeBody4').onclick=async()=>{
   const note=$('creatorInfo'),label=$('c4_name').value.trim();
   if(!label||/[<>:"/\\|?*\r\n]/.test(label)){note.textContent='请填写有效角色名，避开文件路径符号。';return}
   const q={name:label,body:body(),detail:+$('c4_detail').value};
   const dialog=$('picker'),buttons=Array.from(dialog.querySelectorAll('button,input,select'));
   const hold=e=>e.preventDefault();dialog.addEventListener('cancel',hold);
   buttons.forEach(k=>k.disabled=true);
   note.textContent='正在本机生成网格、贴合服装并匹配 10 个动作…';
   try{
    const model=await nativeOp({op:'buildActor',recipe:q});
    if(!dialog.open)return;
    if(!LIB.actors.some(a=>a.id===model.id))LIB.actors.push(model);
    register(model)
   }catch(e){note.textContent='生成失败。'+e.message}
   finally{buttons.forEach(k=>k.disabled=false);dialog.removeEventListener('cancel',hold)}
  }
 }
 return {form}
})();

