'use strict';
// Both the buttons and the text editor use the same offline score compiler as
// shoot.py studio4 act. No authored keyframes or camera names are copied.
const ScorePanel4=(S=>{
 const presets=[
  ['越线',S.defaultText],
  ['进退','乙进逼，甲横移，乙格挡反击，甲后撤，乙收势'],
  ['易位','甲对峙，乙横移，甲进逼，乙格挡反击，甲后撤，乙高踢，甲横移，甲反击，乙收势']
 ];
 const add=items=>items.join('');
 function pair(c){
  const cast=c.doc.units.filter(u=>u.kind==='human');
  return cast.length===2&&cast.every(u=>u.visible!==false&&!Studio3.clipsTogether(u))?cast:null
 }
 function launch(c){
  return pair(c)?c.act('中文编排',()=>open(c),'team',true):''
 }
 function lane(o,actor,tone,pct,disp,html,n,width){
  const spec=o.performance,t0=spec.start??0,rate=spec.rate??1;
  const map=f=>Math.min(n,t0+f/rate),beats=S.tracks(spec.routine)[spec.lead===false?1:0];
  return beats.map((b,j)=>{
   const start=map(b.first),stop=map(b.stop),left=pct(start),size=pct(stop)-left;
   if(size<=0)return '';
   const title=b.title+' · F'+(Math.round(start)+1)+' – '+Math.round(stop);
   const supports=['l','r'].map((s,k)=>{
    const ranges=actor?.clip?.info?.support?.[s]||[];
    return ranges.filter(([a,z])=>a<stop&&z>start).map(([a,z])=>{
     const l=(pct(Math.max(start,a))-left)*100/size,r=(pct(Math.min(stop,z))-left)*100/size;
     return '<i class="sole4 s'+k+'" style="left:'+l+'%;width:'+(r-l)+'%"></i>'
    }).join('')
   }).join('');
   return '<button data-clip="beat4_'+j+'" data-id="'+html(o.id)+'" class="block fixed line4 '+(b.initiative?'lead4':'reply4')+'" style="left:'+left+'%;width:'+size+'%;--tone:'+tone+'" title="'+html(title)+'">'+
    '<span>'+html(b.title)+'</span>'+(size*width>11400?'<small>'+((disp(stop)-disp(start))/30).toFixed(2)+'s</small>':'')+supports+'</button>'
  }).join('')
 }
 function panel(c){
  const p=c.doc.linePlan;
  if(!p)return '';
  const v=S.plan(p);
  return c.metric('编排',v.seq.length+' 段 · '+(v.frames/30).toFixed(2)+' s')+
   '<div class="cuePoints4">'+v.seq.map(k=>c.act((k.who?'乙':'甲')+S.table[k.kind].title,
     ()=>{c.locate(k.start);c.refresh()},null,k.start<=c.src()&&(k.end>c.src()||k.end===v.frames-1))
       .replace('<button ','<button data-cue4="'+k.start+'" data-stop4="'+(k.end===v.frames-1?v.frames:k.end)+'" ')).join('')+'</div>'+
   '<div class="supportKey4">时间线支撑标记　<i></i> 左脚　<i></i> 右脚</div>'
 }
 function open(c){
  const {$,modal,html,edit,doc}=c,cast=pair(c);
  if(!cast)return c.message('请选择两位可见且没有正在搬运物体的角色',true);
  const last=doc.linePlan&&cast.every(v=>v.performance?.routine)?doc.linePlan:null;
  const initial=S.clean(last||{text:S.defaultText}),labels=cast.map((a,i)=>(i?'乙':'甲')+' · '+a.name);
  const params=[['tempo','速度',.6,1.55,.05,'×'],['stride','步幅',.62,1.32,.01,'×'],['gap','初距',1.02,2.32,.01,' m']];
  function option([key,name,lo,hi,step,unit],value=initial[key]){
   return '<label for="q4_'+key+'">'+name+'</label><input inputmode="decimal" type="number" step="'+step+'" id="q4_'+key+'" min="'+lo+'" max="'+hi+'" value="'+value+'"><span>'+unit+'</span>'
  }
  modal('双人过招 · 中文编排','score4',
   '<div class="q4_lead"><div>'+presets.map(([title],i)=>'<button type="button" data-script4="'+i+'">'+title+'</button>').join('')+
   '</div><output id="q4_length"></output></div>'+
   '<details id="q4_assist"><summary>按时长自动编排</summary><div class="q4_brief">'+
   '<label>偏好<select id="q4_style" aria-label="动作偏好">'+Arrange4.filmKeys.map(k=>'<option>'+k+'</option>').join('')+'</select></label>'+
   '<label>先手<select id="q4_lead" aria-label="先手"><option>甲</option><option>乙</option></select></label>'+
   '<label>秒数<input id="q4_seconds" type="number" value="8" min="3" max="18" step=".1"></label>'+
   '<label>编号<input id="q4_seed" type="number" value="1" min="0" max="2147483647" step="1"></label>'+
   '<button id="q4_generate">生成</button><button id="q4_next" title="按下一个编号生成">换一套</button></div>'+
   '<div class="note" id="q4_hint">同一组参数可复现。生成后，仍可分段改动。</div></details>'+
   '<div id="q4_grid">'+
   '<div id="q4_cast">'+labels.map((name,i)=>'<button data-who4="'+i+'" aria-pressed="'+(i===0)+'">'+html(name)+'</button>').join('')+'</div>'+
   '<div id="q4_words">'+add(S.order.map(k=>'<button data-word4="'+k+'">'+S.table[k].title+'</button>'))+'</div></div>'+
   '<div class="q4_actions"><label for="q4_text">动作顺序</label><button id="q4_flip">交换甲乙</button><button id="q4_back">退一段</button><button id="q4_clear">清空</button></div>'+
   '<textarea id="q4_text" spellcheck="false" maxlength="640" rows="2" placeholder="甲进逼，乙横移，甲后撤"></textarea>'+
   '<div class="note">可直接写「8秒，乙先手，步法为主」，也能点选动作。动作后加 ×0.8 可放慢这一段。</div>'+
   '<div id="q4_beats" aria-live="polite"></div>'+
   '<div class="q4_controls">'+add(params.map(k=>'<div>'+option(k)+'</div>'))+'</div>'+
   '<details class="q4_more"><summary>站位与镜头</summary><div id="q4_extra">'+
   '<label><input id="q4_auto" type="checkbox"> 起点自动居中</label>'+
   '<label><input id="q4_keep" type="checkbox"> 保留当前机位</label>'+
   '<div>'+option(['origin','起点 X',-20,20,.01,' m'])+'</div><div>'+option(['depth','起点 Y',-8,8,.01,' m'])+'</div>'+
   '<div>'+option(['lateral','侧移',-1.2,1.2,.05,'×'])+'</div><div>'+option(['angle','方向',-180,180,1,' °'])+'</div></div></details>'+
   '<p class="note" id="q4_note">应用后替换双方表演、片长和机位，可撤销。</p>'+
   '<div class="panelFoot"><button data-close>取消</button><button id="q4_save">保存编排参数</button><button id="q4_play" class="primary">应用到两人</button></div>');
  const txt=$('q4_text'),go=$('q4_play'),save=$('q4_save'),notes=$('q4_note'),box=$('q4_beats'),roll=$('q4_length'),auto=$('q4_auto');
  let who=0,queue=null,reset=false,working=S.clean(initial),lastBrief=null;
  txt.value=S.describe(initial);
  const autoStart=S.clean({...initial,origin:null,depth:null});
  auto.checked=!last||Math.abs(autoStart.origin-initial.origin)+Math.abs(autoStart.depth-initial.depth)<.0001;
  function render(){
   queue=null;
   const keep=$('q4_keep').checked;
   $('q4_origin').disabled=$('q4_depth').disabled=auto.checked;
   try{
    const data={text:txt.value};
    for(const key of ['tempo','stride','gap','lateral','angle','origin','depth']){
     if(auto.checked&&(key==='origin'||key==='depth'))continue;
     data[key]=$('q4_'+key).valueAsNumber
    }
    const words=Arrange4.read(data.text);
    let beats;
    if(words){
     const q=S.clean(words);brief=words;beats=q.beats;
     if(lastBrief!==data.text){
      auto.checked=true;
      $('q4_style').value=words.style;$('q4_lead').value=words.lead?'乙':'甲';
      $('q4_seconds').value=words.seconds;$('q4_seed').value=words.seed;
      delete data.origin;delete data.depth;
      $('q4_origin').disabled=$('q4_depth').disabled=true;
      for(const key of ['tempo','stride','gap','lateral']){
       data[key]=q[key];$('q4_'+key).value=q[key]
      }
     }
    }else beats=S.parse(data.text);
    lastBrief=words?data.text:null;
    if(!words&&!reset&&last){
     // A round trip through the editor preserves precise travel overrides
     // from JSON as long as those beats have not been replaced.
     beats.forEach((b,i)=>{
      const v=working.beats[i];
      if(v&&v.action===b.action&&v.actor===b.actor&&v.travel!=null)b.travel=v.travel
     });
     if(last.finish!=null&&S.describe({beats})===S.describe(last))data.finish=last.finish
    }
    delete data.text;
    const score=S.plan({...data,beats});
    if(auto.checked){
     $('q4_origin').value=score.origin.toFixed(3);$('q4_depth').value=score.depth.toFixed(3)
    }
    roll.textContent=score.seq.length+' 段  ·  '+(score.frames/30).toFixed(2)+' s';
    box.innerHTML=add(score.seq.map(m=>'<div class="who'+m.who+'" title="从第 '+(m.start+1)+' 帧开始"><strong>'+(m.who?'乙':'甲')+'</strong> '+S.table[m.kind].title+
     '<span>'+(m.n/30).toFixed(2)+'s</span></div>'));
    notes.textContent='应用后替换双方表演和片长，'+(keep?'保留原机位':'镜头跟随两人移动')+'。可撤销。';
    queue=S.clean(score)
   }catch(e){
    notes.textContent=e.message;box.replaceChildren();roll.textContent='等待编排'
   }
   notes.classList.toggle('q4_error',!queue);
   go.disabled=save.disabled=!queue;
  }
  let brief=doc.direction??{style:'步法',lead:0,seconds:8,seed:1};
  $('q4_style').value=brief.style;$('q4_lead').value=brief.lead?'乙':'甲';
  $('q4_seconds').value=brief.seconds;$('q4_seed').value=brief.seed;
  function generate(next){
   const info=$('q4_hint');info.classList.remove('q4_error');
   try{
    const req=Arrange4.normalize({style:$('q4_style').value,lead:$('q4_lead').value,
     seconds:$('q4_seconds').valueAsNumber,seed:$('q4_seed').valueAsNumber+(next?1:0)});
    const v=S.clean(req);
    reset=true;auto.checked=true;working=v;brief=req;
    txt.value=S.describe(v);
    $('q4_seed').value=req.seed;$('q4_tempo').value=1;$('q4_stride').value=v.stride;
    $('q4_gap').value=v.gap;$('q4_lateral').value=1;
    render();
    info.textContent='已生成 '+v.beats.length+' 段。可继续编辑，或点下方「应用到两人」。'
   }catch(e){info.textContent=e.message;info.classList.add('q4_error')}
  }
  $('q4_generate').onclick=()=>generate(false);
  $('q4_next').onclick=()=>generate(true);
  const keys=$('picker').querySelectorAll('[data-who4]');
  for(const b of keys)b.onclick=()=>{
   who=+b.dataset.who4;for(const el of keys)el.setAttribute('aria-pressed',String(el===b))
  };
  for(const el of $('picker').querySelectorAll('[data-word4]'))el.onclick=()=>{
   txt.value=txt.value.trim().replace(/[，,、。\s]+$/,'')+(txt.value.trim()?'，':'')+(who?'乙':'甲')+S.table[el.dataset.word4].title;
   render();txt.scrollTop=txt.scrollHeight;box.scrollLeft=box.scrollWidth
  };
  for(const el of $('picker').querySelectorAll('[data-script4]'))el.onclick=()=>{
   const index=+el.dataset.script4;
   txt.value=presets[index][1];reset=true;auto.checked=index!==0;
   const d=S.clean({text:txt.value,origin:index===0?-1.42:undefined,tempo:index===2?.95:1,stride:index===2?.85:1});
   for(const k of ['tempo','stride','gap','origin','depth','angle','lateral'])$('q4_'+k).value=d[k];
   render()
  };
  $('q4_flip').onclick=()=>{
   if(!queue)return txt.focus();
   const mirror=queue.beats.map(v=>({...v,actor:1-v.actor}));txt.value=S.describe({beats:mirror});
   working={beats:mirror};auto.checked=true;render()
  };
  $('q4_back').onclick=()=>{txt.value=txt.value.trim().split(/[\s，,。、「」/；;→>+]+/).filter(Boolean).slice(0,-1).join('，');render()};
  $('q4_clear').onclick=()=>{txt.value='';reset=true;render();txt.focus()};
  for(const el of $('picker').querySelectorAll('input,textarea'))el.oninput=render;
  txt.onkeydown=e=>{if(e.key==='Enter'&&(e.ctrlKey||e.metaKey)&&!e.isComposing){e.preventDefault();go.click()}};
  save.onclick=()=>{
   if(!queue)return;
   const file=JSON.stringify(queue,null,2);
   c.download(new Blob([file],{type:'application/json'}),c.safeName(doc.name)+' · 编排.json')
  };
  go.onclick=async()=>{
   if(!queue)return;
   const target=S.apply(structuredClone(doc),queue,{camera:!$('q4_keep').checked,frame:0});
   if(JSON.stringify(S.clean(brief).beats)===JSON.stringify(queue.beats)&&queue.tempo===1)target.direction=brief;
   $('picker').close();
   await edit(()=>{Object.assign(doc,target);c.resizeDoc(target.frames)},'build',{frame:0,label:'编排双人过招'})
  };
  render()
 }
 return {pair,open,panel,launch,lane}
})(Score4);

