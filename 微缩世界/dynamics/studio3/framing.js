'use strict';
// Source-time subject tracking. The same frame evaluates identically on an
// interactive seek, a fractional shutter sample, or a resumed render.
const Framing3=(()=>{
 const {FPS,add,sub,mix,turn,scale,clamp,ease}=Studio3;
 const {dot,cross,unit}=ArmLayer;
 const profiles=new WeakMap();
 const average=points=>scale(points.reduce((sum,p)=>add(sum,p),[0,0,0]),1/points.length);
 const at=(rows,f)=>rows[clamp(f,0,rows.length-1)];
 // A symmetric kernel can brake before a fall or sudden stop. Extrapolation
 // uses a short fitted velocity so a shot starting mid-stride has no lurch.
 function smooth(values,sigma){
  const n=values.length,last=n-1,k=Math.min(last,Math.ceil(sigma*2.85));
  if(!k)return values.slice();
  const kernel=Array.from({length:k+1},(_,i)=>Math.exp(-.5*(i/sigma)**2));
  const norm=2*kernel.reduce((s,x)=>s+x,0)-1;
  const radius=Math.min(last,Math.ceil(sigma));
  const start=(values[radius]-values[0])/radius,end=(values[last]-values[last-radius])/radius;
  const sample=j=>j<0?values[0]+start*j:j>last?values[last]+end*(j-last):values[j];
  return values.map((x,i)=>{
   let sum=x;
   for(let j=1;j<=k;j++)sum+=(sample(i-j)+sample(i+j))*kernel[j];
   return sum/norm
  })
 }
 // Cubic interpolation preserves exact source samples and dampens the velocity
 // discontinuity at integer boundaries during slow motion.
 function sample(a,f){
  const i=Math.floor(f),t=f-i,b=a[i],c=at(a,i+1);
  if(!t||i===a.length-1)return b;
  const p=i?a[i-1]:2*b-c,q=i+2<a.length?a[i+2]:2*c-b;
  return b+.5*t*(c-p+t*(2*p-5*b+4*c-q+t*(3*(b-c)+q-p)))
 }
 function probes(actor){
  const rig=actor.body.rig,rows=new PoseRows(actor.clip,rig);
  const h=rig.height||1.8,s=h/1.812;
  const crown=h-(rig.head.head?.[2]??h-.16*s)+
      (!actor.partner&&actor.person.hat&&actor.person.hat!=='none'?.098:.035)*s;
  const points=[];
  for(let side of ['l','r']){
   const ankle='foot_'+side,toe='ball_'+side;
   const offsets=rig.soles?.[side];
   if(offsets?.length&&rig.head[ankle]){
    const extremes=[offsets[0],offsets[0],offsets[0]];
    for(let p of offsets){
     if(p[0]<extremes[0][0])extremes[0]=p;
     if(p[0]>extremes[1][0])extremes[1]=p;
     if(p[2]<extremes[2][2])extremes[2]=p
    }
    for(let p of new Set(extremes)){
     const a=add(rig.head[ankle],p),k=rig.head[toe]&&a[0]>rig.head[toe][0]?toe:ankle;
     points.push([k,sub(a,rig.head[k])])
    }
   }else if(rig.head[ankle])points.push([ankle,[0,0,-.08*s]]);
   for(let part of ['calf','upperarm','lowerarm','hand','middle_03']){
    const k=part+'_'+side;
    if(rig.head[k])points.push([k,part==='middle_03'&&rig.tail?.[k]?sub(rig.tail[k],rig.head[k]):null])
   }
  }
  return f=>{
   const read=rows.read(f),cache=Object.create(null);
   const get=k=>cache[k]??=read(k);
   const point=(k,offset)=>{const t=get(k);return offset?add(t.p,turn(t.R,offset)):t.p};
   const head=rig.head.head?get('head'):{p:add(get('pelvis').p,[0,0,.67*s]),R:[1,0,0,0]};
   const face=offset=>add(head.p,turn(head.R,scale(offset,s)));
   const eyes=rig.head.eye_l&&rig.head.eye_r?mix(get('eye_l').p,get('eye_r').p,.5):face([.077,0,.051]);
   const portrait=[eyes,add(head.p,turn(head.R,[0,0,crown])),face([.067,0,-.107]),
    face([0,.091,.032]),face([0,-.091,.032])];
   const body=portrait.concat([get('pelvis').p],points.map(([k,d])=>point(k,d)));
   return {eyes,portrait,body,base:actor.anchor[f]}
  }
 }
 function measure(actor,pair){
  const tracks=[actor,...(pair?[pair]:[])].map(probes);
  return Array.from({length:actor.clip.length},(_,f)=>{
   const all=tracks.map(fn=>fn(f));
   return {eyes:average(all.map(q=>q.eyes)),sight:all.map(q=>q.eyes),base:average(all.map(q=>q.base)),
           portrait:all.flatMap(q=>q.portrait),body:all.flatMap(q=>q.body)}
  })
 }
 function axes(p){
  const h=Math.cos(p.pitch),B=[Math.cos(p.yaw)*h,Math.sin(p.yaw)*h,Math.sin(p.pitch)];
  const R=unit(cross(scale(B,-1),[0,0,1]));
  return {B,R,U:cross(B,R)}
 }
 // All extrema share one crop and one camera distance for the shot. This is
 // the intersection of perspective projection limits for the head, hands,
 // knees and soles. A single rising wrist must not zoom the camera in and out.
 function fit(rows,aims,mode,lens,basis){
  const {B,R,U}=basis,tx=.434*36/lens.mm,ty=.427*20.25/lens.mm;
  let left=-Infinity,right=Infinity,low=-Infinity,high=Infinity,extra=0;
  for(let i=0;i<rows.length;i++)for(let point of rows[i][mode]){
   const p=sub(point,aims[i]),depth=lens.dist-dot(p,B),x=dot(p,R),y=dot(p,U);
   left=Math.max(left,x-depth*tx);right=Math.min(right,x+depth*tx);
   low=Math.max(low,y-depth*ty);high=Math.min(high,y+depth*ty);
   extra=Math.max(extra,.12-depth)
  }
  extra=Math.max(extra,(left-right)/(2*tx),(low-high)/(2*ty));
  const shift=add(scale(R,clamp(0,left-tx*extra,right+tx*extra)),scale(U,clamp(0,low-ty*extra,high+ty*extra)));
  return {shift,extra,room:Math.max(0,high+ty*extra-dot(shift,U))}
 }
 // Anticipate a camera passing behind a low set piece. Compute one vertical
 // clearance for the entire path, never a per-frame dodge. Only use spare
 // headroom. Tall walls, moving props and keyed compositions are intentional.
 function clearance(doc,rows,aims,basis,distance,shift,room){
  if(room<.001||basis.B[2]<0)return 0;
  const boxes=[];
  for(const o of doc.units){
   if(!o.visible||o.hidden||o.keys?.length||o.mode!=='static'||!['box','crate','platform'].includes(o.kind))continue;
   const a=o.yaw*Math.PI/180;
   boxes.push({p:o.position,half:scale(o.size,.5),cos:Math.cos(a),sin:Math.sin(a)})
  }
  if(!boxes.length)return 0;
  const reach=add(shift,scale(basis.B,distance));
  let rise=0;
  for(let i=0;i<rows.length;i++){
   const eye=add(aims[i],reach);
   for(const subject of rows[i].sight){
    const [u,v,w]=sub(eye,subject);
    for(const {p,half,cos,sin} of boxes){
     const top=p[2]+half[2]+.055,base=p[2]-half[2];
     if(Math.min(eye[2],subject[2])>=top||Math.max(eye[2],subject[2])<base)continue;
     const x=subject[0]-p[0],y=subject[1]-p[1];
     let lo=0,hi=1;
     for(let axis=0;axis<2;axis++){
      const a=axis?y*cos-x*sin:x*cos+y*sin;
      const b=axis?v*cos-u*sin:u*cos+v*sin;
      const width=half[axis]+.043;
      if(Math.abs(b)<1e-9){if(Math.abs(a)>width)hi=-1;continue}
      const left=(-width-a)/b,right=(width-a)/b;
      lo=Math.max(lo,Math.min(left,right));hi=Math.min(hi,Math.max(left,right))
     }
     if(hi<=lo||lo<.09||subject[2]+hi*w<base)continue;
     const lift=(top-subject[2])/lo-w;
     if(lift>0&&lift<=room)rise=Math.max(rise,lift)
    }
   }
  }
  return rise
 }
 // Constrain the smoothed correction to zero at every authored camera key.
 // Subtracting a smooth residual keeps the original interpolation, azimuth,
 // dolly and lens intact and avoids toggling the stabilizer on individual frames.
 function pin(values,keys){
  if(!keys.length)return values;
  let i=0;
  return values.map((v,f)=>{
   while(i+1<keys.length&&keys[i+1].frame<=f)i++;
   const a=keys[i].frame,b=keys[i+1]?.frame??a;
   const t=b===a?0:ease((f-a)/(b-a));
   return v-(values[a]+(values[b]-values[a])*t)
  })
 }
 function solve(stage,rows){
  const c=stage.doc.camera,mode=c.framing,portrait=mode==='portrait';
  const n=rows.length,keys=stage.track.points.filter(k=>k.frame<n);
  const authored=keys.length>0;
  const poses=rows.map((_,i)=>stage.pose(i)),basis=poses.map(axes);
  const weight=c.tracking;
  const base=rows.map(x=>x.base);
  const motion=[0,1,2].map(j=>smooth(base.map(p=>p[j]),FPS*(j===2?.39:.213)));
  const stable=rows.map((r,i)=>motion.map(a=>a[i]));
  const face=portrait?[0,1,2].map(j=>smooth(rows.map(r=>r.eyes[j]),FPS*.172)):null;
  const delta=rows.map((r,i)=>{
   const p=poses[i],{R,U}=basis[i];
   let change=sub(stable[i],r.base);
   const width=36*p.dist/p.mm,height=width*9/16;
   const tight=1.-ease((height-.67)/1.64);
   if(portrait){
    // A head leaning toward the lens should pull focus, not yank the whole
    // background backward. Follow its movement only in the image plane.
    const target=face.map((v,k)=>base[0][k]+v[i]-v[0]);
    const drift=sub(target,stable[i]);
    const dx=dot(drift,R)*(.18+.636*tight),dy=dot(drift,U)*(.035+.863*tight);
    change=add(change,add(scale(R,dx),scale(U,dy)))
   }
   if(!authored){
    // Lead only in screen space. A runner approaching the lens should not
    // push the camera backward. Retain room already provided by the operator.
    const advance=dot(sub(at(stable,i+3),at(stable,i-3)),R)*FPS/
                    (Math.min(n-1,i+3)-Math.max(0,i-3)||1);
    const lead=(portrait?.041:.105)*width*Math.tanh(advance/(portrait?1.5:1.72));
    const reserve=dot(p.pan,R);
    const value=lead*(1.-ease(Math.abs(reserve)/(.106*width)));
    change=add(change,scale(R,value));
    if(portrait){
     const start=sub(rows[0].eyes,add(base[0],p.pan));
     const x=dot(start,R),y=dot(start,U);
     const dx=x-clamp(x,-.034*width,.034*width),dy=y-clamp(y,.081*height,.225*height);
     change=add(change,scale(add(scale(R,dx),scale(U,dy)),tight))
    }
   }
   return change
  });
  const corrections=[0,1,2].map(k=>pin(delta.map(p=>p[k]),keys));
  const anchors=rows.map((r,i)=>add(mix(base[0],r.base,weight),scale(corrections.map(v=>v[i]),weight)));
  const aims=anchors.map((p,i)=>add(p,poses[i].pan));
  const fitResult=authored?{shift:[0,0,0],extra:0}:fit(rows,aims,mode,poses[0],basis[0]);
  const shift=scale(fitResult.shift,weight),extra=weight*fitResult.extra;
  if(!authored){
   const distance=poses[0].dist+extra;
   const room=Math.min(.117*distance*20.25/poses[0].mm,fitResult.room)*weight;
   shift[2]+=clearance(stage.doc,rows,aims,basis[0],distance,shift,room)
  }
  const path=[0,1,2].map(k=>anchors.map(v=>v[k]+shift[k]));
  const depth=smooth(rows.map((v,i)=>dot(sub(add(aims[i],shift),v.eyes),basis[i].B)-.011),FPS*(portrait?.062:.153));
  const automatic=f=>Math.max(.075,poses[f].dist+extra+depth[f]);
  // Zero denotes automatic focus. Interpolate a focus pull to the measured
  // subject distance, never to the optical centre of the camera.
  function focus(f,p){
   const auto=Math.max(.075,p.dist+extra+sample(depth,f));
   if(!p.focus||!authored)return p.focus||auto;
   const i=keys.findIndex(k=>k.frame>=f);
   if(i<=0)return p.focus;
   const a=keys[i-1].frame,b=keys[i].frame;
   if(poses[a].focus&&poses[b].focus)return p.focus;
   const w=ease((f-a)/(b-a));
   return (poses[a].focus||automatic(a))*(1-w)+(poses[b].focus||automatic(b))*w
  }
  const locked=new Set(keys.map(k=>k.frame));
  return (f,p,cam)=>{
   const distance=focus(f,p);
   if(locked.has(f))return {...cam,focus:distance};
   const aim=add(p.pan,path.map(v=>sample(v,f)));
   const eye=add(aim,scale(axes(p).B,p.dist+extra));
   return {...cam,eye,aim,shadow:aim,focus:distance,span:clamp((p.dist+extra)*1.1,3.75,37)}
  }
 }
 function prepare(stage){
  const c=stage.doc.camera;
  if(!['portrait','body'].includes(c.framing)||!(c.tracking>0))return null;
  const actor=stage.nodes.get(c.anchor);
  if(!actor)return null;
  const pair=stage.actors.find(a=>a.person.id===c.anchor&&a.partner);
  let path;
  return (frame,p,cam)=>{
   if(!path){
    let entry=profiles.get(actor);
    if(!entry||entry.pair!==pair){
     entry={pair,rows:measure(actor,pair)};profiles.set(actor,entry)
    }
    const key=JSON.stringify(c);
    if(entry.key!==key){entry.path=solve(stage,entry.rows);entry.key=key}
    path=entry.path
   }
   return path(frame,p,cam)
  }
 }
 return {prepare}
})();
