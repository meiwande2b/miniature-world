'use strict';
// A local cloth/skin constraint. Build the patch map once from rest triangles.
// Skin samples follow their own morphs and weights. This is evaluated before
// transform feedback, so colour, depth, ray extraction and measurements agree.
const Wardrobe4=(()=>{
 const source=`
layout(location=8)in vec4 skinPatch;
layout(location=9)in vec3 skinBary;
layout(location=10)in vec3 fabricTravel;
layout(location=11)in vec3 fabricNormal;
uniform int dynamicFabric;
uniform highp sampler2D contactSheet;
uniform float clearance;
vec3 fitAnchor(int id,out vec3 normal){
 ivec2 loc=ivec2((id&511)*4,id>>9);
 vec4 a=texelFetch(contactSheet,loc,0);
 vec3 raw=a.xyz;
 normal=texelFetch(contactSheet,loc+ivec2(1,0),0).xyz;
 ivec4 ids=ivec4(texelFetch(contactSheet,loc+ivec2(2,0),0));
 vec4 weights=texelFetch(contactSheet,loc+ivec2(3,0),0);
 int k=int(a.w),count=int(texelFetch(contactSheet,loc+ivec2(1,0),0).w);
 for(int j=0;j<count;j++){
  int index=k+j;
  ivec2 q=ivec2(index&1023,index>>10);
  vec4 delta=texelFetch(morph,q,0);
  float amount=keys[int(delta.w)];
  if(amount>.0001){raw+=delta.xyz*amount;normal+=texelFetch(deltaN,q,0).xyz*amount;}
 }
 vec4 real=vec4(0.),dual=vec4(0.);
 vec3 pos=vec3(0.),norm=vec3(0.);
 for(int i=0;i<4;i++){
  if(weights[i]<=.00001)continue;
  vec4 q=texelFetch(bones,ivec2(0,ids[i]),0),d=texelFetch(bones,ivec2(1,ids[i]),0);
  if(externalMode==2){
   pos+=weights[i]*(turn(q,raw)+2.*(q.w*d.xyz-d.w*q.xyz+cross(q.xyz,d.xyz)));
   norm+=weights[i]*turn(q,normal);
  }else{
   float wj=dot(q,real)<0.?-weights[i]:weights[i];real+=wj*q;dual+=wj*d;
  }
 }
 if(externalMode==2){normal=norm;return pos+location;}
 float v=inversesqrt(max(dot(real,real),1.e-8));real*=v;dual*=v;
 normal=turn(real,normal);
 return location+turn(real,raw)+2.*(real.w*dual.xyz-dual.w*real.xyz+cross(real.xyz,dual.xyz));
}
vec3 fitGarment(vec3 cloth){
 if(dynamicFabric==1&&mat==0u){
  cloth+=fabricTravel;
  nrm=normalize(nrm+fabricNormal);
 }
 if(clearance<=0.||skinPatch.w<=0.)return cloth;
 vec3 a,b,c;
 vec3 p0=fitAnchor(int(skinPatch.x),a);
 vec3 p1=fitAnchor(int(skinPatch.y),b);
 vec3 p2=fitAnchor(int(skinPatch.z),c);
 vec3 n=a*skinBary.x+b*skinBary.y+c*skinBary.z;
 n*=inversesqrt(max(1.e-9,dot(n,n)));
 vec3 v=cloth-(p0*skinBary.x+p1*skinBary.y+p2*skinBary.z);
 float gap=dot(n,v);
 // Fade out at the edge of the associated patch to avoid attaching the
 // inside of an elbow to the torso when the arm swings across the chest.
 float edge=1.-smoothstep(.025,.055,length(v-gap*n));
 float pressure=clamp(clearance-gap,0.,.021);
 return cloth+n*(pressure*skinPatch.w*edge);
}
`;
 const cache=new WeakMap();
 const uniforms=new WeakMap();
 const loc=(g,program)=>{
  let u=uniforms.get(program);
  if(!u){u={active:g.getUniformLocation(program,'clearance'),data:g.getUniformLocation(program,'contactSheet'),motion:g.getUniformLocation(program,'dynamicFabric')};uniforms.set(program,u)}
  return u
 };
 function use(body,program){
  const g=body.g,slot=body.wardrobe,u=loc(g,program);
  if(u.active==null)return;
  g.uniform1f(u.active,slot?.enabled?slot.spacing:0);
  g.uniform1i(u.motion,slot?.enabled&&slot.sim&&slot.frame!=null?1:0);
  g.activeTexture(g.TEXTURE0+14);g.bindTexture(g.TEXTURE_2D,slot?.tex||body.bones);g.uniform1i(u.data,14)
 }
 function map(m,array){
  const kind=m.materials.map((q,i)=>{
   if(!m.external||m.human4)return i===7?2:i===0?1:0;
   return /skin|body|皮肤|肌肤/i.test(q.name)?2:/cloth|fabric|shirt|布料|外套|裙|衣服/i.test(q.name)?1:0
  });
  if(!kind.includes(2)||!kind.includes(1))return null;
  // Draw triangles exclude covered skin. Collisions always see the complete
  // animated body if the asset has a separate anatomy stream.
  const pt=array(m.p),n=array(m.n,Int16Array),index=array(m.anatomy?.index||m.index,Uint32Array);
  const mat=array(m.mat,Uint8Array),joints=array(m.joints,Uint8Array),weights=array(m.weights,Uint8Array),address=array(m.address,Uint32Array);
  const V=m.vertices;
  const position=i=>[pt[i*3],pt[i*3+1],pt[i*3+2]];
  const normal=i=>[n[i*3]/32767,n[i*3+1]/32767,n[i*3+2]/32767];
  const inv=1/(m.anatomy?.faces>79000?.017:.031),grid=new Map();
  const hash=(i,j,k)=>(i+512)*1048576+(j+512)*1024+k;
  const box=p=>p.map(x=>Math.floor(x*inv));
  for(let i=0;i<index.length;i+=3){
   const a=index[i],b=index[i+1],c=index[i+2];if(kind[mat[a]]!==2)continue;
   const v=position(a),w=position(b),q=position(c);
   const lo=box(v.map((x,j)=>Math.min(x,w[j],q[j]))),hi=box(v.map((x,j)=>Math.max(x,w[j],q[j])));
   if(hi.some((x,j)=>x-lo[j]>11))continue;
   for(let x=lo[0];x<=hi[0];x++)for(let y=lo[1];y<=hi[1];y++)for(let z=lo[2];z<=hi[2];z++){
    const k=hash(x,y,z);
    if(!grid.has(k))grid.set(k,[]);
    grid.get(k).push(i)
   }
  }
  // Nearest point on a triangle. Return the coordinates on its edges as
  // well, since most clothing openings touch an open edge of the skin mesh.
  function test(a,b,c,v){
   const p0=3*a,p1=3*b,p2=3*c;
   const x=pt[p0],y=pt[p0+1],z=pt[p0+2];
   const ax=pt[p1]-x,ay=pt[p1+1]-y,az=pt[p1+2]-z,bx=pt[p2]-x,by=pt[p2+1]-y,bz=pt[p2+2]-z;
   const dx=v[0]-x,dy=v[1]-y,dz=v[2]-z;
   const aa=ax*ax+ay*ay+az*az,bb=bx*bx+by*by+bz*bz,ab=ax*bx+ay*by+az*bz;
   const u=ax*dx+ay*dy+az*dz,w=bx*dx+by*dy+bz*dz;
   const div=aa*bb-ab*ab;if(div<1.e-17)return;
   let s=(u*bb-w*ab)/div,t=(w*aa-u*ab)/div;
   if(s<0||t<0||s+t>1){
    const a0=Math.max(0,Math.min(1,u/aa)),b0=Math.max(0,Math.min(1,w/bb));
    const a1=a0*(a0*aa-2*u),b1=b0*(b0*bb-2*w);
    s=a1<b1?a0:0;t=a1<b1?0:b0;
    const h=aa+bb-2*ab,v0=Math.max(0,Math.min(1,(aa-ab+w-u)/Math.max(1.e-17,h)));
    if(aa-2*u+v0*(2*(ab-aa+u-w)+h*v0)<Math.min(a1,b1)){s=1-v0;t=v0}
   }
   const dd=(dx-s*ax-t*bx)**2+(dy-s*ay-t*by)**2+(dz-s*az-t*bz)**2;
   if(dd<distance){
    distance=dd;best=[a,b,c,1-s-t,s,t]
   }
  }
  let best=null,distance=0,count=0,covered=0;
  const masks=m.anatomy?array(m.anatomy.cover,Uint8Array):null;
  const patch=new Float32Array(V*4),bary=new Float32Array(V*3),used=[],ids=new Map(),active=[];
  const lookup=i=>{if(!ids.has(i)){ids.set(i,used.length);used.push(i)}return ids.get(i)};
  const seen=new Uint32Array(index.length/3);
  const radius=.034;
  for(let v=0;v<V;v++){
   if(kind[mat[v]]!==1)continue;
   const p=position(v),lo=box(p.map(x=>x-radius)),hi=box(p.map(x=>x+radius));
   let face=-1;
   distance=radius*radius;best=null;
   for(let x=lo[0];x<=hi[0];x++)for(let y=lo[1];y<=hi[1];y++)for(let z=lo[2];z<=hi[2];z++){
    const list=grid.get(hash(x,y,z));if(!list)continue;
    for(let j=0;j<list.length;j++){
     const i=list[j];if(seen[i/3]===v+1)continue;
     seen[i/3]=v+1;
     const before=distance;
     test(index[i],index[i+1],index[i+2],p);
     if(distance<before)face=(i/6)|0
    }
   }
   if(!best)continue;
   if(masks&&masks[4*face]&&masks[4*face+1]&&masks[4*face+2]&&masks[4*face+3])covered++;
   const [a,b,c,u,vv,w]=best;
   const factor=Math.min(1,(radius-Math.sqrt(distance))/.012);
   patch.set([lookup(a),lookup(b),lookup(c),factor],4*v);
   bary.set([u,vv,w],3*v);
   active.push(v);count++
  }
  if(!count)return null;
  const rows=Math.ceil(used.length/512),data=new Float32Array(16*512*rows);
  for(const [row,k]of used.entries()){
   data.set(position(k),16*row);data[row*16+3]=address[k]>>>5;data[row*16+7]=address[k]&31;
   data.set(normal(k),16*row+4);
   for(let j=0;j<4;j++){
    data[16*row+8+j]=joints[4*k+j];data[16*row+12+j]=weights[4*k+j]/255
   }
  }
  return {patch,bary,active,used,data,rows,stats:{attached:count,anchors:used.length,covered,fullBody:!!m.anatomy}}
 }

 function measure(slot,raw){
  const {patch,bary,active,used}=slot.mapping;
  let n=0,inside=0,peak=0,worst=-1;
  for(const v of active){
   if(patch[v*4+3]<.999)continue;
   let x=0,y=0,z=0,nx=0,ny=0,nz=0;
   for(let i=0;i<3;i++){
    const k=used[patch[v*4+i]]*6,w=bary[3*v+i];
    x+=w*raw[k];y+=w*raw[k+1];z+=w*raw[k+2];
    nx+=w*raw[k+3];ny+=w*raw[k+4];nz+=w*raw[k+5]
   }
   const j=v*6;
   x=raw[j]-x;y=raw[j+1]-y;z=raw[j+2]-z;
   const d=(x*nx+y*ny+z*nz)/Math.max(.00001,Math.hypot(nx,ny,nz));
   if(x*x+y*y+z*z-d*d>.025*.025)continue;
   n++;if(d<-.001)inside++;if(-d>peak){peak=-d;worst=v}
  }
  return {n,inside,depthMm:Math.round(10000*peak)/10,worst}
 }
 function attach(body,buffer,m,array){
  let entry=cache.get(buffer);
  if(entry===undefined){
   entry=map(m,array);
   if(entry&&typeof Fabric4!=='undefined')entry.grid=Fabric4.grid(m,array,entry);
   cache.set(buffer,entry)
  }
  if(!entry)return;
  const g=body.g,tex=body.texture(2048,entry.rows,g.RGBA32F);
  g.texSubImage2D(g.TEXTURE_2D,0,0,0,2048,entry.rows,g.RGBA,g.FLOAT,entry.data);
  body.buffer(entry.patch);body.attr(8,4,g.FLOAT);
  body.buffer(entry.bary);body.attr(9,3,g.FLOAT);
  const slot=body.wardrobe={tex,mapping:entry,stats:entry.stats,spacing:.0027,enabled:true};
  if(entry.grid){
   slot.travel=body.buffer(m.vertices*24,g.ARRAY_BUFFER,g.DYNAMIC_DRAW);
   body.attr(10,3,g.FLOAT,24);body.attr(11,3,g.FLOAT,24,12);
   slot.stream=new Float32Array(entry.grid.base.vertices*6)
  }
  slot.measure=raw=>measure(slot,raw)
 }
 function prepare(a){
  const slot=a.body.wardrobe;
  if(!slot)return;
  const spec=a.person.performance;
  slot.enabled=spec?.cloth!==false;
  slot.frame=null;slot.sim=null;
  if(slot.enabled&&slot.mapping.grid)slot.sim=Fabric4.create(slot.mapping.grid,a.clip,spec?.fabric)
 }
 function seek(a,f){
  const body=a.body,slot=body.wardrobe;
  if(!slot?.enabled||!slot.sim||slot.frame===f)return;
  const g=body.g,before=g.getParameter(g.ARRAY_BUFFER_BINDING);
  const sample=slot.sim.write(f,slot.stream);
  g.bindBuffer(g.ARRAY_BUFFER,slot.travel);
  g.bufferSubData(g.ARRAY_BUFFER,slot.mapping.grid.base.vertex*24,slot.stream);
  g.bindBuffer(g.ARRAY_BUFFER,before);
  slot.frame=f;slot.last=sample
 }
 return {source,use,attach,measure,map,prepare,seek}
})();
if(typeof module!=='undefined'&&module.exports)module.exports=Wardrobe4;

