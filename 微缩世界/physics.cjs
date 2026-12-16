'use strict';
// Rapier is loaded on demand. A purely kinematic crowd scene has no WASM requirement.
const {hypot,abs,sin,cos,max,min,round}=Math;
const v=([x,y,z])=>({x,y,z}),xyz=p=>[p.x,p.y,p.z],wxyz=q=>[q.w,q.x,q.y,q.z];
function spin([r,t,a]){
 let X=cos(.5*r),Y=cos(.5*t),Z=cos(.5*a),x=sin(.5*r),y=sin(.5*t),z=sin(.5*a);
 return {w:X*Y*Z+x*y*z,x:x*Y*Z-X*y*z,y:X*y*Z+x*Y*z,z:X*Y*z-x*y*Z}
}
function pose(body,p,initial=false){
 let at=v([p.x,p.y,p.z||0]),rot=spin([p.roll||0,p.pitch||0,p.a||0]);
 if(initial){body.setTranslation(at,true);body.setRotation(rot,true)}
 else{body.setNextKinematicTranslation(at);body.setNextKinematicRotation(rot)}
}
function compact(keys,ep=.00085,er=.0012){
 // Linear positional and normalized quaternion errors are separately bounded.
 if(keys.length<3)return keys;
 const flags=new Uint8Array(keys.length);flags[0]=flags[keys.length-1]=1;
 function visit(i,j){
  if(j-i<2)return;
  let a=keys[i],b=keys[j],m=0,k=0;
  for(let u=i+1;u<j;u++){
   let t=(keys[u][0]-a[0])/(b[0]-a[0]);let e=0;
   for(let q=1;q<a.length;q++){
    let err=abs(keys[u][q]-(a[q]+t*(b[q]-a[q])))/(q<=3?ep:er);e=max(e,err)
   }
   if(e>m){m=e;k=u}
  }
  if(m>1){flags[k]=1;visit(i,k);visit(k,j)}
 }
 visit(0,keys.length-1);return keys.filter((k,i)=>flags[i])
}
class Physics{
 static async create(stage,opts={}){
  const R=require('@dimforge/rapier3d-compat');await R.init();
  return new Physics(stage,R,opts);
 }
 constructor(stage,R,{start=0,sub=5,gravity=9.81,iterations=6}={}){
  this.stage=stage;this.R=R;this.world=new R.World(v([0,0,-gravity]));
  this.start=Math.floor(start*stage.fps);this.sub=sub;this.dt=this.world.timestep=1/(stage.fps*sub);this.t=this.start/stage.fps;
  this.world.numSolverIterations=iterations;this.world.maxCcdSubsteps=3;
  this.props=[];this.kine=[];this.setups=[]
 }
 box(body,center,dims,{round=0,friction=.42,bounce=.16,mass=.41}={}){
  let h=dims.map(k=>max(.002,k/2-round));
  let d=round?this.R.ColliderDesc.roundCuboid(...h,round):this.R.ColliderDesc.cuboid(...h);
  return this.world.createCollider(d.setTranslation(...center).setFriction(friction).setRestitution(bounce).setMass(mass),body)
 }
 ball(body,p,r,{friction=.48,bounce=.48,mass=.192}={}){
  return this.world.createCollider(this.R.ColliderDesc.ball(r).setTranslation(...p).setMass(mass).setRestitution(bounce).setFriction(friction),body)
 }
 ground(center,dims,opts){
  const b=this.world.createRigidBody(this.R.RigidBodyDesc.fixed().setTranslation(...center));this.box(b,[0,0,0],dims,opts);return b
 }
 kinematic(evaluate){
  const body=this.world.createRigidBody(this.R.RigidBodyDesc.kinematicPositionBased());
  pose(body,evaluate(this.t),true);this.kine.push({body,evaluate});return body
 }
 prop(track,origin,velocity=[0,0,0],rotation=[0,0,0],{damp=.01,angDamp=.6,omega=[0,0,0],ccd=true}={}){
  const b=this.world.createRigidBody(this.R.RigidBodyDesc.dynamic().setTranslation(...origin)
   .setRotation(spin(rotation)).setLinvel(...velocity).setAngvel(v(omega)).setLinearDamping(damp)
   .setAngularDamping(angDamp).setCcdEnabled(ccd));
  this.props.push({track,b,last:null});return b
 }
 // Open box with solid floor and sides. Surface and physical rails can have independent heights.
 bin(track,p,velocity,size,rotation=[0,0,0],options={}){
  const [w,d,h]=size;let b=this.prop(track,p,velocity,rotation,{angDamp:.86,...options});
  const x={mass:options.mass||.55,friction:options.friction||.368,round:.005,bounce:.24};
  this.box(b,[0,0,.015-h/2],[w,d,.029],x);
  for(let s of [-1,1]){
   this.box(b,[(w-.023)/2*s,0,0],[.024,d,h],{...x,mass:.18});
   this.box(b,[0,(d-.024)/2*s,0],[w,.024,h],{...x,mass:.18});
  }
  return b
 }
 sample(frame){
  for(let o of this.props){
   let q=wxyz(o.b.rotation()),p=xyz(o.b.translation());
   if(o.last&&q.reduce((s,v,i)=>s+v*o.last[i],0)<0)q=q.map(x=>-x);
   o.track.at(frame,p,q,true);o.last=q
  }
 }
 run(onTick=null){
  for(let i=this.start;i<this.stage.count;i++){
   this.sample(i+1);
   if(i>=this.stage.count-1)break;
   for(let j=1;j<=this.sub;j++){
    const t=(i+j/this.sub)/this.stage.fps;
    for(let k of this.kine)pose(k.body,k.evaluate(t));
    if(onTick)onTick(this,t);
    this.world.step();this.t=t
   }
  }
  for(let o of this.props)o.track.keys=compact(o.track.keys);
  this.world.free();
 }
}
module.exports={Physics,spin,compact,v,wxyz,xyz};

