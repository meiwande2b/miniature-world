'use strict';
// Additional non-local body contacts. A reference triangle keeps material on
// the correct side of its own limb, but knows nothing about a hand, the other
// leg or a shoe arriving from elsewhere. Sample the uncut animated skin in
// material space, hash the samples in *world* space at the current time.
// All lengths are metres. All work arrays are per actor, never per mesh.
const Shell4=(()=>{
 const clamp=(x,a,b)=>Math.min(b,Math.max(a,x));
 function region(name){
  const j=/_l($|_)/.test(name)?0:1;
  if(/^upperarm/.test(name))return 2+j;
  if(/^lowerarm/.test(name))return 4+j;
  if(/^(hand|thumb|index|middle|ring|pinky)_/.test(name))return 6+j;
  if(/^thigh/.test(name))return 8+j;
  if(/^calf/.test(name))return 10+j;
  if(/^(foot|ball)_/.test(name))return 12+j;
  if(/^(head|neck|eye)/.test(name))return 1;
  return 0
 }
 function shoeSurface(m,pt,joints,side,H){
  const name='foot_'+side,index=m.rig.names.indexOf(name),ankle=m.rig.head[name];
  const layer=m.layers.find(s=>s.role==='shoes');
  if(!layer||index<0||!ankle)return null;
  // Keep socks out of the upper. An open shoe has an inside as well as an
  // outside, so a closest-normal test alone may pull a trouser cuff INTO it.
  const w=116,h=64,step=.004*H,x0=ankle[0]-step*38,y0=ankle[1]-step*32;
  const field=new Float32Array(w*h).fill(ankle[2]-.086*H);
  const shin=m.rig.names.indexOf('calf_'+side),toe=m.rig.names.indexOf('ball_'+side);
  const x1=x0+(w-1)*step,y1=y0+(h-1)*step;
  let count=0;
  for(let i=layer.vertex;i<layer.vertex+layer.vertices;i++){
   if((joints[4*i]!==index&&joints[4*i]!==toe)||joints[4*i+1]===shin)continue;
   const x=(pt[3*i]-x0)/step,y=(pt[3*i+1]-y0)/step,z=pt[3*i+2];
   if(z<ankle[2]-.059*H)continue;
   count++;
   for(let j=Math.max(0,Math.ceil(y-11));j<=Math.min(h-1,y+11);j++){
    for(let k=Math.max(0,Math.ceil(x-11));k<=Math.min(w-1,x+11);k++){
     // A rounded upper envelope bridges gaps in laces and eyelets.
     const r=Math.sqrt((j-y)**2+(k-x)**2)*step;
     const value=z+.008*H-Math.max(0,r-.009*H)*.65;
     field[w*j+k]=Math.max(field[w*j+k],value)
    }
   }
  }
  if(!count)return null;
  return {joint:index*8,ankle,field,w,h,step,x0,x1,y0,y1}
 }
 function prepare(m,array,indices,refs,representative,H){
  const pos=array(m.p),J=array(m.joints,Uint8Array),V=m.vertices;
  const kind=m.rig.names.map(region),skin=array(m.anatomy.index,Uint32Array);
  const cell=.007*H,seen=new Uint8Array(V),bins=new Set(),points=[],parts=[];
  let highest=-Infinity;
  for(const v of representative)highest=Math.max(highest,pos[3*v+2]);
  for(let k=0;k<skin.length;k++){
   const i=skin[k];if(seen[i])continue;
   seen[i]=1;
   const x=pos[3*i],y=pos[i*3+1],z=pos[i*3+2],part=kind[J[i*4]];
   // Mouth/eye interiors cannot provide useful garment support.
   if(part===1&&z>highest+.07*H)continue;
   const id=part*2**30+Math.floor(x/cell)*2**20+Math.floor(y/cell)*2**10+Math.floor(z/cell);
   if(bins.has(id))continue;
   bins.add(id);
   if(!refs.has(i)){refs.set(i,indices.length);indices.push(i)}
   points.push(6*refs.get(i));parts.push(part)
  }
  const shoe=['l','r'].map(s=>shoeSurface(m,pos,J,s,H));
  const role=new Uint8Array(representative.length),foot=new Int8Array(role.length).fill(-1);
  for(const [k,i]of representative.entries()){
   role[k]=kind[J[4*i]];
   const j=pos[3*i+1]>0?0:1;
   if(shoe[j]&&pos[3*i+2]<shoe[j].ankle[2]+.151*H)foot[k]=j
  }
  // A control polygon can straddle a curved knuckle even with all its corners
  // clear. Resolve the render samples around mobile openings independently.
  // This index is shared by UV duplicates and determined without frame IDs.
  const base=m.layers.find(q=>q.role==='fabric'),fine=[],zones=[],sides=[],slots=[];
  const control=new Map();for(const [i,id] of representative.entries())control.set(id,i);
  const shoulder=Math.abs(m.rig.head.upperarm_l[1]),hip=m.rig.head.pelvis[2];
  for(let j=0;j<base.vertices;j++){
   const i=base.vertex+j,y=pos[i*3+1],z=pos[i*3+2],part=kind[J[i*4]];
   const side=y>0?0:1;
   const leg=shoe[side]&&z<shoe[side].ankle[2]+.119*H;
   // During hip flexion the forward thigh rolls past the waist. The
   // original bind patch no longer represents the closest surface.
   const belt=z>hip-.15*H&&z<hip+.16*H;
   if(!leg&&!belt&&!(part>=2&&part<=7)&&!(z>hip&&Math.abs(y)>shoulder*.54))continue;
   const key=control.get(i);
   slots.push(6*(key===undefined?indices.length:key));
   if(key===undefined)indices.push(i);
   fine.push(j);sides.push(leg?side:-1);zones.push(part)
  }
  return {H,shoe,role,foot,points:Uint32Array.from(points),parts:Uint8Array.from(parts),
   fine:Uint32Array.from(fine),slots:Uint32Array.from(slots),sides:Int8Array.from(sides),zones:Uint8Array.from(zones)}
 }
 // Store the shoe's moving orthonormal frame. Its envelope is in the bind
 // coordinates of the shoe, independent of yaw, root motion and foot roll.
 function locate(out,shoe,bones,root,f){
  const k=shoe.joint;
  const a=bones[k],b=bones[k+1],c=bones[k+2],d=bones[k+3];
  const u=bones[k+4],v=bones[k+5],w=bones[k+6],t=bones[k+7];
  const m=2/Math.max(1.e-12,a*a+b*b+c*c+d*d);
  out[0]=1-m*(b*b+c*c);out[1]=m*(a*b+c*d);out[2]=m*(a*c-b*d);
  out[3]=m*(a*b-c*d);out[4]=1-m*(a*a+c*c);out[5]=m*(b*c+a*d);
  out[6]=m*(a*c+b*d);out[7]=m*(b*c-a*d);out[8]=1-m*(a*a+b*b);
  out[9]=root[3*f]+m*(d*u-t*a+b*w-c*v);
  out[10]=root[3*f+1]+m*(d*v-t*b+c*u-a*w);
  out[11]=root[3*f+2]+m*(d*w-t*c+a*v-b*u)
 }
 function floor(s,T,x,y,z){
  const dx=x-T[9],dy=y-T[10],dz=z-T[11];
  const ax=dx*T[0]+dy*T[1]+dz*T[2],ay=dx*T[3]+dy*T[4]+dz*T[5];
  if(ax<s.x0||ax>=s.x1||ay<s.y0||ay>=s.y1)return 0;
  const u=(ax-s.x0)/s.step,v=(ay-s.y0)/s.step,i=u|0,j=v|0,f=u-i,g=v-j;
  const a=s.field,k=s.w*j+i,l=k+s.w;
  const h=(1-g)*((1-f)*a[k]+f*a[k+1])+g*((1-f)*a[l]+f*a[l+1]);
  return h-(dx*T[6]+dy*T[7]+dz*T[8])
 }
 function create(data){
  if(!data)return null;
  const {points,parts,role,foot,shoe,H}=data;
  const bucket=new Int32Array(1<<16),next=new Int32Array(points.length);
  const width=.027*H,inv=1/width,range=width*width;
  const hash=(x,y,z)=>((x*73856093)^(y*19349663)^(z*83492791))&65535;
  const T=[new Float32Array(12),new Float32Array(12)];
  let raw,contacts=0,heels=0,peak=0;
  function refresh(src,bones,actor,t){
   raw=src;bucket.fill(-1);contacts=heels=peak=0;
   for(let j=0;j<shoe.length;j++)if(shoe[j])locate(T[j],shoe[j],bones,actor.solved.root,t);
   for(let i=0;i<points.length;i++){
    const v=points[i],x=Math.floor(raw[v]*inv),y=Math.floor(raw[v+1]*inv),z=Math.floor(raw[v+2]*inv);
    const b=hash(x,y,z);next[i]=bucket[b];bucket[b]=i
   }
  }
  // Compute planes for the end of a step. Keep the closest surface of
  // the same region and an independent candidate from an arriving limb.
  const gaps=new Float64Array(2),near=new Int32Array(2);
  function query(x,y,z,part){
   const a=Math.floor(x*inv),b=Math.floor(y*inv),c=Math.floor(z*inv);
   near[0]=near[1]=-1;gaps[0]=gaps[1]=range;
   for(let i=a-1;i<=a+1;i++)for(let j=b-1;j<=b+1;j++)for(let k=c-1;k<=c+1;k++){
    for(let s=bucket[hash(i,j,k)];s>=0;s=next[s]){
     const r=points[s],dx=x-raw[r],dy=y-raw[r+1],dz=z-raw[r+2];
     const d=dx*dx+dy*dy+dz*dz,slot=parts[s]===part?0:1;
     if(d<gaps[slot]){gaps[slot]=d;near[slot]=r}
    }
   }
  }
  const planes=new Float32Array(role.length*12);
  const eligible=new Uint16Array(role.length);let live=0;
  function plane(i,j,nx,ny,nz,d,weight){
   const k=12*i+4*j;
   // Offset relative to the moving guide, so an impact follows the limb at
   // each substep rather than jumping straight to the next video frame.
   planes[k]=nx*weight;planes[k+1]=ny*weight;planes[k+2]=nz*weight;
   planes[k+3]=d*weight
  }
  function guide(p){
   planes.fill(0);live=0;
   for(let i=0;i<role.length;i++){
    const k=3*i;let x=p[k],y=p[k+1],z=p[k+2],use=false;
    if(foot[i]>=0){
     const j=foot[i],t=T[j];
     const d=clamp(floor(shoe[j],t,x,y,z),-.065*H,.065*H);
     if(d>-.046*H){
      // Centre the leash above the shoe. Limiting displacement relative to
      // a point inside a rigid boot creates a two-frame oscillation.
      const lift=Math.max(0,d);
      x+=t[6]*lift;y+=t[7]*lift;z+=t[8]*lift;
      p[k]=x;p[k+1]=y;p[k+2]=z;
      plane(i,2,t[6],t[7],t[8],d-lift,1);use=true
     }
    }
    query(x,y,z,role[i]);
    for(let j=0;j<2;j++){
     const id=near[j];if(id<0)continue;
     const nx=raw[id+3],ny=raw[id+4],nz=raw[id+5],mag=nx*nx+ny*ny+nz*nz;
     if(mag<.35)continue;
     const iv=1/Math.sqrt(mag);
     const gap=((x-raw[id])*nx+(y-raw[id+1])*ny+(z-raw[id+2])*nz)*iv;
     const r=gaps[j],lat=r-gap*gap;
     const w=clamp((range-r)/(.00031*H*H),0,1)*clamp((.00042*H*H-lat)/(.00028*H*H),0,1);
     if(w<=0)continue;
     plane(i,j,nx*iv,ny*iv,nz*iv,Math.min(.016*H,.0036*H-gap),w);
     use=true
    }
    if(use)eligible[live++]=i
   }
  }
  function project(p,target){
   for(let u=0;u<live;u++){
    const i=eligible[u],k=i*3;
    let x=p[k]-target[k],y=p[k+1]-target[k+1],z=p[k+2]-target[k+2];
    for(let j=0;j<3;j++){
     const a=12*i+4*j,nx=planes[a],ny=planes[a+1],nz=planes[a+2];
     const gap=planes[a+3]-(x*nx+y*ny+z*nz);
     if(gap<=0)continue;
     x+=gap*nx;y+=gap*ny;z+=gap*nz;
     if(j===2)heels++;else contacts++;
     peak=Math.max(peak,gap)
    }
    p[k]=x+target[k];p[k+1]=y+target[k+1];p[k+2]=z+target[k+2]
   }
  }
  // Residuals belong to the render layer, not to the dynamic state: dense
  // vertices have no extra masses and cannot inject energy into the solver.
  const {fine,slots,sides,zones}=data;
  const idsOut=new Uint32Array(fine.length),values=new Int16Array(3*fine.length);
  function refine(delta,ids,gain){
   let count=0;
   for(let i=0;i<fine.length;i++){
    const v=slots[i],k=fine[i]*4;
    let x=raw[v],y=raw[v+1],z=raw[v+2];
    for(let j=k;j<k+4;j++){
     const h=gain[j]/1600000;if(!h)break;
     const a=3*ids[j];x+=delta[a]*h;y+=delta[a+1]*h;z+=delta[a+2]*h
    }
    const ox=x,oy=y,oz=z;
    query(x,y,z,zones[i]);
    for(let j=0;j<2;j++){
     const r=near[j];if(r<0)continue;
     const nx=raw[r+3],ny=raw[r+4],nz=raw[r+5],m=nx*nx+ny*ny+nz*nz;
     if(m<.35)continue;
     const gap=(x-raw[r])*nx+(y-raw[r+1])*ny+(z-raw[r+2])*nz;
     // Inflate slightly at the hand, where the curved back of the thumb
     // can pass through the middle of an otherwise clear cloth triangle.
     const shell=(zones[i]===6||zones[i]===7||zones[i]===4||zones[i]===5?.0056:.0045)*H;
     if(gap>=shell)continue;
     const d2=gaps[j],lat=d2-gap*gap/m;
     const w=clamp((range-d2)/(.00024*H*H),0,1)*clamp((.00039*H*H-lat)/(.00023*H*H),0,1);
     const d=clamp((shell-gap)/m,0,.022*H)*w;
     x+=nx*d;y+=ny*d;z+=nz*d
    }
    if(sides[i]>=0){
     const t=T[sides[i]],u=clamp(floor(shoe[sides[i]],t,x,y,z),0,.058*H);
     x+=t[6]*u;y+=t[7]*u;z+=t[8]*u
    }
    const a=Math.round((x-ox)*100000),b=Math.round((y-oy)*100000),c=Math.round((z-oz)*100000);
    if((a|b|c)===0)continue;
    idsOut[count]=fine[i];
    values[3*count]=a;values[3*count+1]=b;values[3*count+2]=c;count++
   }
   return {ids:idsOut.slice(0,count),offsets:values.slice(0,3*count)}
  }
  return {refresh,guide,project,refine,stats:()=>({contacts,heels,peak,probes:points.length})}
 }
 return {prepare,create}
})();
if(typeof module!=='undefined'&&module.exports)module.exports=Shell4;
