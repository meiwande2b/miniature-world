'use strict';
// Fracture topology and support graph, independent of the rigid-body backend.
// Local polygons are CCW in the (u,v) plane, centred on a measured area centroid.
const {solid}=require('./volume.cjs');
const V={
 add:(a,b)=>[a[0]+b[0],a[1]+b[1],a[2]+b[2]],
 sub:(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]],
 scale:(a,k)=>[a[0]*k,a[1]*k,a[2]*k],
 dot:(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2],
 cross:(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]],
 len:a=>Math.hypot(...a),
 unit(a){let d=V.len(a);if(d<1e-8)throw Error('Degenerate axis');return V.scale(a,1/d)},
 turn(q,p){
  const a=q[1],b=q[2],c=q[3],d=q[0],x=p[0],y=p[1],z=p[2];
  const u=2*(b*z-c*y),v=2*(c*x-a*z),w=2*(a*y-b*x);
  return [x+d*u+b*w-c*v,y+d*v+c*u-a*w,z+d*w+a*v-b*u]
 },
 inv:q=>[q[0],-q[1],-q[2],-q[3]],
 mul(a,b){
  let [w,x,y,z]=a,[d,i,j,k]=b;
  return [w*d-x*i-y*j-z*k,w*i+x*d+y*k-z*j,w*j+y*d+z*i-x*k,w*k+z*d+x*j-y*i]
 },
 rotation(u,v){
  const X=V.unit(u),Z=V.unit(V.cross(u,v)),Y=V.cross(Z,X);
  const [a,b,c]=X,[d,e,f]=Y,[g,h,i]=Z;
  const diag=[1+a+e+i,1+a-e-i,1-a+e-i,1-a-e+i];
  const j=diag.indexOf(Math.max(...diag));
  let q=[[diag[0],f-h,g-c,b-d],[f-h,diag[1],b+d,g+c],[g-c,b+d,diag[2],f+h],[b-d,g+c,f+h,diag[3]]][j];
  return q.map(k=>k/Math.hypot(...q))
 }
};
function number(x,name,min=0,max=1e6){
 if(!Number.isFinite(x)||x<min||x>max)throw Error(name+' outside ['+min+','+max+']');
 return x
}
function vector(p,name='vector',len=3){
 if(!Array.isArray(p)||p.length!==len||!p.every(Number.isFinite))throw Error('Expected '+name+' of length '+len);
 return p
}
function rng(seed){
 let n=seed>>>0;
 return ()=>((n=Math.imul(n,1664525)+1013904223>>>0)/4294967296)
}
// Effective parameters for animation. Bond resistance is an impulse per shared area,
// calibrated for metre-scale scenes, not an engineering strength prediction.
const materials=Object.freeze({
 concrete:{layout:'cells',density:2160,friction:.831,restitution:.115,bond:1770,falloff:1.53,joint:.0013,dust:1.,color:0x91948f},
 brick:{layout:'masonry',density:1430,friction:.76,restitution:.146,bond:1150,falloff:1.48,joint:.0043,dust:.786,color:0xb36948},
 plaster:{layout:'cells',density:862,friction:.691,restitution:.086,bond:593,falloff:1.21,joint:.001,dust:1.46,color:0xd8d0c1},
 glass:{layout:'radial',density:2470,friction:.39,restitution:.218,bond:896,falloff:1.17,joint:.00032,dust:.053,color:0xc9ebef},
 tile:{layout:'masonry',density:2090,friction:.591,restitution:.167,bond:1340,falloff:1.58,joint:.0018,dust:.621,color:0x618b8b},
 timber:{layout:'strips',density:613,friction:.715,restitution:.151,bond:1440,falloff:1.54,joint:.0022,dust:.39,color:0xb18352}
});
function section(poly,p,q){
 const x=q[0]-p[0],y=q[1]-p[1],a=(p[0]+q[0])*.5,b=(p[1]+q[1])*.5;
 let out=[];
 for(let i=0;i<poly.length;i++){
  let u=poly[i],v=poly[(i+1)%poly.length];
  let c=(u[0]-a)*x+(u[1]-b)*y,d=(v[0]-a)*x+(v[1]-b)*y;
  if(c<=0)out.push(u);
  if((c>0)!=(d>0))out.push([u[0]+(v[0]-u[0])*c/(c-d),u[1]+(v[1]-u[1])*c/(c-d)]);
 }
 return out
}
function areaCentre(p){
 let x=0,y=0,w=0;
 for(let i=0;i<p.length;i++){
  let [u,v]=p[i],[a,b]=p[(i+1)%p.length],k=u*b-v*a;
  x+=(u+a)*k;y+=(v+b)*k;w+=k
 }
 if(w<1e-8)throw Error('Degenerate fracture polygon');
 return {area:w*.5,center:[x/(3*w),y/(3*w),0]}
}
function clean(poly){
 // Remove tiny edges whose prism would be singular under f32 rounding.
 let p=poly.slice();
 for(let i=p.length-1;i>=0 && p.length>3;i--){
  let a=p[i],b=p[(i+1)%p.length];
  if(Math.hypot(b[0]-a[0],b[1]-a[1])<1e-7)p.splice(i,1)
 }
 return p
}
function generate(config,rand){
 const [w,h]=config.size,[x,y]=[w/2,h/2],out=[];
 const rect=(l,b,r,t)=>[[l,b],[r,b],[r,t],[l,t]];
 const layout=config.layout;
 if(layout==='masonry'||layout==='strips'){
  const [u,v]=vector(config.block|| (layout==='strips'?[w,.166]:[.322,.157]),'block',2);
  number(u,'block width',.018);number(v,'block height',.018);
  let nx=Math.max(1,Math.round(w/u)),ny=Math.max(1,Math.round(h/v));
  if(nx*ny>2500)throw Error('Use larger blocks or split the panel');
  for(let j=0;j<ny;j++){
   let offset=layout==='masonry'&&config.stagger!==false&&j%2===1&&nx>1?.5:0;
   for(let k=0;k<nx+offset;k++){
    let x0=Math.max(0,k-offset),x1=Math.min(nx,k+1-offset);
    out.push(rect(w*x0/nx-x,h*j/ny-y,w*x1/nx-x,h*(j+1)/ny-y))
   }
  }
  return out
 }
 if(!['cells','radial'].includes(layout))throw Error('Unknown fracture layout '+layout);
 let n=number(config.pieces??84,'pieces',2,1200);
 if(!Number.isInteger(n))throw Error('pieces must be an integer');
 let sites=[],r0=Math.sqrt(w*h/n);
 const add=(a,b,r)=>{
  if(Math.abs(a)>=x||Math.abs(b)>=y)return false;
  if(sites.some(([u,v])=>(a-u)**2+(b-v)**2<r*r))return false;
  sites.push([a,b]);return true
 };
 if(layout==='radial'||config.focus){
  let [u,v]=vector(config.focus??[0,0],'focus',2);
  add(u,v,.012);
  const spokes=Math.max(4,Math.floor(Math.sqrt(n)*1.36)),phase=rand()*6.28;
  for(let k=1;k<=8&&sites.length<.63*n;k++){
   let dist=r0*(.245*k+.061*k*k);
   for(let i=0;i<spokes&&sites.length<.63*n;i++){
    let angle=phase+2*Math.PI*(i+rand()*.315)/spokes;
    let len=dist*(.901+.175*rand());
    add(u+len*Math.cos(angle),v+len*Math.sin(angle),.124*r0)
   }
  }
 }
 // Best-candidate sampling. All loops bounded, even at extreme panel aspect ratios.
 while(sites.length<n){
  let best=null,d=-1;
  for(let k=0;k<8;k++){
   let a=(rand()-.5)*w*.997,b=(rand()-.5)*h*.997,m=Infinity;
   for(let p of sites)m=Math.min(m,(a-p[0])**2+(b-p[1])**2);
   if(m>d){best=[a,b];d=m}
  }
  sites.push(best)
 }
 for(let p of sites){
  let poly=rect(-x,-y,x,y),r=w*w+h*h;
  for(let k=0;k<sites.length;k++){
   const q=sites[k];if(p===q)continue;
   if((q[0]-p[0])**2+(q[1]-p[1])**2>4*r+1e-12)continue;
   poly=section(poly,p,q);
   r=0;for(let a of poly)r=Math.max(r,(a[0]-p[0])**2+(a[1]-p[1])**2)
  }
  out.push(clean(poly))
 }
 return out
}
function edgeGraph(cells,config,rand){
 const edges=new Map(),bonds=[],anchors=new Set(config.anchors);
 const h=config.size[1]/2,w=config.size[0]/2;
 const round=x=>Math.round(x*1e6);
 const attach=(i,j,a,b,side=null)=>{
  let span=Math.hypot(a[0]-b[0],a[1]-b[1]);
  if(span<1e-5)return;
  let resistance=config.strength*config.depth*config.bond*span*(.817+.371*rand());
  if(j===null)resistance*=config.pinStrength;
  let index=bonds.length;
  cells[i].links.push(index);if(j!==null)cells[j].links.push(index);
  bonds.push({i,j,a,b,side,span,resistance,damage:0,broken:null})
 };
 for(let {id,polygon:p} of cells)for(let k=0;k<p.length;k++){
  let a=p[k],b=p[(k+1)%p.length],u=b[0]-a[0],v=b[1]-a[1],len=Math.hypot(u,v);
  if(len<1e-7)continue;
  let side=Math.max(Math.abs(a[0]-w),Math.abs(b[0]-w))<1e-6?'right':
           Math.max(Math.abs(a[0]+w),Math.abs(b[0]+w))<1e-6?'left':
           Math.max(Math.abs(a[1]+h),Math.abs(b[1]+h))<1e-6?'bottom':
           Math.max(Math.abs(a[1]-h),Math.abs(b[1]-h))<1e-6?'top':null;
  if(side){if(anchors.has(side))attach(id,null,a,b,side);continue}
  // Shared line, including partial overlap between staggered courses.
  u/=len;v/=len;
  let reversed=u< -1e-8|| (Math.abs(u)<=1e-8&&v<0);
  if(reversed){u=-u;v=-v;[a,b]=[b,a]}
  let dist=-v*a[0]+u*a[1],key=[round(u),round(v),round(dist)].join('.');
  let line=edges.get(key);
  if(!line)edges.set(key,line=[]);
  let lo=u*a[0]+v*a[1],hi=u*b[0]+v*b[1];
  for(let other of line){
   if(other.reversed===reversed)continue;
   let from=Math.max(lo,other.lo),to=Math.min(hi,other.hi);
   const point=t=>[t*u-dist*v,t*v+dist*u];
   if(to-from>1e-6)attach(other.id,id,point(from),point(to))
  }
  line.push({id,lo,hi,reversed})
 }
 return bonds
}


