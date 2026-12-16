'use strict';
// Exact post-deformation WebGL vertices for the direct ray renderer. Static UV
// tessellation and alpha contours live as long as the corresponding GPU mesh.
// New vertices lie inside the original shaded triangles, never on a second rig.
const DirectBody3=(()=>{
 const materials=new WeakMap(),fallback=new WeakMap();
 const clamp=(x,a,b)=>Math.min(b,Math.max(a,x));
 const lin=x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4;
 const smooth=(a,b,v)=>{const k=clamp((v-a)/(b-a),0,1);return k*k*(3-2*k)};
 function attributes(body){
  const g=body.g,n=body.info.vertices;
  const read=(slot,values)=>{
   g.bindBuffer(g.ARRAY_BUFFER,body.sources[slot]);
   g.getBufferSubData(g.ARRAY_BUFFER,0,values);return values
  };
  g.bindVertexArray(body.array);
  const indices=new Uint32Array(body.count);
  g.getBufferSubData(g.ELEMENT_ARRAY_BUFFER,0,indices);
  return {indices,uv:read(2,new Float32Array(n*2)),mat:read(6,new Uint8Array(n)),
          tint:body.externalMode?read(7,new Uint8Array(n*3)):null}
 }
 // Save state even when capture is requested immediately after seek(), before
 // the first raster pass. A failed capture must leave editing and playback usable.
 function save(g){
  if(g.isContextLost())throw Error('显卡上下文已丢失，请恢复后重新提取角色');
  if(g.getParameter(g.TRANSFORM_FEEDBACK_ACTIVE))throw Error('等待当前蒙皮过程结束后再读取角色');
  const p=k=>g.getParameter(k);
  const vao=p(g.VERTEX_ARRAY_BINDING),ab=p(g.ARRAY_BUFFER_BINDING),read=p(g.COPY_READ_BUFFER_BINDING);
  const fb=p(g.READ_FRAMEBUFFER_BINDING),pack=p(g.PIXEL_PACK_BUFFER_BINDING),active=p(g.ACTIVE_TEXTURE);
  const tf=p(g.TRANSFORM_FEEDBACK_BINDING),tfb=p(g.TRANSFORM_FEEDBACK_BUFFER_BINDING),program=p(g.CURRENT_PROGRAM);
  const discard=g.isEnabled(g.RASTERIZER_DISCARD);
  const states=[g.PACK_ALIGNMENT,g.PACK_ROW_LENGTH,g.PACK_SKIP_PIXELS,g.PACK_SKIP_ROWS];
  const packed=states.map(p),tex=[];
  const slots=typeof Wardrobe4==='undefined'?[0,1,2]:[0,1,2,14];
  for(let i of slots){g.activeTexture(g.TEXTURE0+i);tex.push(p(g.TEXTURE_BINDING_2D))}
  g.bindBuffer(g.PIXEL_PACK_BUFFER,null);
  states.forEach((k,i)=>g.pixelStorei(k,i?0:4));
  return ()=>{
   g.bindTransformFeedback(g.TRANSFORM_FEEDBACK,tf);
   g.bindBuffer(g.TRANSFORM_FEEDBACK_BUFFER,tfb);
   g.bindBuffer(g.COPY_READ_BUFFER,read);
   g.bindVertexArray(vao);g.bindBuffer(g.ARRAY_BUFFER,ab);
   g.bindFramebuffer(g.READ_FRAMEBUFFER,fb);
   g.bindBuffer(g.PIXEL_PACK_BUFFER,pack);
   states.forEach((k,i)=>g.pixelStorei(k,packed[i]));
   tex.forEach((v,i)=>{g.activeTexture(g.TEXTURE0+slots[i]);g.bindTexture(g.TEXTURE_2D,v)});
   g.activeTexture(active);g.useProgram(program);
   if(discard)g.enable(g.RASTERIZER_DISCARD);else g.disable(g.RASTERIZER_DISCARD)
  }
 }
 function createProgram(body){
  const g=body.g,program=body.own('Program',g.createProgram());
  const sh=DynamicsShaders;
  for(let [type,s] of [[g.VERTEX_SHADER,sh.actor],[g.FRAGMENT_SHADER,sh.shadow]]){
   const shader=g.createShader(type);g.shaderSource(shader,s);g.compileShader(shader);
   const ok=g.getShaderParameter(shader,g.COMPILE_STATUS);
   if(!ok){const msg=g.getShaderInfoLog(shader);g.deleteShader(shader);throw Error(msg)}
   g.attachShader(program,shader);g.deleteShader(shader)
  }
  g.transformFeedbackVaryings(program,['world','nrm'],g.INTERLEAVED_ATTRIBS);
  g.linkProgram(program);
  if(!g.getProgramParameter(program,g.LINK_STATUS))throw Error(g.getProgramInfoLog(program));
  const u={};
  for(let k of ['externalMode','bones','morph','deltaN','keys','location','railL','railR','railAxis'])
   u[k]=g.getUniformLocation(program,k);
  return {program,u}
 }
 function poseBuffer(body,world){
  if(!body.last||!body.root)throw Error('请先定位到角色所在帧');
  const view=body.cacheView,skin=world.cinema?.skin;
  if(view?.packed){
   if(view.stamp===body.last&&view.uploads)return view.packed;
   if(skin){view.capture(body,skin);return view.packed}
  }
  const g=body.g;
  let slot=fallback.get(body);
  if(!slot){
   const packed=body.buffer(24*body.info.vertices,g.ARRAY_BUFFER,g.DYNAMIC_COPY);
   g.bindBuffer(g.ARRAY_BUFFER,null);
   slot={packed,tf:body.own('TransformFeedback',g.createTransformFeedback())};
   fallback.set(body,slot)
  }
  if(slot.stamp!==body.last){
   const p=skin||(slot.program??=createProgram(body));
   g.useProgram(p.program);body.poseUniforms(p);g.uniform1i(p.u.externalMode,body.externalMode);
   g.bindVertexArray(body.array);
   g.bindTransformFeedback(g.TRANSFORM_FEEDBACK,slot.tf);
   g.bindBufferBase(g.TRANSFORM_FEEDBACK_BUFFER,0,slot.packed);
   g.enable(g.RASTERIZER_DISCARD);
   g.beginTransformFeedback(g.POINTS);
   try{g.drawArrays(g.POINTS,0,body.info.vertices)}
   finally{
    g.endTransformFeedback();g.disable(g.RASTERIZER_DISCARD);
    g.bindBufferBase(g.TRANSFORM_FEEDBACK_BUFFER,0,null);g.bindTransformFeedback(g.TRANSFORM_FEEDBACK,null)
   }
   slot.stamp=body.last
  }
  return slot.packed
 }
 // Integer layer tags match DynamicsShaders.material. External PBR materials
 // keep their own albedo multipliers, roughness and metallic factors.
 function layer(body,i){
  const ext=body.externalMode!==0;
  const src=body.surface,k=i*3,tag=ext?src[k+2]:[5,0,1,4,6,7,3,2][i];
  const eyes=tag===1,skin=tag===2,hair=tag===4,brow=tag===6,lash=tag===7;
  const rough=ext?clamp(eyes?.167:tag===3?.321:skin?Math.max(.49,src[k]):src[k],.037,1):
    [.746,.457,.163,.512,.512,.512,.334,.537][i]??.69;
  const metal=ext?clamp(src[k+1],0,1):0;
  const threshold=brow?.177:lash?.326:hair?.356:eyes&&!ext?.45:ext?.366:0;
  // MWR3 stores this classifier in four bits. Respect the actor's existing
  // shader tags. No material guess for unidentified imported surfaces.
  const kind=eyes?11:skin?12:(hair||brow||lash)?13:tag===5?14:0;
  return {i,ext,tag,kind,rough,metal,threshold,eyes,skin,hair,brow,lash}
 }
 function build(body,style){
  const g=body.g,n=body.info.vertices,s=body.info.resolution;
  const {indices,uv,mat,tint}=attributes(body);
  if(!n||!s||indices.length%3)throw Error('角色几何不完整');
  const layers=body.info.materials.map((_,j)=>layer(body,j));
  const groups=layers.map(()=>[]),faces=layers.map(()=>[]);
  for(let i=0;i<n;i++)groups[mat[i]].push(i);
  for(let j=0;j<indices.length;j+=3)faces[mat[indices[j+2]]].push(j);
  const garment=body.garment||[1,1,1],iris=body.iris||[.408,.286,.212,0];
  let count=n;
  // Coefficients for linear interpolation of the current GPU vertices. The
  // two endpoints precede every generated vertex in this directed acyclic list.
  const a0=[],a1=[],mix=[],facesOut=[],cuts=new Map(),splits=new Map();
  const cap=n+Math.max(36000,Math.min(149000,n*5));
  // Keep a reserve for intersections when a large imported texture already
  // exhausted its detail budget. The last slot is a temporary probe.
  const splitLimit=cap-Math.min(24000,Math.floor((cap-n)/5));
  const source=new Float32Array((cap+1)*5),shading=new Float32Array((cap+1)*8);
  const complexion=[.574,.308,.197];
  for(let i=0;i<n;i++){
   let j=5*i;source[j]=uv[2*i];source[j+1]=1-uv[2*i+1];
   if(tint){
    source[j+2]=tint[i*3]/255;source[j+3]=tint[i*3+1]/255;source[j+4]=tint[i*3+2]/255
   }
  }
  const pixels=new Uint8Array(s*s*4);
  const maps=[],pageId=new Int8Array(cap+1).fill(-1);
  // Retain original albedo for common skin, cloth and hair layers. UVs
  // follow each inserted contour vertex. Non-uniform GLB vertex tint falls
  // back to the original vertex colours instead of discarding the tint.
  function texturePage(m){
   if(!m.skin&&!m.hair&&m.tag!==5)return -1;
   if(s>2048||maps.length>=8)return -1;
   let multipliers=m.i===0&&!m.ext?Array.from(garment):[1,1,1];
   if(m.ext){
    const start=groups[m.i][0]*5;
    multipliers=Array.from(source.subarray(start+2,start+5))
   }
   for(let id of groups[m.i]){
    let j=id*5;
    if(source[j]<-.16||source[j]>1.16||source[j+1]<-.16||source[j+1]>1.16)return -1;
    if(m.ext)for(let k=0;k<3;k++)if(Math.abs(source[j+2+k]-multipliers[k])>.0001)return -1
   }
   let tint=multipliers;
   if(m.skin&&!m.ext)tint=[.998,.944,.916];
   const rgb=tint.reduce((v,x,i)=>v|(Math.round(clamp(x,0,1)*255)<<(8*i)),0);
   maps.push({s,rgb,data:new Uint32Array(pixels.buffer.slice(0))});
   return maps.length-1
  }
  let pigment;
  // WebGL linear filtering with repeat addressing, including UVs at the seam.
  function color(i){
   const d=pigment,o=i*5,j=i*8,u=source[o],v=source[o+1];
   pageId[i]=d.map??-1;
   let x=u*s-.5,y=v*s-.5,ix=Math.floor(x),iy=Math.floor(y),tx=x-ix,ty=y-iy;
   ix=((ix%s)+s)%s;iy=((iy%s)+s)%s;
   const x1=ix+1===s?0:ix+1,y1=iy+1===s?0:iy+1;
   const A=4*(iy*s+ix),B=4*(iy*s+x1),C=4*(y1*s+ix),D=4*(y1*s+x1);
   const a=(1-tx)*(1-ty)/255,b=tx*(1-ty)/255,c=(1-tx)*ty/255,e=tx*ty/255;
   let r=pixels[A]*a+pixels[B]*b+pixels[C]*c+pixels[D]*e;
   let green=pixels[A+1]*a+pixels[B+1]*b+pixels[C+1]*c+pixels[D+1]*e;
   let blue=pixels[A+2]*a+pixels[B+2]*b+pixels[C+2]*c+pixels[D+2]*e;
   const opacity=pixels[A+3]*a+pixels[B+3]*b+pixels[C+3]*c+pixels[D+3]*e;
   let glow=0;
   if(d.ext){
    r*=source[o+2];green*=source[o+3];blue*=source[o+4];
    if(d.eyes){r=Math.max(.039,r);green=Math.max(.039,green);blue=Math.max(.039,blue);glow=.094}
    if(d.tag===3)glow=.168
   }else if(d.i===0){r*=garment[0];green*=garment[1];blue*=garment[2]}
   else if(d.eyes){
    const rad=Math.min(Math.hypot(u-.292,v-.711),Math.hypot(u-.707,v-.298));
    const mask=smooth(.035,.042,rad)*(1-smooth(.098,.119,rad));
    const level=Math.sqrt(.178+r**2.2*7.41);
    r+=(iris[0]*level-r)*mask;green+=(iris[1]*level-green)*mask;blue+=(iris[2]*level-blue)*mask;
    glow=.02+mask*iris[3]
   }else if(d.brow){r=.294*.553+r*.447;green=.191*.553+green*.447;blue=.128*.553+blue*.447}
   else if(d.i===6)glow=.085;
   else if(d.skin){r*=.998;green*=.944;blue*=.916}
   r=lin(clamp(r,0,1));green=lin(clamp(green,0,1));blue=lin(clamp(blue,0,1));
   if(d.skin){r*=.855;green*=.889;blue*=.917}
   // DXR receives opaque vertex colors. Preserve soft brow and eyelash
   // coverage by blending their thin strands with this actor's sampled skin.
   if(d.brow||d.lash){
    const alpha=smooth(.058,.95,opacity);
    const under=d.brow?.829-.578*alpha:.352-.278*alpha;
    r=r*.528*(1-under)+complexion[0]*under;
    green=green*.425*(1-under)+complexion[1]*under;
    blue=blue*.361*(1-under)+complexion[2]*under
   }
   shading[j]=r;shading[j+1]=green;shading[j+2]=blue;shading[j+3]=opacity;
   shading[j+4]=d.rough;shading[j+5]=d.metal;shading[j+6]=glow;shading[j+7]=d.kind
  }
  function between(i,j,t,cache){
   let id=i<j?i*16777216+j:j*16777216+i;
   const existing=cache.get(id);
   if(existing!==undefined)return existing;
   if(count>=cap)return t<=.5?i:j;
   const index=count++,v=5*index;
   let a=5*i,b=5*j;
   for(let k=0;k<5;k++)source[v+k]=source[a+k]+(source[b+k]-source[a+k])*t;
   a0.push(i);a1.push(j);mix.push(t);
   color(index);cache.set(id,index);
   return index
  }
  function edge(a,b,limit){
   const alpha=shading[8*a+3],other=shading[8*b+3];
   let t=clamp((limit-alpha)/(other-alpha),0,1);
   if(t<1.e-6)return a;if(t>.999999)return b;
   return between(a,b,t,cuts)
  }
  function triangle(i,j,k){
   if(i!==j&&j!==k&&k!==i)facesOut.push(i,j,k)
  }
  function clipped(i,j,k,cut){
   if(!cut){triangle(i,j,k);return}
   const a=shading[i*8+3]>=cut,b=shading[j*8+3]>=cut,c=shading[k*8+3]>=cut;
   if(a&&b&&c){triangle(i,j,k);return}
   if(!a&&!b&&!c)return;
   // Rotate so the single different vertex comes first. Clip its two edges
   // at the opacity contour while preserving the input winding.
   if(a===c){const t=i;i=j;j=k;k=t}
   else if(a===b){const t=k;k=j;j=i;i=t}
   const m=edge(i,j,cut),u=edge(i,k,cut);
   if(shading[i*8+3]>=cut)triangle(i,m,u);
   else{triangle(m,j,k);triangle(m,k,u)}
  }
  function length2(a,b){
   const i=5*a,j=5*b,x=source[i]-source[j],y=source[i+1]-source[j+1];
   return x*x+y*y
  }
  // Probe cloth at the centroid to catch a painted stripe between vertices.
  // Uniform panels keep the source topology. Narrow contrast edges can split
  // twice, with a shared midpoint on each common edge.
  function fabric(i,j,k,span,threshold){
   const p=cap*5;
   for(let m=0;m<2;m++)source[p+m]=(source[5*i+m]+source[5*j+m]+source[5*k+m])/3;
   color(cap);
   let range=0,residual=0;
   for(let m=0;m<3;m++){
    const x=shading[8*i+m],y=shading[8*j+m],z=shading[8*k+m],v=shading[8*cap+m];
    range=Math.max(range,Math.max(x,y,z,v)-Math.min(x,y,z,v));
    residual=Math.max(residual,Math.abs((x+y+z)/3-v))
   }
   return range>.282||residual>.139||(span>threshold*8&&residual>.042)
  }
  function refine(i,j,k,levels,threshold,cut){
   if(levels&&count+3<splitLimit){
    const span=Math.max(length2(i,j),length2(j,k),length2(k,i));
    let split=span>threshold;
    if(split&&pigment.eyes&&!pigment.ext){
     // Allocate fine samples to the pupil, iris and limbus. The broad
     // sclera needs much less resolution for the same on-screen error.
     const x=(source[5*i]+source[5*j]+source[5*k])/3;
     const y=(source[5*i+1]+source[5*j+1]+source[5*k+1])/3;
     const rad=Math.min(Math.hypot(x-.292,y-.711),Math.hypot(x-.707,y-.298));
     split=rad<.127+Math.sqrt(span)*.68||span>threshold*11
    }else if(split&&pigment.hair&&Math.min(shading[i*8+3],shading[j*8+3],shading[k*8+3])>.887){
     split=span>threshold*5.5
    }else if(split&&pigment.tag===5&&!pigment.ext)split=fabric(i,j,k,span,threshold);
    if(split){
     const a=between(i,j,.5,splits),b=between(j,k,.5,splits),c=between(k,i,.5,splits);
     refine(i,a,c,levels-1,threshold,cut);refine(a,j,b,levels-1,threshold,cut);
     refine(c,b,k,levels-1,threshold,cut);refine(a,b,c,levels-1,threshold,cut);
     return
    }
   }
   clipped(i,j,k,cut)
  }
  const fb=g.createFramebuffer();
  try{
   g.bindFramebuffer(g.READ_FRAMEBUFFER,fb);
   // Small, high-contrast parts get first use of the extra vertex budget.
   const priority=d=>d.skin&&!d.ext?-1:d.eyes?0:d.brow||d.lash?1:d.hair?2:d.tag===5?3:4;
   for(const m of layers.slice().sort((a,b)=>priority(a)-priority(b))){
    if(!groups[m.i].length)continue;
    pigment=m;splits.clear();cuts.clear();
    g.framebufferTextureLayer(g.READ_FRAMEBUFFER,g.COLOR_ATTACHMENT0,body.diffuse,0,m.i);
    if(g.checkFramebufferStatus(g.READ_FRAMEBUFFER)!==g.FRAMEBUFFER_COMPLETE)throw Error('无法读取角色贴图层');
    g.readBuffer(g.COLOR_ATTACHMENT0);
    g.readPixels(0,0,s,s,g.RGBA,g.UNSIGNED_BYTE,pixels);
    m.map=texturePage(m);
    for(const i of groups[m.i])color(i);
    if(m.skin&&!m.ext){
     complexion.fill(0);
     for(let i of groups[m.i])for(let k=0;k<3;k++)complexion[k]+=shading[8*i+k];
     for(let k=0;k<3;k++)complexion[k]/=groups[m.i].length
    }
    const layered=m.brow||m.lash||m.hair;
    const levels=m.eyes?3:m.lash?2:layered?(faces[m.i].length>1800?2:3):
     m.skin&&!m.ext?0:m.tag===5&&!m.ext?2:1;
    const step=m.eyes?9:layered?8:m.tag===5&&!m.ext?4.5:m.ext?18:35;
    const threshold=(step/s)**2;
    for(const h of faces[m.i]){
     const i=indices[h],j=indices[h+1],k=indices[h+2];
     refine(i,j,k,levels,threshold,m.threshold)
    }
   }
  }finally{g.deleteFramebuffer(fb)}
  const remap=new Uint32Array(count),visible=[];
  for(let i of facesOut)remap[i]=1;
  for(let i=0;i<count;i++)if(remap[i]){remap[i]=visible.length;visible.push(i)}
  const index=new Uint32Array(facesOut.length);
  for(let i=0;i<index.length;i++)index[i]=remap[facesOut[i]];
  const albedo=new Float32Array(3*visible.length),surface=new Float32Array(4*visible.length);
  const texel=new Uint32Array(visible.length);
  for(let i=0;i<visible.length;i++){
   const j=visible[i]*8,v=visible[i];
   if(pageId[v]>=0)texel[i]=0x80000000|(pageId[v]<<26)|(Math.round(1024+6144*source[v*5+1])<<13)|Math.round(1024+6144*source[v*5]);
   albedo[3*i]=shading[j];albedo[3*i+1]=shading[j+1];albedo[3*i+2]=shading[j+2];
   for(let k=0;k<4;k++)surface[4*i+k]=shading[j+4+k]
  }
  return {style,n,count,raw:new Float32Array(count*6),visible:new Uint32Array(visible),
          a:new Uint32Array(a0),b:new Uint32Array(a1),fraction:new Float32Array(mix),
          color:albedo,surface,index,maps,texel}
 }
 function collect(body,buffer,name){
  const g=body.g,style=[...body.iris,...body.garment].join(',');
  let mesh=materials.get(body);
  if(!mesh||mesh.style!==style){
   mesh=build(body,style);materials.set(body,mesh)
  }
  const {raw,n,a,b,fraction,visible,count,color,surface,index,maps,texel}=mesh;
  g.bindBuffer(g.COPY_READ_BUFFER,buffer);
  g.getBufferSubData(g.COPY_READ_BUFFER,0,raw,0,n*6);
  for(let i=n;i<count;i++){
   const r=i-n,p=a[r]*6,q=b[r]*6,t=fraction[r],d=i*6;
   for(let k=0;k<6;k++)raw[d+k]=raw[p+k]+(raw[q+k]-raw[p+k])*t
  }
  const pos=mesh.pos??=new Float32Array(3*visible.length),normal=mesh.normals??=new Float32Array(pos.length);
  for(let i=0;i<visible.length;i++){
   let j=visible[i]*6,k=i*3;
   pos[k]=raw[j];pos[k+1]=raw[j+1];pos[k+2]=raw[j+2];
   let x=raw[j+3],y=raw[j+4],z=raw[j+5];
   const len=Math.sqrt(x*x+y*y+z*z);
   if(len>1.e-10){normal[k]=x/len;normal[k+1]=y/len;normal[k+2]=z/len}
   else normal[k+2]=1
  }
  return {name,pos,normal,color,surface,index,maps,texel}
 }
 async function capture(stage){
  const world=stage.world;
  if(!world?.shouldDrawBody||!world.actor)return [];
  const list=[world.actor,...(world.cast||[]).map(a=>a.body)];
  const restore=save(world.g);
  try{
   // Submit all independent skinning jobs before the first synchronous
   // readback. A shared scratch buffer would invalidate earlier poses.
   const buffers=list.map(body=>poseBuffer(body,world));
   return list.map((body,i)=>{
    const source=stage.actors?.find(a=>a.body===body);
    const name=(source?.person?.name||body.assetId||('角色 '+(i+1)))+(source?.partner?' · 同伴':'');
    return collect(body,buffers[i],name)
   })
  }finally{restore()}
 }
 // Raw post-skinning stream for geometric inspection, before UV splits.
 function vertices(body,world,out=null){
  const g=body.g,restore=save(g);
  try{
   const raw=out||new Float32Array(body.info.vertices*6);
   if(raw.length!==body.info.vertices*6)throw Error('蒙皮回读缓冲区长度无效');
   g.bindBuffer(g.COPY_READ_BUFFER,poseBuffer(body,world));
   g.getBufferSubData(g.COPY_READ_BUFFER,0,raw);
   return raw
  }finally{restore()}
 }
 return {capture,vertices}
})();

