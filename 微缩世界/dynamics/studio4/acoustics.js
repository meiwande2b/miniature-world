'use strict';
// Short dry mechanical transients. Decay modes are excited with filtered
// noise, with a separate, softer excitation at the return of the spring.
// Output uses the same stereo panning, occlusion and delay as all other props.
const Foley4=(()=>{
 const F=48000,rate=2*Math.PI/F;
 function resonator(seconds,modes,seed,noiseFreq,decay,grit){
  let state=seed;
  function noise(){state=Math.imul(state,1664525)+1013904223>>>0;return state/2147483648-1}
  const b=new Float32Array(Math.ceil(seconds*F));
  const low=1-Math.exp(-rate*noiseFreq);
  let band=0,dc=0,peak=.001;
  const filter=modes.map(([hz,life,amount])=>{
   const r=Math.exp(-1/(life*F));
   return {a:2*r*Math.cos(rate*hz),b:-r*r,amp:amount*Math.sin(rate*hz),y1:0,y2:0}
  });
  for(let i=0;i<b.length;i++){
   let t=i/F,src=noise();
   band+=low*(src-band);dc+=.014*(band-dc);
   let s=grit*(band-dc)*Math.exp(-t/decay);
   const force=(band-dc)*Math.exp(-t/.00103)+(i===5?.94:0);
   for(let f of filter){
    const z=force+f.y1*f.a+f.y2*f.b;
    s+=z*f.amp;f.y2=f.y1;f.y1=z
   }
   b[i]=s*Math.min(1,(b.length-i)/350,i/12);
   peak=Math.max(peak,Math.abs(b[i]))
  }
  for(let i=0;i<b.length;i++)b[i]=Math.tanh(b[i]*1.52/peak)*.967;
  return b
 }
 // Filtered turbulence. The spectral peak moves with the gesture.
 function pass(seed,span,center,brightness){
  const buffer=new Float32Array(Math.round(span*F));
  let a=0,b=0,c=0,e=0,r=seed;
  for(let i=0;i<buffer.length;i++){
   r=Math.imul(r,1664525)+1013904223>>>0;
   const x=i/buffer.length,noise=r/2147483648-1;
   const swell=Math.exp(-(((x-center)/(x<center?.173:.219))**2))*Math.min(1,x*13,(1-x)*12);
   const freq=(434+1777*swell)*brightness;
   a+=(noise-a)*(1-Math.exp(-freq*rate));
   b+=(a-b)*(1-Math.exp(-freq*.57*rate));
   c+=(b-c)*(1-Math.exp(-freq*.147*rate));
   e+=(c-e)*.009;
   buffer[i]=swell*(1.07*(b-c)+1.25*(c-e)+.048*(noise-a))
  }
  return buffer
 }
 function room(L,R,amount){
  let r=517293,low=0,high=0,hiss=0,aux=0,wind=0;
  for(let i=0;i<L.length;i++){
   const t=i/F,noise=()=>{r=Math.imul(r,1664525)+1013904223>>>0;return r/2147483648-1};
   const n=noise();
   low+=.021*(n-low);high+=.0033*(low-high);hiss+=.13*(noise()-hiss);aux+=.037*(noise()-aux);
   wind+=.0009*(high-wind);
   const x=.33*Math.sin(t*1.93)+.25*Math.sin(.81*t);
   const sound=(.71+.14*Math.sin(2.14*t))*(.093*(low-high)+.177*(high-wind))+.004*Math.sin(2*Math.PI*99.76*t+x)+.00335*Math.sin(2*Math.PI*51*t-.7*x);
   L[i]+=amount*(sound+.007*hiss-.012*aux);R[i]+=amount*(sound+.004*hiss+.015*aux)
  }
 }
 const bank={
  key4_down:resonator(.129,[[284,.018,.17],[687,.013,.239],[1836,.011,.13],[3406,.006,.095]],427,7730,.0044,1.16),
  key4_up:resonator(.073,[[603,.009,.116],[1358,.012,.155],[2868,.008,.061],[5164,.004,.087]],661,6200,.009,1.51),
  palm4:resonator(.182,[[183,.021,.28],[361,.015,.179],[774,.012,.207],[2262,.009,.081]],2221,8530,.0135,3.52),
  palmBed4:resonator(.217,[[95,.034,.251],[141,.018,.146],[311,.01,.19]],891,862,.023,.637),
  latch4:resonator(.26,[[303,.038,.15],[801,.034,.12],[1837,.029,.07],[3340,.017,.07]],174,9130,.0112,1.08),
  debris4:resonator(.154,[[1395,.017,.074],[2890,.032,.083],[5981,.011,.041]],897,7240,.011,.42),
  drop4:resonator(.349,[[62,.058,.33],[127,.033,.156],[285,.018,.228]],2024,1093,.037,.863)
 };
 for(let j=0;j<4;j++)bank['pass4_'+j]=pass(713+367*j,.259+j*.017,.454+.015*j,.887+.077*j);
 const known=new Set(['sleeve','switch','keyup','highfive','glide','jointBreak','landing','contact4','legPass4']);
 const cast=new Set(['sleeve','highfive','glide','landing','contact4','legPass4']);
 function plan(event,sample){
  const k=event.type;
  if(k==='contact4'&&event.grounded4){
   // A glancing check is mostly cloth and a dry palm. Save the long
   // resonance and low transient for the one decisive change of support.
   const type=event.gesture4,power=Math.min(1.2,event.strength||.6);
   if(type==='drive'){
    sample('stage4_drive',.665,.831);sample('drop4',.431,.84,.004);
    sample('stage4_snap',.266,.857,.002);sample('fold_',.173,.866,-.05)
   }else{
    const hook=type==='arc',short=type==='jab',light=power<.76;
    sample('stage4_snap',short?.242:hook?.18:.196,short?1.208:hook?.934:1.06);
    sample('stage4_chest',(light?.13:hook?.29:.197)*power,hook?.891:short?1.14:.983,.003);
    if(hook&&!light)sample('drop4',.091,1.17,.008);
    if(!short)sample('stage4_turn',.075,hook?.993:1.286,hook?-.093:-.064);
    sample('fold_',.086,light?1.175:.977,-.065)
   }
  }else if(k==='legPass4'&&event.grounded4){
   const turn=event.gesture4==='wheel',heavy=event.gesture4==='drive';
   sample('stage4_turn',turn?.419:.327,turn?.69:heavy?.593:.818,turn?-.089:-.07);
   sample('stage4_air',heavy?.235:.201,turn?.811:.906,-.028);
   sample('pass4_',turn?.223:.131,heavy?.786:1.08,turn?-.147:-.106);sample('fold_',.135,.975,-.127)
  }else if(k==='contact4'){
   const hard=event.gesture4==='drive',arc=event.gesture4==='arc';
   const force=Math.min(1,(event.strength||.6)*.855);
   sample(hard?'stage4_drive':'stage4_chest',hard?.683:.329+force*.115,hard?.826:arc?.914:1.014);
   sample('stage4_snap',hard?.347:arc?.34:.273,hard?.813:arc?.938:1.12,.0018);
   sample('fold_',.138,1.14,-.08);
   if(hard||arc)sample('drop4',hard?.525:.193,hard?.867:1.17,.003);
   sample('stage4_turn',hard?.124:.126,hard?.63:1.222,hard?-.114:-.072)
  }else if(k==='legPass4'){
   sample('stage4_turn',.529,.636,-.071);sample('stage4_air',.268,.728,-.031);
   sample('pass4_',.213,.811,-.158);sample('fold_',.192,.94,-.129)
  }else if(k==='footstep'&&event.phrase4){
   const rate=Math.min(1.,event.speed*.42);
   sample('footstep_wood_',.143+rate*.105,.895+rate*.165);
   sample('boot_',.089+.096*rate,.895);
   if(rate>.54)sample('sole0',.068,.86,-.056);
   if(event.strength>.485)sample('palmBed4',.102*rate,.82,.004)
  }else if(k==='sleeve'&&event.phrase4){
   sample('fold_',.067,1.106,-.082);
   if(event.velocity4>3.57)sample('stage4_air',.107,1.1,-.049)
  }else if(k==='footstep'&&event.stance4){
   const run=Math.min(1,(event.speed||0)*.645);
   sample('boot_',event.boot?.203:.102,event.boot?.866:1.19);
   sample('footstep_concrete_',event.boot?.112:.183,event.boot?.786:.98,.012);
   if(run>.36)sample('sole0',.067*run,.862+run*.213,-.052)
  }else if(k==='sleeve'){
   const v=event.velocity4;
   sample('fold_',v?Math.min(.173,.046+.021*v):.132,v?1.17:1.035,v?-.092:-.046);
   if(v>3.35){
    const speed=Math.min(1,v/5.7),rate=.94+.44*speed;
    sample('pass4_',.036+.185*speed*speed,rate,-.129/rate)
   }
  }else if(k==='switch'){
   sample('key4_down',.524,1.03);sample('impactWood_light',.098,1.114,.003);sample('key4_up',.078,1.37,.011)
  }else if(k==='keyup'){
   sample('key4_up',.366,1.016);sample('key4_down',.157,1.35,.006)
  }else if(k==='highfive'){
   sample('clap4_',.658,.869);sample('palmBed4',.162,1.23,.0014);sample('fold_',.131,1.46,-.093);
   sample('palm4',.074,1.32,.0047)
  }else if(k==='glide'){
   sample('stone_slide_a',.231,.934);sample('sole',.107,.88,.193)
  }else if(k==='jointBreak'){
   sample('latch4',.461,.84);sample('impactMetal_medium_',.247,.667,.012);sample('debris4',.24,.92,.044)
  }else if(k==='landing'){
   sample('drop4',.373,1);sample('boot_',.416,.783);sample('boot_',.243,.923,.037);
   sample('fold_',.245,.743,.029)
  }else if(k==='impact'&&String(event.id).startsWith('rail4.')){
   if(event.id.includes('.tab'))sample('debris4',.112,1.32);
   else{sample('impactMetal_medium_',.32,.721);sample('drop4',.364,.766,.004)}
  }else return false;
  return true
 }
 return {known,cast,bank,plan,room}
})();

