'use strict';
// Event-aligned local preview. Playback begins only after an explicit click.
// The full 48 kHz offline mixer has more layers, spatial reflections and material-specific cues.
class EventAudio{
 constructor(){
  this.context=null;this.buffers=null;this.active=false;this.voices=new Set();
  this.cursor=-1;this.log=[];this.cues=[]
 }
 async enable(samples){
  if(!this.context){
   const a=this.context=new AudioContext({latencyHint:'interactive'});
   const guard=a.createDynamicsCompressor();
   guard.threshold.value=-12;guard.knee.value=9;guard.ratio.value=5;
   guard.attack.value=.004;guard.release.value=.094;
   this.master=a.createGain();this.master.gain.value=.713;
   this.master.connect(guard);guard.connect(a.destination)
  }
  await this.context.resume();
  if(!this.buffers){
   const entries=await Promise.all(Object.entries(samples).map(async ([k,b])=>[k,await this.context.decodeAudioData(await Dynamics.decode(b))]));
   this.buffers=Object.fromEntries(entries)
  }
  this.active=true;this.cursor=-1
 }
 cancel(){
  for(let src of this.voices)try{src.stop()}catch{}
  this.voices.clear();this.cursor=-1
 }
 mute(){this.active=false;this.cancel()}
 set(events){
  this.cancel();this.cues=[];
  let last={};let seed=237;
  const random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
  const candidates=[...events].filter(e=>e.position&&['footstep','impact','crack','grasp','splash','dent','impulse'].includes(e.type));
  candidates.sort((a,b)=>a.second-b.second||b.strength-a.strength);
  for(let e of candidates){
   const t=e.second,kind=e.type;
   if(t-(last[kind]??-10)<(kind==='impact'?.048:.086))continue;
   last[kind]=t;
   const glass=e.material==='glass'||e.source==='glass';
   let group={footstep:'boot_',grasp:'impactWood_light',splash:'splash',dent:'impactSoft_heavy',impulse:'impactSoft_heavy',
     crack:glass?'shards':e.material==='timber'?'bfh1_wood_breaking':'bfh1_rock_breaking',
     impact:glass?'bfh1_glass_hit':e.impulse>28?'impactSoft_heavy':'bfh1_rock_falling'}[kind];
   const rock=['brick','plaster','tile','concrete'].some(k=>e.material===k||e.source===k);
   if(!glass&&rock&&kind==='crack')group='stone_bit';
   if(!glass&&rock&&kind==='impact')group=e.impulse>79?'stone_heavy':'stone_bit';
   const level={footstep:.433,grasp:.236,splash:.326,dent:.29,impulse:.37,impact:.263,crack:.365}[kind];
   this.cues.push({t,group,random:random(),gain:level*Math.min(1.59,Math.sqrt(e.strength??1.)),pos:e.position,rate:.853+random()*.246})
  }
 }
 update(t,rate,project){
  if(!this.active||!this.buffers)return;
  if(t<this.cursor-.18)this.cancel();
  let start=this.cursor<0?t-.026:this.cursor,stop=t+rate*.064;
  if(stop<start||start<t-.21)start=t-.015;
  for(let e of this.cues){
   if(e.t<start||e.t>=stop)continue;
   const keys=Object.keys(this.buffers).filter(n=>n.startsWith(e.group));
   if(!keys.length)continue;
   const a=this.context,src=a.createBufferSource();
   src.buffer=this.buffers[keys[Math.floor(e.random*keys.length)]];
   src.playbackRate.value=e.rate*Math.pow(rate,.243);
   let gain=a.createGain(),pan=a.createStereoPanner();
   gain.gain.value=e.gain;
   pan.pan.value=Math.max(-.91,Math.min(.91,project(e.pos)));
   src.connect(gain);gain.connect(pan);pan.connect(this.master);
   this.voices.add(src);
   src.onended=()=>{this.voices.delete(src);src.disconnect();gain.disconnect();pan.disconnect()};
   src.start(a.currentTime+Math.max(0.,(e.t-t)/rate-(a.baseLatency||0)))
  }
  this.cursor=stop
 }
}
