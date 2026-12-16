'use strict';
// MWR3 is a self-contained snapshot. No file references, textures, scripts or
// rerun of simulation on the recipient's side. Little endian, 512-byte header,
// indexed triangle list, 24-byte vertices, octahedral normals and 30-bit albedo.
const Direct3=(()=>{
 const {clamp,add,sub,scale,turn,unit}=Studio3;
 const rigidSource=new WeakMap(),skinStyles=new WeakMap(),rigidCache=new WeakMap();
 function rgb(r,g,b){
  const f=x=>Math.round(Math.sqrt(clamp(x,0,4))*511.5);
  return f(r)|(f(g)<<10)|(f(b)<<20)
 }
 function style(r,m,e,k){
  return Math.round(255*clamp(r,0,1))|(Math.round(255*clamp(m,0,1))<<8)|
   (Math.round(Math.sqrt(clamp(e,0,64))*511.875)<<16)|(k<<28)
 }
 function normal(x,y,z){
  const s=1/(Math.abs(x)+Math.abs(y)+Math.abs(z)||1);x*=s;y*=s;
  if(z<0){const a=x;x=(1-Math.abs(y))*(a>=0?1:-1);y=(1-Math.abs(a))*(y>=0?1:-1)}
  return Math.round((1+x)*32767.5)|(Math.round((1+y)*32767.5)<<16)
 }
 function buffers(count,indices){
  let data=new ArrayBuffer(count*24);
  return {v:new Float32Array(data),s:new Uint32Array(data),i:typeof indices==='number'?new Uint32Array(indices):indices}
 }
 const surfaces=[
   [.71,.03,0,0],[.78,0,0,1],[.14,.14,0,3],[.337,.62,0,0],[.378,.14,0,0],[.52,0,2.4,0],
   [.78,.06,0,0],[.645,0,0,7],[.533,0,0,0],[.74,0,0,8],[.31,0,9,0],[.787,0,0,0],
   [.745,0,0,8],[.126,.42,0,9]
 ].map(v=>style(...v));
 const textureIds=new Set([0,3,4,6,7,8,9,11]);
 const encodeUV=v=>Math.round(clamp(2048+v*240,0,4095));
 const srgbToLinear=x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4;
 function meshSource(body){
  if(!rigidSource.has(body)){
   const g=body.g,vao=g.getParameter(g.VERTEX_ARRAY_BINDING),arr=g.getParameter(g.ARRAY_BUFFER_BINDING);
   try{
    g.bindVertexArray(body.mesh);g.bindBuffer(g.ARRAY_BUFFER,body.verts);
    const v=body.bufferView||body.data||new Float32Array(g.getBufferParameter(g.ARRAY_BUFFER,g.BUFFER_SIZE)/4);
    const i=body.indices?Uint32Array.from(body.indices):new Uint32Array(body.count);
    if(!body.bufferView&&!body.data)g.getBufferSubData(g.ARRAY_BUFFER,0,v);
    if(!body.indices)g.getBufferSubData(g.ELEMENT_ARRAY_BUFFER,0,i);
    if(v.length%13||i.length%3||i.length!==body.count)throw Error('场景网格布局不同');
    rigidSource.set(body,{v,i})
   }finally{g.bindVertexArray(vao);g.bindBuffer(g.ARRAY_BUFFER,arr)}
  }
  return rigidSource.get(body)
 }
 function rigid(body){
  const hit=rigidCache.get(body);
  if(hit&&hit.rev===body.revision&&!body.data&&!body.bufferView)return hit;
  let {v:p,i}=meshSource(body);
  const b=hit||buffers(p.length/13,i);
  b.fixedIndices=true;
  const {v,s}=b,t=body.rows;
  let last=-1,x,y,z,w,X,Y,Z;
  for(let j=0,k=0;j<p.length;j+=13,k+=6){
   const node=8*p[j+10];
   if(last!==node){
    last=node;x=t[node];y=t[node+1];z=t[node+2];w=t[node+3];
    X=t[node+4];Y=t[node+5];Z=t[node+6]
   }
   let a=p[j],c=p[j+1],d=p[j+2];
   let r=2*(y*d-z*c),q=2*(z*a-x*d),e=2*(x*c-y*a);
   v[k]=X+a+w*r+y*e-z*q;v[k+1]=Y+c+w*q+z*r-x*e;v[k+2]=Z+d+w*e+x*q-y*r;
   a=p[j+3];c=p[j+4];d=p[j+5];
   r=2*(y*d-z*c);q=2*(z*a-x*d);e=2*(x*c-y*a);
   s[k+3]=normal(a+w*r+y*e-z*q,c+w*q+z*r-x*e,d+w*e+x*q-y*r);
   if(!hit){
    let r=p[j+6],g=p[j+7],blue=p[j+8],kind=p[j+9];
    s[k+4]=rgb(srgbToLinear(r),srgbToLinear(g),srgbToLinear(blue));
    // Keep cloth pattern UVs instead of baking a sharp stripe into the coarse
    // mechanical grid. The ray hit evaluates the same graphic as the preview.
    if(kind===12){
     const u=Math.round(clamp(p[j+11],0,1)*16383),w=Math.round(clamp(p[j+12],0,1)*16383);
     s[k+5]=(10<<28)|(w<<14)|u
    }else if(textureIds.has(kind)){
     s[k+5]=(15<<28)|(kind<<24)|(encodeUV(p[j+12])<<12)|encodeUV(p[j+11])
    }else s[k+5]=surfaces[kind]??surfaces[0]
   }
  }
  b.rev=body.revision;rigidCache.set(body,b);
  return b
 }
 function skin(a,base){
  const {pos:p,normal:n,color:c,surface:l}=a;
  const hit=skinStyles.get(c);
  const b=hit||buffers(p.length/3,a.index);
  const colorChanged=!hit||hit.pageBase!==base;
  const {v,s}=b;
  for(let j=0,h=0,k=0;j<p.length;j+=3,k+=6,h+=4){
   v[k]=p[j];v[k+1]=p[j+1];v[k+2]=p[j+2];s[k+3]=normal(n[j],n[j+1],n[j+2]);
   if(colorChanged){
    const uv=a.texel[j/3];
    s[k+4]=base>=0&&uv?(uv+(base<<26))>>>0:rgb(c[j],c[j+1],c[j+2]);
    s[k+5]=style(l[h],l[h+1],l[h+2],l[h+3])
   }
  }
  b.pageBase=base;b.fixedIndices=true;skinStyles.set(c,b);return b
 }
 function grid(nx,ny){
  const b=buffers(nx*ny,(nx-1)*(ny-1)*6);
  let k=0;
  for(let y=1;y<ny;y++)for(let x=1;x<nx;x++){
   const j=y*nx+x;
   b.i[k++]=j-nx-1;b.i[k++]=j-nx;b.i[k++]=j;b.i[k++]=j-nx-1;b.i[k++]=j;b.i[k++]=j-1
  }
  return b
 }
 const liquid=(b,i,p,n,foam,sheet=false)=>{
  let k=i*6,u=clamp(foam,0,1);
  b.v[k]=p[0];b.v[k+1]=p[1];b.v[k+2]=p[2];b.s[k+3]=normal(...n);
  b.s[k+4]=rgb(.37+.61*u,.778+.19*u,.873+.12*u);
  b.s[k+5]=style(.077+.32*u,.04,.3*u,u>.51?0:sheet?6:2)
 };
 function water(field,f,fps){
  const {nx,ny,dx,dy,packed,frames,pool}=field;
  const b=grid(nx,ny),time=f/fps,a=clamp(Math.floor(f),0,frames-1),j=Math.min(a+1,frames-1),u=clamp(f-a,0,1);
  const n=2*nx*ny,at=ix=>packed[ix+n*a]*(1-u)+packed[ix+n*j]*u;
  const h=(x,y)=>at(2*(clamp(y,0,ny-1)*nx+clamp(x,0,nx-1)));
  for(let y=0;y<ny;y++)for(let x=0;x<nx;x++){
   let i=y*nx+x,X=pool.center[0]+(x/(nx-1)-.5)*pool.size[0],Y=pool.center[1]+(y/(ny-1)-.5)*pool.size[1];
   let r=pool.shore==='irregular'?DynamicsShore(pool,X,Y):1;
   let wind=.0028*Math.sin(5.1*X+2.52*Y-time*2.864)+.00194*Math.sin(-3.427*X+8.41*Y+time*4.86);
   let z=pool.level+(at(2*i)+wind)*r-(1-r)*(pool.depth??.25);
   let m=[-.62*(h(x+1,y)-h(x-1,y))/dx,-.62*(h(x,y+1)-h(x,y-1))/dy,1];
   liquid(b,i,[X,Y,z],m,at(2*i+1))
  }
  return b
 }
 function splash(crowns,row,field,time){
  const sheet=crowns.sheet(row,field,time);
  if(!sheet)return;
  const {vertices:v,indices,count}=sheet;
  const b=buffers(v.length/8,count);
  b.i.set(indices.subarray(0,count));
  for(let k=0;k<v.length;k+=8)
   liquid(b,k/8,[v[k],v[k+1],v[k+2]],[v[k+3],v[k+4],v[k+5]],v[k+6],true);
  return b
 }

 // Preserve moving spray, sparks and steam. Ray geometry uses soft shells for
 // small vapour puffs. The full-screen raster overlay is never copied.
 function particles(stage,t){
  const points=[],w=stage.world;
  const lin=c=>c.map(x=>clamp(x,0,1)**2.2);
  for(const q of w.fx?.particles||[]){
   let a=t-q.t;if(a<0||a>=q.life)continue;
   const r=a/q.life,air=(1-Math.exp(-a*.849))/.849,mist=q.style===1;
   let p=[q.p[0]+q.speed[0]*air,q.p[1]+q.speed[1]*air,q.p[2]+q.speed[2]*a-(mist?0:4.905*a*a)];
   const size=mist?q.size*(.385+1.53*r)*.63:q.size*Math.min(1,(1-r)*6);
   points.push([p,[size,size,size],rgb(...lin(q.col)),mist?style(.67,0,.108*(1-r),5):q.style===2?style(.11,0,.16,6):style(.736,0,0,0)])
  }
  for(const {o,points:list} of stage.scatter.batches){
   const c=rgb(...lin([16,8,0].map(k=>((o.color>>k)&255)/255)));
   for(const item of list){
    const a=Effects3.point(item,t,w.floorZ);if(!a)continue;
    const [x,y,z,r,k]=a,mist=item.type===1||item.type===4,flow=item.type===3;
    const size=flow?[r*.04,r*.04,r]:[r,r,item.type===0?r*1.4:r];
    points.push([[x,y,z],size,c,mist?style(.72,0,k,5):item.type===0?style(.24,.2,10.*k,0):style(.09,0,k*.38,6)])
   }
  }
  // Dust and vapour are optical density, not solid surfaces. They live at
  // the tail of the vertex table, unreferenced by the acceleration structure.
  const clouds=points.filter(q=>(q[3]>>>28)===5);
  const solids=points.filter(q=>(q[3]>>>28)!==5);
  const nd=Math.min(384,clouds.length);
  const b=buffers(6*solids.length+nd,24*solids.length);
  const step=clouds.length/Math.max(1,nd);b.clouds=nd;
  for(let i=0;i<nd;i++){
   const [p,r,c,m]=clouds[Math.floor(step*i)],idx=(6*solids.length+i)*6;
   b.v.set(p,idx);b.v[idx+3]=Math.max(.002,r[0]);b.s[idx+4]=c;
   b.v[idx+5]=clamp(step*(((m>>>16)&4095)/511.875)**2,0,.54)
  }
  const faces=[0,2,3,0,3,4,0,4,5,0,5,2,1,3,2,1,4,3,1,5,4,1,2,5];
  const n=[[0,0,1],[0,0,-1],[1,0,0],[0,1,0],[-1,0,0],[0,-1,0]];
  for(let j=0;j<solids.length;j++){
   let [p,r,c,s]=solids[j];
   for(let m=0;m<6;m++){
    const k=36*j+6*m;
    for(let l=0;l<3;l++)b.v[k+l]=p[l]+r[l]*n[m][l];
    b.s[k+3]=normal(...n[m]);b.s[k+4]=c;b.s[k+5]=s
   }
   for(let l=0;l<24;l++)b.i[j*24+l]=faces[l]+6*j
  }
  return b
 }
 // Only the private mesh builders above own immutable index tables. User
 // blocks, fluids and particles still take the full path on every capture.
 const offsets=new WeakMap();
 function indices(block,base){
  const src=block.i;
  if(!base)return src;
  const prior=block.fixedIndices&&offsets.get(src);
  if(prior&&prior.base===base)return prior.data;
  const data=new Uint32Array(src.length);
  for(let k=0;k<src.length;k++)data[k]=src[k]+base;
  if(block.fixedIndices)offsets.set(src,{base,data});
  return data
 }
 function pack(stage,cam,blocks,opts,time){
  const {width=1920,samples=32,adaptive=false,frame,denoise='native'}=opts;
  const nv=blocks.reduce((a,q)=>a+q.v.length/6,0),ni=blocks.reduce((a,q)=>a+q.i.length,0);
  if(nv>4000000||ni>18000000||!nv||!ni)throw Error('光追帧网格容量超限');
  const maps=opts.maps||[],send=!!maps.length&&!opts.resident;
  const size=send?maps.length*4+maps.reduce((a,m)=>a+m.data.length,0):0;
  const file=new ArrayBuffer(512+nv*24+ni*4+size*4);
  if(send){
   const atlas=new Uint32Array(file,512+nv*24+ni*4,size);
   let k=maps.length*4;
   for(let [i,page] of maps.entries()){
    atlas.set([k,page.s,page.rgb,0],i*4);atlas.set(page.data,k);
    k+=page.data.length
   }
  }
  const b=new Float32Array(file,0,128),u=new Uint32Array(file,0,128);
  const count=opts.pieces||1;
  const cinema=opts.tier==='cinema';
  if(opts.tier&&!['standard','cinema'].includes(opts.tier))throw Error('光追档位无效');
  if(opts.exr&&!cinema)throw Error('EXR 原图需要电影级光追');
  const seq=(count>1?(count<<8)|((opts.slice||0)<<12):0)|(cinema?16:0)|(opts.exr?32:0);
  u.set([0x3352574d,maps.length?3:count>1?2:1,nv,ni,width,width*9/16,samples,seq|(stage.doc.scenery==='studio'?8:0)|(adaptive?1:0)|(denoise==='film'?6:denoise==='oidn'?2:0)]);
  const w=stage.world,env=w.cinema,s=env.style,look=env.params;
  const r=.5*.001*cam.mm*cam.scale*stage.doc.effects.dof/Math.max(.65,cam.fstop);
  b.set([...cam.eye,cam.mm,...cam.aim,cam.focus],8);
  b.set([...w.sun,.044*look.softness,...scale(env.key,3.05),w.exposure],16);
  b.set([...scale(env.fill,1.11),clamp(r,0,.85),...s.lower,look.fog,...s.upper,env.ground,...s.haze,look.vignette],24);
  b.set([...env.rimDir,maps.length,...env.rim,+send,...s.ground,env.ground===3?.214:.73,...s.tone,look.saturation],40);
  b.set([look.contrast,look.bloom,env.lightCount,time,frame,blocks.at(-1)?.clouds||0,1+s.shape,stage.doc.effects.ao??1],56);
  for(let i=0;i<env.lightCount;i++){
   b.set(env.lamps.subarray(i*4,i*4+4),64+8*i);
   b.set(env.radiance.subarray(i*4,i*4+4),68+8*i)
  }
  if(!b.subarray(8).every(Number.isFinite))throw Error('光追帧的相机或光源异常');
  const verts=new Uint32Array(file,512,nv*6),tri=new Uint32Array(file,512+nv*24,ni);
  let base=0,at=0;
  for(const block of blocks){
   verts.set(block.s,base*6);
   const f=block.i;
   if(!base||block.fixedIndices)tri.set(indices(block,base),at);
   else for(let k=0;k<f.length;k++)tri[at+k]=f[k]+base;
   base+=block.v.length/6;at+=block.i.length
  }
  return new Uint8Array(file)
 }
 async function capture(stage,opts={}){
  const fps=opts.fps??Studio3.FPS,total=Media3.frames(stage,fps);
  const i=clamp((opts.frame??1)-1,0,total-1);
  const {pieces=1,slice=0,shutter=0}=opts;
  if(![1,3,5].includes(pieces)||slice<0||slice>=pieces||!Number.isInteger(slice)||!(shutter>=0&&shutter<=2))throw Error('快门子帧无效');
  // Symmetric strata with the centre evaluated last. Apply the presentation
  // clock to each offset independently, including at slow-motion boundaries.
  const phase=slice===pieces-1?0:(slice%2?1:-1)*((pieces-1)/2-(slice>>1))/pieces;
  const sample=clamp((i+phase*shutter)/fps,0,stage.clock.end);
  const time=stage.clock.physical(sample),f=time*Studio3.FPS;
  const cam=stage.seek(f),w=stage.world;
  const blocks=[];
  for(let body of w.meshes)if(body instanceof Dynamics.Rigid&&body.count)blocks.push(rigid(body));
  if(w.pane?.count)blocks.push(rigid(w.pane));
  const maps=[];let words=0;
  for(let group of await DirectBody3.capture(stage)){
   const materialWords=group.maps.reduce((a,m)=>a+m.data.length,0);
   const base=opts.textured===false||maps.length+group.maps.length>32||words+materialWords>20*1024*1024?-1:maps.length;
   if(base>=0){maps.push(...group.maps);words+=materialWords}
   blocks.push(skin(group,base))
  }
  const fx=stage.doc.effects;
  for(let field of stage.data.fields){
   blocks.push(water(field,f,Studio3.FPS));
   if(fx.dust)for(let e of w.crowns?.rows||[]){
    let mesh=splash(w.crowns,e,field,time);if(mesh)blocks.push(mesh)
   }
  }
  if(fx.dust)blocks.push(particles(stage,time));
  if(w.g.getError())throw Error('网格回读异常，请刷新后再导出');
  return pack(stage,cam,blocks,{...opts,maps,frame:i+1},time)
 }
 // Compact only the renderer's private, ordered stream. A frame saved to
 // disk always contains its complete textures, vertex table and triangle list.
 function patch(previous,next){
  if(!previous)return next;
  const x=new Uint32Array(previous.buffer,previous.byteOffset,previous.byteLength/4);
  const y=new Uint32Array(next.buffer,next.byteOffset,next.byteLength/4);
  const tableEnd=128+6*y[2]+y[3];
  if(tableEnd!==y.length)return next;
  const lists=[],step=1024;
  let size=130;
  function collect(a,b){
   const spans=[];
   for(let i=0;i<b.length;i+=step){
    const end=Math.min(i+step,b.length);
    let k=i;
    if(end<=a.length)while(k<end&&a[k]===b[k])k++;
    if(k===end)continue;
    let span=spans.at(-1);
    if(span&&span[1]===i)span[1]=end;
    else {spans.push([i,end]);size+=2}
    size+=end-i
   }
   lists.push([b,spans])
  }
  collect(x.subarray(128,128+6*x[2]),y.subarray(128,128+6*y[2]));
  collect(x.subarray(128+6*x[2],128+6*x[2]+x[3]),y.subarray(128+6*y[2],tableEnd));
  if(size>=y.length*.945)return next;
  const v=new Uint32Array(size);v.set(y.subarray(0,128));v[0]=0x3344574d;
  let at=128;
  for(const [b,spans] of lists){
   v[at++]=spans.length;
   for(const [a,k]of spans){v[at++]=a;v[at++]=k-a;v.set(b.subarray(a,k),at);at+=k-a}
  }
  return new Uint8Array(v.buffer)
 }
 function slices(shutter,samples){return shutter>0?(shutter>.8&&samples>=25?5:3):1}
 async function packet(stage,opts){
  const pieces=slices(opts.shutter,opts.samples);
  const all=[];
  for(let slice=0;slice<pieces;slice++)all.push(await capture(stage,{...opts,pieces,slice,resident:slice>0}));
  return new Blob(all,{type:'application/octet-stream'})
 }
 return {capture,normal,pack,slices,packet,patch}
})();
