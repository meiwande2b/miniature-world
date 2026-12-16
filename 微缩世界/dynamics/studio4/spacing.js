'use strict';
// End-effector separation for paired stage motion. The coarse volumes are
// cheap enough to solve while scrubbing. The mesh checker remains independent.
const Spacing4=(R=>{
 const {unit,sub,vec,scale,dot,mix,dist,clamp,len,rotate,point,sign,orient,swing,mul,step,X,Y,Z,O}=R;
 // Each calf is a taper measured on the actual asset. Rotate about the
 // hip/ankle chord, the one degree of freedom left by two fixed endpoints.
 function shin(c,t){
  const [u,v,r,s]=c.r.envelope?.calf||[.16,.72,.091*c.H,.074*c.H];
  return R.lerp(r,s,clamp((t-u)/(v-u)))*(1-.24*step(.78,1,t))
 }
 function outer(c,side,t,across){
  const rim=c.r.envelope?.['calf_'+side+'_rim'],base=shin(c,t);
  if(rim?.length!==9)return base;
  const i=Math.min(7,Math.floor(t*8)),radius=R.lerp(rim[i],rim[i+1],8*t-i);
  // Parallel legs can share the air in the folds. A crossing knee meets
  // their outer profile, so include more of the measured allowance there.
  return R.lerp(base,Math.max(base,radius),.28+.52*across)
 }
 function kneeroom(d){
  const {p,context:c}=d,{H,r}=c;
  const legs=R.sides.map(s=>{
   const base='thigh_'+s,knee='calf_'+s,foot='foot_'+s,h=p[base].p,a=p[foot].p;
   return {s,base,knee,foot,h,a,axis:unit(sub(a,h)),fit:c.previous['leg_'+s],total:0}
  });
  const [L,B]=legs;
  for(let j=0;j<3;j++){
   const u=p[L.knee].p,v=p[B.knee].p;
   const across=1-R.unitDot(sub(u,L.a),sub(v,B.a))**2;
   const radii=Array.from({length:13},(_,i)=>outer(c,B.s,i/12,across));
   let gap=.00012*H,normal,x,y;
   for(let i=0;i<=12;i++){
    const a=i/12,w=mix(u,L.a,a),radius=outer(c,L.s,a,across)+.004*H;
    for(let k=0;k<=12;k++){
     const b=k/12,q=mix(v,B.a,b),delta=radius+radii[k]-dist(w,q);
     if(delta>gap){gap=delta;normal=unit(sub(w,q),rotate(p.pelvis.R,Y));x=a;y=b}
    }
   }
   if(!normal)return;
   const g=legs.map((l,i)=>sign(l.s)*(1-(i?y:x))*dot(normal,R.cross(l.axis,sub(p[l.knee].p,l.h))));
   const denom=g[0]**2+g[1]**2+(.036*H)**2;
   for(const [i,l]of legs.entries()){
    const angle=clamp(l.total+gap*g[i]/denom,-.112,.112)-l.total;
    if(Math.abs(angle)<1e-6)continue;
    const q=R.axis(l.axis,angle),foot=p[l.foot].R;
    R.spin(r,p,l.base,q);orient(r,p,l.foot,foot);
    if(l.fit){
     const f=l.fit;
     f.mid=p[l.knee].p;f.bend=rotate(q,f.bend);
     f.rot1=p[l.base].R;f.rot2=p[l.knee].R
    }
    l.total+=angle
   }
  }
 }
 function figure(d){
  const {H,r,y}=d.context,p=d.p,body=[],head=p.head.p;
  const add=(p,radius,area)=>body.push([p,radius*H,area]);
  for(const [x,z,r0]of [[.007,.035,.104],[-.018,.111,.119],[.066,.048,.062],[.013,-.012,.077]])add(point(p,'head',scale([x,0,z],H)),r0,'face');
  for(const name of ['neck_01','spine_03','spine_02'])add(p[name].p,name==='neck_01'?.091:.16,'chest');
  for(const s of R.sides){
   const a=p['upperarm_'+s].p,b=p['lowerarm_'+s].p,k=p['calf_'+s].p,f=p['foot_'+s].p;
   for(let i=0;i<4;i++)add(mix(a,b,i/4),.097-.004*i,'shoulder');
   for(let i=0;i<=8;i++)add(mix(k,f,i/8),Math.max(.096-i*.0044,shin(d.context,i/8)/H),'leg');
   for(const [x,z,r0]of [[-.02,-.019,.076],[.07,-.039,.078],[.15,-.036,.069]])add(point(p,'foot_'+s,scale([x,0,z],H)),r0,'leg')
  }
  return body
 }
 function armShape(a){
  const {p,context:c}=a.d,{H,r}=c,s=a.s;
  const h=p['hand_'+s].p,e=p['lowerarm_'+s].p,torso=r.envelope?.lowerarm||[.15,.8,.073,.054],out=[];
  for(let i=0;i<=4;i++){
   const t=i/4,w=clamp((t-.15)/.65);
   out.push([mix(e,h,t),clamp(torso[2]*(1-w)+torso[3]*w+.013,.049,.108),t])
  }
  for(const k of R.tips){
   const base=p[k+'_01_'+s],hinge=p[k+'_02_'+s],end=p[k+'_03_'+s];
   if(!base||!hinge)continue;
   out.push([base.p,.028*H,1],[hinge.p,.021*H,1],[end.p,.0195*H,1],[R.fingerTip(r,p,s,k),.016*H,1])
  }
  out.push([mix(h,p['middle_01_'+s]?.p||h,.52),.052*H,1]);
  return out
 }
 // Find a tangent plane that keeps both ends of a relative trajectory on
 // the same side of a contact sphere. This handles a fast pass *between*
 // frames even when neither endpoint intersects. Endpoints already inside
 // are left to the ordinary penetration solver.
 function sweep(x0,y0,x,y,gap,backup){
  const u=sub(x0,y0),q=sub(x,y),v=sub(q,u),speed=dot(v,v);
  if(speed<.0004||dot(u,u)<gap*gap)return;
  const t=-dot(u,v)/speed;
  if(t<.035||t>=1)return;
  const at=vec(u,v,t),depth=gap-len(at);
  if(depth<.0005)return;
  const radial=unit(u),side=unit(R.project(v,radial),unit(R.project(backup,radial),R.perp(radial)));
  const h=clamp(gap/len(u)),normal=vec(scale(radial,h),side,Math.sqrt(1-h*h));
  return {normal,depth,offset:gap-dot(q,normal)}
 }
 function pair(a,b,isBody=false){
  let best=0,n=null,v=0,w=1,m=0,amount=0;
  const own=isBody&&a.d===b.d;
  const history=a.prev&&b.prev;
  if(!isBody){
   const p=a.shape[4][0],q=b.shape[4][0];
   if(dist(p,q)>.78&&(!history||dist(a.prev[4][0],b.prev[4][0])>.78))return
  }
  for(let i=0;i<a.shape.length;i++)for(let j=0;j<b.shape.length;j++){
   const [x,r,t]=a.shape[i],[y,r2,part]=b.shape[j];
   if(own&&part!=='face'&&part!=='leg')continue;
   const gap=r+r2+(isBody?(part==='face'?.019:.011):.012);
   if(history){
    const x0=a.prev[i][0],y0=b.prev[j][0];
    let out=false;
    for(let k=0;k<3;k++){
     const f=x[k]-y[k],g=x0[k]-y0[k];
     if((f>gap&&g>gap)||(f< -gap&&g< -gap)){out=true;break}
    }
    if(out)continue;
    const hit=sweep(x0,y0,x,y,gap,Z);
    if(hit&&hit.depth>best){
     best=hit.depth;amount=hit.offset;n=hit.normal;v=t;w=isBody?0:part;m=part
    }
   }
   const xx=x[0]-y[0];if(xx>gap||xx< -gap)continue;
   const yy=x[1]-y[1];if(yy>gap||yy< -gap)continue;
   const zz=x[2]-y[2];if(zz>gap||zz< -gap)continue;
   const d=Math.sqrt(xx*xx+yy*yy+zz*zz),z=gap-d;
   if(z>best){best=amount=z;n=d>1.e-6?scale([xx,yy,zz],1/d):[0,sign(a.s),0];v=t;w=isBody?0:part;m=part}
  }
  if(best<=.00026)return;
  const share=isBody?1:a.atk&&!b.atk?.28:b.atk&&!a.atk?.72:.5;
  function add(a,t,N,s){
   let normal=N;
   // Approach a face from the front throughout recovery. A hand that
   // would pass behind the face should never be pushed through the hair.
   if(own&&m==='face'&&t>.5){
    const facing=rotate(a.d.p.head.R,X);
    const bias=1-clamp(dot(normal,facing)*2+.12);
    normal=unit(vec(normal,facing,bias*.79))
   }
   const force=Math.min(.086,amount*1.06+.0009)*s;
   a.tip=vec(a.tip,normal,force*(.22+.81*t));a.elbow=vec(a.elbow,normal,force*(1-t)*1.7);
   a.error+=force
  }
  add(a,v,n,share);
  if(!isBody)add(b,w,scale(n,-1),1-share)
 }
 function project(a){
  const {d,s}=a,{p,context:c}=d,{r,arm}=c;
  const key='hand_'+s,u='upperarm_'+s,k='lowerarm_'+s;
  const point=p[key].p,elbow=p[k].p,previous=p[key].R;
  const dir=unit(sub(point,elbow));
  const toward=vec(point,a.tip),offset=sub(toward,p[u].p);
  const target=vec(p[u].p,unit(offset),clamp(len(offset),arm[s]*.282,arm[s]*.997));
  const pole=vec(elbow,a.elbow);
  const seam=!!d.flow?.v?.grounded;
  const fit=R.limb(r,p,s,{target,pole,transport:true,twist:.73,seam,clearance:seam},c.previous[key]);
  c.previous[key]=fit;
  orient(r,p,key,mul(swing(dir,unit(sub(fit.tip,fit.mid))),previous));
  const entry=d.arms[s];
  if(entry){
   entry.goal=target;entry.angle=fit.angle;entry.pole=pole;entry.elbow=fit.mid;entry.wrist=fit.tip;entry.miss=fit.miss;
   const old=d.targets.find(z=>z.part===key);
   if(old)Object.assign(old,fit)
  }
  d.shapes['flex_'+s]=clamp(fit.angle/128);
  d.shapes['lift_'+s]=step(-.24,.122,fit.mid[2]-p[u].p[2])
 }
 function solve(list,frame){
  const people=list.filter(d=>d.directed);
  if(!people.length)return;
  const scene=people.map(d=>{
   kneeroom(d);
   const c=d.context,h=c.spacing4;
   const prior=c.motion&&(h?.frame===frame-1?h.current:h?.frame===frame?h.prior:null);
   return {d,shape:figure(d),prev:prior?.body,prior,current:{},frame}
  });
  const arms=scene.flatMap(({d,prior,current})=>R.sides.filter(s=>{
   const q=d.arms[s]?.cmd;
   return q&&!q.custom&&!q.pin&&!q.surface&&!q.hold
  }).map(s=>({s,d,prev:prior?.[s],current,atk:d.arms[s].cmd.extension>.34})));
  for(let j=0;j<7;j++){
   for(const a of arms){a.shape=armShape(a);a.tip=O;a.elbow=O;a.error=0}
   for(let i=0;i<arms.length;i++){
    const a=arms[i];
    for(const q of scene)pair(a,q,true);
    for(let b=i+1;b<arms.length;b++)pair(a,arms[b])
   }
   let active=false;
   for(const a of arms)if(a.error>.00036){active=true;project(a)}
   if(!active)break
  }
  for(const a of arms)a.current[a.s]=armShape(a);
  for(const {d,prior,current}of scene){
   current.body=figure(d);
   d.context.spacing4={frame,prior,current}
  }
 }
 return {solve,sweep}
})(typeof Rig4!=='undefined'?Rig4:require('./rig.js'));
if(typeof module!=='undefined'&&module.exports)module.exports=Spacing4;

