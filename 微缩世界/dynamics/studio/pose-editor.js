'use strict';
class ArmEditor{
 constructor(api){
  Object.assign(this,api);
  const {$}=this;
  this.panel=$('poseDesk');this.store=new Map();this.side='r';
  this.drag=null;this.clip=null;this.ranges={};this.radius=.32;
  this.panel.ontoggle=()=>{
   if(this.panel.open&&!this.panel.hidden){
    this.play(false);this.sync(true)
   }else this.drag=null;
   this.state.dirty=true
  };
  for(const s of ['l','r'])$(s+'Arm').onclick=()=>{this.side=s;this.sync(true);this.state.dirty=true};
  for(const [id,title,lo,hi,step,unit]of [
    ['x','前后 X',-48,48,1,'cm'],['y','左右 Y',-48,48,1,'cm'],['z','高度 Z',-48,48,1,'cm'],
    ['elbow','肘向',-95,95,1,'°'],['roll','扭腕',-85,85,1,'°'],['radius','过渡半径',.08,.96,.01,'s']
  ]){
   const el=document.createElement('label'),input=document.createElement('input');
   el.append(document.createElement('span'),input,document.createElement('output'));
   el.firstChild.textContent=title;input.id='arm-'+id;input.setAttribute('aria-label',title);
   input.type='range';input.min=lo;input.max=hi;input.step=step;
   $('armParams').append(el);
   this.ranges[id]={input,unit,text:el.lastChild};
   let pending=false;
   input.oninput=()=>{
     if(!this.active)return;
     if(!pending){this.backup();pending=true}
     let point=this.current();
     if(['x','y','z'].includes(id))point.offset['xyz'.indexOf(id)]=+input.value*.01;
     else point[id]=+input.value;
     if(id==='radius')this.radius=point.radius;
     this.change(point)
   };
   input.onchange=input.onblur=()=>{pending=false};
  }
  $('poseDelete').onclick=()=>{
   const current=this.find();
   if(current){this.backup();this.update(this.doc.keys.filter(k=>k!==current))}
  };
  $('poseClear').onclick=()=>{if(this.doc.keys.length){this.backup();this.update([])}};
  $('poseUndo').onclick=()=>{if(this.doc.undo.length)this.update(this.doc.undo.pop())};
  for(let dir of [1,-1])$(dir===1?'poseNext':'posePrev').onclick=()=>{
   const rows=this.doc.keys.filter(k=>k.side===this.side);
   const selection=rows.length?rows:this.doc.keys;
   const sorted=dir===1?selection:[...selection].reverse();
   if(sorted.length)this.goto(sorted.find(k=>(k.second-this.time)*dir>.001)||sorted[0])
  }
 }
 get frame(){return Math.max(0,Math.min(this.state.total-1,Math.round(this.state.time*this.state.fps)))}
 get time(){return this.frame/this.state.fps}
 get active(){return !!this.track&&this.panel.open&&!this.panel.hidden&&!this.state.loading}
 get markers(){return this.track&&this.state.mode==='motion'?this.doc.keys:[]}
 get world(){return this.renderer()}
 get solved(){return this.track&&this.state.mode==='motion'&&!this.state.raw}
 toggle(){
  this.panel.hidden=!this.solved;
  this.$('poseTicks').hidden=!this.solved;
  this.state.dirty=true
 }
 bind(clip,restore){
  this.drag=null;this.track=null;this.screen=[];
  this.$('poseTicks').replaceChildren();
  const state=this.state;
  if(clip&&!clip.load&&!clip.info.team&&state.action!=='portrait'){
   const id=[state.model,state.action,clip.fps,clip.length].join('|');
   if(!this.store.has(id)||restore)this.store.set(id,{keys:restore?.pose_keys||[],undo:[]});
   this.doc=this.store.get(id);
   this.track=new ArmTrack(clip,this.world.actor.rig,this.world.actor.info.morphs);
   this.track.apply(this.doc.keys);
   this.doc.keys=this.track.keys;
   if(restore?.arm_side)this.side=restore.arm_side;
   this.panel.open=restore?.arm_open===true&&!state.raw;
   this.sync(true)
  }else this.panel.open=false;
  this.toggle()
 }
 backup(){
  this.doc.undo.push(this.doc.keys);
  if(this.doc.undo.length>40)this.doc.undo.shift()
 }
 find(){return this.doc.keys.find(k=>k.side===this.side&&Math.round(k.second*this.state.fps)===this.frame)}
 current(){
  let key=this.find()??ArmLayer.value(this.doc.keys,this.side,this.time);
  return {side:this.side,second:this.time,offset:key?.offset.slice()||[0,0,0],
    radius:key?.radius||this.radius,elbow:key?.elbow||0,roll:key?.roll||0}
 }
 change(point){
  const here=this.find();
  this.update([...this.doc.keys.filter(k=>k!==here),point])
 }
 update(markers){
  this.play(false);this.seek(this.time);
  this.track.apply(markers);this.doc.keys=this.track.keys;
  this.world.actor.last=null;this.state.dirty=true;
  this.sync(true);this.ticks()
 }
 goto(key){
  this.side=key.side;this.panel.open=true;
  this.play(false);this.seek(key.second);this.sync(true)
 }
 ticks(){
  const rail=this.$('poseTicks');rail.replaceChildren();
  if(!this.track||this.state.mode!=='motion')return;
  const clock=this.clock();
  for(const key of this.doc.keys){
   const b=document.createElement('button');
   const frame=Math.round(key.second*this.state.fps);
   b.dataset.frame=frame;
   b.title=(key.side==='l'?'左手':'右手')+' · 第 '+(1+Math.round(clock.display(key.second)*this.state.fps))+' 帧';
   b.setAttribute('aria-label',b.title);
   b.style.left=(100*clock.display(key.second)/Math.max(.001,clock.end))+'%';
   b.onclick=()=>{if(this.solved)this.goto(key)};
   rail.append(b)
  }
 }
 sync(force=false){
  if(!this.track)return;
  const {$}=this;
  if(!force&&(this.last===this.frame||!this.active))return;
  this.last=this.frame;
  const total=this.doc.keys.length;
  $('poseCount').textContent=total?total+' 个修正点':'拖动手腕';
  for(let side of ['l','r']){
   $(side+'Arm').classList.toggle('selected',this.side===side);
   $(side+'Arm').setAttribute('aria-pressed',this.side===side)
  }
  const setting=this.current();
  for(let [id,{input,text,unit}]of Object.entries(this.ranges)){
   input.value='xyz'.includes(id)?String(setting.offset['xyz'.indexOf(id)]*100):setting[id];
   this.slide(input);
   text.textContent=(id==='radius'?(+input.value).toFixed(2):input.value)+unit
  }
  $('poseUndo').disabled=!this.doc.undo.length;
  $('poseDelete').disabled=!this.find();
  for(let id of ['poseNext','posePrev','poseClear'])$(id).disabled=!total;
  const marker=this.track.solutions[this.side][this.frame];
  const issue=marker?.miss>.003||marker?.clearance;
  const fb=$('armFeedback');
  fb.classList.toggle('warn',!!issue);
  fb.textContent=issue?(marker.clearance?'身体避让 · 偏移 ':'已到极限 · 余 ')+(marker.miss*100).toFixed(1)+' cm':this.find()?'当前帧已记录':marker?'正在过渡':'保留原动作';
  for(let b of $('poseTicks').children)b.classList.toggle('at',+b.dataset.frame===this.frame)
 }
 paint(){
  this.screen=[];
  if(!this.active||this.state.playing)return;
  this.sync();
  const g=this.pen,w=this.canvas.clientWidth,h=this.canvas.clientHeight;
  const project=v=>this.world.project(v,w,h);
  g.save();
  for(let s of ['l','r']){
   const [upper,elbow,hand]=['upperarm','lowerarm','hand'].map(k=>this.world.actor.point(k+'_'+s));
   const p=project(hand),e=project(elbow),u=project(upper);
   if(!p)continue;
   const selected=s===this.side,size=selected?15:12;
   this.screen.push({p,s,hand});
   if(selected&&u&&e){
    g.lineWidth=1.7;g.beginPath();g.moveTo(...u.slice(0,2));g.lineTo(...e.slice(0,2));g.lineTo(...p.slice(0,2));
    g.strokeStyle='rgba(255,179,212,.92)';g.stroke();
    g.fillStyle='#ffd6ec';
    for(let pt of [u,e]){g.beginPath();g.arc(pt[0],pt[1],3.6,0,Math.PI*2);g.fill()}
    const fit=this.track.solutions[s][this.frame];
    if(fit?.miss>.003){
     const x=project(fit.wanted);
     if(x){
      g.beginPath();g.moveTo(p[0],p[1]);g.lineTo(x[0],x[1]);g.strokeStyle='#ffb35f';g.setLineDash([3,4]);g.stroke();g.setLineDash([]);
      g.beginPath();g.arc(x[0],x[1],4,0,2*Math.PI);g.stroke()
     }
    }
   }
   g.beginPath();g.arc(p[0],p[1],size,0,Math.PI*2);
   g.lineWidth=1.7;g.fillStyle=selected?'#392233e6':'#182639df';
   g.strokeStyle=selected?'#ffb3d5':'#dce9f9';g.fill();g.stroke();
   g.textAlign='center';g.textBaseline='middle';g.font='600 11px "Microsoft YaHei", sans-serif';
   g.fillStyle=g.strokeStyle;g.fillText(s==='l'?'左':'右',p[0],p[1]+.4)
  }
  g.restore()
 }
 start(e){
  if(!this.active||this.state.playing||e.button!==0)return false;
  const rect=this.canvas.getBoundingClientRect();
  const x=e.clientX-rect.left,y=e.clientY-rect.top;
  const dist=b=>Math.hypot(b.p[0]-x,b.p[1]-y);
  const pick=this.screen.sort((a,b)=>dist(a)-dist(b))[0];
  if(!pick||dist(pick)>23)return false;
  this.side=pick.s;this.play(false);this.seek(this.time);this.sync(true);
  const {unit,sub,cross,vec,scale}=ArmLayer;
  const view=this.camera(),forward=unit(sub(view.aim,view.eye));
  const right=unit(cross(forward,[0,0,1])),up=cross(right,forward);
  const project=p=>this.world.project(p,rect.width,rect.height);
  const metres=v=>{
    const p=project(vec(pick.hand,v,.1));
    return .1/Math.max(.1,Math.hypot(p[0]-pick.p[0],p[1]-pick.p[1]))
  };
  this.drag={x:e.clientX,y:e.clientY,first:this.current(),right:scale(right,metres(right)),up:scale(up,-metres(up)),id:e.pointerId};
  return true
 }
 move(e){
  let d=this.drag;if(!d||d.id!==e.pointerId||this.state.loading)return false;
  const dx=e.clientX-d.x,dy=e.clientY-d.y;
  if(!d.changed){this.backup();d.changed=true}
  const offset=d.first.offset.map((v,i)=>Math.min(.48,Math.max(-.48,v+d.right[i]*dx+d.up[i]*dy)));
  this.change({...d.first,offset});return true
 }
 end(e){if(this.drag?.id===e.pointerId)this.drag=null}
}
