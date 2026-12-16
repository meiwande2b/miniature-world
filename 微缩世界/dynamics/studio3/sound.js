'use strict';
// Deterministic stereo foley. Same 48 kHz PCM drives timeline, playback and export.
class Sound3{
 static rate=48000;
 static bank;
 constructor(){this.buffers=null;this.token=0;this.cues=[];this.context=null}
 // Direct sound remains on the contact frame. The camera projects the event
 // into the stereo field, with mild far-ear delay and high-frequency loss.
 static path(stage,e,camera,pos,axis,front,pan,strength,obstacles){
  if(!strength)return {pan,trim:1,hf:1,lag:0,obstructed:false};
  const {clamp,sub,length,turn,yaw}=Studio3;
  const delta=sub(pos,camera.eye),dist=length(delta);
  const depth=Math.max(.45,ArmLayer.dot(delta,front));
  const lateral=ArmLayer.dot(delta,axis);
  let target=clamp(lateral*camera.mm/(18*depth),-.93,.93);
  pan+=(target-pan)*strength;
  let blocked=false;
  // The moving source may touch a blocker. Exclude the two endpoints so
  // operating a crate or standing on a platform cannot muffle its own cue.
  for(const o of obstacles){
   if(e.id===o.id||e.actor===o.id||e.source===o.id)continue;
   const pose=Props3.pose(o,Math.max(0,e.second*30)),rot=yaw(-pose.yaw);
   const eye=turn(rot,sub(camera.eye,pose.position)),d=turn(rot,delta);
   let lo=.01,hi=1.-Math.min(.28,.074/Math.max(.001,dist));
   for(let k=0;k<3&&lo<=hi;k++){
    const r=.5*o.size[k];
    if(Math.abs(d[k])<1e-7){if(Math.abs(eye[k])>r)hi=-1;continue}
    const a=(-r-eye[k])/d[k],b=(r-eye[k])/d[k];
    lo=Math.max(lo,Math.min(a,b));hi=Math.min(hi,Math.max(a,b))
   }
   if(lo<hi){blocked=true;break}
  }
  const distanceGain=clamp(7.57/(1.83+dist),.226,1.19);
  const trim=1.+strength*((blocked?.665:1.)*distanceGain-1.);
  const hf=1.-strength*(1.-(blocked?.194:.916)*Math.exp(-.056*Math.max(0,dist-3.1)));
  const lag=strength*Math.min(26,Math.abs(lateral)/Math.max(.25,dist)*27.);
  return {pan,trim,hf,lag,obstructed:blocked}
 }
 static async load(){
  if(!this.bank)this.bank=Promise.all(Object.entries(FOLEY).map(async([k,s])=>{
   const buffer=await Dynamics.decode(s),bytes=new DataView(buffer);
   let i=12,raw=null;
   while(i<buffer.byteLength-8){
    const size=bytes.getUint32(i+4,true);
    if(bytes.getUint32(i)===0x64617461){raw=new Int16Array(buffer,i+8,Math.floor(size/2));break}
    i+=8+size+(size&1)
   }
   if(!raw)throw Error('无法解出本地音效 '+k);
   let peak=1,avg=0,energy=0;
   const channel=Float32Array.from(raw);
   let last=0;
   for(let i=0;i<channel.length;i++){
    const v=channel[i];avg=.992*avg+v-last;last=v;channel[i]=avg;peak=Math.max(peak,Math.abs(avg));energy+=avg*avg
   }
   let g=Math.min(.94/peak,.172/Math.max(.01,Math.sqrt(energy/channel.length)));
   if(k.startsWith('fold_')||k.startsWith('loop_')){
    let lo=0,mid=0;const cloth=k.startsWith('fold_'),blend=cloth?.457:.23;
    for(let i=0;i<channel.length;i++){
     lo+=blend*(channel[i]-lo);mid+=blend*(lo-mid);channel[i]=mid
    }
    if(cloth)g*=.613
   }
   let head=0;
   if(!k.startsWith('fold'))while(head<channel.length*.28&&Math.abs(channel[head])<peak*.024)head++;
   const trim=Math.max(0,head-93),fade=k.startsWith('fold')?1480:48;
   for(let i=trim;i<channel.length;i++)channel[i]*=g*Math.min(1,(i-trim)/fade,(channel.length-i)/1080);
   return [k,channel.subarray(trim)]
  })).then(rows=>Object.assign(Object.fromEntries(rows),typeof Foley4!=='undefined'?Foley4.bank:{}));
  return this.bank
 }
 set(stage){
  this.stop();this.stage=stage;this.cues=[];this.buffers=null;this.build=null;this.version=(this.version||0)+1;
  let state=18213;
  const rng=()=>((state=(Math.imul(state,1664525)+1013904223)>>>0)/4294967296);
  const controls=stage.doc.sound,all=Object.keys(FOLEY).sort();
  if(typeof Foley4!=='undefined')all.push(...Object.keys(Foley4.bank));
  const history={},space=controls.space??0,water=[];
  const obstacles=space>0?stage.doc.units.filter(o=>o.visible&&o.mode!=='dynamic'&&['box','crate','platform'].includes(o.kind)&&o.size):[];
  for(let e of stage.events){
   let kind=e.type,t=stage.clock.display(e.second);
   if(!Number.isFinite(t)||t<0||t>=stage.clock.frames/30)continue;
   let tag=kind+(e.velocity4>3.35?'fast':sided(kind)?(e.actor||'')+(e.side||''):'');
   function sided(k){return k==='footstep'||k==='brace'}
   let paired=false;
   if(space&&kind==='splash'&&e.position){
    while(water.length&&water[0].time<t-.079)water.shift();
    // Spatially separate splashes can be simultaneous. Merge overlapping
    // sources and cap close clusters to prevent loud clouds of identical hits.
    if(water.length>=3||water.some(x=>Studio3.length(Studio3.sub(x.pos,e.position))<.34))continue;
    paired=water.length>0;water.push({time:t,pos:e.position})
   }else if(t-(history[tag]??-3)<(kind==='impact'?.056:.078))continue;
   history[tag]=t;
   const camera=stage.camera(Math.min(stage.doc.frames-1,e.second*30)),dir=ArmLayer.unit(ArmLayer.sub(camera.aim,camera.eye));
   let pos=e.position||camera.aim;
   const side=ArmLayer.unit(ArmLayer.cross(dir,[0,0,1]));
   let pan=Studio3.clamp(ArmLayer.dot(ArmLayer.sub(pos,camera.aim),side)/(camera.mm<54?3.4:2.2),-.82,.82);
   const way=Sound3.path(stage,e,camera,pos,side,dir,pan,space,obstacles);
   pan=way.pan;
   let weight=Studio3.clamp(Math.sqrt(e.strength??.86),.48,1.34)*way.trim*(paired?.592:1.);
   const suit=typeof Foley4!=='undefined'&&Foley4.cast.has(kind)||['footstep','knee','brace','grasp','regain','rise','release','slip','stumble','step','lift'].includes(kind);
   const level=suit?controls.foley:controls.fx;
   const tempo=Math.pow(Math.max(.25,stage.clock.speed(e.second)),.19);
   const sample=(prefix,volume,rate=1,delay=0,loc=pan)=>{
    let keys=all.filter(k=>k.startsWith(prefix));
    if(!keys.length||!level)return;
    const key=keys[Math.floor(rng()*keys.length)],at=Math.max(0,t+delay);
    this.cues.push({key,kind,at,start:Math.round(at*48000),gain:level*volume*weight,pan:loc,rate:rate*(.934+.13*rng())*tempo,suit,
        ...(space?{hf:way.hf,lag:way.lag,obstructed:way.obstructed,actor:e.actor??e.id??null}:null)})
   };
   if(typeof Foley4!=='undefined'&&Foley4.plan(e,sample))continue;
   const wood=e.material==='timber'||e.source==='timber'||e.id==='deck';
   const glass=e.material==='glass'||e.source==='glass';
   if(kind==='footstep'){
    sample('boot_',.407,.957);sample('sole',.155,.94,.024);sample('fold_',.085,1.16,-.098);
    if(stage.doc.preset==='pier'){
     const deck=stage.doc.stage;
     if(Math.abs(pos[0]-deck.x)<=deck.length/2&&Math.abs(pos[1])<.94){
      sample('footstep_wood_',.205,.836);sample('bfh1_wood_hit',.147,1.043,.012)
     }else sample('impactMetal_medium_',.055,.792,.009)
    }
   }else if(kind==='grasp'||kind==='release')sample('impactWood_light',.18,.92);
   else if(kind==='rise'||kind==='lift'||kind==='regain'||kind==='stumble'||kind==='slip'){
    sample('fold_',.182,.81);sample('sole',kind==='regain'?.055:.114,.73,.031);
    if(kind==='rise'&&stage.doc.preset==='pier')sample('impactPlank_medium_',.094,.631,.066)
   }else if(kind==='knee'||kind==='brace'){
    sample('impactSoft_heavy',kind==='knee'?.54:.30,kind==='knee'?.73:1.09);sample('fold_',.13,1.,-.06)
   }else if(kind==='impact'||kind==='settle'||kind==='dent'||kind==='impulse'){
    const size=Studio3.clamp(Math.log2(1+(e.impulse??16))*.144,.19,1);
    if(wood)sample('bfh1_wood_hit',.22+size*.185,.82);
    else if(glass)sample('bfh1_glass_hit',.27,.874);
    else if(e.material==='rubber'||e.source==='rubber'||kind==='settle')sample('impactSoft_heavy',.24+.32*size,.91);
    else sample(size>.72?'stone_heavy':'stone_bit',.14+.25*size,1.11-.22*size);
    if(size>.6)sample('impactSoft_heavy',.185+size*.185,.67,.009)
   }else if(kind==='detach'||kind==='crack'||kind==='supportLost'){
    if(kind==='supportLost')sample('impactWood_light',.234,.82);
    else if(wood)sample(kind==='crack'?'bfh1_wood_breaking':'bfh1_wood_falling',.391,.743);
    else sample(glass?'shards':kind==='detach'?'bfh1_rock_falling':'bfh1_rock_breaking',.29,.94)
   }else if(kind==='splash'||kind==='spray'){
    sample(paired?'splash_':'splash',.514,paired?1.26:.93);
    if(!paired&&(e.strength||0)>.27)sample('loop_water_03',.102,.89,.157,-pan*.57)
   }
   else if(kind==='fabric'){sample('fold_',.34,.89);sample('impactSoft_heavy',.25,1.33)}
   else if(kind==='spark')sample('shards',.121,1.65)
  }
  this.cues.sort((a,b)=>a.start-b.start);
  this.duration=stage.clock.frames/30;
  this.controls=copySound(controls);
  if(typeof Foley4!=='undefined'&&stage.doc.environment&&stage.doc.studioSet==='workshop')this.controls.workshop=true;
  this.wet=stage.data.fields.length>0;
  this.outdoor=stage.doc.scenery!=='studio'&&stage.doc.environment;
  function copySound(o){return {...o}}
 }
 async mix(){
  if(this.buffers)return this.buffers;
  if(this.build)return this.build;
  const seq=this.version;
  this.build=this.compose(this.cues,this.duration,this.controls,this.outdoor,this.wet).then(q=>{if(seq===this.version)this.buffers=q;return q});
  return this.build
 }
 async compose(cues,duration,controls,outdoor,wet){
  const bank=await Sound3.load();
  const n=Math.round(duration*48000),L=new Float32Array(n),R=new Float32Array(n);
  let random=18117,lp=0,low=0,breeze=0,wash=0;
  const noise=()=>((random=Math.imul(random,1103515245)+12345>>>0)/2147483648-1.);
  if(controls.ambience){
   const base=controls.ambience*(outdoor?1:.19),run=wet?bank.loop_water_03:null;
   for(let i=0;i<n;i++){
    const hi=noise();lp+=.071*(hi-lp);low+=.014*(lp-low);breeze+=.0012*(low-breeze);wash+=.051*(noise()-wash);
    let k=i/48000,g=.7+.215*Math.sin(k*1.71)+.135*Math.sin(k*3.22);
    let engine=.008*Math.sin(k*326+.32*Math.sin(k*4.12))+.003*Math.sin(k*972+.8*Math.cos(k*3.11));
    const mid=(low-breeze)*.378*g+breeze*.441+lp*.027+engine;
    L[i]=base*(mid+.031*wash);R[i]=base*(mid-.009*lp-.038*wash);
    if(run){L[i]+=base*.115*run[Math.floor(i*.861)%run.length];R[i]+=base*.105*run[Math.floor(i*.862+3614)%run.length]}
   }
  }
  if(controls.workshop&&controls.ambience)Foley4.room(L,R,controls.ambience);
  for(let e of cues){
   let s=bank[e.key],end=Math.min(n-e.start,Math.floor((s.length-2)/e.rate));
   let l=e.gain*Math.sqrt(.5-.46*e.pan),r=e.gain*Math.sqrt(.5+.46*e.pan);
   const lag=e.lag||0,delay=Math.floor(lag),fraction=lag-delay,alpha=e.hf??1;
   let low=0,far=0;
   for(let i=0;i<end;i++){
    let f=i*e.rate,j=Math.floor(f),q=s[j]+(s[j+1]-s[j])*(f-j);
    if(alpha===1&&!lag){L[e.start+i]+=l*q;R[e.start+i]+=r*q;continue}
    low+=alpha*(q-low);far+=.655*(low-far);
    const a=e.start+i,b=a+delay,z=.84*low+.16*far;
    const ear=e.pan>0?L:R,near=e.pan>0?R:L;
    const val=(e.pan>0?l:r)*z;
    near[a]+=(e.pan>0?r:l)*low;
    if(b<n)ear[b]+=val*(1.-fraction);
    if(b+1<n)ear[b+1]+=val*fraction
   }
  }
  // Feed-forward early reflections. Keep a dry ring shorter than 0.1 s so
  // the limiter and master gain never enter a recursive reverb feedback path.
  let a=0,b=0;
  const dryL=new Float32Array(8192),dryR=new Float32Array(8192);
  for(let i=0;i<n;i++){
   dryL[i&8191]=L[i];dryR[i&8191]=R[i];
   if(controls.reverb){
    let x=dryL[(i-1279)&8191]*.86+dryR[(i-2477)&8191]*.57+dryL[(i-4493)&8191]*.34;
    let y=dryR[(i-1583)&8191]*.82+dryL[(i-2633)&8191]*.61+dryR[(i-4211)&8191]*.31;
    a+=.185*(x-a);b+=.18*(y-b);
    L[i]+=a*controls.reverb;R[i]+=b*controls.reverb
   }
   const g=controls.level*2.032*Math.min(1.,i/192,(n-i)/2694);
   L[i]=.939*Math.tanh(g*L[i]);R[i]=.939*Math.tanh(g*R[i])
  }
  return {L,R}
 }
 envelope(width,duration){
  let level=new Float32Array(width);
  if(this.buffers){
   const s=this.buffers.L,k=width/s.length;
   for(let i=0;i<s.length;i+=9){let j=Math.floor(i*k);level[j]=Math.max(level[j],Math.abs(s[i]))}
   return level
  }
  for(let e of this.cues){
   const a=Math.floor(e.at/duration*width),f=duration/width;
   for(let j=a;j<Math.min(width,a+.36/f);j++)level[j]=Math.min(1,level[j]+e.gain*1.87*Math.exp(-(j-a)*f*14))
  }
  return level
 }
 async enable(){
  this.context??=new AudioContext({sampleRate:48000,latencyHint:'interactive'});
  await this.context.resume();await this.mix()
 }
 stop(){this.token++;if(this.playing){try{this.playing.stop()}catch{}this.playing.disconnect();this.playing=null}}
 async play(time=0,rate=1){
  this.stop();const id=this.token,at=performance.now();
  await this.enable();
  if(id!==this.token)return;
  const ctx=this.context,{L,R}=this.buffers;
  if(this.old!==L){
   const buffer=this.buffer=ctx.createBuffer(2,L.length,48000);
   buffer.copyToChannel(L,0);buffer.copyToChannel(R,1);this.old=L
  }
  const s=this.playing=ctx.createBufferSource();s.buffer=this.buffer;s.playbackRate.value=rate;
  s.connect(ctx.destination);
  const offset=time+(performance.now()-at)*rate*.001;
  if(offset<this.duration)s.start(ctx.currentTime,offset)
 }
 async fit(n=null){
  const raw=await this.mix();
  if(n==null||n===raw.L.length)return raw;
  if(!Number.isInteger(n)||n<1||Math.abs(raw.L.length-n)>2000)throw Error('音画时长相差超过一帧');
  // Quantise the end only. Do not stretch or resample contact transients.
  const tail=x=>{
   const out=new Float32Array(n);out.set(x.subarray(0,n));
   if(n<x.length)for(let i=1;i<=Math.min(512,n);i++)out[n-i]*=i/512;
   return out
  };
  return {L:tail(raw.L),R:tail(raw.R)}
 }
 async wav(samples=null){
  const {L,R}=await this.fit(samples);
  const out=new Uint8Array(44+L.length*4),v=new DataView(out.buffer);
  const word=(i,x)=>v.setUint32(i,x,true),short=(i,x)=>v.setInt16(i,x,true),text=(i,s)=>out.set(new TextEncoder().encode(s),i);
  text(0,'RIFF');word(4,out.length-8);text(8,'WAVEfmt ');word(16,16);short(20,1);short(22,2);word(24,48000);word(28,192000);short(32,4);short(34,16);text(36,'data');word(40,out.length-44);
  for(let i=0;i<L.length;i++){short(44+i*4,Math.round(L[i]*32767));short(46+i*4,Math.round(R[i]*32767))}
  return out
 }
}

