'use strict';
// Convex body fracture in metres. Keep an explicit polygonal solid, not a stack
// of parallel extrusions. A cell is the intersection of the hull and all bisectors.
function solid(conf,rotation,rand,V){
 const {add,sub,dot,cross,unit,len,scale}=V;
 const extent=[...conf.size,conf.depth],half=extent.map(x=>x/2);
 const eps=Math.max(...extent)*1.e-9;
 const distance=(p,q)=>{let a=p[0]-q[0],b=p[1]-q[1],c=p[2]-q[2];return a*a+b*b+c*c};
 const mean=ps=>scale(ps.reduce((a,p)=>add(a,p),[0,0,0]),1/ps.length);
 const valid=(p,n)=>Array.isArray(p)&&p.length===n&&p.every(Number.isFinite);
 function order(points,normal){
  const u=unit(cross(Math.abs(normal[0])<.71?[1,0,0]:[0,0,1],normal));
  const v=cross(normal,u),o=mean(points);
  const phase=p=>{let d=sub(p,o);return Math.atan2(dot(d,v),dot(d,u))};
  return points.sort((p,q)=>phase(p)-phase(q))
 }
 function ring(points){
  let out=[];
  for(let p of points)if(!out.length||distance(p,out.at(-1))>eps*eps)out.push(p);
  if(out.length>1&&distance(out[0],out.at(-1))<=eps*eps)out.pop();
  return out
 }
 const corner=Array.from({length:8},(_,i)=>half.map((h,k)=>i&(1<<k)?h:-h));
 const names=[['left','right'],['bottom','top'],['back','front']];
 let faces=[];
 for(let i=0;i<3;i++)for(let sign of [-1,1]){
  const normal=[0,0,0];normal[i]=sign;
  faces.push({p:order(corner.filter(x=>x[i]*sign>0),normal),side:names[i][+(sign>0)],to:null})
 }
 function clip(source,n,d,side,to){
  let outside=false,inside=false;
  for(let f of source)for(let x of f.p){
   let r=dot(x,n)-d;
   if(r>eps)outside=true;
   if(r< -eps)inside=true
  }
  if(!outside)return source;
  if(!inside)throw Error('Solid fracture: empty intersection');
  const keep=[],cap=[];
  function collect(p){if(!cap.some(v=>distance(v,p)<eps*eps*9))cap.push(p)}
  for(const f of source){
   const ps=f.p,cut=[];
   for(let i=0;i<ps.length;i++){
    let p=ps[i],q=ps[(i+1)%ps.length];
    const a=dot(p,n)-d,b=dot(q,n)-d;
    if(a<=eps){
     cut.push(p);
     if(a>=-eps)collect(p)
    }
    if((a>eps&&b< -eps)||(a< -eps&&b>eps)){
     let v=add(p,scale(sub(q,p),a/(a-b)));
     cut.push(v);collect(v)
    }
   }
   let p=ring(cut);
   if(p.length>=3)keep.push({p,side:f.side,to:f.to})
  }
  if(cap.length>=3)keep.push({p:order(cap,n),side,to});
  return keep
 }
 const planes=conf.planes||[];
 if(!Array.isArray(planes)||planes.length>128)throw Error('Use up to 128 convex cutting planes');
 for(let [i,plane]of planes.entries()){
  if(!valid(plane,4))throw Error('Expected [normal.x, normal.y, normal.z, distance]');
  const n=plane.slice(0,3),d=len(n);
  if(d<1.e-8)throw Error('Empty plane normal');
  faces=clip(faces,scale(n,1/d),plane[3]/d,'cut'+i,null)
 }
 function measure(fs,origin,tets=null){
  let total=0,centre=[0,0,0];
  for(let {p}of fs){
   let a=p[0];
   for(let i=1;i+1<p.length;i++){
    let b=p[i],c=p[i+1];
    let vol=dot(sub(a,origin),cross(sub(b,origin),sub(c,origin)))/6;
    if(vol< -1.e-10)throw Error('Solid fracture: non-convex cell');
    if(vol<=0)continue;
    centre=add(centre,scale(add(add(a,b),add(c,origin)),.25*vol));
    total+=vol;
    if(tets)tets.push({tet:[origin,a,b,c],until:total})
   }
  }
  if(!(total>1.e-11))throw Error('Solid fracture: negligible volume');
  return {volume:total,center:scale(centre,1/total)}
 }
 const tets=[],origin=mean(faces.flatMap(f=>f.p));
 const {volume}=measure(faces,origin,tets);
 const count=conf.sites?.length??conf.pieces??52;
 if(!Number.isInteger(count)||count<2||count>320)throw Error('Solid pieces should be an integer from 2 to 320');
 const spacing=Math.cbrt(volume/count);
 const sites=[];
 // Uniform barycentric sampling of the source tetrahedra. Works on a bevelled or sloping hull.
 function candidate(){
  const r=rand()*volume;
  const {tet}=tets.find(t=>t.until>=r)??tets.at(-1);
  let a=[0,rand(),rand(),rand(),1].sort((a,b)=>a-b);
  return tet.reduce((p,v,j)=>add(p,scale(v,a[j+1]-a[j])),[0,0,0])
 }
 if(conf.sites){
  if(!Array.isArray(conf.sites))throw Error('sites must be an array');
  for(let p of conf.sites){
   if(!valid(p,3)||sites.some(q=>distance(p,q)<eps*eps*16)
       ||p.some((a,k)=>Math.abs(a)>=half[k])||planes.some(([x,y,z,d])=>x*p[0]+y*p[1]+z*p[2]>=d))
    throw Error('Use distinct 3D sites inside the solid');
   sites.push(p)
  }
 }else for(let i=0;i<count;i++){
  let best=-1,point;
  for(let k=0;k<8;k++){
   let p=candidate(),d=Infinity;
   for(let q of sites)d=Math.min(d,distance(p,q));
   if(d>best){best=d;point=p}
  }
  sites.push(point)
 }
 const pending=[];
 let cells=sites.map((seed,id)=>{
  let ps=faces;
  const nearby=sites.map((q,j)=>[distance(seed,q),j]).filter(x=>x[1]!==id).sort((a,b)=>a[0]-b[0]);
  let reach=Infinity;
  for(let [d2,j]of nearby){
   if(d2>4*reach+eps*eps)break;
   const q=sites[j],n=unit(sub(q,seed));
   const next=clip(ps,n,dot(scale(add(seed,q),.5),n),null,j);
   if(next===ps)continue;
   ps=next;reach=0;
   for(let f of ps)for(let p of f.p)reach=Math.max(reach,distance(p,seed))
  }
  let {volume:vol,center}=measure(ps,seed);
  let vertices=[],loops=[],tags=[],outer=0,area=0;
  const index=p=>{
   const local=sub(p,center),i=vertices.findIndex(v=>distance(local,v)<eps*eps*16);
   if(i>=0)return i;
   vertices.push(local);return vertices.length-1
  };
  const radius=Math.cbrt(vol),shrink=Math.max(.88,1-conf.joint/radius);
  for(let f of ps){
   let p=f.p,ring=p.map(index);
   if((new Set(ring)).size!==ring.length||ring.length<3)throw Error('Solid fracture: collapsed polygon');
   let span=0,centroid=[0,0,0];
   for(let j=1;j+1<p.length;j++){
    const a=.5*len(cross(sub(p[j],p[0]),sub(p[j+1],p[0])));
    centroid=add(centroid,scale(add(add(p[0],p[j]),p[j+1]),a/3));span+=a
   }
   area+=span;
   if(f.to===null)outer++;
   tags.push(f.to);loops.push(ring);
   if(span>1.e-9&&(f.to===null?conf.anchors.includes(f.side):id<f.to)){
    pending.push({i:id,j:f.to,side:f.side,area:span,center:scale(centroid,1/span),index:loops.length-1})
   }
  }
  return {id,center,vertices,faces:loops,neighbours:tags,area,volume:vol,radius,shrink,
           mass:conf.density*vol,tint:.845+.25*rand(),links:[],keys:[],release:null}
 });
 if(Math.abs(cells.reduce((s,c)=>s+c.volume,0)-volume)>volume*1.e-6)throw Error('Solid fracture: missing volume');
 let bonds=[];
 for(let joint of pending){
  const {i,j,area}=joint,ix=bonds.length;
  cells[i].links.push(ix);
  if(j!==null){
   if(!cells[j].neighbours.includes(i))throw Error('Solid fracture: unmatched face');
   cells[j].links.push(ix)
  }
  joint.resistance=conf.strength*area*conf.bond*(.818+.364*rand())*(j===null?conf.pinStrength:1.);
  joint.damage=0;joint.broken=null;
  bonds.push(joint)
 }
 return {conf:{...conf,volume},rotation,cells,bonds,spacing}
}
module.exports={solid};

