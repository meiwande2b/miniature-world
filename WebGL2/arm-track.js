'use strict';
// Dual-quaternion rows shared by the motion editor and contact response.
// Source samples are immutable so dragging a slider never accumulates error.
class PoseRows{
 constructor(clip,rig){
  this.rig=rig;this.base=clip.solved;this.count=8*rig.names.length;
  this.ids=Object.fromEntries(rig.names.map((name,i)=>[name,i]))
 }
 read(f){
  const {ids,base,rig,count}=this,{mul,vec,rotate}=ArmLayer;
  const root=Array.from(base.root.subarray(3*f,3*f+3)),i0=count*f;
  return name=>{
   const i=i0+ids[name]*8,b=base.q;
   const weight=1/Math.max(1,Math.hypot(b[i],b[i+1],b[i+2],b[i+3]));
   const R=[b[i+3],b[i],b[i+1],b[i+2]].map(x=>x*weight);
   const D=[b[i+7],b[i+4],b[i+5],b[i+6]].map(x=>x*weight*base.span);
   const translation=mul(D,[R[0],-R[1],-R[2],-R[3]]);
   return {R,p:vec(vec(root,rotate(R,rig.head[name])),translation.slice(1),2)}
  };
 }
 writer(f,q,get){
  const {ids,base,rig,count}=this,{mul,real,norm,sub,rotate}=ArmLayer;
  const root=Array.from(base.root.subarray(3*f,3*f+3)),i0=count*f;
  return (name,delta,at)=>{
   if(ids[name]==null)return;
   const old=get(name);
   let R=norm(mul(delta,old.R));
   if(real(R,old.R)<0)R=R.map(x=>-x);
   const d=sub(sub(at,root),rotate(R,rig.head[name]));
   const D=mul([0,...d],R);
   q.set([R[1],R[2],R[3],R[0],D[1]/(2*base.span),D[2]/(2*base.span),D[3]/(2*base.span),D[0]/(2*base.span)].map(x=>x*32767),i0+ids[name]*8)
  };
 }
 continuous(q){
  const count=this.count;
  // Quaternion signs are equivalent in one pose but must agree for fractional samples.
  for(let f=1;f*count<q.length;f++){
   for(let i=f*count;i<(f+1)*count;i+=8){
     const j=i-count;
     if(q[i]*q[j]+q[i+1]*q[j+1]+q[i+2]*q[j+2]+q[i+3]*q[j+3]<0)
       for(let k=i;k<i+8;k++)q[k]*=-1
   }
  }
 }
}
// Recompute only the edited arm rows. Original clip and contact data remain immutable.
class ArmTrack{
 constructor(clip,rig,morphs){
  this.morphs=morphs;
  this.base=clip.solved;this.rig=rig;this.clip=clip;this.keys=[];
  this.rows=new PoseRows(clip,rig);
  this.solutions={l:[],r:[]};
  this.path={l:ArmLayer.names(rig,'l'),r:ArmLayer.names(rig,'r')};
 }
 apply(markers){
  const {clip,rig,base}=this;
  const keys=this.keys=ArmLayer.validate(markers,clip.length,clip.fps);
  this.solutions={l:[],r:[]};
  if(!keys.length){clip.solved=base;return}
  const {rotate,scale,sub,vec}=ArmLayer;
  const q=new Float32Array(base.q);
  const shapes=new Float32Array(base.shapes),track=new Float32Array(base.track);
  const nKeys=shapes.length/clip.length;
  const read=f=>this.rows.read(f);
  for(let s of ['l','r'])if(keys.some(k=>k.side===s)){
    this.solutions[s]=ArmLayer.fit(keys,s,clip.length,clip.fps,i=>ArmLayer.context(rig,read(i),s))
  }
  for(let f=0;f<clip.length;f++){
   if(!this.solutions.l[f]&&!this.solutions.r[f])continue;
   const get=read(f),set=this.rows.writer(f,q,get);
   for(let side of ['l','r']){
    const fit=this.solutions[side][f];if(!fit)continue;
    const {C,U,E,H,twist,family}=this.path[side];
    const start=[C,U,E,H].map(x=>get(x).p),[clav,arm,elbow,hand]=start;
    const [u,e,h]=fit.p,[qc,qu,qe,qw,qtu,qte]=fit.q;
    set(C,qc,clav);set(U,qu,u);set(E,qe,e);set(twist[0],qtu,u);set(twist[1],qte,e);
    for(let name of family)set(name,qw,vec(h,rotate(qw,sub(get(name).p,hand))));
    for(let field of ['flex','lift']){
     const j=this.morphs.indexOf(field+'_'+side);
     if(j>=0)shapes[f*nKeys+j]=fit[field]*255
    }
    // Adjust the displayed centre of mass under the same segment weights as contact.py.
    const rel=rotate(get(H).R,sub(rig.tail[H],rig.head[H]));
    const delta=vec(vec(scale(sub(u,arm),.028*.51),sub(e,elbow),.028*.49+.017*.57),
                    sub(h,hand),.017*.43+.008);
    const net=vec(delta,sub(rotate(qw,rel),rel),.008*.8);
    for(let j=0;j<3;j++)track[f*9+6+j]+=net[j]/1.076
   }
  }
  this.rows.continuous(q);
  clip.solved={...base,q,shapes,track}
 }
}
