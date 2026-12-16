'use strict';
// Garment dynamics for Studio 4. The authored sewing grid, not the UV-split
// render mesh, owns the masses and links. Cloth history belongs to a take.
// Input positions in m. Time in s. World offsets are applied before the
// final skinned triangle guard, in both raster and transform feedback paths.
const Fabric4=(()=>{
 const Shell=typeof module!=='undefined'&&module.exports?require('./shell.js'):Shell4;
 const clamp=(x,lo=0,hi=1)=>Math.min(hi,Math.max(lo,x));
 const step=(a,b,x)=>{const s=clamp((x-a)/(b-a));return s*s*(3-2*s)};
 const presets=Object.freeze({
  linen: {density:.145,drag:8.5,stretch:.0024,shear:.021,bend:.38,tether:21,slack:1.08,friction:.39},
  cotton:{density:.245,drag:12,stretch:.0014,shear:.013,bend:.19,tether:29,slack:.9,friction:.54},
  denim: {density:.465,drag:17,stretch:.00072,shear:.005,bend:.048,tether:39,slack:.64,friction:.68}
 });
 function material(value){
  if(value===false||value==='bound')return null;
  const v=typeof value==='string'?{preset:value}:value??{};
  const base=presets[v.preset??'cotton'];
  if(!base||!Object.hasOwn(presets,v.preset??'cotton'))throw Error('未知布料');
  const spec={...base,wind:[0,0,0],gravity:9.81,preset:'cotton',...v};
  for(const [k,min,max]of [['density',.015,2.5],['drag',0,68],['stretch',0,1],['shear',0,2],['bend',0,5],
    ['tether',6,100],['slack',.1,2.5],['friction',0,1.8],['gravity',0,40]]){
   if(!Number.isFinite(spec[k])||spec[k]<min||spec[k]>max)throw Error('布料参数超出范围 '+k)
  }
  if(!Array.isArray(spec.wind)||spec.wind.length!==3||!spec.wind.every(x=>Number.isFinite(x)&&Math.abs(x)<=20))throw Error('布料风速无效');
  spec.wind=spec.wind.slice();return spec
 }
 function fp16(a){
  if(typeof Float16Array!=='undefined')return new Float16Array(a.buffer,a.byteOffset,a.length);
  const f=new Float32Array(a.length);
  for(let i=0;i<a.length;i++){
   const x=a[i],e=(x>>10)&31,m=x&1023;
   f[i]=(x&32768?-1:1)*(e?Math.pow(2,e-15)*(1+m/1024):m/16777216)
  }
  return f
 }
 // The control points and their closest skinned triangles use exactly the
 // packed rest weights, twist rotations and morph deltas of the render mesh.
 function sampler(m,array,indices){
  const p=array(m.p),n=array(m.n,Int16Array),j=array(m.joints,Uint8Array),w=array(m.weights,Uint8Array);
  const addr=array(m.address,Uint32Array),delta=fp16(array(m.delta,Uint16Array)),dn=fp16(array(m.deltaN,Uint16Array));
  const count=indices.length,rest=new Float32Array(count*6),joint=new Uint16Array(count*4),weight=new Float32Array(count*4);
  const address=new Uint32Array(count);
  for(let i=0;i<count;i++){
   const v=indices[i];address[i]=addr[v];
   for(let k=0;k<3;k++){rest[6*i+k]=p[v*3+k];rest[6*i+k+3]=n[3*v+k]/32767}
   for(let k=0;k<4;k++){joint[4*i+k]=8*j[v*4+k];weight[4*i+k]=w[v*4+k]/255}
  }
  const dim=m.morphs.length,bones=m.rig.names.length*8;
  return (clip,f,out,transforms)=>{
   const src=clip.solved,base=f*bones,Q=src.q,root=src.root,keys=src.shapes;
   const ox=root[3*f],oy=root[3*f+1],oz=root[3*f+2];
   for(let k=0;k<bones;k+=8){
    const norm=1/Math.max(1,Math.sqrt(Q[base+k]**2+Q[base+k+1]**2+Q[base+k+2]**2+Q[base+k+3]**2));
    for(let z=0;z<4;z++){
     transforms[k+z]=Q[base+k+z]*norm;
     transforms[k+z+4]=Q[base+k+z+4]*norm*src.span
    }
   }
   for(let i=0;i<count;i++){
    const r=i*6;
    let x=rest[r],y=rest[r+1],z=rest[r+2],nx=rest[r+3],ny=rest[r+4],nz=rest[r+5];
    const a=address[i],from=(a>>>5)*4,end=from+4*(a&31);
    for(let q=from;q<end;q+=4){
     const k=keys[f*dim+delta[q+3]]/255;
     if(k>1.e-4){
      x+=delta[q]*k;y+=delta[q+1]*k;z+=delta[q+2]*k;
      nx+=dn[q]*k;ny+=dn[q+1]*k;nz+=dn[q+2]*k
     }
    }
    let qx=0,qy=0,qz=0,qw=0,dx=0,dy=0,dz=0,dw=0;
    for(let k=i*4;k<i*4+4;k++){
     let scale=weight[k];if(!scale)break;
     const h=joint[k],A=transforms[h],B=transforms[h+1],C=transforms[h+2],D=transforms[h+3];
     if(A*qx+B*qy+C*qz+D*qw<0)scale=-scale;
     qx+=scale*A;qy+=scale*B;qz+=scale*C;qw+=scale*D;
     dx+=scale*transforms[h+4];dy+=scale*transforms[h+5];dz+=scale*transforms[h+6];dw+=scale*transforms[h+7]
    }
    const k=2/Math.max(1e-12,qx*qx+qy*qy+qz*qz+qw*qw);
    let a0=qy*z-qz*y,b0=qz*x-qx*z,c0=qx*y-qy*x;
    out[r]=ox+x+k*(qw*(a0+dx)+qy*(c0+dz)-qz*(b0+dy)-dw*qx);
    out[r+1]=oy+y+k*(qw*(b0+dy)+qz*(a0+dx)-qx*(c0+dz)-dw*qy);
    out[r+2]=oz+z+k*(qw*(c0+dz)+qx*(b0+dy)-qy*(a0+dx)-dw*qz);
    a0=qy*nz-qz*ny;b0=qz*nx-qx*nz;c0=qx*ny-qy*nx;
    out[r+3]=nx+k*(qw*a0+qy*c0-qz*b0);
    out[r+4]=ny+k*(qw*b0+qz*a0-qx*c0);
    out[r+5]=nz+k*(qw*c0+qx*b0-qy*a0)
   }
  }
 }
 function lengthAt(p,i,j){
  const a=i*3,b=j*3;return Math.sqrt((p[a]-p[b])**2+(p[a+1]-p[b+1])**2+(p[a+2]-p[b+2])**2)
 }
 function area(p,i,j,k){
  const a=i*3,b=j*3,c=k*3;
  const x=p[b]-p[a],y=p[b+1]-p[a+1],z=p[b+2]-p[a+2];
  const u=p[c]-p[a],v=p[c+1]-p[a+1],w=p[c+2]-p[a+2];
  return .5*Math.hypot(y*w-z*v,z*u-x*w,x*v-y*u)
 }
 function network(rest,faces){
  const n=rest.length/3,areaAt=new Float32Array(n),open=new Map(),seen=new Set();
  const ids=[],length=[],type=[];
  const code=(a,b)=>Math.min(a,b)*n+Math.max(a,b);
  function link(i,j,k){
   const id=code(i,j),l=lengthAt(rest,i,j);
   if(seen.has(id)||l<.00002)return;
   seen.add(id);ids.push(i,j);length.push(l);type.push(k)
  }
  for(let i=0;i<faces.length;i+=4){
   const a=faces[i],b=faces[i+1],c=faces[i+2],d=faces[i+3];
   if(Math.max(a,b,c,d)>=n)throw Error('布料网格索引越界');
   const share=(area(rest,a,b,c)+area(rest,c,d,a))*.25;
   areaAt[a]+=share;areaAt[b]+=share;areaAt[c]+=share;areaAt[d]+=share;
   for(let e=0;e<4;e++)link(faces[i+e],faces[i+((e+1)%4)],0);
   link(a,c,1);link(b,d,1)
  }
  // Opposite points across each sewn edge resist folding. No springs cross
  // an open hem and duplicate texture coordinates do not split the grid.
  for(let i=0;i<faces.length;i+=4)for(let j=0;j<4;j++){
   const a=faces[i+j],b=faces[i+((j+1)%4)],c=faces[i+((j+2)%4)],d=faces[i+((j+3)%4)],key=code(a,b);
   const other=open.get(key);
   if(other){
    link(c,other.a===b?other.d:other.c,2);link(d,other.a===b?other.c:other.d,2);open.delete(key)
   }else open.set(key,{a,c,d})
  }
  return {links:Uint16Array.from(ids),restLength:Float32Array.from(length),type:Uint8Array.from(type),areaAt}
 }
 function grid(m,array,entry){
  if(!m.fabricGrid||!m.anatomy||m.linear)return null;
  const g=m.fabricGrid,n=g.count,base=m.layers.find(q=>q.role==='fabric');
  const faces=array(g.faces,Uint16Array),representative=array(g.representative,Uint32Array);
  const ids=array(g.ids,Uint16Array),gain=array(g.gain,Uint8Array);
  const vertices=base.vertices,positions=array(m.p),rest=new Float32Array(n*3),mobility=new Float32Array(n);
  if(!n||n!==representative.length||gain.length!==vertices*4||ids.length!==gain.length||faces.length%4)throw Error('布料控制网格无效');
  const H=m.rig.height/1.81,waist=m.rig.head.pelvis[2]+.074*H;
  const shoulder=m.rig.head.upperarm_r[2],span=Math.abs(m.rig.head.upperarm_r[1]);
  const indices=Array.from(representative),refs=new Map(),tri=new Uint32Array(n*3),bary=new Float32Array(n*3);
  const cover=new Float32Array(n);
  for(let i=0;i<n;i++){
   const id=representative[i];
   if(id<base.vertex||id>=base.vertex+vertices)throw Error('布料控制点越界');
   const x=positions[id*3],y=positions[id*3+1],z=positions[id*3+2];
   rest.set([x,y,z],i*3);
   const belt=step(.064,.011,Math.abs(z-waist)/H)*step(span+.044,span-.025,Math.abs(y));
   const seam=step(shoulder-.071*H,shoulder+.029*H,z)*step(span+.105,span-.014,Math.abs(y));
   const cuff=step(span+.01,span+.193,Math.abs(y));
   // Anchor the shoulder seams and waistband. Sleeves and lower legs carry
   // their own inertia even though the body underneath has the same rig.
   mobility[i]=clamp((.6+.25*cuff+.28*step(.63,.15,z/H))*(1-.98*Math.max(belt,seam)),.012,1);
   const k=id*4;
   if(entry.patch[k+3]<=0)continue;
   cover[i]=entry.patch[k+3];
   for(let j=0;j<3;j++){
    const v=entry.used[entry.patch[k+j]];
    if(!refs.has(v)){refs.set(v,indices.length);indices.push(v)}
    tri[3*i+j]=refs.get(v);bary[3*i+j]=entry.bary[3*id+j]
   }
  }
  for(let i=0;i<ids.length;i+=4){
   if(gain[i]+gain[i+1]+gain[i+2]+gain[i+3]!==16||Math.max(ids[i],ids[i+1],ids[i+2],ids[i+3])>=n)throw Error('布料细分权重无效')
  }
  const shell=Shell.prepare(m,array,indices,refs,representative,H);
  return {n,H,base,faces,ids,gain,rest,cover,tri,bary,mobility,network:network(rest,faces),shell,representative,
   pose:sampler(m,array,indices),slots:indices.length,bones:m.rig.names.length*8}
 }
 // The same material solver is usable without an HM08 mesh (e.g. a cape on
 // a procedural miniature). Use coordinates in metres, Z up. sample(i)
 // returns {points,capsules,root}; each capsule is [Ax,Ay,Az,Bx,By,Bz,r].
 // Vertex mass 0 means a sewn pin here. Body shapes and centres are sampled
 // at both ends of an interval and follow the garment through substeps.
 function panel({rest,faces,mobility,sample,length,fps=60,scale=1,slack=.6,floor,
   thickness=.006,ignore=null,material:cfg='cotton',cuts=null,tethers=null,quality=1}){
  const n=rest.length/3;
  if(!Number.isInteger(n)||n<4||n>=65535||mobility.length!==n||!faces.length||faces.length%4||
      !Number.isInteger(length)||length<1||typeof sample!=='function'||!Number.isFinite(fps)||fps<12||fps>240||
      !Number.isFinite(scale)||scale<=0||!Number.isFinite(slack)||slack<0||
      !Number.isFinite(thickness)||thickness<0||floor!=null&&!Number.isFinite(floor)||
      ignore&&ignore.length!==n||![1,2,3].includes(quality))throw Error('布片参数无效');
  if(!rest.every(Number.isFinite)||!mobility.every(w=>Number.isFinite(w)&&w>=0&&w<=1)
     ||!faces.every(k=>Number.isInteger(k)&&k>=0&&k<n))throw Error('布片拓扑无效');
  const shape=Float32Array.from(rest),quads=Uint16Array.from(faces),root=new Float32Array(length*3);
  let count;
  const g={n,H:scale,rest:shape,faces:quads,mobility:Float32Array.from(mobility),
   network:network(shape,quads),slots:n,bones:0,cover:new Uint8Array(n),free:true,slack,thickness,floor,ignore,cuts,quality};
  if(tethers){
   if(tethers.length!==n)throw Error('布片锚点数量错误');
   g.tethers=Uint16Array.from(tethers);g.span=new Float32Array(n);
   for(let i=0;i<n;i++){
    const j=tethers[i];
    if(!Number.isInteger(j)||j>=n||j<0||mobility[j]!==0)throw Error('布片牵引点没有固定');
    g.span[i]=lengthAt(shape,i,j)*1.044
   }
  }
  g.pose=(clip,i,out,bones,target)=>{
   const state=sample(i),p=state.points,k=state.capsules||[];
   if(count==null)count=k.length;
   if(k.length!==count||k.length%7||p.length!==n*3||!p.every(Number.isFinite)||!k.every(Number.isFinite)||
      (state.root&&(state.root.length!==3||!state.root.every(Number.isFinite))))throw Error('布片采样无效 F'+i);
   if(!target.capsules)target.capsules=new Float32Array(k.length);
   target.capsules.set(k);
   if(state.root)root.set(state.root,3*i);
   for(let j=0;j<n;j++){
    out[6*j]=p[3*j];out[6*j+1]=p[3*j+1];out[6*j+2]=p[3*j+2]
   }
  };
  const sim=create(g,{length,fps,solved:{root}},cfg);
  if(!sim)throw Error('独立布片需要面料');
  return {stats:sim.stats,sample:sim.sample,positions:sim.positions,length,fps}
 }
 // Edge constraints use accumulated XPBD multipliers per substep. Spring
 // compliance is divided by dt^2, not by the camera's frame count.
 function create(g,clip,settings){
  const cfg=material(settings);if(!cfg||!g)return null;
  const {n,H,tri,bary,faces,cover,network:mesh}=g;
  const {links,restLength,type,areaAt}=mesh;
  const rate=clip.fps||30;
  const substeps=clamp(Math.ceil((g.free?g.quality*60+60:90)/rate),1,16),dt=1/(rate*substeps);
  const buffer=(stride=3)=>new Float32Array(n*stride);
  const raw=new Float32Array(g.slots*6),bones=new Float32Array(g.bones);
  const shell=Shell.create(g.shell);
  const x=buffer(),before=buffer(),v=buffer(),tangent=buffer(),surface=buffer(),normal=buffer();
  const invMass=buffer(1),leash=buffer(1),servo=buffer(1),inherit=buffer(1);
  const compliance=new Float32Array(type.length),multiplier=new Float32Array(type.length);
  const soft=[cfg.stretch,cfg.shear,cfg.bend];
  for(let k=0;k<type.length;k++)compliance[k]=soft[type[k]]/(dt*dt);
  for(let i=0;i<n;i++){
   const m=g.mobility[i],seam=1-m;
   const frequency=cfg.tether/(.17+.83*m);
   invMass[i]=m===0?0:Math.max(.002,m*m)/(cfg.density*Math.max(.00009*H*H,areaAt[i]));
   leash[i]=g.free?g.slack*m*m*cfg.slack:H*(.00045+.047*m*m*cfg.slack);
   servo[i]=1-1/(1+(dt*frequency)**2);
   inherit[i]=1-Math.exp(-dt*(cfg.drag*(1+seam*1.46)+50*seam**3))
  }
  const basis=()=>({body:buffer(),cloth:buffer(),nrm:buffer()});
  let a=basis(),b=basis();
  function sample(t,out){
   g.pose(clip,t,raw,bones,out);
   for(let i=0;i<n;i++){
    const k=3*i,j=6*i;
    out.cloth[k]=raw[j];out.cloth[k+1]=raw[j+1];out.cloth[k+2]=raw[j+2];
    if(!cover[i])continue;
    const u=6*tri[k],s=6*tri[k+1],w=6*tri[k+2],l=bary[k],m=bary[k+1],r=bary[k+2];
    for(let z=0;z<3;z++){
     out.body[k+z]=l*raw[u+z]+m*raw[s+z]+r*raw[w+z];
     out.nrm[k+z]=l*raw[u+z+3]+m*raw[s+z+3]+r*raw[w+z+3]
    }
   }
  }
  const limit={hits:0,pressure:0};
  let shapes=null;
  function integrate(u,warm){
   const coarse=1-u,dt2=dt*dt,wind=cfg.wind;
   const relaxAir=Math.min(1,.0028/cfg.density);
   if(g.free){
    shapes??=new Float32Array(b.capsules.length);
    for(let j=0;j<shapes.length;j++)shapes[j]=a.capsules[j]*coarse+b.capsules[j]*u;
    normals(x,nFree)
   }
   for(let i=0;i<n;i++){
    const k=3*i;
    let air=0;
    if(g.free){
     const h=(wind[0]-v[k])*nFree[k]+(wind[1]-v[k+1])*nFree[k+1]+(wind[2]-v[k+2])*nFree[k+2];
     air=clamp(.55*h*Math.abs(h)/cfg.density,-64*H,64*H)
    }
    if(cover[i]){
     let d=0;
     for(let j=k;j<k+3;j++){
      surface[j]=a.body[j]*coarse+b.body[j]*u;
      normal[j]=a.nrm[j]*coarse+b.nrm[j]*u;
      d+=normal[j]*normal[j]
     }
     const mult=1/Math.sqrt(Math.max(1e-9,d));
     normal[k]*=mult;normal[k+1]*=mult;normal[k+2]*=mult
    }
    for(let j=k;j<k+3;j++){
     const target=a.cloth[j]*coarse+b.cloth[j]*u;
     const dv=warm?0:(b.cloth[j]-a.cloth[j])*rate;
     const accel=(j===k+2?-cfg.gravity:0)+(g.free?air*nFree[j]:0);
     let speed=v[j]+(dv-v[j])*inherit[i];
     speed+=(wind[j-k]-speed)*relaxAir*dt*8;
     tangent[j]=target;
     before[j]=x[j];
     x[j]+=speed*dt+accel*dt2;
     x[j]+=(target-x[j])*servo[i]
    }
   }
   multiplier.fill(0)
  }
  function distancePass(reverse){
   const count=restLength.length;
   for(let i=0;i<count;i++){
    const j=reverse?count-1-i:i,A=links[2*j],B=links[2*j+1],a=A*3,b=B*3;
    const dx=x[a]-x[b],dy=x[a+1]-x[b+1],dz=x[a+2]-x[b+2];
    const d=Math.sqrt(dx*dx+dy*dy+dz*dz);if(d<1e-8)continue;
    const wa=invMass[A],wb=invMass[B],alpha=compliance[j];
    if(!wa&&!wb)continue;
    const delta=(restLength[j]-d-alpha*multiplier[j])/(wa+wb+alpha);
    multiplier[j]+=delta;
    const f=delta/d,fa=f*wa,fb=f*wb;
    x[a]+=dx*fa;x[a+1]+=dy*fa;x[a+2]+=dz*fa;
    x[b]-=dx*fb;x[b+1]-=dy*fb;x[b+2]-=dz*fb
   }
  }
  function project(final,warm){
   const thick=.0027*H;
   for(let i=0;i<n;i++){
    const k=3*i,dx=x[k]-tangent[k],dy=x[k+1]-tangent[k+1],dz=x[k+2]-tangent[k+2];
    const d2=dx*dx+dy*dy+dz*dz,t=leash[i];
    if(d2>t*t){
     const h=t/Math.sqrt(d2);
     x[k]=tangent[k]+dx*h;x[k+1]=tangent[k+1]+dy*h;x[k+2]=tangent[k+2]+dz*h
    }
    if(!cover[i])continue;
    const nx=normal[k],ny=normal[k+1],nz=normal[k+2];
    const sx=x[k]-surface[k],sy=x[k+1]-surface[k+1],sz=x[k+2]-surface[k+2];
    const gap=nx*sx+ny*sy+nz*sz;
    if(gap>=thick)continue;
    const lateral=sx*sx+sy*sy+sz*sz-gap*gap;
    if(lateral>.005*H*H)continue;
    const correction=Math.min(thick-gap,.023*H)*cover[i];
    x[k]+=nx*correction;x[k+1]+=ny*correction;x[k+2]+=nz*correction;
    if(!final)continue;
    limit.hits++;limit.pressure=Math.max(limit.pressure,correction);
    // Coulomb friction on relative slip, not absolute world velocity.
    const fraction=warm?0:1/substeps;
    const vx=x[k]-before[k]-(b.body[k]-a.body[k])*fraction;
    const vy=x[k+1]-before[k+1]-(b.body[k+1]-a.body[k+1])*fraction;
    const vz=x[k+2]-before[k+2]-(b.body[k+2]-a.body[k+2])*fraction;
    const inward=vx*nx+vy*ny+vz*nz;
    const f=Math.min(1,cfg.friction*correction/Math.sqrt(Math.max(1e-12,vx*vx+vy*vy+vz*vz-inward*inward)));
    x[k]-=f*(vx-nx*inward);x[k+1]-=f*(vy-ny*inward);x[k+2]-=f*(vz-nz*inward)
   }
  }
  function collide(warm,final){
   const floor=g.floor==null?-Infinity:g.floor+g.thickness;
   for(let i=0;i<n;i++){
    if(!invMass[i])continue;
    const j=i*3,except=g.ignore?.[i]||0;
    let X=x[j],Y=x[j+1],Z=x[j+2];
    for(let k=0;k<shapes.length;k+=7){
     if(k<224&&(except&(1<<(k/7))))continue;
     const r=shapes[k+6]+g.thickness;if(r<=0)continue;
     const u=shapes[k],w=shapes[k+1],h=shapes[k+2];
     const ax=shapes[k+3]-u,ay=shapes[k+4]-w,az=shapes[k+5]-h;
     const t=clamp(((X-u)*ax+(Y-w)*ay+(Z-h)*az)/Math.max(1e-10,ax*ax+ay*ay+az*az));
     let dx=X-u-ax*t,dy=Y-w-ay*t,dz=Z-h-az*t;
     const d2=dx*dx+dy*dy+dz*dz;if(d2>=r*r)continue;
     const d=Math.sqrt(d2),gap=r-d;
     if(d<1e-7){dx=nFree[j];dy=nFree[j+1];dz=nFree[j+2]}
     else{dx/=d;dy/=d;dz/=d}
     X+=gap*dx;Y+=gap*dy;Z+=gap*dz;
     if(!final)continue;
     limit.hits++;limit.pressure=Math.max(limit.pressure,gap);
     if(warm)continue;
     const q=a.capsules,s=b.capsules;
     const vx=X-before[j]-((s[k]-q[k])*(1-t)+(s[k+3]-q[k+3])*t)/substeps;
     const vy=Y-before[j+1]-((s[k+1]-q[k+1])*(1-t)+(s[k+4]-q[k+4])*t)/substeps;
     const vz=Z-before[j+2]-((s[k+2]-q[k+2])*(1-t)+(s[k+5]-q[k+5])*t)/substeps;
     const speed=vx*dx+vy*dy+vz*dz;
     const friction=Math.min(1,cfg.friction*gap/Math.sqrt(Math.max(1e-12,vx*vx+vy*vy+vz*vz-speed*speed)));
     X-=friction*(vx-speed*dx);Y-=friction*(vy-speed*dy);Z-=friction*(vz-speed*dz)
    }
    if(Z<floor){
     const d=floor-Z,mu=Math.min(1,cfg.friction*d/Math.max(1e-8,Math.hypot(X-before[j],Y-before[j+1])));
     X-=(X-before[j])*mu;Y-=(Y-before[j+1])*mu;Z=floor;
     if(final){limit.hits++;limit.pressure=Math.max(limit.pressure,d)}
    }
    x[j]=X;x[j+1]=Y;x[j+2]=Z
   }
  }
  // Inequality tethers propagate a moving seam through a long sheet without
  // straightening folds. A capsule that would cross an edge is also tested
  // at its midpoint, with corrections redistributed to the two endpoints.
  function seamPass(){
   if(!g.tethers)return;
   for(let i=0;i<n;i++){
    const a=3*i,b=3*g.tethers[i];if(a===b)continue;
    const dx=x[a]-x[b],dy=x[a+1]-x[b+1],dz=x[a+2]-x[b+2];
    const l=dx*dx+dy*dy+dz*dz,s=g.span[i];if(l<=s*s)continue;
    const u=s/Math.sqrt(l);
    x[a]=x[b]+u*dx;x[a+1]=x[b+1]+u*dy;x[a+2]=x[b+2]+u*dz
   }
  }
  function edgePass(){
   if(!g.tethers)return;
   for(let j=0;j<restLength.length;j++){
    if(type[j]!==0)continue;
    const l=links[2*j],r=links[2*j+1],a=l*3,b=r*3,wl=invMass[l],wr=invMass[r];
    if(!wl&&!wr)continue;
    const lx=x[b]-x[a],ly=x[b+1]-x[a+1],lz=x[b+2]-x[a+2];
    if(lx*lx+ly*ly+lz*lz<1.12*restLength[j]**2)continue;
    const left=2*wl/(wl+wr),right=2-left;
    for(let k=0;k<shapes.length;k+=7){
     if(g.ignore&&k<224&&(g.ignore[l]|g.ignore[r])&(1<<(k/7)))continue;
     const rad=shapes[k+6]+g.thickness;
     const sx=shapes[k],sy=shapes[k+1],sz=shapes[k+2];
     const u=shapes[k+3]-sx,v=shapes[k+4]-sy,w=shapes[k+5]-sz;
     let X=.5*(x[a]+x[b])-sx,Y=.5*(x[a+1]+x[b+1])-sy,Z=.5*(x[a+2]+x[b+2])-sz;
     const t=clamp((u*X+v*Y+w*Z)/Math.max(1.e-10,u*u+v*v+w*w));
     X-=u*t;Y-=v*t;Z-=w*t;
     const d=X*X+Y*Y+Z*Z;
     if(d>=rad*rad||d<1.e-12)continue;
     const h=Math.min(.022*H,rad-Math.sqrt(d))/Math.sqrt(d);
     x[a]+=X*h*left;x[a+1]+=Y*h*left;x[a+2]+=Z*h*left;
     x[b]+=X*h*right;x[b+1]+=Y*h*right;x[b+2]+=Z*h*right
    }
   }
  }
  function strainPass(reverse){
   let worst=1;
   for(let u=0;u<restLength.length;u++){
    const j=reverse?restLength.length-u-1:u;
    if(type[j]===2)continue;
    const l=links[2*j],r=links[2*j+1],a=l*3,b=r*3;
    const dx=x[a]-x[b],dy=x[a+1]-x[b+1],dz=x[a+2]-x[b+2];
    const d2=dx*dx+dy*dy+dz*dz,max=restLength[j]*(type[j]===0?1.09:1.17);
    if(d2<=max*max)continue;
    const w=invMass[l]+invMass[r];if(!w)continue;
    const d=Math.sqrt(d2);worst=Math.max(worst,d/max);
    const factor=(1-max/d)/w,A=invMass[l]*factor,B=invMass[r]*factor;
    x[a]-=dx*A;x[a+1]-=dy*A;x[a+2]-=dz*A;
    x[b]+=dx*B;x[b+1]+=dy*B;x[b+2]+=dz*B
   }
   return worst
  }
  function advance(t,warm=false){
   integrate(t,warm);
   distancePass(false);project(false,warm);
   if(g.free){
    seamPass();collide(warm,false);
    for(let pass=1;pass<g.quality;pass++){
     distancePass(true);seamPass();edgePass();collide(warm,false);
     distancePass(false)
    }
   }
   distancePass(true);project(true,warm);
   if(g.free){
    seamPass();edgePass();collide(warm,true);
    if(g.tethers&&t===1)for(let step=0;step<10;step++){
     const excess=strainPass(step%2);
     if(excess===1)break;
     edgePass();collide(warm,false);
     if(excess<1.015)break
    }
   }
   shell?.project(x,tangent);
   for(let i=0;i<x.length;i++){
    const target=warm?0:(b.cloth[i]-a.cloth[i])*rate;
    const velocity=(x[i]-before[i])/dt;
    v[i]=g.tethers?clamp(velocity,-24*H,24*H):target+clamp(velocity-target,-3.2*H,3.2*H)
   }
  }
  const nBase=buffer(),nFree=buffer(),reference=buffer();
  function normals(p,out){
   out.fill(0);
   for(let j=0;j<faces.length;j+=4){
    const i=3*faces[j],k=3*faces[j+1],s=3*faces[j+2],t=3*faces[j+3];
    const u=p[s]-p[i],y=p[s+1]-p[i+1],z=p[s+2]-p[i+2];
    const v=p[t]-p[k],w=p[t+1]-p[k+1],a=p[t+2]-p[k+2];
    const nx=y*a-z*w,ny=z*v-u*a,nz=u*w-y*v;
    for(let l=0;l<4;l++){
     const c=3*faces[j+l];out[c]+=nx;out[c+1]+=ny;out[c+2]+=nz
    }
   }
   for(let i=0;i<out.length;i+=3){
    const x=out[i],y=out[i+1],z=out[i+2],s=1/Math.sqrt(Math.max(1e-16,x*x+y*y+z*z));
    out[i]*=s;out[i+1]*=s;out[i+2]*=s
   }
  }
  const frames=[];let bytes=0;
  function bake(f){
   limit.hits=0;limit.pressure=0;
   sample(f,b);
   shell?.refresh(raw,bones,clip,f);
   reference.set(b.cloth);
   shell?.guide(b.cloth);
   let cut=!f||!!g.cuts?.[f];
   if(!cut){
    const root=clip.solved.root,i=f*3;
    cut=Math.hypot(root[i]-root[i-3],root[i+1]-root[i-2],root[i+2]-root[i-1])>.95*H
   }
   if(cut){
    x.set(b.cloth);v.fill(0);
    for(const k of ['cloth','nrm','body'])a[k].set(b[k]);
    if(g.free)a.capsules=b.capsules.slice();
    for(let j=0;j<12;j++)advance(1,true);
    v.fill(0);limit.hits=0;limit.pressure=0
   }
   for(let j=1;j<=substeps;j++)advance(j/substeps);
   if(g.free){
    let peak=0,sum=0;
    for(let j=0;j<x.length;j++){
     const d=x[j]-reference[j];peak=Math.max(peak,Math.abs(d));sum+=d*d
    }
    if(!Number.isFinite(peak))throw Error('布片位移异常 F'+f);
    const temp=a;a=b;b=temp;
    frames.push({points:x.slice(),rms:Math.sqrt(sum/n),peak,contacts:limit.hits,pressure:limit.pressure});
    bytes+=x.byteLength;return
   }
   normals(reference,nBase);normals(x,nFree);
   const delta=new Int16Array(n*3),lighting=new Int8Array(n*3);
   let peak=0,sum=0;
   for(let i=0;i<delta.length;i++){
    const offset=x[i]-reference[i];
    if(!Number.isFinite(offset)||Math.abs(offset)>.32)throw Error('布料位移异常 F'+f+' #'+Math.floor(i/3));
    delta[i]=Math.round(offset*100000);
    lighting[i]=clamp(Math.round((nFree[i]-nBase[i])*92),-127,127);
    peak=Math.max(peak,Math.abs(offset));sum+=offset*offset
   }
   const temp=a;a=b;b=temp;
   const fine=shell?.refine(delta,g.ids,g.gain);
   bytes+=delta.byteLength+lighting.byteLength+(fine?fine.ids.byteLength+fine.offsets.byteLength:0);
   frames.push({delta,lighting,peak,rms:Math.sqrt(sum/n),contacts:limit.hits,pressure:limit.pressure,shell:shell?.stats(),fine})
  }
  function sampleFrame(i){
   if(!Number.isFinite(i))throw Error('无效布料时刻');
   i=clamp(Math.floor(i),0,clip.length-1);
   while(frames.length<=i)bake(frames.length);
   return frames[i]
  }
  function positions(f,out=buffer()){
   if(!Number.isFinite(f)||out.length!==3*n)throw Error('布片读出范围无效');
   f=clamp(f,0,clip.length-1);
   const left=sampleFrame(f),u=f-Math.floor(f),right=u?sampleFrame(f+1):left;
   for(let j=0;j<out.length;j++)out[j]=left.points[j]*(1-u)+right.points[j]*u;
   return out
  }
  // Compact per-frame control samples. Interpolate the same physical nodes
  // for every detail level; UV seam duplicates receive identical offsets.
  const floats=buffer(6);
  function write(f,out){
   if(!Number.isFinite(f)||out.length<g.base.vertices*6)throw Error('布料读出范围无效');
   f=clamp(f,0,clip.length-1);
   const one=sampleFrame(f),t=f-Math.floor(f),two=t?sampleFrame(f+1):one;
   const {vertices}=g.base,{ids,gain}=g;
   for(let i=0;i<n;i++){
    for(let k=0;k<3;k++){
     const j=3*i+k;
     floats[6*i+k]=(one.delta[j]*(1-t)+two.delta[j]*t)/1600000;
     floats[6*i+3+k]=(one.lighting[j]*(1-t)+two.lighting[j]*t)/1472
    }
   }
   for(let i=0;i<vertices;i++){
    const k=i*4,s=i*6;
    const a=6*ids[k],b=6*ids[k+1],c=6*ids[k+2],d=6*ids[k+3];
    const u=gain[k],v=gain[k+1],w=gain[k+2],h=gain[k+3];
    for(let j=0;j<6;j++)out[s+j]=u*floats[a+j]+v*floats[b+j]+w*floats[c+j]+h*floats[d+j]
   }
   if(one.fine){
    applyFine(one.fine,out,(1-t)/100000);
    if(t)applyFine(two.fine,out,t/100000)
   }
   return one
  }
  function applyFine({ids,offsets},out,w){
   for(let j=0;j<ids.length;j++){
    const k=6*ids[j];
    out[k]+=w*offsets[3*j];out[k+1]+=w*offsets[3*j+1];out[k+2]+=w*offsets[3*j+2]
   }
  }
  // Blender's native base cage has one point per original garment vertex.
  // Keep sparse post-simulation corrections at those points, exactly once.
  function controls(f,out=new Int16Array(3*n)){
   if(out.length!==n*3)throw Error('布料导出网格不匹配');
   const {delta,fine}=sampleFrame(f);out.set(delta);
   if(fine)for(let j=0;j<fine.ids.length;j++){
    const id=fine.ids[j],s=g.ids[4*id];if(g.representative[s]-g.base.vertex!==id)continue;
    for(let k=0;k<3;k++)out[3*s+k]=clamp(delta[3*s+k]+fine.offsets[3*j+k],-32767,32767)
   }
   return out
  }
  return {write,controls,positions,sample:sampleFrame,stats:()=>({preset:cfg.preset,controls:n,links:restLength.length,
   substeps,baked:frames.length,bytes,active:cover.reduce((a,b)=>a+(b>0),0)})}
 }
 return {grid,create,panel,material,presets}
})();
if(typeof module!=='undefined'&&module.exports)module.exports=Fabric4;
