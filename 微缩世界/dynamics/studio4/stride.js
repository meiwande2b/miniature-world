'use strict';
// Side-on distance running. One phase unit = 1/20 of a full gait cycle.
// Pose landmarks estimated from the side views at 74.5 and 134.1 s in
// BV1Rh4y1U71c. Dimensions, contact and depth are reconstructed for the rig.
const Stride4=(R=>{
 const {D,sub,vec,scale,mul,rotate,euler,unit,sign,sides,lerp,step,clamp}=R;
 const {sin,cos,PI}=Math;
 // Integrate a smooth speed ramp analytically so the camera and feet share a clock.
 function clock(t,slow){
  if(!slow)return t;
  const ramp=x=>x<=0?0:x>=.8?x-.4:.8*((x/.8)**3-.5*(x/.8)**4);
  return t-.65*(ramp(t-3.2)-ramp(t-7))
 }
 function curve(keys,t){
  let i=1;while(i<keys.length-1&&keys[i][0]<t)i++;
  const [x,y]=keys[i-1],[z,w]=keys[i],h=z-x,u=clamp((t-x)/h);
  function slope(j){
   const [a,b,m]=keys[j];if(m!=null)return m;
   const l=keys[j-1],r=keys[j+1];
   if(!l||!r||(b-l[1])*(r[1]-b)<=0)return 0;
   return (r[1]-l[1])/(r[0]-l[0])
  }
  return lerp(y,w,u*u*(3-2*u))+h*u*(1-u)*((1-u)*slope(i-1)-u*slope(i))
 }
 const pitchKeys=[[0,-4,2],[1,0],[2,3],[3,10],[4,32],[4.7,54],[5,64],[6,78],[7,88],[8,102],[9,112],[10,109],[11,100],[12,91],[13,82],[14,71],[15,55],[16,38],[17,20],[18,4],[19,-5],[20,-4,2]];
 // Vertical pelvis offset and shoe clearance in units of hip-to-ankle length.
 const height=[[0,-.026,-.026],[1,-.047],[2.02,-.057],[3,-.047],[4,-.021],[5.4,.016],[7.05,.036],[9,.001],[10,-.026,-.026]];
 // During recovery, guide the knee and shank angles. The foot folds up
 // behind the hip before swinging through, avoiding an IK shortcut.
 const femur=[[4.7,-20,-6],[6,-27],[8,-37],[9,-36],[10,-30],[11,-20],[12,-6],[13,14],[14,32],[15,46],[16,53],[17,52],[18,44],[19,35],[20,26,-6]];
 const shin=[[4.7,-55,-4],[6,-63],[7,-73],[8,-89],[9,-107],[10,-121],[11,-129],[12,-127],[13,-114],[14,-98],[15,-79],[16,-54],[17,-28],[18,-4],[19,11],[20,14]];
 const mod=(x,n)=>x-n*Math.floor(x/n);
 function pose(c,d,sequence=null){
  const {r,u,y,H,dim,spec}=c;
  const t=clock(Math.max(0,d.t),spec.runSlow),f=t*(spec.cadence??180)/6+(spec.runPhase??0);
  const L=(dim.thigh_l+dim.calf_l+dim.thigh_r+dim.calf_r)*.5;
  const stride=Math.min(2.03*L,spec.stepLength??1.55),x=f*.1*stride,phi=f*PI/10,drive=cos(phi+.95),bounce=curve(height,mod(f,10));
  const base=c.local([x,0,0]),p=d.p=R.bindPose(r,base,y);
  sequence?.bind(p);
  d.origin=base;
  const q=(yaw,pitch,roll)=>mul(y,euler(yaw*D,pitch*D,roll*D));
  const hips=-7*drive,roll=3.25*sin(phi+.75),twist=8.6*cos(phi+.63);
  p.pelvis.p=c.local([x+.005*H*sin(2*phi),.019*H*cos(phi-.91),r.head.pelvis[2]+L*(bounce-.047)]);
  p.pelvis.R=q(hips,7+1.6*sin(2*phi),roll);
  for(const [k,w] of [['spine_01',.28],['spine_02',.66],['spine_03',1]]){
   p[k].R=q(lerp(hips,twist,w),9.4-1.5*cos(2*phi-.22)+.5*sin(t*4),lerp(roll,-1.9*sin(phi+.4),w))
  }
  for(const s of sides)p['clavicle_'+s].R=mul(p.spine_03.R,euler(2*D*cos(phi+.31),0,sign(s)*D*(.5-1.8*sin(2*phi))));
  p.head.R=q(1.8*cos(phi+.37)+1.7*sin(t*2.1),2.6+1.45*sin(2*phi-.25)+.55*sin(t*3.2),-.85*sin(phi));
  p.neck_01.R=R.blend(p.spine_03.R,p.head.R,.54);
  for(const k of r.names)if(k.startsWith('eye_')||k.startsWith('tail_'))p[k].R=p.head.R;
  R.fk(r,p);
  const feet={};let lower=0;
  for(const s of sides){
   const a=sign(s),h='foot_'+s,b='ball_'+s,phase=mod(f+(a<0?10:0),20),plant=phase<=4.700001;
   const pitch=curve(pitchKeys,phase),yaw=a*(3.4+4.2*step(6,10,phase)*step(17,12,phase));
   const toe=r.toe_flex?-Math.min(36,Math.max(0,pitch-3)*.74)*step(7.6,4.7,phase):0;
   const rot=q(yaw,pitch,0),ball=q(yaw,pitch+toe,0);
   const pivot=sub(r.head[b],r.head[h]);
   // Rotate around the ball during push-off. Evaluate the deforming outsole,
   // including the toe joint, before computing the ankle height.
   const probe={[h]:{p:R.O,R:rot},[b]:{p:rotate(rot,pivot),R:ball}};
   const pad=-Math.min(...R.sole(r,probe,s).map(v=>v[2]));
   const pin=ang=>vec([pivot[0],0,-c.pad[s]],rotate(euler(0,ang*D,0),[pivot[0],0,-c.pad[s]]),-1)[0];
   const reach=.302*L;
   const dx=reach-phase*.1*stride+pin(pitch);
   const dy=a*L*(.061+.089*step(5,10,phase)*step(19,12,phase));
   const A=p['thigh_'+s].p,limit=.996*(dim['thigh_'+s]+dim['calf_'+s]);
   let target=c.local([x+dx,dy,pad]);
   if(!plant){
    const theta=curve(femur,phase)*D,beta=curve(shin,phase)*D;
    const l1=dim['thigh_'+s],l2=dim['calf_'+s];
    const lateral=dy-rotate(R.inv(y),sub(A,base))[1];
    const swing=vec(A,rotate(y,[l1*sin(theta)+l2*sin(beta),lateral,-l1*cos(theta)-l2*cos(beta)]));
    const lead=phase<10?0:20;
    const extra=phase<10?phase-4.7:20-phase;
    const roll=phase<10?pin(54)+(phase-4.7)*.035:pin(-4);
    const guide=c.local([x+reach-(phase-lead)*.1*stride+roll,dy,pad+L*extra*(phase<10?.071:.049)]);
    target=R.mix(guide,swing,step(0,phase<10?1.9:.89,extra));
    target[2]=Math.max(target[2],u.position[2]+pad+.038*L*step(0,1.3,extra))
   }
   // A recovering ankle must clear the ground without forcing the
   // knee into full extension in the last part of the forward swing.
   if(phase>16){
    const diff=sub(A,target),length=limit*(.971+.029*step(19,20,phase));
    const edge=A[2]-Math.sqrt(Math.max(.01,length*length-diff[0]**2-diff[1]**2));
    target[2]=Math.max(target[2],edge)
   }
   const delta=sub(A,target);
   if(plant)lower=Math.max(lower,delta[2]-Math.sqrt(Math.max(.01,limit**2-delta[0]**2-delta[1]**2)));
   feet[s]={target,rot,ball,plant,phase};
  }
  if(lower>0)R.shift(r,p,'pelvis',[0,0,-lower]);
  for(const s of sides){
   const a=sign(s),v=feet[s],A=p['thigh_'+s].p;
   const pole=vec(A,rotate(y,[.63,a*.004,-.22]));
   R.limb(r,p,s,{target:v.target,pole,R:v.rot,limits:[6,149]},null,true);
   R.orient(r,p,'ball_'+s,v.ball);
   d.feet[s]={mode:'roll',name:'track',z:u.position[2],groundOnly:!v.plant};
   const angle=(v.phase/10)*PI;
   const wave=cos(angle+.95);
   const upper=(-22-40*wave)*D,fore=upper+(109+3*wave+3*sin(angle-.6))*D;
   const elbow=vec(p['upperarm_'+s].p,rotate(y,scale(unit([sin(upper),a*(.225+.071*wave),-cos(upper)]),dim['upperarm_'+s])));
   const ray=unit([sin(fore),-a*(.21-.158*wave),-cos(fore)]);
   const wrist=vec(elbow,rotate(y,ray),dim['lowerarm_'+s]);
   const hand=R.handFrame(r,s,rotate(y,ray),rotate(y,[.15,-a,-.18]));
   const seam=!!r.envelope?.['axilla_'+s];
   R.limb(r,p,s,{target:wrist,pole:elbow,R:hand,exact:true,clearance:seam,seam},null);
   R.fingers(r,p,s,{curl:.76+.04*wave,thumb:.45,spread:.016});
  }
  Object.assign(d.shapes,{focus:.42,breath:.51+.29*sin(5*t),part:.27,jaw:.09,blink:Math.exp(-(((t-1.61)/.057)**2))+Math.exp(-(((t-5.2)/.048)**2))});
 }
 return {pose,clock}
})(typeof Rig4!=='undefined'?Rig4:require('./rig.js'));
if(typeof module!=='undefined'&&module.exports)module.exports=Stride4;
