'use strict';
// An interchangeable 30-joint observation track. Decoding, retargeting and
// contact constraints remain available without any inference dependency.
const Flow4=((R,F)=>{
 const {X,Y,Z,O,D,sign,sides,step,mix,clamp,lerp,vec,scale,sub,rotate,mul,inv,len,unit,cross,dist,blend}=R;
 const point=(v,k)=>v.slice(k*3,k*3+3);
 const rotation=(v,k)=>R.normalized(v.slice(90+4*k,94+4*k));
 const spine=['pelvis','spine_01','spine_02','spine_03','neck_01','head'];
 function validate(x){
  if(x?.format!=='Studio4Body30'||x.version!==1||x.fps!==30||!Array.isArray(x.frames)||x.frames.length<2||x.frames.length>1800)
   throw Error('需要 2–1800 帧的 Studio4Body30 轨迹');
  if(x.gait!=null&&!['auto','walk'].includes(x.gait))throw Error('步态无效');
  for(let [f,row]of x.frames.entries()){
   if(!Array.isArray(row)||row.length!==118||!row.every(n=>Number.isFinite(n)&&Math.abs(n)<1001))throw Error('动作数据无效，源帧 '+f);
   if(row.slice(114).some(n=>n<0||n>1))throw Error('足部接触置信度需在 0 和 1 之间');
   for(let i=90;i<114;i+=4)if(Math.abs(Math.hypot(...row.slice(i,i+4))-1)>.02)throw Error('躯干旋转无效');
   for(let i of [11,12,17,18,22,23,24,26,27,28]){
    const d=dist(point(row,i),point(row,i+1));
    if(d<.01||d>1.6)throw Error('数据中肢体长度不合理，源帧 '+f)
   }
  }
  return x
 }
 // A tracked ankle is already in world space. Applying a second toe
 // pivot to a free foot distorts its trajectory. Blend only across the
 // release/landing interval, keeping the planted shoe exactly fixed.
 function airborne(c,side,path,frames,k){
  const j=side==='l'?24:28,n=frames.length;
  let next=n,prev=-1;
  const ends=new Int32Array(n);
  for(let i=n-1;i>=0;i--)ends[i]=next=path[i].plant?i:next;
  for(let i=0;i<n;i++){
   const v=path[i],row=frames[i],ankle=point(row,j),toe=point(row,j+1);
   if(v.plant)prev=i;
   const d=prev<0?Infinity:i-prev,e=ends[i]===n?Infinity:ends[i]-i;
   const nearest=d<=e?prev:ends[i];
   const across=rotate(rotation(row,0),Y),ahead=sub(toe,ankle);
   v.airRotation=R.match([.138,0,-.048],ahead,Y,across);
   v.knee=scale(sub(point(row,j-1),point(row,j-2)),k);
   v.ankle=[ankle[0]*k,ankle[1]*k,(ankle[2]-.071)*k+c.pad[side]];
   v.release=c.spec.footLock===false?1:step(0,3.35,Math.min(d,e));
   if(nearest>=0&&nearest<n&&!v.plant){
    // For a short release blend both supporting orientations rather
    // than switching the pivot halfway through the step.
    if(d+e<7){
     const left=path[prev],right=path[ends[i]],w=step(0,d+e,d);
     v.yaw=F.turn(left.yaw,right.yaw,w);v.pitch=lerp(left.pitch,right.pitch,w)
    }else{
     v.yaw=path[nearest].yaw;v.pitch=path[nearest].pitch
    }
   }
  }
 }
 function setup(c,src){
  const data=validate(src),frames=data.frames;
  const boots={},spans={};
  const k=(c.dim.thigh_l+c.dim.calf_l)/.862;
  for(let side of sides){
   const j=side==='l'?24:28;
   const path=boots[side]=frames.map(row=>{
    const a=point(row,j),b=point(row,j+1),dir=sub(b,a);
    const pitch=-Math.atan2(dir[2],Math.hypot(dir[0],dir[1]))-Math.atan2(.048,.138);
    const f=side==='l'?114:116;
    const confidence=Math.max(row[f],row[f+1]);
    const z=Math.max(0,Math.min(a[2]-.071,b[2]-.023))*k;
    return {xy:[a[0]*k,a[1]*k,0],yaw:Math.atan2(dir[1],dir[0]),pitch,z,confidence}
   });
   spans[side]=F.detect(path,k)
  }
  if((c.spec.gait||data.gait)==='walk')F.walk(spans,boots,k);
  const capture=data.model==='capture';
  for(const s of sides)F.infer(boots[s],k,c.spec.footLock!==false,spans[s],capture);
  if(capture)for(const s of sides)airborne(c,s,boots[s],frames,k);
  // Compute a height constraint over the complete source clip. A single
  // long heel plant must not jerk the hip down and release it in one frame.
  const lower=new Float64Array(frames.length);
  if(capture){
   const {r}=c;
   for(let i=0;i<frames.length;i++){
    const row=frames[i],h=mix(point(row,22),point(row,26),.5);
    const origin=c.local([h[0]*k,h[1]*k,(h[2]-.071)*k+(c.pad.l+c.pad.r)*.5]);
    const orientation=mul(c.y,rotation(row,0));
    for(const s of sides){
     const hip=vec(origin,rotate(orientation,sub(r.head['thigh_'+s],r.head.pelvis)));
     const target=F.boot(c,s,boots[s][i]).target;
     const reach=(c.dim['thigh_'+s]+c.dim['calf_'+s])*.9987;
     lower[i]=Math.max(lower[i],F.lowerBy(hip,target,reach))
    }
   }
   for(let i=1;i<lower.length;i++)lower[i]=Math.max(lower[i],lower[i-1]-.012*k);
   for(let i=lower.length-2;i>=0;i--)lower[i]=Math.max(lower[i],lower[i+1]-.012*k)
  }
  return {frames,k,boots,spans,capture,lower}
 }
 function compose(c,d,src){
  const track=c.track??=setup(c,src);
  const {frames,k,boots}=track,{r,y,u,spec}=c;
  const at=clamp(d.t*30,0,frames.length-1),i=Math.floor(at),u0=at-i;
  const a=frames[i],b=frames[Math.min(i+1,frames.length-1)];
  const joint=j=>mix(point(a,j),point(b,j),u0);
  const hip=mix(joint(22),joint(26),.5),h=(hip[2]-.071)*k+(c.pad.l+c.pad.r)*.5;
  const atRoot=c.local([hip[0]*k,hip[1]*k,0]);
  const p=d.p=R.bindPose(r,atRoot,y);
  d.capture=track.capture;
  d.heightFit=lerp(track.lower[i],track.lower[Math.min(frames.length-1,i+1)],u0);
  p.pelvis.p=[atRoot[0],atRoot[1],atRoot[2]+h-d.heightFit];
  for(let [index,name]of spine.entries()){
   const q=blend(rotation(a,index),rotation(b,index),u0);
   p[name].R=mul(y,index===0?q:blend(rotation(a,0),q,clamp(spec.body??1)))
  }
  d.steps={};d.retarget={};d.origin=atRoot;
  if(track.capture)d.observation={at,points:{pelvis:scale(hip,k)},shoe:{}};
  for(let s of sides){
   const j=s==='l'?11:17,side=sign(s);
   d.steps[s]=F.sample(boots[s],at);
   if(d.observation){
    d.observation.points['hand_'+s]=scale(joint(j+2),k);
    d.observation.points['foot_'+s]=scale(joint(s==='l'?24:28),k);
    d.observation.shoe['foot_'+s]=d.steps[s].airRotation
   }
   const C='clavicle_'+s;
   const arm=sub(joint(j+1),joint(j)),fore=sub(joint(j+2),joint(j+1));
   const real=rotate(y,unit(sub(joint(j),joint(j-1))));
   const rest=unit(sub(r.head['upperarm_'+s],r.head[C]));
   const lift=mul(R.swing(rotate(p.spine_03.R,rest),real),p.spine_03.R);
   p[C].R=blend(p.spine_03.R,lift,.63);
   for(let key of ['upperarm_','lowerarm_','hand_'])p[key+s].R=p[C].R;
   const shoulder=rotate(y,unit(arm)),wrist=rotate(y,unit(fore));
   const upper=scale(shoulder,c.dim['upperarm_'+s]),lower=scale(wrist,c.dim['lowerarm_'+s]);
   const forward=rotate(y,unit(sub(joint(j+4),joint(j+2)),unit(fore)));
   const inward=unit(vec(rotate(p.spine_03.R,[.13,-side,-.18]),sub(wrist,forward),.34));
   d.retarget[s]={upper,lower,R:R.handFrame(r,s,forward,inward)}
  }
  for(let name of r.names)if(name.startsWith('eye_')||name.startsWith('tail_'))p[name].R=p.head.R;
  R.fk(r,p);
  const t=d.t;
  Object.assign(d.shapes,{blink:.96*Math.exp(-((t-.42)**2)/.0022)+.83*Math.exp(-((t-1.956)**2)/.002),breath:.48+.23*Math.sin(3.43*t),focus:.17,smile:.16+.22*step(1.55,2.21,t)})
 }
 function arm(c,d,s,cmd){
  const m=d.retarget[s],a=d.p['upperarm_'+s].p,elbow=vec(a,m.upper);
  Object.assign(cmd,{transport:!!d.capture,target:vec(elbow,m.lower),pole:elbow,R:m.R,soft:.027,curl:.267,spread:.033,twist:.77,follow:.075})
 }
 return {validate,setup,compose,arm}
})(typeof Rig4!=='undefined'?Rig4:require('./rig.js'),typeof Footwork4!=='undefined'?Footwork4:require('./footwork.js'));
if(typeof module!=='undefined'&&module.exports)module.exports=Flow4;

