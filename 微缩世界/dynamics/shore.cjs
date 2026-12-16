'use strict';
// Returns the smooth wet fraction of an optional irregular shallow patch.
function shore(pool,x,y){
 const u=2*(x-pool.center[0])/pool.size[0],v=2*(y-pool.center[1])/pool.size[1];
 if(Math.abs(u)>1||Math.abs(v)>1)return 0;
 if(pool.shore!=='irregular')return 1;
 const ripple=.053*Math.sin(6.4*u-11.2*v)+.039*Math.cos(17.42*u+5.33*v)
   +.022*Math.cos(31.6*u-18.9*v)+.015*Math.sin(45.2*u+31.4*v);
 const k=Math.min(1,Math.max(0,(.782-u*u-v*v+ripple)/.163));
 return k*k*(3.-2.*k)
}

// Circular impacts, oblique contacts and long panel edges use one calibration
// in metres and seconds. Called from both the fixed-step solver and renderers.
const cap=(n,a=0,b=1)=>Math.max(a,Math.min(b,n));
function fade(a,b,x){const t=cap((x-a)/(b-a));return t*t*(3-2*t)}
function crown(pool,event){
 const e=event,[x,y,z]=e.position,v=e.velocity||[0,0,0];
 const force=cap(e.strength||0,0,4),radius=cap(e.radius||.112,.019,.49);
 const small=['footstep','shoe','hand','knee'].includes(e.source),panel=e.source==='panel';
 const density=cap((pool.density||1000)/1000,.3,2);
 const depth=cap(pool.depth??(pool.puddle?.019:.32),.0035,20);
 const speed=cap(e.speed??Math.hypot(...v),.1,16);
 const wet=pool.shore==='irregular'?shore(pool,x,y):1;
 const water=cap(depth*wet/(depth*wet+.19*radius)/.711,.025,1.26);
 const ratio=cap(speed/(1.31*Math.sqrt(9.81*radius)),.37,1.62);
 const size=(radius/.188)**.29;
 // Match the typical height and travel time of a ballistic ridge. Only a
 // fraction of the sheet becomes a tall finger. Thin films run out of liquid.
 const head=small?.043*Math.sqrt(force/.51)*size**.48:Math.min(.8,.123+.368*force)*size;
 const height=cap(head*water**.69*ratio**.135/Math.sqrt(density),.009,small?.092:.84);
 const flight=2*Math.sqrt(2*.725*height/9.81);
 const life=cap((small?.614:.71)*flight+(small?.386*.215:.29*Math.min(.716,.303+.193*Math.sqrt(force))),.112,small?.259:.716);
 const vx=cap(v[0]*.176,-.622,.622),vy=cap(v[1]*.176,-.622,.622);
 // Distinct but repeatable lobes. Rounded event data survives replay packing.
 let hash=0x811c9dc5;
 for(let value of [x,y,z,e.second,radius,force])hash=Math.imul(hash^Math.round(value*1000),16777619);
 const seed=(hash>>>0)/4294967296*Math.PI*2;
 const outward=e.outward??[x-pool.center[0],y-pool.center[1]];
 const edge=panel&&Math.hypot(outward[0],outward[1])>.001;
 const axis=edge?Math.atan2(outward[1],outward[0]):0;
 const displacement=edge?.704*radius:0;
 const level=Number.isFinite(pool.level)?pool.level:z;
 const base=level-(1-wet)*depth;
 const spread=cap(Math.sqrt(height/.35)*.188/radius,.55,1.35);
 return {event:e,small,force,seed,hash,edge,axis,radius,height,life,spread,vx,vy,base,
  x:x+Math.cos(axis)*displacement,y:y+Math.sin(axis)*displacement,
  visible:force>.196&&wet>.04&&height>.017}
}
// Smooth, correlated circumferential modes. The angular shape is independent of
// camera, shutter count and frame order. A deck edge ejects an outward fan.
function lobe(row,k){
 const {seed:s}=row,a=row.edge?row.axis+(k-.5)*Math.PI*.979:k*2*Math.PI;
 const swell=1+.143*Math.cos(3*a+s)+.085*Math.sin(7*a+2.73*s)+.044*Math.sin(23*a+5.21*s);
 const ridge=.674+.176*Math.sin(6*a+4.34*s)+.196*Math.cos(4*a+1.67*s)+.091*Math.sin(15*a+6.37*s);
 let shape=cap(swell*ridge,.183,1.16),dx=Math.cos(a),dy=Math.sin(a);
 if(row.edge){
  // A plate squeezes the water into a high, narrow fan along its edge.
  // Restrict propagation normal to the board, retaining the tangential span.
  const theta=a-row.axis,loss=.564*Math.cos(theta);
  dx-=loss*Math.cos(row.axis);dy-=loss*Math.sin(row.axis);
  const jet=.439+.582*shape+.221*Math.cos(9*theta+.89*Math.sin(s))+.096*Math.sin(17*a+3.48*s);
  shape=cap(jet,.24,1.195)*(.41+.59*Math.sin(Math.PI*k)**.67)
 }
 return {dx,dy,swell,shape,fold:13*a+7.7*s,
  thin:.5+.5*Math.sin(9*a+s+1.45*Math.sin(5*a-s)),split:.5+.5*Math.sin(17*a-2.16*s)}
}
function film(row,ray,u,phase,base,out,k){
 const t=phase*row.life,travel=row.spread*(1.746*phase+(.601*u*u*u+.193*u-.056*Math.sin(6.2831853*u))*(ray.swell+.28*phase));
 const r=row.radius*(.48+.133*(ray.swell-1)+travel);
 const raised=Math.max(0,4*phase*(1-phase))**1.56;
 const peak=raised*row.height*ray.shape*(1+.064*Math.sin(ray.fold+u*8-9*phase));
 const drift=t*(.35+.71*u);
 out[k]=row.x+ray.dx*r+row.vx*drift;
 out[k+1]=row.y+ray.dy*r+row.vy*drift;
 out[k+2]=base+u*peak-Math.min(.011,row.height*.12)*(1-u)
}
// Emit from the impact perimeter and, later, the rim of the travelling sheet.
// Returning droplets use the same damped XY flight and 9.81 m/s² vertical
// acceleration in the coupled solver, WebGL point pass and DXR mesh export.
function spray(row,emit){
 const {event:e,force,life,small,height,radius,base,visible}=row;
 if(!force)return;
 let state=row.hash;
 const random=()=>((state=Math.imul(1664525,state)+1013904223>>>0)/4294967296);
 const count=Math.round(Math.min(260,(small?61:136)*Math.sqrt(force)));
 const launch=Math.sqrt(19.62*height);
 for(let i=0;i<count;i++){
  const ray=lobe(row,random()),rim=visible&&random()<.43;
  const phase=rim?.22+.428*random():.121*random(),p=[0,0,base];
  if(rim)film(row,ray,.83+random()*.17,phase,base,p,0);
  else {
   const r=radius*(.381+.721*random());
   p[0]=row.x+ray.dx*r;p[1]=row.y+ray.dy*r;p[2]=base+.004
  }
  const vx=(rim?.197+.361*random():.217+.654*random())*launch;
  const vz=rim?launch*(.121+.369*random()+.739*(.44-phase)):launch*(.22+.91*random());
  const velocity=[ray.dx*vx+row.vx,ray.dy*vx+row.vy,vz];
  const flight=(vz+Math.sqrt(vz*vz+19.62*Math.max(.0003,p[2]-base)))/9.81;
  const size=(.0021+.0089*random()**1.67)*cap((height/.35)**.16,.61,1.28)*(small?.74:1);
  emit({p,speed:velocity,style:2,life:flight,t:e.second+phase*life,
    col:[.78,.962,.982],size,spin:22*random()-11})
 }
}
// Coalesce subpixel droplets into a bounded number of resolved return taps.
// They inject local radial momentum and foam, never extra volume or user events.
function drips(pool,event,emit){
 const row=crown(pool,event);
 if(!row.visible)return;
 const samples=[];
 spray(row,p=>{
  if(p.size<.0047)return;
  const travel=(1-Math.exp(-p.life*.849))/.849;
  const x=p.p[0]+travel*p.speed[0],y=p.p[1]+travel*p.speed[1];
  if(shore(pool,x,y)<.16)return;
  const strength=cap((p.life*9.81-p.speed[2])*p.size*1.64,.004,.062);
  samples.push({second:p.t+p.life,x,y,radius:Math.max(.027,p.size*4.8),strength})
 });
 samples.sort((a,b)=>b.strength-a.strength);
 for(let i=0;i<Math.min(samples.length,row.small?5:18);i++)emit(samples[i])
}
Object.assign(shore,{crown,lobe,film,spray,drips});

module.exports={shore};


