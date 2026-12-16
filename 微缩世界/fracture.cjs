'use strict';
// Convex planar fracture on a Z-up stage. Animation samples in metres, quaternions WXYZ.
// Keep one continuous simulation across camera cuts, including bodies outside the shot.
const {Physics,v,xyz,wxyz,compact}=require('./physics.cjs');
function clip(poly,p,q){
 const x=q[0]-p[0],y=q[1]-p[1],a=(q[0]+p[0])*.5,b=(q[1]+p[1])*.5;
 const signed=([i,j])=>(i-a)*x+(j-b)*y,out=[];
 for(let k=0;k<poly.length;k++){
  const u=poly[k],z=poly[(k+1)%poly.length],h=signed(u),g=signed(z);
  if(h<=0)out.push(u);
  if((h>0)!=(g>0))out.push([u[0]+(z[0]-u[0])*h/(h-g),u[1]+(z[1]-u[1])*h/(h-g)])
 }
 return out
}
function fracture({center:[x,y],extent:[u,w],pieces=64,seed=100,depth=.18,sides=24}){
 let state=seed;const rand=()=>((state=Math.imul(state,1664525)+1013904223>>>0)/4294967296);
 const radial=(a,d)=>[x+u*d*Math.cos(a),y+w*d*Math.sin(a)];
 const rim=Array.from({length:sides},(_,i)=>radial(Math.PI*2*i/sides,1));
 const sites=[];
 while(sites.length<pieces){
  const p=radial(rand()*Math.PI*2,Math.sqrt(rand())*.978);
  if(sites.every(q=>Math.hypot(p[0]-q[0],p[1]-q[1])>Math.sqrt(u*w/pieces)*.66))sites.push(p)
 }
 const cells=sites.map(p=>{
  let poly=rim;
  for(let q of sites)if(p!==q)poly=clip(poly,p,q);
  const mean=i=>poly.reduce((a,b)=>a+b[i],0)/poly.length;
  const x=mean(0),y=mean(1),h=depth*(.71+rand()*.23);
  return {x,y,h,poly:poly.map(([a,b])=>[a-x,b-y]),noise:[rand(),rand(),rand(),rand()]};
 });
 return {rim,cells}
}
async function bake(config){
 const {center:[x,y],extent:[rx,ry],depth=.18,fps=30,sub=5,begin,end,attract,blast}=config;
 const {cells,rim}=fracture(config);
 const sim=await Physics.create({fps},{sub,iterations:7}),{R,world}=sim;
 const terrain=world.createRigidBody(R.RigidBodyDesc.fixed());
 const positions=[],indices=[];
 const quad=(a,b,c,d)=>{
  let i=positions.length/3;positions.push(...a,...b,...c,...d);indices.push(i,i+1,i+2,i,i+2,i+3);
 };
 for(let j=0;j<rim.length;j++){
  let a=rim[j],b=rim[(j+1)%rim.length];
  const extend=([s,t])=>[x+24*(s-x),y+24*(t-y),0];
  quad([...a,0],extend(a),extend(b),[...b,0]);
  quad([...a,0],[...b,0],[...b,-depth],[...a,-depth])
 }
 world.createCollider(R.ColliderDesc.trimesh(new Float32Array(positions),new Uint32Array(indices)).setFriction(.95).setRestitution(.17),terrain);
 sim.ground([x,y,-depth-.25],[70,70,.5],{friction:.93,bounce:.09});
 for(let a of config.obstacles||[])sim.ground(a[0],a[1],{friction:.72,bounce:.14});
 const objects=cells.map(c=>{
  const {poly,x:i,y:j,h,noise:n}=c;
  let b=world.createRigidBody(R.RigidBodyDesc.fixed().setTranslation(i,j,-h*.5));
  let vtx=poly.flatMap(([u,w])=>[u*.954,w*.954,h*.49,u*.901,w*.901,-h*.49]);
  const desc=R.ColliderDesc.convexHull(new Float32Array(vtx));
  if(!desc)throw Error('Invalid fracture cell');
  world.createCollider(desc.setDensity(1360).setFriction(.843).setRestitution(.183),b);
  c.keys=[];c.release=begin+Math.floor((Math.hypot((i-x)/rx,(j-y)/ry)*.69+n[0]*.31)*attract.rise);
  return b
 });
 for(let f=begin-1;f<=end;f++){
  for(let k=0;k<sub;k++){
   let t=f+k/sub;
   objects.forEach((b,i)=>{
    let c=cells[i],n=c.noise;
    if(f===c.release&&k===0){
     b.setBodyType(R.RigidBodyType.Dynamic,true);b.enableCcd(true);b.setLinearDamping(.22);b.setAngularDamping(.518);
     b.setLinvel(v([0,0,1.1+2*n[1]]),true);b.setAngvel(v(n.slice(1).map(m=>7.5*(m-.5))),true)
    }
    if(f<c.release)return;
    let p=xyz(b.translation());
    const aim=q=>q.map((z,k)=>z-p[k]);
    if(t<attract.until){
     let delta=aim(attract.to),speed=xyz(b.linvel());
     const g=attract.strength*(.78+.417*n[2]);
     const accel=delta.map((d,j)=>d*g-speed[j]*6.3+(j===2?9.81:(j===0?-1:1)*delta[1-j]*12.3));
     b.applyImpulse(v(accel.map(z=>z*b.mass()*sim.dt)),true);
    }
    if(f===blast.frame&&k===0){
     const d=aim(blast.from),mag=Math.max(1.,Math.hypot(...d));
     const q=blast.strength*(.531+n[2]*.597);
     b.applyImpulse(v([-d[0]/mag*q,(-d[1]/mag+.49*(n[3]-.5))*q,(-d[2]/mag*.61+.113*n[0])*q].map(z=>z*b.mass())),true);
     b.setAngvel(v(n.slice(1).map(m=>24*(m-.5))),true);
    }
   });
   if(k===0)objects.forEach((b,i)=>{
    const rows=cells[i].keys,tail=rows.at(-1);let q=wxyz(b.rotation());
    if(tail&&q.reduce((s,e,j)=>s+e*tail[4+j],0)<0)q=q.map(e=>-e);
    rows.push([f,...xyz(b.translation()),...q])
   });
   world.step()
  }
 }
 for(let c of cells)c.keys=compact(c.keys,.0009,.0014);
 world.free();
 return {config,rim,cells}
}
// New structural scenes share the original Physics world conventions. Existing ellipse
// projects retain the original bake() contract and seeded output.
module.exports={fracture,bake,bakeStructure:config=>require('./dynamics/impact.cjs').bake(config),
 panel:(config,index)=>require('./dynamics/structure.cjs').panel(config,index)};
if(require.main===module){const fs=require('node:fs');bake(JSON.parse(fs.readFileSync(process.argv[2],'utf8').replace(/^\uFEFF/,''))).then(result=>{
 fs.writeFileSync(process.argv[3],JSON.stringify(result,(_,v)=>typeof v==='number'?+v.toFixed(6):v));
 console.log('Rapier',result.cells.length,'bodies',result.cells.reduce((a,c)=>a+c.keys.length,0),'samples');
}).catch(e=>{console.error(e);process.exitCode=1})}
