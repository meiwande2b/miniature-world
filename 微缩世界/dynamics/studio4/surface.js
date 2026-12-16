'use strict';
// Local contact surfaces in the actor's own hand space. Skin triangles are
// rasterised into two opposing depth profiles once per hand shape, on the CPU.
// The profiles set the wrist gap. The renderer never rescales the fingers.
const Surface4=((R)=>{
 const {O,X,Y,Z,I,sub,vec,rotate,dot,scale,unit,sign,inv,blend,clamp,axis,mul,dist,compile}=R;
 const store=new WeakMap(),bodyCache=new WeakMap();
 function register(body,buf){
  const r=body.rig;
  if(bodyCache.has(buf)){store.set(r,bodyCache.get(buf));return}
  const {meta:m,array}=Dynamics.unpack(buf);
  const pos=array(m.p),mat=array(m.mat,Uint8Array),joint=array(m.joints,Uint8Array);
  const weights=array(m.weights,Uint8Array),tri=array(m.index,Uint32Array);
  const data={sides:{},profile:new Map(),pos,mat,joint,weights,rig:r,linear:!!m.linear};
  const tags=m.materials.map((x,i)=>(m.external&&!m.human4)?/skin|body|hand|皮肤|肌肤|手部/i.test(x.name):i===7);
  for(const side of R.sides){
   const base='hand_'+side,part=compile(r).tree[base];
   const names=new Set(part),bits=r.names.map(k=>names.has(k));
   let faces=[],hand=[],tips={},vmap=new Map();
   for(const k of R.tips)tips[k]=[];
   if(tags.some(x=>x))for(let i=0;i<m.vertices;i++){
    if(!tags[mat[i]]||!bits[joint[4*i]])continue;
    const k=r.names[joint[4*i]];
    if(k.endsWith('_03_'+side))tips[k.split('_')[0]]?.push(i);
    vmap.set(i,hand.length);hand.push(i)
   }
   for(let i=0;i<tri.length;i+=3)if(vmap.has(tri[i])&&vmap.has(tri[i+1])&&vmap.has(tri[i+2]))
    faces.push([vmap.get(tri[i]),vmap.get(tri[i+1]),vmap.get(tri[i+2])]);
   data.sides[side]={faces,hand,tips}
  }
  store.set(r,data);bodyCache.set(buf,data)
 }
 function skin(m,p,indices){
  const {rig:r,pos,weights:W,joint:J}=m;
  const bones=r.names.map(k=>{
   const {R:q,p:v}=p[k];
   const dv=sub(v,rotate(q,r.head[k]));
   return [...q,...mul([0,...dv],q).map(x=>.5*x)]
  });
  return indices.map(i=>{
   const rest=[pos[i*3],pos[i*3+1],pos[i*3+2]];
   const a=[0,0,0,0,0,0,0,0],linear=[0,0,0];
   for(let j=0;j<4;j++){
    const id=4*i+j,b=bones[J[id]],wt=W[id]/255;
    if(!wt)continue;
    if(m.linear){
     const k=r.names[J[id]],v=R.point(p,k,sub(rest,r.head[k]));
     for(let l=0;l<3;l++)linear[l]+=wt*v[l]
    }else{
     const s=(a[0]*b[0]+a[1]*b[1]+a[2]*b[2]+a[3]*b[3]<0?-1:1)*wt;
     for(let l=0;l<8;l++)a[l]+=s*b[l]
    }
   }
   if(m.linear)return linear;
   const d=1/Math.max(1.e-9,Math.hypot(a[0],a[1],a[2],a[3]));
   const norm=a.map(x=>x*d),q=norm.slice(0,4);
   return vec(rotate(q,rest),mul(norm.slice(4),inv(q)).slice(1),2)
  })
 }
 function pose(r,s,q,cmd){
  const p=R.bindPose(r),h='hand_'+s;
  R.orient(r,p,h,q);
  R.fingers(r,p,s,cmd);
  return p
 }
 function pad(c,s,cmd,normal,which='index'){
  const m=store.get(c.r),ids=m?.sides[s].tips[which];
  if(!ids?.length)return .003*c.H;
  const h='hand_'+s,p=pose(c.r,s,cmd.R,cmd);
  const end=R.fingerTip(c.r,p,s,which);
  let gap=-Infinity;
  for(const x of skin(m,p,ids))gap=Math.max(gap,dot(sub(end,x),normal));
  return clamp(gap,-.014*c.H,.019*c.H)
 }
 // Support mapping for an entire deformed hand. A palm marker by itself
 // cannot prevent a bent knuckle or a fingertip crossing a plane.
 function support(r,s,p,n){
  const data=store.get(r),ids=data?.sides[s].hand;
  if(!ids?.length)return null;
  const origin=p['hand_'+s].p;
  let gap=Infinity,result=null;
  for(const x of skin(data,p,ids)){
   const along=dot(sub(x,origin),n);
   if(along<gap){gap=along;result=x}
  }
  return result&&{point:result,offset:sub(result,origin)}
 }
 const highFive={tilt:.107,curl:.033,spread:.121,thumb:[-.127,.061,.046]};
 function orientation(r,s,normal){
  const rise=unit(vec(vec(Z,R.cross(normal,Z),-.075*sign(s)),normal,highFive.tilt));
  return R.handFrame(r,s,rise,normal)
 }
 const delta=.0009,width=354,height=398;
 function raster(m,s,dir){
  const key=s+dir;
  if(m.profile.has(key))return m.profile.get(key);
  const r=m.rig,q=orientation(r,s,[dir,0,0]);
  const p=pose(r,s,q,highFive);
  const h='hand_'+s;
  const center=R.point(p,h,scale(sub(r.head['middle_01_'+s]||r.tail[h],r.head[h]),.63));
  const hand=m.sides[s];
  const coords=skin(m,p,hand.hand).map(v=>{
   const [x,y,z]=sub(v,center);
   return [y/delta+width*.5,z/delta+height*.36,x*dir]
  });
  const depth=new Float32Array(width*height).fill(-1);
  for(const tri of hand.faces){
   const [a,b,c]=tri.map(i=>coords[i]),x=b[0]-a[0],y=b[1]-a[1],u=c[0]-a[0],v=c[1]-a[1];
   const div=x*v-y*u;if(Math.abs(div)<1e-10)continue;
   const i0=Math.max(0,Math.ceil(Math.min(a[0],b[0],c[0]))),j0=Math.max(0,Math.ceil(Math.min(a[1],b[1],c[1])));
   const i1=Math.min(width-1,Math.max(a[0],b[0],c[0])),j1=Math.min(height-1,Math.max(a[1],b[1],c[1]));
   for(let j=j0;j<=j1;j++)for(let i=i0;i<=i1;i++){
    const l=((i-a[0])*v-(j-a[1])*u)/div,k=((j-a[1])*x-(i-a[0])*y)/div;
    if(l<0||k<0||l+k>1)continue;
    const z=a[2]*(1-k-l)+b[2]*l+c[2]*k;
    if(z>depth[j*width+i])depth[j*width+i]=z
   }
  }
  m.profile.set(key,depth);
  return depth
 }
 function meet(a,b){
  const am=store.get(a.r),bm=store.get(b.r);
  const s=a.spec.side||'r',t=b.spec.side||'r';
  if(!am?.sides[s].faces.length||!bm?.sides[t].faces.length)return .024*a.H;
  const p=raster(am,s,1),q=raster(bm,t,-1);
  let far=0;
  for(let i=0;i<p.length;i++)far=Math.max(far,p[i]+q[i]);
  return clamp(far+.00068,.018,.112)*a.H/(a.H+b.H)
 }
 return {register,store,skin,pose,pad,support,meet,highFive,orientation}
})(Rig4);

