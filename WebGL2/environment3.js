'use strict';
// Metres, seconds, Z up. The same plain configurations are accepted by the
// offline Worker and by the headless stage. Presets contain no keyframed failures.
const Environment3=(()=>{
 const clamp=(n,a,b)=>Math.max(a,Math.min(b,n));
 const add=(a,b)=>[a[0]+b[0],a[1]+b[1],a[2]+b[2]],sub=(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]];
 const turn=([d,a,b,c],[x,y,z])=>{
  const u=2*(b*z-c*y),v=2*(c*x-a*z),w=2*(a*y-b*x);
  return [x+d*u+b*w-c*v,y+d*v+c*u-a*w,z+d*w+a*v-b*u]
 };
 const inverse=([d,a,b,c])=>[d,-a,-b,-c];
 function pose(keys,time){
  let i=0,j=keys.length-1;
  if(time<=keys[0][0])return keys[0].slice(1);
  if(time>=keys[j][0])return keys[j].slice(1);
  while(j-i>1){let k=(i+j)>>1;if(time<keys[k][0])j=k;else i=k}
  const a=keys[i],b=keys[j],f=(time-a[0])/(b[0]-a[0]);
  const p=a.slice(1).map((n,k)=>n+f*(b[k+1]-n));
  const t=Math.hypot(...p.slice(3));for(let k=3;k<7;k++)p[k]/=t;
  return p
 }
 function deck({x=2.33,y=.05,z=0,width=1.8,length=1.25,drop=.30,at=1.655,load=1,strength=1,water=false,fps=30,duration=6.1}={}){
  const W=clamp(width,.6,4),L=clamp(length,.45,4),D=clamp(drop,.14,1.6),h=.052,n=Math.max(3,Math.round(L/.185));
  const panels=[],statics=[],props=[];
  // Keep the calibrated dead load in every preset. Lowering the live load
  // threshold alone must not produce a collapse in an empty walkway.
  const seat=(id,side,ratio)=>({on:id,side,capacity:(L-.011)*W*h*365*.5+strength*ratio,yieldTime:.0105,travel:.015});
  for(let sign of [-1,1]){
   const edge=x+sign*L*.5,wall=y+sign*(W*.5+.041),id=sign<0?'near':'far';
   const extent=Math.max(7.4,sign<0?edge+1.25:9.45-edge);
   statics.push(
    {id:'path-'+id,position:[edge+sign*extent*.5,y,z-D*.5],size:[extent,W+.164,D],color:0x717e88,walkable:true,stepTolerance:.006,round:.004},
    {id:'joist-'+id,position:[x,wall,z-.101],size:[L-.008,.056,.091],color:0x335560,walkable:false,round:.004}
   );
   panels.push({id:'rail-'+id,center:[x,wall,z-.027],size:[L-.009,.054],depth:.076,
    u:[1,0,0],v:[0,0,1],material:'timber',layout:'strips',anchors:['left','right'],block:[L/3,.054],
    strength:3,color:0xe59d3c,walkable:false,seed:52+sign});
   // Small painted markers alongside the gap are outside the walking surface.
   for(let i=0;i<3;i++)for(let end of [-1,1])statics.push({id:'mark-'+id+'-'+end+'-'+i,
    position:[edge+sign*.049,y+end*(W*.5-.063-.134*i),z+.0009],
    size:[.061,.097,.005],walkable:false,round:.001,color:0xe8ab51})
  }
  const piece={id:'deck',center:[x,y,z-h*.5],size:[L-.011,W],u:[1,0,0],v:[0,1,0],depth:h,walkable:true,
   material:'timber',layout:'strips',block:[(L-.011)/n,W],joint:.004,density:365,anchors:['bottom','top'],seed:907,
   strength:strength*.95,color:0xb67d47,powder:.51,
   bearings:[seat('rail-near','bottom',27),seat('rail-far','top',52)]};
  panels.push(piece);
  const config={fps,duration,sub:6,ground:z-D,props,panels,statics,
   loads:[{panel:'deck',position:[x,y,z],second:at,duration:.25,ramp:.024,mass:78*load}]};
  if(water){
   const depth=clamp(D*.294,.048,.167);
   piece.hydroHull=true;
   const channel=L+.057,long=W+2.38,lip=depth+.066,base=z-D;
   config.water=[{id:'channel',size:[channel,long],center:[x,y],level:base+depth,depth,drag:4.06,
      coupled:{spacing:.049,damping:1.85,returnFlow:.61}}];
   // Steel flashings around the visible channel ends. The middle remains
   // open for the plank's full travel.
   for(let end of [-1,1]){
    const edge=y+end*(long/2+.034);
    statics.push({id:'sill-'+end,size:[channel+.136,.068,lip],position:[x,edge,base+lip*.5],
      color:0x3c545b,round:.006,walkable:false});
    const span=(long-W)*.5-.082;
    for(let side of [-1,1]){
     const cx=x+side*(channel/2+.034),cy=y+end*(long*.5-span*.5);
     statics.push({id:'channel-'+end+'-'+side,size:[.068,span,lip],position:[cx,cy,base+lip*.5],
        color:0x446471,round:.005,walkable:false},
       {id:'stop-'+end+'-'+side,size:[.095,.112,.018],position:[cx,edge,base+lip+.009],
        color:0xe5a951,round:.005,walkable:false})
    }
   }
  }
  return config
 }
 function inside(poly,x,y){
  for(let i=0,j=poly.length-1;i<poly.length;j=i++){
   const a=poly[j],b=poly[i];
   if((b[0]-a[0])*(y-a[1])-(b[1]-a[1])*(x-a[0]) < -1e-6)return false
  }
  return true
 }
 // Each replay owns its own immutable spatial index. Moving contacts sample
 // an authored pose at the requested time, so scrubbing never mutates a grid.
 const cache=new WeakMap();
 const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
 const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
 function soilSampler(item){
  // Index edits by vertex. Match Rapier and TriangleSurface's actual
  // triangles (the lower-left to upper-right diagonal), not a fitted plane.
  const {nx,ny,center,size,base,heights}=item;
  const x0=center[0]-.5*size[0],y0=center[1]-.5*size[1];
  const dx=(nx-1)/size[0],dy=(ny-1)/size[1],changes=new Map();
  for(let {second,edits}of item.stamps||[]){
   for(let k=0;k<edits.length;k+=2){
    const ix=edits[k];
    let path=changes.get(ix);
    if(!path)changes.set(ix,path=[]);
    path.push(second,(path.at(-1)??heights?.[ix]??base)+edits[k+1])
   }
  }
  function height(ix,t){
   const path=changes.get(ix);
   if(!path)return heights?.[ix]??base;
   let a=0,b=path.length/2;
   while(a<b){let i=(a+b)>>1;if(path[i*2]<=t+1e-7)a=i+1;else b=i}
   return a?path[2*a-1]:heights?.[ix]??base
  }
  return (x,y,t)=>{
   const a=(x-x0)*dx,b=(y-y0)*dy;
   if(a<0||a>nx-1||b<0||b>ny-1)return -Infinity;
   const col=Math.min(Math.floor(a),nx-2),row=Math.min(Math.floor(b),ny-2);
   const k=row*nx+col,s=a-col,u=b-row;
   return height(k,t)*(1-Math.max(s,u))+height(k+nx+1,t)*Math.min(s,u)+
          Math.abs(s-u)*height(k+(s>u?1:nx),t)
  }
 }
 function planes(cell){
  const out=[];
  for(const loop of cell.faces){
   const a=cell.vertices[loop[0]],b=cell.vertices[loop[1]],c=cell.vertices[loop[2]];
   let n=cross(sub(b,a),sub(c,a));
   if(dot(n,a)<0)n=n.map(v=>-v);
   out.push([...n,dot(n,a)])
  }
  return out
 }
 function patch(item,cell=null){
  let p0=cell?add(item.center,turn(item.rotation,cell.center)):item.position;
  let q0=item.rotation??[1,0,0,0];
  const keys=cell?cell.keys:item.keys;
  const path=keys?.length?keys:null;
  const poly=cell?.poly,faces=cell?.vertices?planes(cell):null;
  const half=cell?.vertices?0:.5*(cell?item.depth:item.size[2]);
  const seam=item.stepTolerance??0;
  const box=cell?null:item.size,l=box?box[0]*.5+seam:0,b=box?box[1]*.5+seam:0;
  let minX=-Infinity,maxX=Infinity,minY=-Infinity,maxY=Infinity;
  if(path){
   const radius=faces?Math.max(...cell.vertices.map(p=>Math.hypot(...p))):
        box?Math.hypot(l,b,half):Math.max(...poly.map(v=>Math.hypot(...v,half)));
   minX=maxX=p0[0];minY=maxY=p0[1];
   for(let a of path){minX=Math.min(minX,a[1]);maxX=Math.max(maxX,a[1]);minY=Math.min(minY,a[2]);maxY=Math.max(maxY,a[2])}
   minX-=radius;maxX+=radius;minY-=radius;maxY+=radius
  }
  if(!path&&box&&q0[1]===0&&q0[2]===0&&q0[3]===0){
   const x0=p0[0]-l-1e-6,x1=p0[0]+l+1e-6,y0=p0[1]-b-1e-6,y1=p0[1]+b+1e-6;
   const z=p0[2]+half;
   return (x,y)=>x>=x0&&x<=x1&&y>=y0&&y<=y1?z:-Infinity
  }
  let last=null,p=p0,q=q0,n=turn(q,[0,0,1]),qi=inverse(q);
  return (x,y,t)=>{
   if(x<minX||x>maxX||y<minY||y>maxY)return -Infinity;
   if(path&&t!==last){
    last=t;
    if(t>=path[0][0]){const a=pose(path,t);p=a.slice(0,3);q=a.slice(3)}
    else{p=p0;q=q0}
    n=turn(q,[0,0,1]);qi=inverse(q)
   }
   const rx=x-p[0],ry=y-p[1];
   if(faces){
    // Clip a vertical ray against the convex cell. Vertices are in the
    // unbroken coordinate system, so a hairline seam is still walkable.
    const origin=turn(qi,[rx,ry,0]),dir=turn(qi,[0,0,1]);
    let lo=-Infinity,hi=Infinity;
    for(let f of faces){
     const d=dot(f,dir),k=f[3]-dot(f,origin);
     if(d>1e-10)hi=Math.min(hi,k/d);
     else if(d< -1e-10)lo=Math.max(lo,k/d);
     else if(k< -1e-9)return -Infinity;
     if(lo>hi+1e-7)return -Infinity
    }
    return Number.isFinite(hi)?p[2]+hi:-Infinity
   }
   if(Math.abs(n[2])<.42)return -Infinity;
   const height=((n[2]<0?-half:half)-n[0]*rx-n[1]*ry)/n[2];
   const local=turn(qi,[rx,ry,height]);
   return (box?Math.abs(local[0])<=l+1e-6&&Math.abs(local[1])<=b+1e-6:
           inside(poly,local[0],local[1]))?p[2]+height:-Infinity
  }
 }
 function reindex(scene){
  const rows=[];
  const record=(s,c,read)=>rows.push({id:s.id,cell:c?.id??null,release:c?.release??null,read});
  for(let s of scene.statics||[])if(s.walkable!==false&&(!s.shape||s.shape==='box'))record(s,null,patch(s));
  if(scene.terrain)record(scene.terrain,null,soilSampler(scene.terrain));
  for(let s of scene.panels||[]){
   if(s.walkable===false||s.walkable!==true&&(s.layout==='solid'||Math.abs(turn(s.rotation,[0,0,1])[2])<.42))continue;
   for(let c of s.cells)record(s,c,patch(s,c))
  }
  for(let s of scene.props||[])if(s.walkable&&(!s.shape||s.shape==='box'))record(s,null,patch(s));
  cache.set(scene,rows);return rows
 }
 function support(scene,{x,y,z=Infinity,id=null},time=0){
  let best=null,level=-Infinity;
  for(let row of cache.get(scene)??reindex(scene)){
   if(id!==null&&row.id!==id)continue;
   const h=row.read(x,y,time);
   if(h>z+.075||h<level||!Number.isFinite(h))continue;
   best=row;level=h
  }
  const release=best?.release??null;
  return {id:best?.id??null,cell:best?.cell??null,release,level,valid:!!best,stable:!!best&&(release===null||time<release)}
 }
 function surface(scene,x,y,time=0){
  const rows=cache.get(scene)??reindex(scene);
  let level=-Infinity;
  for(let i=0;i<rows.length;i++){
   const h=rows[i].read(x,y,time);
   if(h>level)level=h
  }
  return Number.isFinite(level)?level:0
 }
 function tower({floors=3,mass=90,strength=1,delay=.35,speed=4.9,seed=834,side=-.06,fps=30,duration=4.0}={}){
  const n=Math.round(clamp(floors,1,5)),w=2.14,d=1.36,h=.895,t=.074,l=.094;
  // The floor hangs between two distinct ledgers instead of intersecting
  // their collision volumes. Its weight crosses the outlined edge joints.
  const span=w-2*l-.013;
  const panels=[],statics=[];
  const props=[{id:'roller',shape:'ball',radius:.28,position:[-3.64,side,.282],mass,
    velocity:[speed,0,0],omega:[0,speed/.28,0],activate:delay,friction:.674,restitution:.092,
    material:'rubber',color:0xee962c}];
  const deckMass=span*d*t*274;
  const wall=h+t,sideMass=d*wall*l*291;
  for(let k=0;k<n;k++){
   const base=k*(h+t+.006),index=k+1;
   const carried=deckMass+(n-index)*(deckMass+2*sideMass);
   const level='floor-'+index;
   const supports=[];
   for(let sign of [-1,1]){
    const label=sign<0?'left':'right',id=label+'-'+index;
    const side={id,center:[sign*(w-l)/2,0,base+wall/2+.003],size:[d,wall],depth:l,
     u:[0,1,0],v:[0,0,1],seed:seed+index*19+sign,material:'brick',density:291,
     block:[.459,.228],strength,pinStrength:1.82,color:k===0?0xc47c52:k%2?0xe1cfae:0x93b1ab,
     powder:.54,rank:index};
    if(k)side.bearings=[{on:'floor-'+k,side:'bottom',travel:.027}];
    panels.push(side);
    supports.push({on:id,side:label,capacity:carried*.696*clamp(1+(strength-1)*.3,.83,1.3),travel:.024,yieldTime:.026})
   }
   panels.push({id:level,center:[0,0,base+h+t*.5+.006],size:[span,d],depth:t,
      u:[1,0,0],v:[0,1,0],material:'concrete',density:274,pieces:12,
      anchors:['left','right'],bearings:supports,seed:seed+index*41,
      strength:strength*1.3,pinStrength:2.33,powder:.48,color:0x5a848a,walkable:true,rank:index});
   const label='case-'+index;
   props.push({id:label,position:[(k%2?-1:1)*.318,-.179,base+h+t+.194],size:[.568,.484,.365],
        mass:9,material:'resin',color:k%2?0xe79539:0x21797c,friction:.567,round:.011})
  }
  return {fps,duration:Math.max(duration,delay+2.8),sub:5,iterations:5,panels,props,statics}
 }
 function tank({mass=28,height=1.65,depth=.55,returnFlow=1,exchange=1,delay=.25,spacing=.052,fps=30,duration=4.2}={}){
  const w=3.7,h=2.3,L=clamp(depth,.24,1.18),z=L+.178;
  const water=[{id:'basin',center:[0,0],size:[w,h],level:L,depth:L,drag:2.22,
   coupled:{spacing,damping:1.11,returnFlow,exchange}}];
  const statics=[],props=[
   {id:'sinker',material:'rubber',shape:'ball',position:[-.91,.023,L+Math.max(.252,height)],radius:.229,mass,
    activate:delay,friction:.719,restitution:.103,color:0xea9032},
   {id:'float',material:'resin',position:[.72,.07,L],size:[.578,.406,.237],mass:.578*.406*.237*500,round:.013,
    color:0xf3b440,restitution:.096}
  ];
  for(let side of [-1,1]){
   const tint=0x496c76;
   statics.push({position:[side*(w*.5+.036),0,z/2],size:[.072,h+.144,z],color:tint,round:.009},
    {position:[0,side*(h*.5+.036),z/2],size:[w,.072,z],color:tint,round:.009});
   for(let end of [-1,1])statics.push({position:[end*(w*.5+.036),side*(h*.5+.036),z+.014],
    size:[.117,.117,.028],round:.006,color:0xddab57})
  }
  return {fps,duration,sub:5,water,panels:[],statics,props}
 }
 function sail({wind=4.2,tension=1,mass=.42,tilt=0,feedback=1,delay=.42,speed=4.25,
                ropes=true,ball=true,nx=31,ny=19,fps=30,duration=4.1}={}){
  const panels=[],statics=[],props=[],cloths=[];
  const teal=0x365765,dark=0x243b46,brass=0xe59d41;
  const air=Array.isArray(wind)?wind:[Math.sin(tilt)*wind,Math.cos(tilt)*wind,0];
  function bar(id,position,size,color,round=.007){statics.push({id,position,size,color,round,fabric:false})}
  for(let sign of [-1,1]){
   const x=sign*1.294,id=sign<0?'l':'r';
   bar('foot-'+id,[x,0,.038],[.28,.974,.076],dark,.01);
   bar('mast-'+id,[x,0,1.077],[.068,.082,2.102],teal,.011);
   bar('plate-'+id,[x,0,.183],[.109,.145,.23],teal);
   for(let y of [-1,1])bar('band-'+y+id,[x,.399*y,.082],[.223,.086,.012],brass,.004);
   for(let z of [.31,1.887,2.105])bar('lock-'+z+id,[x,0,z],[.104,.122,.066],brass);
   if(ropes){
    bar('base-'+id,[x*1.31,.705,.049],[.209,.227,.098],dark);
    bar('hook-'+id,[x*1.31,.705,.101],[.045,.053,.032],brass);
    cloths.push({id:'guy-'+id,nx:19,ny:1,origin:[x,0,1.887],across:[x*.31,.705,-1.774],
      radius:.012,tension,mass:.097,wind:air,slack:.038,pin:'corners',damping:1.5,feedback,color:0xe9bb6a})
   }
  }
  bar('yardarm',[0,0,2.105],[2.688,.072,.068],teal,.012);
  for(let k=-5;k<=5;k++)bar('ring-'+k,[k*.244,-.008,2.069],[.045,.102,.091],k%2?0x727e83:brass);
  cloths.unshift({id:'signal',origin:[-1.22,-.034,2.04],across:[2.44,0,0],down:[0,0,-1.35],
    nx,ny,pin:'edge',mass,tension,wind:air,iterations:8,drag:.026,color:0x127984,trim:0xed9734,pattern:'signal',feedback});
  if(ball)props.push({id:'ball',position:[-.48,-.96,1.32],shape:'ball',radius:.29,mass:.22,linearDamping:.66,
     velocity:[.86,speed,2.66],omega:[-.76,0,.18],friction:.72,restitution:.48,material:'rubber',
     color:0xe7663b,activate:delay});
  return {fps,sub:6,duration,statics,props,panels,cloths}
 }
 // Replace the placeholder deck load by the real sequence of strikes.
 // No hit means no load. Insets reject a near miss where only the very tip of
 // the shoe clips the edge, and the plane test excludes footsteps above it.
 function placeLoad(config,contacts,{panel='deck',delay=.055,inset=.08,vertical=.10,mass,duration,ramp}={}){
  const out=structuredClone(config);
  const p=out.panels?.find(p=>p.id===panel);
  if(!p||p.layout==='solid')throw Error('Select a planar load-bearing panel');
  const original=(out.loads||[]).find(q=>q.panel===panel);
  mass??=original?.mass??78;duration??=original?.duration??.25;ramp??=original?.ramp??.024;
  if(!Array.isArray(contacts)||![delay,inset,vertical,mass,duration,ramp].every(x=>Number.isFinite(x)&&x>=0))
   throw Error('Invalid load parameters');
  const unit=v=>{
   const d=Math.hypot(...v);
   if(!Number.isFinite(d)||d<.00001)throw Error('Invalid panel axes');
   return v.map(k=>k/d)
  };
  const u=unit(p.u??[0,-1,0]),normal=unit(cross(u,p.v??[0,0,1])),v=cross(normal,u);
  if(Math.abs(normal[2])<.42)throw Error('A walking surface must face upwards');
  const half=(p.depth??.115)*.5*Math.sign(normal[2]);
  const available=p.size.map(s=>s*.5-Math.min(inset,.25*s));
  const loads=out.loads=(out.loads||[]).filter(q=>q.panel!==panel);
  const recent=new Map(),fps=config.fps??30,end=config.duration??3;
  const rows=[];
  for(let event of contacts){
   if(!event||event.type!=='footstep'||!event.position)continue;
   if(!Array.isArray(event.position)||event.position.length!==3||!event.position.every(Number.isFinite))continue;
   const t=event.second??event.frame/fps;
   if(!Number.isFinite(t)||t<0||t+delay>=end)continue;
   const rel=sub(event.position,p.center),z=dot(normal,rel)-half;
   if(Math.abs(z)>vertical||Math.abs(dot(u,rel))>available[0]||Math.abs(dot(v,rel))>available[1])continue;
   const position=sub(event.position,normal.map(k=>k*z));
   rows.push({panel,position,second:t+delay,mass,duration,ramp:Math.min(ramp,duration*.5),
              source:'footstep',side:event.side,actor:event.actor})
  }
  rows.sort((a,b)=>a.second-b.second);
  for(let q of rows){
   const id=q.actor??'';
   if(q.second-(recent.get(id)??-1)<.095)continue;
   recent.set(id,q.second);
   loads.push(q)
  }
  loads.sort((a,b)=>a.second-b.second);
  return out
 }
 // Map the carrier's solved sole positions to surface contacts. Use the
 // same shore mask as the simulation, including irregular puddle margins.
 function footWater(config,contacts,{gain=1,threshold=.012,afterwake=true}={}){
  if(!Array.isArray(contacts)||![gain,threshold].every(x=>Number.isFinite(x)&&x>=0))
   throw Error('Invalid shoe-water controls');
  const out=structuredClone(config);
  if(!out.water?.length)return out;
  const wet=typeof DynamicsShore==='function'?DynamicsShore:require('../微缩世界/dynamics/shore.cjs').shore;
  const end=out.duration??3;
  const list=(out.surfaceEvents??[]).filter(e=>e.emitter!=='shoe3');
  for(let [i,pool]of out.water.entries()){
   const id=pool.id??='water'+i;
   const top=pool.level??.1,depth=pool.depth??Math.max(.015,top-(out.ground||0));
   const w={center:[0,0],size:[12,12],...pool};
   for(let e of contacts){
    if(e?.type!=='footstep'||!Array.isArray(e.position)||e.position.length!==3||!e.position.every(Number.isFinite))continue;
    const t=e.second??e.frame/(out.fps??30);
    if(!Number.isFinite(t)||t<0||t>=end||!gain)continue;
    const [x,y,z]=e.position,cover=wet(w,x,y);
    const line=top-(1-cover)*depth;
    if(cover<.04||z>line+threshold||z<top-Math.min(.31,depth+.03))continue;
    if(list.some(a=>a.type==='splash'&&a.pool===id&&Math.abs(a.second-t)<.028&&Math.hypot(a.position[0]-x,a.position[1]-y)<.11))continue;
    const velocity=Array.isArray(e.velocity)&&e.velocity.length===3&&e.velocity.every(Number.isFinite)?e.velocity.slice():[0,0,-.3];
    const speed=Math.max(.05,e.speed??Math.hypot(...velocity));
    const force=(.27+.284*Math.abs(velocity[2])+.153*speed+.493*(e.strength??.56))*gain;
    const strength=clamp(force*Math.sqrt(cover)*clamp(Math.sqrt(depth/.115),.28,1),.01,1.56);
    const radius=clamp(.068+.014*speed,.074,.125);
    const base={id:pool.id,pool:id,emitter:'shoe3',source:'shoe',side:e.side,actor:e.actor,
                material:'water',velocity,speed};
    list.push({...base,type:'splash',position:[x,y,line],second:t,radius,strength});
    if(afterwake&&t+.086<end){
     const span=.097/Math.max(1,Math.hypot(velocity[0],velocity[1]));
     const a=x+span*velocity[0],b=y+span*velocity[1];
     if(wet(w,a,b)>.1)list.push({...base,type:'wake',position:[a,b,line],second:t+.086,radius:radius*.814,strength:strength*.283})
    }
   }
  }
  out.surfaceEvents=list.sort((a,b)=>a.second-b.second);
  return out
 }
 return {tower,deck,tank,sail,placeLoad,footWater,support,surface,reindex}
})();
if(typeof module!=='undefined'&&module.exports)module.exports=Environment3;