function panel(input,index=0){
 let material=input.material??'concrete';
 if(!Object.hasOwn(materials,material))throw Error('Unknown panel material '+material);
 const conf={id:'panel'+index,seed:73+index,size:[3,2],center:[0,0,1],depth:material==='glass'?.024:.115,
             u:[0,-1,0],v:[0,0,1],anchors:['bottom'],strength:1,pinStrength:2.22,
             material,...materials[material],...input};
 vector(conf.size,'size',2).forEach(v=>number(v,'panel size',.045,300));
 for(let k of ['density','bond','strength','pinStrength','falloff'])number(conf[k],k,.0001,1e7);
 number(conf.depth,'panel depth',.004,5);number(conf.joint,'joint width',0,.1);
 vector(conf.center,'centre');vector(conf.u);vector(conf.v);
 const volume=conf.layout==='solid';
 if(!Array.isArray(conf.anchors)||conf.anchors.some(k=>!['bottom','top','left','right'].includes(k)
     &&!(volume&&(['front','back'].includes(k)||/^cut\d+$/.test(k)))))throw Error('Bad panel anchors');
 const rotation=V.rotation(conf.u,conf.v);
 const rand=rng(conf.seed);
 if(volume){
  const s=solid(conf,rotation,rand,V),regions=components(s,s.cells);
  if(regions.length!==1||(!regions[0].pinned&&conf.anchors.length))throw Error('Solid lacks a connected support');
  return s
 }
 const cells=generate(conf,rand).map((polygon,id)=>{
  const {area,center}=areaCentre(polygon);
  const poly=polygon.map(([x,y])=>[x-center[0],y-center[1]]);
  const radius=Math.sqrt(area);
  const shrink=Math.max(.854,1-conf.joint/radius);
  const tint=.886+.184*rand();
  const mass=conf.density*conf.depth*area*shrink*shrink;
  return {id,polygon,center,area,poly,radius,shrink,mass,tint,links:[],release:null,keys:[]}
 });
 const bonds=edgeGraph(cells,conf,rand);
 const panel={conf,rotation,cells,bonds,spacing:Math.sqrt(conf.size[0]*conf.size[1]/cells.length)};
 const regions=components(panel,cells);
 if(regions.length!==1||(!regions[0].pinned&&conf.anchors.length))
  throw Error('Fracture mesh is not a connected supported surface');
 return panel
}
function components(panel,parts){
 let todo=new Set(parts.map(c=>c.id)),islands=[];
 const {cells,bonds}=panel;
 for(let id of todo){
  let queue=[id],pinned=false;todo.delete(id);
  for(let k=0;k<queue.length;k++){
   let j=queue[k];
   for(let ix of cells[j].links){
    const link=bonds[ix];
    if(link.broken!==null)continue;
    const other=link.i===j?link.j:link.i;
    if(other===null){pinned=true;continue}
    if(todo.delete(other))queue.push(other)
   }
  }
  islands.push({parts:queue.map(i=>cells[i]),pinned})
 }
 return islands
}
function strain(panel,parts,at,impulse,second,radius,falloff){
 const {conf,bonds}=panel;
 if(!(impulse>0))return [];
 const r=Math.max(.012,radius??panel.spacing*.72);
 let influence=falloff||conf.falloff,seen=new Set(),changes=[];
 for(let cell of parts){
  for(let ix of cell.links){
   if(seen.has(ix))continue;seen.add(ix);
   let bond=bonds[ix];if(bond.broken!==null)continue;
   let q=0;
   if(bond.center){
    // Four quadrature samples on each shared polygon, including depth.
    const cell=panel.cells[bond.i],face=cell.faces[bond.index];
    for(let k=0;k<4;k++){
     const v=cell.vertices[face[Math.floor(k*face.length/4)]];
     const p=V.add(cell.center,v);
     const d=V.sub(V.add(V.scale(bond.center,.47),V.scale(p,.53)),at);
     q+=.25*Math.pow(1+V.dot(d,d)/(r*r),-influence)
    }
   }else{
   const {a,b}=bond,dx=b[0]-a[0],dy=b[1]-a[1];
   // Integrate the local load across the edge. A near point can break a short joint
   // without applying its peak stress to a distant end of a long beam.
   for(let f of [.113,.5,.887]){
    const d2=(a[0]+dx*f-at[0])**2+(a[1]+dy*f-at[1])**2;
    q+=Math.pow(1+d2/(r*r),-influence)/3
   }
   }
   let ratio=impulse*q/bond.resistance;
   if(ratio<.073)continue;
   let before=bond.damage;
   bond.damage=Math.min(1,before+(ratio>1?ratio:Math.pow(ratio,1.56)));
   if(bond.damage>=.999999){bond.damage=1;bond.broken=second}
   if(bond.broken!==null||(before<.262&&bond.damage>=.262)){
    changes.push({index:ix,damage:bond.damage,failed:bond.broken!==null})
   }
  }
 }
 return changes
}
module.exports={V,rng,panel,materials,components,strain,vector,number,areaCentre};

