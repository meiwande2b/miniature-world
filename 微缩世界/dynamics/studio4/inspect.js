'use strict';
// Kinematic checks run before rasterisation. Only annotated intervals are
// expected to hold contact. A rail constrains the lateral, not tangent, axis.
const Inspect4=((R)=>{
 const {compile,sides,sign,dist,len,scale,sub,vec,dot,cross,mix,unit,rotate,center,sole,handFrame,limb,swivel,bindPose,clamp,D}=R;
 const rnd=x=>Math.round(x*1e6)/1e6;
 const labels={speed:'快速位移待核对',shoeTurn:'脚部快速转向待核对',twist:'前臂相邻帧旋转突变',handFace:'手部进入头部估计范围',wrist:'手腕侧弯过大',salute:'指尖与额侧偏离',bone:'骨长变化',reach:'手腕目标超出可达范围',angle:'肘部弯曲方向突变',roll:'鞋底接触点滑移',slide:'支撑点滑动',penetration:'鞋底穿透',hover:'支撑脚悬空',rail:'偏离轨道',grip:'手掌脱离握点',tap:'指尖与按键分离',meet:'双手接触偏差',gaze:'视线偏离目标',wardrobe:'袖口或衣摆干涉',surface:'表面互穿',ground:'脚底陷入地面'};
 const limits={speed:10,shoeTurn:75,twist:69,handFace:.006,wrist:19,salute:.004,bone:.0015,reach:.006,angle:39,slide:.021,roll:.008,penetration:.005,hover:.009,rail:.018,grip:.006,tap:.005,meet:.009,gaze:9,wardrobe:.0016,surface:.0016,ground:.009};
 const units={speed:'m/s',shoeTurn:'°',twist:'°',wrist:'°',angle:'°',gaze:'°'};
 labels.wall='手部穿过接触平面';limits.wall=.001;
 const defaults=Object.freeze({...limits});
 class Audit{
  constructor(r,opts={}){
   this.r=r;this.actor=opts.actor||'actor1';this.fps=opts.fps||30;this.n=0;
   this.limits={...limits,...opts.thresholds};
   this.metrics=Object.create(null);this.issues=[];this.last=new Map();this.contact=new Map();
   this.previous={};this.frames=[];this.name=opts.name||this.actor;
   this.first=opts.first||0;
   for(const k in this.limits)if(!(Number.isFinite(this.limits[k])&&this.limits[k]>=0))throw Error('检查阈值无效 '+k)
  }
  record(f,code,part,value,extra=null){
   if(!Number.isFinite(value))throw Error('非有限动作量 '+this.actor+' / '+part+' F'+f);
   let m=this.metrics[code]??={peak:0,frame:f,part,n:0,over:0};
   m.n++;
   if(value>m.peak){m.peak=value;m.frame=f;m.part=part}
   if(value<=this.limits[code])return;
   m.over++;
   const k=code+'|'+part;
   let e=this.last.get(k);
   if(!e||f>e.end+1){
    e={actor:this.actor,code,label:labels[code],part,start:f,end:f,frame:f,second:rnd(f/this.fps),peak:0,threshold:this.limits[code],unit:units[code]||'m'};
    this.last.set(k,e);this.issues.push(e)
   }
   e.end=f;
   if(value>=e.peak){e.peak=rnd(value);e.frame=f;e.second=rnd(f/this.fps);if(extra)e.detail=extra}
  }
  inspect(f,p,meta={}){
   const r=this.r;
   this.n++;
   let worst=0;
   for(const {a,b,m} of compile(r).bones){
    const measured=dist(p[a].p,p[b].p);
    worst=Math.max(worst,Math.abs(measured-m));
    this.record(f,'bone',a,Math.abs(measured-m),{bind:rnd(m),actual:rnd(measured)})
   }
   // A fast motion may be deliberate. Compare with the original marker
   // at the same source time and limb scale, without filtering the clip.
   const obs=meta.observation;
   if(obs){
    const prev=this.previous.capture,pose={};
    const angle=(a,b)=>2*Math.acos(clamp(Math.abs(a.reduce((v,x,i)=>v+x*b[i],0))))/D;
    for(const [part,marker]of Object.entries(obs.points)){
     const q=pose[part]=p[part];
     if(prev&&f===prev.f+1){
      const raw=prev.obs.points[part],before=prev.pose[part];
      const detail={from:rnd(prev.obs.at),to:rnd(obs.at),reference:rnd(dist(raw,marker)*this.fps)};
      this.record(f,'speed',part,dist(q.p,before.p)*this.fps,detail);
      if(obs.shoe[part])this.record(f,'shoeTurn',part,angle(q.R,before.R),{...detail,reference:rnd(angle(obs.shoe[part],prev.obs.shoe[part]))})
     }
    }
    this.previous.capture={f,obs,pose}
   }else delete this.previous.capture;
   let count=0;
   for(const s of sides){
    const [a,b,c]=R.chain(s),u=p[a].p,e=p[b].p,w=p[c].p;
    const rotation=p[b].R,key='rotation_'+s,earlier=this.previous[key];
    if(earlier&&earlier.f+1===f){
     const q=rotation.reduce((v,x,j)=>v+x*earlier.q[j],0);
     this.record(f,'twist',b,2*Math.acos(clamp(Math.abs(q)))/D)
    }
    this.previous[key]={q:rotation,f};
    if(meta.screenFace&&p.head){
     // Small conservative proxy to flag a suspect frame during editing.
     // The GPU triangle check is independent, including intermediate times.
     const H=r.height/1.812,q=R.inv(p.head.R),origin=p.head.p;
     const interior=(v,t)=>{
      const p=scale(R.rotate(q,sub(v,origin)),1/H);
      return Math.max(0,1-Math.hypot((p[0]-.014)/(.083+t),p[1]/(.063+t),(p[2]-.034)/(.103+t)))*.082*H
     };
     const hand=R.point(p,c,scale(sub(r.head['middle_01_'+s]||r.tail[c],r.head[c]),.63));
     let depth=Math.max(interior(w,.024),interior(hand,.032));
     for(const finger of R.tips){
      for(let i=1;i<=3;i++)if(p[finger+'_0'+i+'_'+s])depth=Math.max(depth,interior(p[finger+'_0'+i+'_'+s].p,.008));
      depth=Math.max(depth,interior(R.fingerTip(r,p,s,finger),.007))
     }
     this.record(f,'handFace',c,depth)
    }
    const n=cross(sub(e,u),sub(w,e)),axis=unit(sub(w,u));
    if(len(n)>.09*dist(e,u)*dist(w,e)){
     const prior=this.previous[s];
     if(prior&&f===prior.f+1){
      const predicted=rotate(R.swing(prior.axis,axis),prior.n);
      this.record(f,'angle',b,Math.acos(R.unitDot(predicted,n))/D)
     }
     this.previous[s]={n:unit(n),f,axis}
    }else this.previous[s]=null;
    const contact=meta.feet?.[s],part='foot_'+s;
    if(!contact){this.contact.delete(s);continue}
    if(!contact.groundOnly)count++;
    const cloud=sole(r,p,s),z=contact.z??0;
    const heights=cloud.map(a=>a[2]-(typeof z==='function'?z(a):z));
    const floor=Math.min(...heights);
    const xy=contact.marker||p[part].p;
    this.record(f,contact.groundOnly?'ground':'penetration',part,Math.max(0,-floor));
    if(contact.groundOnly){this.contact.delete(s);continue}
    this.record(f,'hover',part,Math.max(0,floor));
    if(contact.mode==='rail'){
     const t=unit(contact.tangent||R.X);
     const lateral=unit(cross(R.Z,t));
     this.record(f,'rail',part,Math.max(0,Math.abs(dot(lateral,sub(xy,contact.point)))-(contact.halfWidth||0)));
     this.contact.delete(s)
    }else if(contact.mode==='roll'){
     // Contact can migrate from heel to toe. Compare the same physical
     // sole sample across a pair of frames, close to the ground in both.
     const basis=R.inv(contact.rotation||R.I);
     const local=cloud.map(q=>rotate(basis,sub(q,contact.point||R.O)));
     const gap=heights.map(h=>h-floor);
     const prev=this.contact.get(s),label=contact.name||'floor';
     if(prev?.gap&&prev.f+1===f&&prev.label===label){
      let h=gap.map((v,i)=>Math.max(v,prev.gap[i])),level=Math.min(...h)+.021;
      let shortest=Infinity,marker=0;
      for(let i=0;i<local.length;i++)if(h[i]<level){
       const dv=sub(local[i],prev.local[i]),d=Math.hypot(dv[0],dv[1]);
       if(d<shortest){shortest=d;marker=i}
      }
      this.record(f,'roll',part,shortest,{sample:marker,speed:rnd(shortest*this.fps)})
     }
     this.contact.set(s,{f,label,local,gap})
    }else{
     // Compare the stance in the moving support's frame. A point may be
     // the heel, midsole or toe — choose it consistently for that interval.
     const local=rotate(R.inv(contact.rotation||R.I),sub(xy,contact.point||R.O));
     const prev=this.contact.get(s),label=contact.name||'floor';
     if(!prev||prev.f!==f-1||prev.label!==label)this.contact.set(s,{f,label,local});
     else{
      const d=sub(local,prev.local);
      this.record(f,'slide',part,Math.hypot(d[0],d[1]));prev.f=f
     }
    }
   }
   for(const q of meta.targets||[]){
    this.record(f,q.type||'reach',q.part,q.actual&&q.desired?dist(q.actual,q.desired):q.miss,q.detail)
   }
   for(const [code,part,v] of meta.checks||[])this.record(f,code,part,v);
   this.frames.push({frame:f,bone:rnd(worst),support:count,com:center(r,p).map(rnd)})
  }
  report(verbose=false){
   let metrics={};
   for(const [k,v] of Object.entries(this.metrics)){
    metrics[k]={...v,peak:rnd(v.peak),threshold:this.limits[k],unit:units[k]||'m'}
   }
   return {actor:this.actor,name:this.name,frames:this.n,fps:this.fps,first:this.first,metrics,issues:this.issues.slice().sort((a,b)=>a.start-b.start||a.frame-b.frame),...(verbose?{samples:this.frames}:{})}
  }
 }
 // Shape-preserving cubic Hermite interpolation in the input time base.
 function trajectory(keys){
  if(!Array.isArray(keys)||keys.length<1||keys.length>7200)throw Error('轨迹需要 1–7200 个目标');
  const n=keys.length,dim=keys[0].length-1,h=[],d=[],s=[];
  for(let i=0;i<n;i++){
   const k=keys[i];
   if(!Array.isArray(k)||k.length!==dim+1||!k.every(Number.isFinite)||i&&k[0]<=keys[i-1][0])throw Error('轨迹时间必须严格递增');
   if(i===0)continue;
   const dt=k[0]-keys[i-1][0];h.push(dt);
   d.push(k.slice(1).map((v,j)=>(v-keys[i-1][j+1])/dt))
  }
  if(n===1)return ()=>keys[0].slice(1);
  const edge=(a,b,u,v)=>{
   const q=((2*a+b)*u-a*v)/(a+b);
   return q*u<=0?0:u*v<=0&&Math.abs(q)>3*Math.abs(u)?3*u:q
  };
  for(let i=0;i<n;i++){
   s.push(Array.from({length:dim},(_,j)=>{
    if(n===2)return d[0][j];
    if(!i)return edge(h[0],h[1],d[0][j],d[1][j]);
    if(i===n-1)return edge(h[i-1],h[i-2],d[i-1][j],d[i-2][j]);
    let a=d[i-1][j],b=d[i][j];if(a*b<=0)return 0;
    let u=2*h[i]+h[i-1],v=h[i]+2*h[i-1];
    return (u+v)/(u/a+v/b)
   }))
  }
  return t=>{
   if(t<=keys[0][0])return keys[0].slice(1);
   if(t>=keys[n-1][0])return keys[n-1].slice(1);
   let i=0,hi=n-1;while(i+1<hi){let j=(i+hi)>>1;if(keys[j][0]<=t)i=j;else hi=j}
   const u=(t-keys[i][0])/h[i],v=1-u;
   return s[i].map((m,j)=>v*v*(1+2*u)*keys[i][j+1]+u*u*(3-2*u)*keys[i+1][j+1]+h[i]*u*v*(v*m-u*s[i+1][j]))
  }
 }
 function landmarkSource(source){
  const {fps,start,end,shoulder,side,axis}=source;
  if(source.format!=='MiniatureLandmarks'||!['r','l'].includes(side)||!Number.isInteger(start)||!Number.isInteger(end)||start<0||end<start||end-start>=7200||!(fps>0&&fps<=240)||
     !R.isVec(shoulder)||source.units!=='m'||!['+X','-Y'].includes(axis))throw Error('数值轨迹的单位、帧区间或坐标系无效');
  for(const keys of [source.elbow,source.wrist]){
   if(!Array.isArray(keys)||!keys.every(a=>Array.isArray(a)&&R.isVec(a.slice(1))))throw Error('轨迹点必须是时间和三维坐标')
  }
  const E=trajectory(source.elbow),W=trajectory(source.wrist);
  const turn=x=>axis==='-Y'?[-x[1],x[0],x[2]]:x.slice();
  return {fps,start,end,side,at:f=>({u:turn(shoulder),e:turn(E(f)),h:turn(W(f))})}
 }
 function probe(r,source,opts={}){
  const src=landmarkSource(source),s=src.side,[u,e,h]=R.chain(s);
  const setup={actor:opts.actor||'probe',fps:src.fps,first:src.start};
  const before=new Audit(r,setup),after=new Audit(r,setup),samples=[];
  let prev;
  for(let f=src.start;f<=src.end;f++){
   const raw=src.at(f),p=bindPose(r),q=bindPose(r);
   // Translate the measured shoulder to this shoulder. Keep the original
   // elbow and wrist vectors unscaled, including the short and long outliers.
   const delta=sub(p[u].p,raw.u);p[e].p=vec(raw.e,delta);p[h].p=vec(raw.h,delta);
   before.inspect(f,p);
   const cmd={target:p[h].p,pole:p[e].p};
   swivel(r,q,s,cmd.target);
   prev=limb(r,q,s,cmd,prev);
   after.inspect(f,q,{targets:[prev]});
   samples.push({frame:f,second:f/src.fps,source:dist(raw.h,raw.e),upper:dist(q[u].p,q[e].p),fixed:dist(q[e].p,q[h].p),miss:prev.miss,
    input:[p[u].p,p[e].p,p[h].p],result:[q[u].p,q[e].p,q[h].p]})
  }
  const min=samples.reduce((a,b)=>a.source<b.source?a:b),max=samples.reduce((a,b)=>a.source>b.source?a:b);
  return {before:before.report(),after:after.report(),min:{frame:min.frame,value:min.source},max:{frame:max.frame,value:max.source},bind:{upper:compile(r).dim[u],forearm:compile(r).dim[e]},samples}
 }
 return {Audit,probe,trajectory,landmarkSource,labels,defaults}
})(typeof Rig4!=='undefined'?Rig4:require('./rig.js'));
if(typeof module!=='undefined'&&module.exports)module.exports=Inspect4;
