'use strict';
// Editable Z-up test bed. Sole presses are sparse, timed changes in Ground's
// own grid. Rigid impacts and the rolling gauge are solved by the same world.
const Terrain3=(()=>{
 const CENTER=[3.8,0],SIZE=[10.8,3.6],DEPTH=.32,SPACING=.033;
 const params={
  sink:['脚印沉陷','cm',0,5,.1,3.1],
  hardness:['土体硬度','×',.5,2.5,.05,1],
  rim:['坑缘堆积','%',0,60,1,32],
  mass:['落球质量','kg',0,48,1,19],
  x:['落点 X','m',-.55,6.45,.01,2.72],
  y:['落点 Y','m',-1.12,1.12,.01,-.76],
  height:['落下高度','m',.35,2.6,.05,1.62],
  delay:['释放时间','s',0,3.5,.05,.85],
  probe:['测量球初速','m/s',0,2.4,.05,1.15]
 };
 const WEIGHT='soil-weight',GAUGE='soil-gauge';
 const clamp=(x,a=0,b=1)=>Math.max(a,Math.min(b,x));
 const smooth=t=>{t=clamp(t);return t*t*(3-2*t)};
 const round=x=>Math.round(1e6*x)*1e-6;
 const settings=doc=>Object.fromEntries(Object.entries(params).map(([k,v])=>[k,doc.stage?.[k]??v[5]]));
 function preset(doc){
  const actor=Studio3.actor('crew','walk',[0,0,0],'试验员');
  Object.assign(actor,{id:'actor1',hat:'safety',reaction:'step',second:0});
  doc.units=[actor];doc.stage=settings(doc);
  Object.assign(doc.camera,{anchor:'actor1',yaw:-72*Studio3.rad,pitch:27*Studio3.rad,
   dist:6.55,mm:46,pan:[.27,-.12,.68],fstop:5.2,scale:5.4,tracking:1,focus:0,keys:[]});
  doc.frame=Math.min(54,doc.frames-1);
  return doc
 }
 // A convex support contour rather than an axis-aligned oval. World-space
 // points follow the shoe and the rotating toe in the source performance.
 function outline(points){
  const ordered=points.slice().sort((p,q)=>p[0]-q[0]||p[1]-q[1]);
  function half(order){
   const result=[];
   for(let p of order){
    while(result.length>1){
     const a=result.at(-2),b=result.at(-1);
     if((b[0]-a[0])*(p[1]-a[1])>(b[1]-a[1])*(p[0]-a[0]))break;
     result.pop()
    }
    result.push(p)
   }
   result.pop();return result
  }
  const poly=half(ordered).concat(half(ordered.reverse()));
  return poly.map(([x,y],k)=>{
   const p=poly[(k+1)%poly.length],dx=p[0]-x,dy=p[1]-y,len=Math.hypot(dx,dy)||1;
   return [dy/len,-dx/len,(dx*y-dy*x)/len]
  })
 }
 function footprint(actor,rows,e,frame){
  const {turn,add,sub}=Studio3,{rig}=actor.body,s=e.side,sole=rig.soles[s];
  const key='foot_'+s,ball='ball_'+s;
  const pivot=sub(rig.head[ball],rig.head[key]);
  const support=actor.base.info.support?.[s]?.find(([a,b])=>frame>=a-1&&frame<b);
  // Select the loaded part of the stance, not the pitched heel-strike pose.
  const last=support?Math.min(support[1]-1,frame+6):frame+3;
  let best=null;
  for(let f=Math.max(frame,support?.[0]??frame);f<=Math.min(last,actor.base.length-1);f++){
   const get=rows.read(f),foot=get(key),toe=get(ball),axis=turn(foot.R,[1,0,0]);
   const pts=sole.map(point=>{
    const a=add(foot.p,turn(foot.R,point));
    if(!rig.toe_flex)return a;
    const b=add(toe.p,turn(toe.R,sub(point,pivot)));
    const w=smooth((point[0]/Math.max(.025,pivot[0])-.581)/.692);
    return a.map((v,i)=>v+(b[i]-v)*w)
   });
   const z=pts.map(p=>p[2]),floor=Math.min(...z);
   const score=Math.max(...z)-floor+Math.abs(floor)+Math.abs(frame+3-f)*.0009;
   if(!best||score<best.score)best={score,pts,axis,floor}
  }
  if(!best||best.floor>.076||best.floor<-.11)return;
  const {pts,axis}=best,x=pts.map(p=>p[0]),y=pts.map(p=>p[1]);
  const l=Math.hypot(axis[0],axis[1])||1,dx=axis[0]/l,dy=axis[1]/l;
  const span=pts.map(p=>dx*p[0]+dy*p[1]),lo=Math.min(...span),hi=Math.max(...span);
  if(hi-lo<.045)return;
  const bounds=[Math.min(...x),Math.max(...x),Math.min(...y),Math.max(...y)];
  const pos=[.5*(bounds[0]+bounds[1]),.5*(bounds[2]+bounds[3]),0].map(round);
  return {planes:outline(pts),dx,dy,lo,len:hi-lo,bounds,pos,last}
 }
 function elevated(doc,[x,y]){
  return doc.units.some(u=>{
   if(u.kind!=='platform'||u.visible===false||u.hidden||u.position[2]+u.size[2]*.5<.001)return false;
   const a=u.yaw*Studio3.rad,c=Math.cos(a),s=Math.sin(a),dx=x-u.position[0],dy=y-u.position[1];
   return Math.abs(dx*c+dy*s)<=u.size[0]*.5&&Math.abs(dy*c-dx*s)<=u.size[1]*.5
  })
 }
 function stamp(t,sole,depth,id,actor,e,frame,fps,frames){
  const [w,h]=t.size,n=t.nx,m=t.ny,dx=w/(n-1),dy=h/(m-1);
  const x0=t.center[0]-.5*w,y0=t.center[1]-.5*h,cell=Math.max(dx,dy);
  const edge=.58*cell,lip=1.48*cell,band=1.57*cell,pad=lip+band;
  const {planes,bounds:[a,b,c,d],pos}=sole;
  const firstX=Math.max(1,Math.floor((a-x0-pad)/dx)),lastX=Math.min(n-2,Math.ceil((b-x0+pad)/dx));
  const firstY=Math.max(1,Math.floor((c-y0-pad)/dy)),lastY=Math.min(m-2,Math.ceil((d-y0+pad)/dy));
  const loadFrame=Math.min(frame+3,sole.last,frames-1),gradual=loadFrame>frame;
  const patches=gradual?[[],[]]:[[]],peaks=[0,0],loss=[0,0],berm=[];
  let ridge=0;
  for(let j=firstY;j<=lastY;j++)for(let i=firstX;i<=lastX;i++){
   const x=x0+i*dx,y=y0+j*dy,k=j*n+i;
   let dist=-Infinity;
   for(let [u,v,l] of planes)dist=Math.max(dist,u*x+v*y+l);
   if(dist>=pad)continue;
   if(dist>=lip){
    const w=Math.sin(Math.PI*(dist-lip)/band)**2;
    berm.push([k,w]);ridge+=w;continue
   }
   const f=clamp((x*sole.dx+y*sole.dy-sole.lo)/sole.len);
   const arch=Math.exp(-((f-.42)**2)/.011);
   const pressure=(1-.17*arch)*(1-.055*Math.sin(f*4*Math.PI)**2);
   const drop=depth*pressure*(1-smooth((dist-edge)/(lip-edge)));
   const heel=gradual?.81-.61*smooth((f-.16)/.6):1;
   for(let p=0;p<patches.length;p++){
    const z=round(drop*(p?1-heel:heel));
    if(z<.00002)continue;
    patches[p].push(k,-z);peaks[p]=Math.max(peaks[p],z);loss[p]+=z
   }
  }
  for(let p=0;p<patches.length;p++){
   const edits=patches[p];
   if(!edits.length)continue;
   for(const [k,w]of berm){
    const z=round(Math.min(peaks[p]*.27,w*loss[p]*t.rim/Math.max(ridge,1)));
    if(z>=.00002)edits.push(k,z)
   }
   t.presses.push({second:(p?loadFrame:frame)/fps,position:pos,edits,kind:'sole',actor,id,side:e.side,
    phase:p?'plant':'heel',radius:sole.len*.5,depth:peaks[p],volume:round(loss[p]*dx*dy)})
  }
 }
 function pressFeet(t,cfg,actors,doc){
  if(!cfg.sink)return;
  const fps=Studio3.FPS;
  for(const actor of actors){
   const {person,base,body}=actor;
   if(person.hidden||person.visible===false||!body?.rig?.soles||!base?.solved)continue;
   const rows=new PoseRows(base,body.rig),seen=new Set();
   for(const e of base.events){
    if(e.type!=='footstep'||!['l','r'].includes(e.side))continue;
    const frame=Math.round(Number.isFinite(e.second)?e.second*fps:e.frame);
    if(!Number.isInteger(frame)||frame<0||frame>=doc.frames||frame>=base.length)continue;
    const id=[person.id,actor.partner?1:0,e.side,frame].join('.');
    if(seen.has(id))continue;seen.add(id);
    const sole=footprint(actor,rows,e,frame);
    if(!sole||elevated(doc,sole.pos))continue;
    const weight=clamp(.84+.46*(e.strength??.35),.78,1.36);
    const depth=Math.min(.055,.01*cfg.sink*weight/Math.sqrt(cfg.hardness));
    stamp(t,sole,depth,id,person.id,e,frame,fps,doc.frames)
   }
  }
  t.presses.sort((a,b)=>a.second-b.second)
 }
 function scene(doc,actors=[]){
  const cfg=settings(doc),{x,y,height,delay,mass,hardness,probe}=cfg;
  const t={id:'terrain',center:CENTER.slice(),size:SIZE.slice(),base:0,depth:DEPTH,spacing:SPACING,
   nx:Math.ceil(SIZE[0]/SPACING)+1,ny:Math.ceil(SIZE[1]/SPACING)+1,presses:[],
   material:'sand',color:0xc39460,friction:.79,restitution:.092,rim:cfg.rim*.01,
   resistance:9*hardness,compliance:.00092/hardness,maxRadius:.53};
  pressFeet(t,cfg,actors,doc);
  // Give the first sphere enough angular momentum to clear its own dent.
  // Compensating for free-flight time keeps X as the desired contact point.
  const props=[],r=.243,speed=2.34,flight=Math.sqrt(2*height/9.81);
  if(mass>0)props.push({id:WEIGHT,shape:'ball',radius:r,mass,material:'rubber',color:0xeb7128,
   position:[x+speed*flight,y,height+r],velocity:[-speed,0,0],omega:[0,-speed/r,0],activate:delay,
   friction:.77,restitution:.24,linearDamping:.075,angularDamping:.31});
  // The second sphere starts on the bed. No keys are injected into its path.
  // With mass=0 the same probe can run over a pristine surface for comparison.
  if(probe>0){
   const g=.102;
   props.push({id:GAUGE,shape:'ball',radius:g,mass:.78,material:'rubber',color:0x22a59c,
    position:[x+1.17,y,g+.002],velocity:[-probe,0,0],omega:[0,-probe/g,0],
    activate:delay+flight+.21,friction:.48,restitution:.09,linearDamping:.08,angularDamping:.21})
  }
  const rail=(id,position,size)=>({id,position,size,shape:'box',material:'concrete',walkable:false,color:0x586768,round:.007});
  const statics=[rail('soil-start',[-1.64,0,-.06],[.08,3.62,.56]),rail('soil-end',[9.24,0,-.06],[.08,3.62,.56]),
                 rail('soil-back',[3.8,1.85,-.17],[10.8,.09,.34])];
  return {fps:Studio3.FPS,duration:doc.frames/Studio3.FPS,sub:5,ground:-.35,terrain:t,props,statics,panels:[],water:[],cloths:[]}
 }
 function report(stage){
  const scene=stage?.data?.scene??stage?.scene??stage,t=scene?.terrain;
  if(!t)return {};
  const soles=new Set(),a=new Map(),b=new Map(),total=new Map();
  let count=0,peak=0,pit=0,rise=0;
  for(const mark of t.stamps){
   const foot=mark.kind==='sole',set=foot?a:b;
   if(foot)soles.add(mark.id);else count++;
   for(let i=0;i<mark.edits.length;i+=2){
    const k=mark.edits[i],v=mark.edits[i+1],z=(set.get(k)||0)+v;
    set.set(k,z);total.set(k,(total.get(k)||0)+v);
    if(foot)peak=Math.max(peak,-z);else pit=Math.max(pit,-z);
    rise=Math.max(rise,total.get(k))
   }
  }
  const cm=z=>(100*z).toFixed(1)+' cm';
  const out={'鞋印':soles.size+' 枚','脚印最深':cm(peak),'撞击压坑':count+' 次','撞坑最深':cm(pit),'坑缘隆起':cm(rise)};
  const probe=scene.props?.find(p=>p.id===GAUGE);
  if(probe){
   let low=0;
   for(let [time,x,y,z]of probe.keys||[]){
    if(time<probe.activate||Math.abs(x-t.center[0])>t.size[0]*.5-probe.radius||Math.abs(y-t.center[1])>t.size[1]*.5-probe.radius)continue;
    low=Math.max(low,probe.radius-z)
   }
   out['测量球下沉']=cm(low)
  }
  return out
 }
 return {params,preset,scene,report,DEPTH}
})();
