'use strict';
// Impulse response above the pelvis. The sole and knee drivers do not move, so
// subsequent contacts remain consistent with the original Rapier solve.
const BodyResponse=(({vec,sub,cross,scale,rotate})=>{
 const pivots=['spine_01','spine_02','spine_03','neck_01','head','upperarm_l','upperarm_r'];
 const len=v=>Math.hypot(...v);
 function quaternion(v){
  const d=len(v);
  return [Math.cos(.5*d),...scale(v,d<1e-9?.5:Math.sin(.5*d)/d)]
 }
 function transform(change,p){return vec(rotate(change.q,p),change.t)}
 function damped(t,omega,zeta){
  if(t<=0||t>=1.5)return 0;
  const a=omega*Math.sqrt(1-zeta*zeta);
  const u=Math.min(1,(1.5-t)/.24);
  return Math.exp(-zeta*omega*t)*Math.sin(a*t)/a*u*u*(3-2*u)
 }
 function solve({fps,height,names,parents,centres,anchors,events,performer='body',options={}}){
  const {gain=1,mass=73*Math.pow(height/1.812,3)}=options;
  if(!Number.isFinite(gain)||gain<0||gain>2||!Number.isFinite(mass)||mass<1||mass>1200)
    throw Error('检查身体响应的强度和质量');
  const frames=centres.length;
  const nearest=k=>{while(k&&!pivots.includes(k))k=parents[k];return k};
  const groups=Object.fromEntries(pivots.map(k=>[k,[]]));
  for(let name of names){
   let k=nearest(name);if(k)groups[k].push(name)
  }
  const stats={gain,mass_kg:mass,impacts:0,peak_deg:0,peak_frame:null,head_cm:0};
  const result={rows:[],groups,stats};
  // Project each contact impulse onto bending and torsional modes. Normal
  // points into the prop. The actor receives the opposite sign.
  const pulse=new Array(frames),size=mass*height*height;
  for(let e of events){
   if(e.type!=='impact'||!/^(heel|arch|toe|knee)_[lr]$/.test(e.driver)||
      e.other!==performer+'.'+e.driver||e.impulse<=0||e.second<0||e.second>=frames/fps)continue;
   stats.impacts++;
   if(!gain)continue;
   const f=e.second*fps,i=Math.min(frames-1,Math.floor(f)),j=Math.min(frames-1,i+1);
   const center=vec(centres[i],sub(centres[j],centres[i]),f-i);
   const moment=cross(sub(e.position,center),scale(e.normal,-e.impulse*gain/size));
   const speed=[moment[0]/.032,moment[1]/.032,moment[2]/.014];
   // Finite support keeps this linear in the number of displayed frames and contacts.
   for(let n=i+1;n<frames&&n<f+1.5*fps;n++){
    const t=(n-f)/fps,b=damped(t,10.85,.611),spin=damped(t,13.7,.564);
    const row=pulse[n]??=[0,0,0];
    row[0]+=speed[0]*b;row[1]+=speed[1]*b;row[2]+=speed[2]*spin
   }
  }
  if(!stats.impacts||!gain)return result;
  const limited=pulse.map(v=>{
   const d=len(v);
   return d<1e-12?[0,0,0]:scale(v,.193*Math.tanh(d/.193)/d)
  });
  const prev=(n,t)=>{
   const u=n-t*fps,j=Math.floor(u),a=limited[j]||[0,0,0],b=limited[j+1]||[0,0,0];
   return vec(a,sub(b,a),u-j)
  };
  const parent=pivots.map(k=>nearest(parents[k]));
  for(let n=0;n<frames;n++){
   const v=limited[n]||[0,0,0],late=prev(n,.042);
   if(len(v)+len(late)<1e-7)continue;
   const degrees=len(v)*180/Math.PI;
   if(degrees>stats.peak_deg){stats.peak_deg=degrees;stats.peak_frame=n}
   // Shoulder and head orientations lag the ribcage. Each joint pivots at
   // its own posed head, inherited through its already-rotated parent.
   const arms=vec(scale(v,.46),late,.35);
   const angles=[scale(v,.346),scale(v,.714),v,vec(scale(v,.49),late,.18),
                 vec(scale(v,.104),late,.228),arms,arms];
   const changes={};
   for(let i=0;i<pivots.length;i++){
    const name=pivots[i],p=anchors[name][n];
    const origin=parent[i]?transform(changes[parent[i]],p):p;
    const q=quaternion(angles[i]);
    changes[name]={q,t:sub(origin,rotate(q,p))};
    if(name==='head')stats.head_cm=Math.max(stats.head_cm,len(sub(origin,p))*100)
   }
   result.rows.push([n,changes])
  }
  return result
 }
 return {pivots,solve,transform}
})(typeof module!=='undefined'&&module.exports?require('./pose-layer.js'):ArmLayer);
if(typeof module!=='undefined'&&module.exports){
 module.exports=BodyResponse;
 if(require.main===module)process.stdout.write(JSON.stringify(BodyResponse.solve(JSON.parse(require('node:fs').readFileSync(0,'utf8')))))
}


