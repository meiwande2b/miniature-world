'use strict';
// A high-level vocabulary for staging a *performance*. A brief expands to a
// normal editable score. It is never regenerated on load or while playing.
const Arrange4=(()=>{
 const profiles={
  '步法':{key:'footwork',stride:1.02,weights:{rush:6,weave:6,back:4,flurry:1,check:3,high:3,wheel:3}},
  '短打':{key:'inside',stride:.81,weights:{rush:4,weave:3,back:1,flurry:7,check:7,high:.5,wheel:.3}},
  '交锋':{key:'exchange',stride:.968,weights:{rush:5,weave:3,back:2,flurry:5,check:4,high:4,wheel:4}}
 };
 const filmKeys=Object.keys(profiles);
 const roles={'甲':0,'乙':1,'A':0,'B':1,0:0,1:1};
 const kick=k=>k==='wheel'||k==='drive'||k==='high';
 const high=k=>k==='wheel'||k==='high';
 const hand=k=>k==='rush'||k==='flurry'||k==='check';
 const dance=k=>k==='weave'||k==='rush'||k==='back';
 function rng(seed){
  let q=(seed^0x7c41a3d5)>>>0;
  return ()=>{q=Math.imul(q,1664525)+1013904223>>>0;return q/4294967296}
 }
 function normalize(brief={}){
  const style=brief.style??'交锋';
  const name=filmKeys.find(k=>k===style||profiles[k].key===style);
  if(!name)throw Error('编排风格可选步法、短打、交锋');
  const seconds=brief.seconds??8,lead=brief.lead??0,seed=brief.seed??1;
  if(!Number.isFinite(seconds)||seconds<3||seconds>18)throw Error('自动编排时长为 3 至 18 秒');
  if(!Object.hasOwn(roles,lead))throw Error('先手请选择甲或乙');
  if(!Number.isInteger(seed)||seed<0||seed>2147483647)throw Error('编排编号请使用 0 到 2147483647 的整数');
  return {style:name,lead:roles[lead],seconds,seed}
 }
 // A small explicit grammar, shared by the editor and the command-line
 // adapter. Do not silently discard an unsupported performance instruction.
 function read(text){
  if(typeof text!=='string'||!/\d(?:秒|s\b)/i.test(text.replace(/\s+/g,'')))return null;
  const parts=text.trim().replace(/(\d)\s+(秒|s\b)/gi,'$1$2').split(/[\s，,。、；;→]+/).filter(Boolean);
  const fields={};
  function set(key,value){
   if(Object.hasOwn(fields,key))throw Error('编排条件重复，请保留一个时长、先手、风格和编号');
   fields[key]=value
  }
  for(const v of parts){
   let m;
   if((m=v.match(/^(?:时长|持续)?(\d+\.?\d*)(?:秒|s)$/i)))set('seconds',Number(m[1]));
   else if((m=v.match(/^([甲乙AB])(?:方)?(?:先手|先动|先上|开场)$/)))set('lead',m[1]);
   else if((m=v.match(/^(?:偏重|偏|重|以)?(步法|短打|交锋)(?:为主|多些|多一点)?$/)))set('style',m[1]);
   else if((m=v.match(/^(?:编号|种子|#)(\d+)$/)))set('seed',Number(m[1]));
   else throw Error('自动编排不识别「'+v+'」。例如 8秒，乙先手，步法为主，编号12')
  }
  return normalize(fields)
 }
 function generate(input,table){
  const {style,seconds,lead,seed}=normalize(input);
  const w=profiles[style],rnd=rng(seed),inside=style==='短打',moving=style==='步法';
  const total=Math.round(seconds*30)-1;
  const chance=x=>rnd()<x;
  const draw=choices=>{
   const keys=Object.keys(choices);
   let p=rnd()*Object.values(choices).reduce((a,b)=>a+b,0);
   for(let k of keys)if((p-=choices[k])<0)return k;
   return keys.at(-1)
  };
  let best=Infinity,winner;
  function consider(list){
   const seq=list.map(b=>b.action);
   const time=seq.reduce((n,k)=>n+table[k].frames,0);
   if(time<total*.794||time>total*1.166)return;
   // Long locked-off repeats are tiring to watch. Reward a shared change of
   // initiative, readable transitions and enough space to regain footing.
   if(!seq.some(hand)||!list.some(b=>b.actor!==lead&&b.action!=='reset'))return;
   let cost=21*Math.abs(time/total-1),lo=0,hi=0,x=0;
   const counts={},byActor=[0,0],steps=seq.filter(dance).length,legs=seq.filter(kick).length;
   for(let j=0;j<list.length;j++){
    const {action:k,actor:i}=list[j],last=list[j-1];
    const c=counts[k]=(counts[k]||0)+1;
    if(c>1)cost+=.14*(c-1);
    if(last){
     if(last.action===k)return;
     if(kick(k)&&kick(last.action)){
      if(last.actor===i||k==='drive')return;
      cost+=.6
     }
     if((k==='back'&&last.action==='weave')||(last.action==='back'&&k==='weave'))cost+=.9;
     if(list[j-2]?.action===k&&list[j-2].actor===i)cost+=1.7;
     if(i===last.actor&&i===list[j-2]?.actor)cost+=1.5
    }
    if(hand(k)||kick(k))byActor[i]++;
    x+=(i?-1:1)*table[k].travel*w.stride;
    lo=Math.min(lo,x);hi=Math.max(hi,x)
   }
   if(hi-lo>5.2)return;
   if(seconds>=5.5&&!Math.min(...byActor))cost+=2.7;
   if(seconds>=4.45&&!steps)cost+=4;
   if(seconds>=4.85&&!inside&&!legs)cost+=4.7;
   if(moving){
    cost+=1.1*Math.max(0,Math.round(seconds/2.8)-steps);
    if(!seq.includes('weave')&&seconds>=5.2)cost+=1.42;
    if(!seq.includes('rush')&&seconds>=4.4)cost+=2.18;
    if(hi-lo<1.1)cost+=.91
   }
   if(inside)cost+=Math.max(0,seq.length*.55-seq.filter(hand).length)*1.2+legs*1.1;
   if(!inside&&!moving&&seconds>=7&&!seq.some(high))cost+=2.6;
   cost+=Math.abs(byActor[0]-byActor[1])*.19;
   cost+=rnd()*1.372;
   // Bounded time allocation. Do not squeeze a leg extension into the
   // leftover frames at the end of a shot, or stretch the last frame.
   if(cost>=best)return;
   const lens=seq.map(k=>table[k].frames);
   const minimum=lens.map((n,i)=>Math.max(14,Math.ceil(n/(kick(seq[i])?1.122:1.226))));
   const maximum=lens.map((n,i)=>Math.floor(n/(kick(seq[i])?.832:.733)));
   const raw=lens.map((n,i)=>n*(.941+.126*rnd())*(seq[i]==='check'?.94:seq[i]==='flurry'?.955:seq[i]==='reset'?1.07:1));
   const scale=total/raw.reduce((a,b)=>a+b,0);
   const sizes=raw.map((x,i)=>Math.min(maximum[i],Math.max(minimum[i],Math.round(x*scale))));
   let delta=total-sizes.reduce((a,b)=>a+b,0);
   while(delta){
    const dir=Math.sign(delta);
    let which=-1,value=Infinity;
    for(let i=0;i<sizes.length;i++){
     if(dir>0?sizes[i]>=maximum[i]:sizes[i]<=minimum[i])continue;
     const penalty=dir*(sizes[i]-scale*raw[i])/raw[i];
     if(penalty<value){which=i;value=penalty}
    }
    if(which<0)return;
    sizes[which]+=dir;delta-=dir
   }
   best=cost;
   winner=list.map((b,i)=>({...b,rate:+(lens[i]/sizes[i]).toFixed(4)}))
  }
  for(let trial=0;trial<288;trial++){
   const moves=[];
   let active=lead,frames=0;
   if(total>=179&&chance(.237)){moves.push({action:'watch',actor:lead});frames+=table.watch.frames}
   for(let i=0;i<19&&frames<total*1.1;i++){
    const last=moves.at(-1);
    const choices={...w.weights};
    if(i===0){
     delete choices.back;delete choices.wheel;delete choices.check;
     if(!inside)choices.rush*=2.36;
     if(inside)choices.flurry*=1.57
    }else{
     active=last.actor^(chance(.667)?1:0);
     delete choices[last.action];
     if(kick(last.action)){delete choices.high;delete choices.wheel}
     if(last.action==='back')choices.rush*=2.74;
     if(last.action==='rush')choices.check*=1.46
    }
    const key=draw(choices);
    moves.push({actor:active,action:key});frames+=table[key].frames;
    const next=1-active;
    consider([...moves,{actor:next,action:'reset'}]);
    if(!inside)consider([...moves,{actor:next,action:'drive'},{actor:active,action:'settle'}]);
    if(hand(key))consider([...moves,{actor:next,action:'back'},{actor:active,action:'reset'}])
   }
  }
  // At the very shortest lengths, both performers must still get time to act.
  if(!winner)throw Error('这组时长和节奏没有可排的组合，请换一个编排编号或时长');
  return {beats:winner,stride:w.stride}
 }
 return {normalize,generate,filmKeys,read}
})();
if(typeof module!=='undefined'&&module.exports)module.exports=Arrange4;