// Live gain edits reuse the solved collisions. Each edit starts at the same clip.
class ResponseTrack{
 constructor(clip,rig,events){
  this.clip=clip;this.rig=rig;
  this.samples=new PoseRows(clip,rig);
  const anchors=Object.fromEntries(BodyResponse.pivots.map(k=>[k,[]]));
  const centres=[],track=clip.solved.track;
  for(let i=0;i<clip.length;i++){
   const get=this.samples.read(i);
   for(let k of BodyResponse.pivots)anchors[k].push(get(k).p);
   centres.push(Array.from(track.subarray(i*9+6,i*9+9)))
  }
  this.stimulus={parents:rig.parents,names:rig.names,height:rig.height,fps:clip.fps,events,anchors,centres}
 }
 apply(gain){
  const {vec,rotate,sub}=ArmLayer,{transform}=BodyResponse;
  const {samples,clip,rig}=this,base=samples.base;
  const {rows,groups,stats}=BodyResponse.solve({...this.stimulus,options:{gain}});
  if(!rows.length){clip.solved=base;return stats}
  const q=new Float32Array(base.q),track=new Float32Array(base.track);
  const weights={spine_01:[.107,.5],spine_02:[.108,.58],spine_03:[.188,.818],neck_01:[.019,.64],head:[.074,.536]};
  for(let s of ['l','r']){
   weights['upperarm_'+s]=[.028,.49];weights['lowerarm_'+s]=[.017,.43];weights['hand_'+s]=[.008,.8]
  }
  for(let [f,changes]of rows){
   const get=samples.read(f),set=samples.writer(f,q,get);
   for(let [pivot,names]of Object.entries(groups)){
    const change=changes[pivot];
    for(let name of names){
     const old=get(name),point=transform(change,old.p);
     set(name,change.q,point);
     if(weights[name]){
      const [w,bias]=weights[name];
      const center=vec(old.p,rotate(old.R,sub(rig.tail[name],rig.head[name])),bias);
      const delta=sub(transform(change,center),center);
      for(let i=0;i<3;i++)track[9*f+6+i]+=w*delta[i]/1.076
     }
     if(name==='head'||name.startsWith('hand_')||name.startsWith('lowerarm_')||name.startsWith('middle_03_')){
      const offset=name==='head'?[0,0,rig.height-rig.head.head[2]+.056]:
                   name.startsWith('middle_03_')?sub(rig.tail[name],rig.head[name]):[0,0,0];
      const bound=transform(change,vec(old.p,rotate(old.R,offset)));
      for(let j=0;j<3;j++){
       const i=9*f+j;track[i]=Math.min(track[i],bound[j]);track[i+3]=Math.max(track[i+3],bound[j])
      }
     }
    }
   }
  }
  samples.continuous(q);
  clip.solved={...base,q,track};return stats
 }
}

