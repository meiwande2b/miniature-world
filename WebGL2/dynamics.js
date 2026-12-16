'use strict';
// Indexed, textured humanoid streaming and rigid replay. One shadow pass per shot time.
// Requires E, Miniature, ActorStream and DynamicsShaders.
const Dynamics=(()=>{
 const add=(a,b)=>[a[0]+b[0],a[1]+b[1],a[2]+b[2]],sub=(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]];
 const scale=(a,d)=>[a[0]*d,a[1]*d,a[2]*d];
 const cross=([a,b,c],[x,y,z])=>[b*z-c*y,c*x-a*z,a*y-b*x];
 const unit=v=>scale(v,1/(Math.hypot(...v)||1));
 const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
 const lerp=(a,b,t)=>a+(b-a)*t, mix=(a,b,t)=>a.map((v,i)=>lerp(v,b[i],t));
 const color=h=>Array.isArray(h)?h:[(h>>16)/255,((h>>8)&255)/255,(h&255)/255];
 function turn([w,x,y,z],p){
  const [a,b,c]=p,u=2*(y*c-z*b),v=2*(z*a-x*c),t=2*(x*b-y*a);
  return [a+w*u+y*t-z*v,b+w*v+z*u-x*t,c+w*t+x*v-y*u]
 }
 function sample(q,t,rest){
  if(!q.length||t<q[0][0])return rest;
  let hi=q.length-1,lo=0;
  if(t>=q[hi][0])return q[hi].slice(1);
  while(hi-lo>1){let k=(hi+lo)>>1;if(t<q[k][0])hi=k;else lo=k}
  let a=q[lo],b=q[hi],u=(t-a[0])/(b[0]-a[0]);
  let d=[0,0,0,0,0,0,0];
  for(let i=0;i<7;i++)d[i]=lerp(a[1+i],b[1+i],u);
  let inv=1/Math.hypot(d[3],d[4],d[5],d[6]);
  for(let i=3;i<7;i++)d[i]*=inv;
  return d
 }
 const decode=async b64=>{
  const raw=Uint8Array.fromBase64?Uint8Array.fromBase64(b64):Uint8Array.from(atob(b64),s=>s.charCodeAt(0));
  if(!globalThis.DecompressionStream)throw Error('本地解压需要新版 Chrome 或 Edge');
  const stream=new Blob([raw]).stream().pipeThrough(new DecompressionStream('gzip'));
  return await new Response(stream).arrayBuffer()
 };
 function unpack(buf){
  const n=new DataView(buf).getUint32(0,true),meta=JSON.parse(new TextDecoder().decode(new Uint8Array(buf,4,n)));
  if(meta.version!==2)throw Error('资源版本不匹配');
  const array=(a,T=Float32Array)=>new T(buf,n+4+a[0],a[1]);
  return {meta,array}
 }
 class Clip{
  constructor(buf){
   const {meta,array}=unpack(buf);this.info=meta;
   this.length=meta.frames;this.fps=meta.fps;
   this.events=meta.events;
   for(let k of ['solved','raw']){
    let s=meta[k];if(!s)continue;
    this[k]={root:array(s.root),q:array(s.q,Int16Array),track:array(s.track),shapes:array(s.keys,Uint8Array),span:s.span,stats:s.stats}
    if(s.area)this[k].area={offsets:array(s.area.offsets,Uint32Array),vertices:array(s.area.vertices)}
   }
   this.load=meta.load?{size:meta.load.size,rail:meta.load.rail,path:array(meta.load.path)}:null
  }
  state(frame,raw=false){
   const set=(raw?this.raw:null)||this.solved;
   const f=clamp(frame,0,this.length-1),a=Math.floor(f),b=Math.min(a+1,this.length-1),u=f-a;
   const track=Array.from({length:9},(_,i)=>lerp(set.track[9*a+i],set.track[9*b+i],u));
   const root=[0,1,2].map(i=>lerp(set.root[3*a+i],set.root[3*b+i],u));
   const load=this.load&&Array.from({length:7},(_,i)=>lerp(this.load.path[7*a+i],this.load.path[7*b+i],u));
   if(load){let d=Math.hypot(...load.slice(3));for(let i=3;i<7;i++)load[i]/=d}
   return {a,b,u,set,root,track,load,rail:raw?null:this.load?.rail,bones:this.info.bones,signature:this.info.details?.rig_signature}
  }
 }
 class Owner{
  constructor(gl){this.g=gl;this.resources=[]}
  own(k,v){if(!v)throw Error('WebGL 资源不足');this.resources.push([k,v]);return v}
  close(){
   for(let [key,item]of this.resources.splice(0))this.g['delete'+key](item)
  }
  texture(w,h,fmt,filter){
   let g=this.g,t=this.own('Texture',g.createTexture());
   if(Math.max(w,h)>g.getParameter(g.MAX_TEXTURE_SIZE))throw Error('资源超过显卡纹理尺寸');
   g.bindTexture(g.TEXTURE_2D,t);
   g.texStorage2D(g.TEXTURE_2D,1,fmt,w,h);
   for(let p of [g.TEXTURE_MAG_FILTER,g.TEXTURE_MIN_FILTER])g.texParameteri(g.TEXTURE_2D,p,filter||g.NEAREST);
   for(let p of [g.TEXTURE_WRAP_S,g.TEXTURE_WRAP_T])g.texParameteri(g.TEXTURE_2D,p,g.CLAMP_TO_EDGE);
   return t
  }
  buffer(values,target,usage){
   let g=this.g,b=this.own('Buffer',g.createBuffer());
   g.bindBuffer(target||g.ARRAY_BUFFER,b);g.bufferData(target||g.ARRAY_BUFFER,values,usage||g.STATIC_DRAW);return b
  }
  attr(i,n,type,stride=0,offset=0,normal=false,integer=false){
   let g=this.g;g.enableVertexAttribArray(i);
   if(integer)g.vertexAttribIPointer(i,n,type,stride,offset);
   else g.vertexAttribPointer(i,n,type,normal,stride,offset)
  }
  vao(){
   let g=this.g,a=this.own('VertexArray',g.createVertexArray());
   g.bindVertexArray(a);return a
  }
 }
 function bind(g,slot,loc,t,target=g.TEXTURE_2D){
  g.activeTexture(g.TEXTURE0+slot);g.bindTexture(target,t);g.uniform1i(loc,slot)
 }
 class Body extends Owner{
  static async create(g,buf){
   const x=new Body(g);
   try{await x.open(buf);return x}catch(e){x.close();throw e}
  }
  async open(buf){
   const g=this.g,{meta:m,array}=unpack(buf);
   this.info=m;this.rig=m.rig;this.count=m.index[1];
   this.ids=Object.fromEntries(this.rig.names.map((k,i)=>[k,i]));
   this.array=this.vao();
   this.sources=[];
   const field=(i,n,a,T,t,norm=false,integer=false)=>{this.sources[i]=this.buffer(array(a,T));this.attr(i,n,t,0,0,norm,integer)};
   field(0,3,m.p,Float32Array,g.FLOAT);
   field(1,3,m.n,Int16Array,g.SHORT,true);
   field(2,2,m.uv,Float32Array,g.FLOAT);
   field(3,4,m.weights,Uint8Array,g.UNSIGNED_BYTE,true);
   field(4,4,m.joints,Uint8Array,g.UNSIGNED_BYTE,false,true);
   field(5,1,m.address,Uint32Array,g.UNSIGNED_INT,false,true);
   field(6,1,m.mat,Uint8Array,g.UNSIGNED_BYTE,false,true);
   this.garment=[1,1,1];
   this.externalMode=m.external&&!(typeof Wardrobe4!=='undefined'&&m.human4)?(m.linear?2:1):0;
   if(m.external){
    field(7,3,m.paint,Uint8Array,g.UNSIGNED_BYTE,true);
    this.surface=new Float32Array(m.materials.flatMap(a=>{
     const name=a.name.toLowerCase();
     const kind=/eye.?ball|(^|[ _·.])eyes?([ _·.]|$)|iris|high-poly|角膜|瞳孔|眼球/.test(name)?1
      :/skin|body|皮肤|肌肤/.test(name)?2:/teeth|tooth|牙齿/.test(name)?3:/hair|头发|发丝/.test(name)?4:/cloth|fabric|shirt|布料/.test(name)?5:0;
     return [...a.surface,kind]
    }))
   }
   if(typeof Wardrobe4!=='undefined')Wardrobe4.attach(this,buf,m,array);
   this.elements=this.buffer(array(m.index,Uint32Array),g.ELEMENT_ARRAY_BUFFER);
   g.bindVertexArray(null);
   this.duals=new Float32Array(this.rig.names.length*8);
   this.keys=new Float32Array(32);
   if(m.morphs.length>32)throw Error('表情通道超过上限');
   this.bones=this.texture(2,this.rig.names.length,g.RGBA32F);
   const sparse=a=>{
    const h=Math.max(1,Math.ceil(a[1]/4096));
    const t=this.texture(1024,h,g.RGBA16F);
    let raw=new Uint16Array(h*4096);raw.set(array(a,Uint16Array));
    g.texSubImage2D(g.TEXTURE_2D,0,0,0,1024,h,g.RGBA,g.HALF_FLOAT,raw);return t
   };
   this.delta=sparse(m.delta);this.deltaN=sparse(m.deltaN);
   const images=await Promise.all(m.materials.map(x=>createImageBitmap(new Blob([array(x.image,Uint8Array)],{type:'image/webp'}),{premultiplyAlpha:'none',colorSpaceConversion:'none'})));
   let tex=this.diffuse=this.own('Texture',g.createTexture()),target=g.TEXTURE_2D_ARRAY;
   g.bindTexture(target,tex);g.texStorage3D(target,1+Math.floor(Math.log2(m.resolution)),g.RGBA8,m.resolution,m.resolution,m.materials.length);
   for(let i=0;i<images.length;i++){
    g.texSubImage3D(target,0,0,0,i,m.resolution,m.resolution,1,g.RGBA,g.UNSIGNED_BYTE,images[i]);images[i].close()
   }
   g.generateMipmap(target);
   g.texParameteri(target,g.TEXTURE_MAG_FILTER,g.LINEAR);g.texParameteri(target,g.TEXTURE_MIN_FILTER,g.LINEAR_MIPMAP_LINEAR);
   let anis=g.getExtension('EXT_texture_filter_anisotropic');
   if(anis)g.texParameterf(target,anis.TEXTURE_MAX_ANISOTROPY_EXT,Math.min(4,g.getParameter(anis.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
   this.setFace()
  }
  setFace(preset=null,weight=0,iris=[.408,.286,.212],light=0,morphs=[]){
   this.last=null;
   this.iris=new Float32Array([...iris,light]);
   this.override=null;
   if(preset&&weight>0){
    const names=this.info.morphs;
    this.override={w:clamp(weight,0,1),blink:names.indexOf('blink'),
     channels:morphs.map(name=>[names.indexOf(name),preset[name]||0,['squint','wide','wink_l','wink_r'].includes(name)]).filter(x=>x[0]>=0)}
   }
  }
  seek(state){
   const {set,a,b,u,root}=state;
   // Equal bone counts do not imply equal ordering or identical bind poses.
   if((state.bones!=null&&state.bones!==this.rig.names.length)||
      (state.signature&&this.info.signature&&state.signature!==this.info.signature))
     throw Error('动作与当前骨架不匹配，请先为这个模型转换动作');
   if(this.last?.set===set&&this.last.a===a&&this.last.u===u)return;
   this.last=state;this.root=root;
   if(state.rail){
    const rail=state.rail,R=state.load.slice(3),at=(state.gripIndex||0)*2,axis=rail.axes?.[at]||rail.axis;
    this.grip={axis:[...turn(R,axis),rail.half],bars:rail.centres.slice(at,at+2).map(c=>[...add(state.load,turn(R,c)),rail.radius+.00032])}
   }else this.grip=null;
   const q=set.q,n=this.duals.length,m=this.info.morphs.length,d=this.duals;
   const i0=n*a,i1=n*b;
   for(let i=0;i<n;i+=8){
    let sum=0;
    for(let j=i;j<i+8;j++){
     let x=lerp(q[i0+j],q[i1+j],u);d[j]=x;if(j<i+4)sum+=x*x
    }
    let k=1/Math.sqrt(Math.max(1.,sum));
    for(let j=i;j<i+4;j++){d[j]*=k;d[j+4]*=k*set.span}
   }
   for(let i=0;i<m;i++)this.keys[i]=lerp(set.shapes[a*m+i],set.shapes[b*m+i],u)/255.;
   if(this.override&&set!==this.comparison){
    let face=this.override,open=1.-this.keys[face.blink];
    for(let [i,x,lid]of face.channels)this.keys[i]=lerp(this.keys[i],lid?x*open:x,face.w)
   }
   let g=this.g;g.bindTexture(g.TEXTURE_2D,this.bones);g.texSubImage2D(g.TEXTURE_2D,0,0,0,2,n/8,g.RGBA,g.FLOAT,d)
  }
  point(key,offset=null){
   let i=this.ids[key]*8,q=this.duals;
   let x=q[i],y=q[i+1],z=q[i+2],w=q[i+3],a=q[i+4],b=q[i+5],c=q[i+6],d=q[i+7];
   let p=offset?add(this.rig.head[key],offset):this.rig.head[key];
   return add(this.root,add(turn([w,x,y,z],p),[2*(w*a-d*x+y*c-z*b),2*(w*b-d*y+z*a-x*c),2*(w*c-d*z+x*b-y*a)]))
  }
  poseUniforms(prop){
   const g=this.g,u=prop.u;
   bind(g,0,u.bones,this.bones);bind(g,1,u.morph,this.delta);bind(g,2,u.deltaN,this.deltaN);
   g.uniform3fv(u.location,this.root);g.uniform1fv(u.keys,this.keys);
   if(typeof Wardrobe4!=='undefined')Wardrobe4.use(this,prop.program);
   if(this.grip){
    g.uniform4fv(u.railL,this.grip.bars[0]);g.uniform4fv(u.railR,this.grip.bars[1]);g.uniform4fv(u.railAxis,this.grip.axis)
   }else g.uniform4f(u.railL,0,0,0,0)
  }
  draw(prop){
   const g=this.g,u=prop.u;
   if(!prop.cached)this.poseUniforms(prop);
   bind(g,3,u.diffuse,this.diffuse,g.TEXTURE_2D_ARRAY);
   if(u.iris)g.uniform4fv(u.iris,this.iris);
   if(u.garment)g.uniform3fv(u.garment,this.garment);
   g.uniform1i(u.externalMode,this.externalMode);
   if(this.surface&&u.surface)g.uniform3fv(u.surface,this.surface);
   g.bindVertexArray(prop.cached?this.cacheView.array:this.array);g.drawElements(g.TRIANGLES,this.count,g.UNSIGNED_INT,0)
  }
 }


 class Geometry{
  constructor(){
   this.verts=[];this.ids=[];this.poses=[];this.current=0;
   this.object([0,0,0,1,0,0,0]);
  }
  object(rest,keys=[]){
   this.current=this.poses.length;this.poses.push({rest,keys});return this.current
  }
  use(id){this.current=id;return this}
  vertex(p,n,c,k=0,tex=p){
   this.verts.push(...p,...n,...color(c),k,this.current,tex[0],tex[1]);
   return this.verts.length/13-1
  }
  face(p,c,k=0,tex=null){
   let n=unit(cross(sub(p[1],p[0]),sub(p[2],p[0])));
   let head=this.verts.length/13;
   for(let i=0;i<p.length;i++)this.vertex(p[i],n,c,k,tex?tex[i]:p[i]);
   for(let j=2;j<p.length;j++)this.ids.push(head,head+j-1,head+j)
  }
  box(p,size,c,k=0,bevel=0){
   let h=scale(size,.5),r=clamp(bevel,0,Math.min(...h)*.816);
   for(let i=0;i<3;i++)for(let sign of [-1,1]){
    let j=(i+1)%3,l=(i+2)%3;
    let first=this.verts.length/13;
    let m=r>0?4:2;
    let axis=(t,a)=>t===0?-a:t===m-1?a:t===1?-a+r:a-r;
    for(let y=0;y<m;y++)for(let x=0;x<m;x++){
     let v=[0,0,0];v[i]=h[i]*sign;v[j]=axis(x,h[j]);v[l]=sign*axis(y,h[l]);
     let normal=[0,0,0];normal[i]=sign;
     let uv=[v[j],v[l]];
     if(r){
      let b=v.map((u,q)=>clamp(u,-h[q]+r,h[q]-r));
      normal=unit(sub(v,b));v=add(b,scale(normal,r))
     }
     this.vertex(add(p,v),normal,c,k,uv);
     if(x&&y){let a=first+y*m+x;this.ids.push(a-m-1,a-m,a,a-m-1,a,a-1)}
    }
   }
  }
  ball(center,radius,c,k=4,steps=36,lat=24,trim=false){
   let first=this.verts.length/13;
   for(let j=0;j<=lat;j++){
    let a=(j/lat-.5)*Math.PI;
    for(let i=0;i<=steps;i++){
     let b=i/steps*Math.PI*2;
     let n=[Math.cos(a)*Math.cos(b),Math.sin(a),-Math.cos(a)*Math.sin(b)];
     let band=trim&&((j===Math.floor(lat*.32)||j===Math.floor(lat*.68))||(i===3&&Math.abs(j-lat*.5)<lat*.163));
     this.vertex(add(center,scale(n,radius)),n,band?0xffe2ad:c,k,[i/steps,j/lat]);
     if(i&&j){
      let ix=first+j*(steps+1)+i;
      this.ids.push(ix-steps-2,ix-steps-1,ix,ix-steps-2,ix,ix-1)
     }
    }
   }
  }
  cylinder(radius,length,c,steps=44){
   let ring=(i,side)=>[radius*Math.cos(i*2*Math.PI/steps),side*length*.5,radius*Math.sin(i*2*Math.PI/steps)];
   for(let i=0;i<steps;i++){
    this.face([ring(i,-1),ring(i,1),ring(i+1,1),ring(i+1,-1)],i%11===0?0xffb441:c,4);
    for(let k of [-1,1])this.face([[0,k*length*.5,0],ring(i,k),ring(i+k,k)],0x43515a,3)
   }
  }
  cell(panel,c){
   const fixed=add(panel.center,turn(panel.rotation,c.center));
   let id=this.object([...fixed,...panel.rotation],c.keys);
   const material=panel.material;
   const isBox=panel.layout==='masonry'||panel.layout==='strips';
   let base=color(panel.color),fill=scale(base,isBox?Math.sqrt(c.tint):1.);
   const kind=material==='glass'?2:material==='timber'?7:material==='tile'?8:0;
   if(panel.layout==='solid'){
    // UVs and optional paint are evaluated in unbroken local coordinates.
    const trim=(p,height,sign)=>{
     let out=[];
     for(let i=0;i<p.length;i++){
      let a=p[i],b=p[(i+1)%p.length];
      const u=(a[1]+c.center[1]-height)*sign,v=(b[1]+c.center[1]-height)*sign;
      if(u>=0)out.push(a);
      if(u*v<0)out.push(mix(a,b,u/(u-v)))
     }
     return out
    };
    const draw=(p,tint)=>{
     if(p.length<3)return;
     const n=cross(sub(p[1],p[0]),sub(p[2],p[0])).map(Math.abs);
     if(Math.hypot(...n)<1.e-10)return;
     const i=n[0]>n[2]?2:0,j=n[1]>Math.max(n[0],n[2])?2:1;
     this.face(p,tint,kind,p.map(v=>[v[i]+c.center[i],v[j]+c.center[j]]))
    };
    for(let k=0;k<c.faces.length;k++){
     let p=c.faces[k].map(i=>c.vertices[i]);
     if(c.neighbours[k]!==null)draw(p,scale(base,c.tint*.786));
     else if(panel.band){
      const [lo,hi,stripe]=panel.band;
      draw(trim(p,lo,-1),base);draw(trim(p,hi,1),base);
      draw(trim(trim(p,lo,1),hi,-1),color(stripe))
     }else draw(p,base)
    }
    return id
   }
   let poly=c.poly,d=panel.depth*.5;
   if(isBox){
    let w=Math.max(...poly.map(p=>p[0]))-Math.min(...poly.map(p=>p[0]));
    let h=Math.max(...poly.map(p=>p[1]))-Math.min(...poly.map(p=>p[1]));
    this.box([0,0,0],[w*c.shrink,h*c.shrink,d*2],fill,kind,.0036)
   }else{
    let top=poly.map(p=>[p[0],p[1],d]),bottom=poly.map(p=>[p[0],p[1],-d]);
    let uv=poly.map(p=>[p[0]+c.center[0],p[1]+c.center[1]]);
    this.face(top,fill,kind,uv);this.face([...bottom].reverse(),fill,kind,[...uv].reverse());
    for(let i=0;i<poly.length;i++){
     let j=(i+1)%poly.length;
     this.face([top[i],bottom[i],bottom[j],top[j]],scale(fill,.73),kind)
    }
   }
   if(panel.band&&c.center[1]>=panel.band[0]&&c.center[1]<=panel.band[1]&&isBox){
    let w=Math.max(...poly.map(p=>p[0]))*2,h=Math.max(...poly.map(p=>p[1]))*2;
    this.box([0,0,d+.0007],[w*c.shrink-.004,h*.71,.0014],panel.band[2],6)
   }
   return id
  }
  rod(start,end,radius,tint,steps=16){
   let n=unit(sub(end,start)),u=unit(cross(n,Math.abs(n[2])<.81?[0,0,1]:[0,1,0])),v=cross(n,u);
   const ring=(p,i)=>{let a=2*Math.PI*i/steps;return add(p,add(scale(u,radius*Math.cos(a)),scale(v,radius*Math.sin(a))))};
   for(let i=0;i<steps;i++){
    let a=ring(start,i),b=ring(start,i+1),c=ring(end,i+1),d=ring(end,i);
    this.face([a,b,c,d],tint,6);this.face([start,b,a],tint,6);this.face([end,d,c],tint,6)
   }
  }
  crate(size,propColor=0xe98c38,rail=null){
   let [x,y,z]=size;
   if(rail){
    this.box([0,0,0],[x,y-.108,z-.021],propColor,4,.006);
    for(const sign of [-1,1]){
     this.box([sign*(x/2-.02),0,0],[.041,y,z-.026],propColor,4,.005);
     this.box([0,sign*(y/2-.052),0],[x-.093,.009,z-.077],0x33393b,6,.004);
     this.box([0,0,sign*(z/2-.043)],[x-.036,y,.033],propColor,4,.004);
    }
    if(rail.centres.length>2){
     for(const s of [-1,1]){
      this.box([0,s*(y*.5-.025),0],[x*.353,.057,z-.078],propColor,4,.004);
      this.box([0,s*(y*.5+.006),0],[x*.177,.008,.108],0x303842,6);
      for(let i=0;i<4;i++)this.box([-.067+i*.044,s*(y*.5+.011),0],[.021,.006,.052],0xf9b544,4);
      this.box([s*x*.186,0,0],[.04,y+.036,z+.008],0x292d31,6,.004);
      this.box([s*x*.186,-y*.5-.017,.096],[.036,.011,.072],0x9fa2ab,6,.002)
     }
    }
    for(const [i,p]of rail.centres.entries()){
     const sign=Math.sign(p[1]),axis=rail.axes?.[i]||rail.axis;
     const v=scale(axis,rail.half);
     this.rod(sub(p,v),add(p,v),rail.radius,0x17202a);
     for(const side of [-1,1]){
      let end=add(p,scale(v,side));
      this.rod(end,add(end,[0,-sign*Math.max(.061,Math.abs(p[1])-y/2+.063),0]),rail.radius*.96,0x9e9e95);
      this.rod(sub(end,scale(axis,.01)),add(end,scale(axis,.01)),rail.radius*1.16,0xf9a328)
     }
    }
   }else this.box([0,0,0],[x,y,z-.021],propColor,4,.009);
   for(let sign of [-1,1]){
    this.box([0,0,sign*(z/2-.016)],[x+.008,y+.008,.032],0x303842,6,.006);
    if(!rail)this.box([.016,sign*(y/2+.007),z*.14],[.168,.014,.046],0x222e37,6,.005);
    this.box([sign*(x/2+.002),0,.024],[.004,y*.54,z*.27],0xf1ead5,6);
    for(let v of [-1,1]){
     this.box([sign*(x/2+.005),.036*v,.024],[.002,.042,.009],0x374652,6);
     this.box([sign*(x/2+.005),.036*v,.007],[.002,.042,.004],0x374652,6)
    }
   }
  }
  testFloor(level=0){
   this.use(0);this.face([[-80,-80,level],[80,-80,level],[80,80,level],[-80,80,level]],0x557283,1)
  }
  physical(scene){
   let idMap={};
   for(let pane of scene.panels)if(pane.material!=='glass')for(let c of pane.cells)this.cell(pane,c);
   for(let item of [...scene.statics,...scene.props]){
    if(item.id==='__ground__')continue;
    idMap[item.id]=this.object([...item.position,...item.rotation],item.keys);
    const pigment=item.color??0xe89537,trim=item.appearance!=='plain';
    if(item.shape==='ball')this.ball([0,0,0],item.radius,pigment,4,56,38,trim);
    else if(item.shape==='cylinder')this.cylinder(item.radius,item.length,pigment);
    else if(item.appearance==='ice')this.box([0,0,0],item.size,pigment,13,item.round??.006);
    else if(item.keys&&trim&&Math.min(...item.size)>.16)this.crate(item.size,pigment);
    else this.box([0,0,0],item.size,item.color??(item.keys?0xe89537:0x728393),item.keys?4:3,item.round??.007)
   }
   return idMap
  }
 }
 class Rigid extends Owner{
  constructor(g,geo,dynamic=false){
   super(g);
   this.mesh=this.vao();this.poses=geo.poses;this.count=geo.ids.length;
   this.ranges=dynamic?null:Rigid.prepareSet?.(g,geo);
   this.verts=this.buffer(new Float32Array(geo.verts),g.ARRAY_BUFFER,dynamic?g.DYNAMIC_DRAW:g.STATIC_DRAW);
   this.attr(0,3,g.FLOAT,52,0);this.attr(1,3,g.FLOAT,52,12);this.attr(2,3,g.FLOAT,52,24);
   this.attr(3,1,g.FLOAT,52,36);this.attr(4,1,g.FLOAT,52,40);this.attr(5,2,g.FLOAT,52,44);
   this.indexBuffer=this.buffer(new Uint32Array(geo.ids),g.ELEMENT_ARRAY_BUFFER);
   g.bindVertexArray(null);
   this.image=this.texture(2,this.poses.length,g.RGBA32F);
   this.rows=new Float32Array(this.poses.length*8);
   this.revision=0;this.uploaded=0;
   this.seek(-1.)
  }
  set(i,v){
   let c=i*8,q=this.rows;
   // Compare in the same precision as the GPU. Tiny simulation jitter below
   // one float32 unit must not invalidate a shadow or a texture row.
   if(q[c+7]===1&&q[c]===Math.fround(v[4])&&q[c+1]===Math.fround(v[5])&&q[c+2]===Math.fround(v[6])&&q[c+3]===Math.fround(v[3])&&
      q[c+4]===Math.fround(v[0])&&q[c+5]===Math.fround(v[1])&&q[c+6]===Math.fround(v[2]))return false;
   q[c]=v[4];q[c+1]=v[5];q[c+2]=v[6];q[c+3]=v[3];q[c+4]=v[0];q[c+5]=v[1];q[c+6]=v[2];q[c+7]=1;
   return true
  }
  seek(time,override=null){
   if(time===this.time&&!override)return false;
   this.time=time;
   let first=this.poses.length,last=-1;
   for(let i=0;i<this.poses.length;i++){
    if(time>=0&&!this.poses[i].keys.length&&!override)continue;
    let spec=this.poses[i];
    if(this.set(i,override&&override[i]?override[i]:sample(spec.keys,time,spec.rest))){
     first=Math.min(i,first);last=i
    }
   }
   if(last<first)return false;
   const g=this.g;
   g.bindTexture(g.TEXTURE_2D,this.image);
   g.texSubImage2D(g.TEXTURE_2D,0,0,first,2,last-first+1,g.RGBA,g.FLOAT,this.rows,first*8);
   this.revision++;this.uploaded+=last-first+1;
   return true
  }
  draw(prog,pass=null){
   let g=this.g;bind(g,4,prog.u.poses,this.image);
   g.bindVertexArray(this.mesh);
   if(this.ranges&&pass&&this.ranges.draw(this,pass))return;
   g.drawElements(g.TRIANGLES,this.count,g.UNSIGNED_INT,0)
  }
 }
 class Soil extends Rigid{
  constructor(g,params){
   const {nx,ny,center,size,base}=params;
   const geo=new Geometry(),pigment=params.color??0xb68b5b;
   for(let j=0;j<ny;j++)for(let i=0;i<nx;i++){
    let k=j*nx+i,x=center[0]+(i/(nx-1)-.5)*size[0],y=center[1]+(j/(ny-1)-.5)*size[1];
    geo.vertex([x,y,params.heights?.[k]??base],[0,0,1],pigment,0,[x,y]);
    if(i&&j)geo.ids.push(k-nx-1,k-nx,k,k-nx-1,k,k-1)
   }
   super(g,geo,true);
   this.params=params;this.data=new Float32Array(geo.verts);this.initial=new Float32Array(this.data);
   this.done=-1;this.deform(0)
  }
  deform(t){
   const {nx,ny,size,stamps,material}=this.params;
   let lo=0,hi=stamps.length;
   while(lo<hi){let m=(lo+hi)>>1;if(stamps[m].second<=t+1.e-7)lo=m+1;else hi=m}
   if(lo===this.done)return;
   const p=this.data;
   // Monotone playback edits only the affected region plus one neighbour for normals.
   // A backward seek starts from the immutable rest sample and never accumulates drift.
   const full=lo<this.done||this.done<0;
   let x0=full?0:nx,x1=full?nx-1:-1,y0=full?0:ny,y1=full?ny-1:-1;
   if(full){this.done=0;p.set(this.initial)}
   for(let i=this.done;i<lo;i++){
    const edits=stamps[i].edits;
    for(let k=0;k<edits.length;k+=2){
     const id=edits[k],x=id%nx,y=id/nx|0;
     p[13*id+2]+=edits[k+1];
     x0=Math.min(x0,x-1);x1=Math.max(x1,x+1);y0=Math.min(y0,y-1);y1=Math.max(y1,y+1)
    }
   }
   this.done=lo;
   if(x1<x0||y1<y0)return;
   x0=Math.max(0,x0);x1=Math.min(nx-1,x1);y0=Math.max(0,y0);y1=Math.min(ny-1,y1);
   const kx=(nx-1)/size[0],ky=(ny-1)/size[1],darken=material==='sand'?17.63:1.182;
   for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++){
    const i=13*(x+nx*y);
    const dx=(p[i+(x>0?-13:0)+2]-p[i+(x+1<nx?13:0)+2])*kx;
    const dy=(p[i+(y>0?-13*nx:0)+2]-p[i+(y+1<ny?13*nx:0)+2])*ky;
    const inv=1./Math.sqrt(dx*dx+dy*dy+4.);
    p[i+3]=dx*inv;p[i+4]=dy*inv;p[i+5]=2*inv;
    let shade=clamp(1.+(p[i+2]-this.initial[i+2])*darken,.438,1.27);
    for(let j=6;j<=8;j++)p[i+j]=this.initial[i+j]*shade
   }
   const g=this.g;g.bindBuffer(g.ARRAY_BUFFER,this.verts);
   const first=13*(y0*nx+x0),end=13*(y1*nx+x1+1);
   g.bufferSubData(g.ARRAY_BUFFER,4*first,p,first,end-first);
   this.lastUpload=end-first;this.revision++;return true
  }
 }

 class Water extends Owner{
  constructor(g,field){
   super(g);
   this.field=field;const {nx,ny,pool}=field;
   const vertices=[],indices=[];
   for(let j=0;j<ny;j++)for(let i=0;i<nx;i++){
    let k=j*nx+i;
    const x=pool.center[0]+(i/(nx-1)-.5)*pool.size[0],y=pool.center[1]+(j/(ny-1)-.5)*pool.size[1];
    vertices.push(x,y,i,j,pool.shore==='irregular'?DynamicsShore(pool,x,y):1);
    if(i&&j)indices.push(k-nx-1,k-nx,k,k-nx-1,k,k-1)
   }
   this.mesh=this.vao();
   this.buffer(new Float32Array(vertices));
   this.attr(0,2,g.FLOAT,20,0);this.attr(1,2,g.FLOAT,20,8);this.attr(2,1,g.FLOAT,20,16);
   this.buffer(new Uint32Array(indices),g.ELEMENT_ARRAY_BUFFER);
   this.count=indices.length;g.bindVertexArray(null);
   this.texture0=this.texture(nx,ny,g.RG32F);
   this.state=new Float32Array(nx*ny*2)
  }
  draw(prog,mirror,frame){
   const g=this.g,{nx,ny,frames,packed,dx,dy,pool}=this.field;
   let a=clamp(Math.floor(frame),0,frames-1),b=Math.min(a+1,frames-1),u=clamp(frame-a,0,1);
   let r=this.state,n=r.length;
   if(prog.u.fieldNext){
    // Keep adjacent integer fields resident. Each crossed frame needs at most one upload
    // regardless of shutter samples, and the CPU does no per-texel interpolation.
    if(!this.layers)this.layers=[{tex:this.texture0,id:null},{tex:this.texture(nx,ny,g.RG32F),id:null}];
    const pair=(i,slot,location)=>{
     let tile=this.layers[i&1];
     bind(g,slot,location,tile.tex);
     if(tile.id!==i){
      g.texSubImage2D(g.TEXTURE_2D,0,0,0,nx,ny,g.RG,g.FLOAT,packed,i*n);
      tile.id=i;this.last=null
     }
    };
    pair(a,5,prog.u.field);
    pair(u>0?b:a,11,prog.u.fieldNext);
    g.uniform1f(prog.u.fieldPhase,u)
   }else if(this.last!==frame){
    bind(g,5,prog.u.field,this.texture0);
    if(this.layers)this.layers[0].id=null;
    for(let i=0;i<n;i++)r[i]=lerp(packed[a*n+i],packed[b*n+i],u);
    g.texSubImage2D(g.TEXTURE_2D,0,0,0,nx,ny,g.RG,g.FLOAT,r);
    this.last=frame
   }else bind(g,5,prog.u.field,this.texture0);
   bind(g,6,prog.u.reflection,mirror);
   g.uniform1f(prog.u.level,pool.level);
   g.uniform1f(prog.u.layerDepth,pool.depth??Math.max(.1,pool.level));
   g.uniform1f(prog.u.isPuddle,pool.puddle?1.:0.);
   g.uniform2f(prog.u.cell,dx,dy);
   g.bindVertexArray(this.mesh);g.drawElements(g.TRIANGLES,this.count,g.UNSIGNED_INT,0)
  }
 }
 // One physical, indexed sheet for raster and ray paths. Reuse a short-lived
 // vertex buffer for the currently active crown, including subframe seeks.
 const crestSteps=112,crestBands=10,crestCols=crestSteps+1,crestStride=8;
 function crestEnvelope(x){x=clamp(x,0,1);return x*x*(3-2*x)}
 function shoreline(field,time,fps){
  const {nx,ny,frames,packed,pool,dx,dy}=field;
  const n=nx*ny*2,f=clamp(time*fps,0,frames-1),lo=Math.floor(f),hi=Math.min(frames-1,lo+1);
  const x0=pool.center[0]-.5*pool.size[0],y0=pool.center[1]-.5*pool.size[1];
  const at=i=>lerp(packed[lo*n+i*2],packed[hi*n+i*2],f-lo);
  return (x,y,wet)=>{
   const a=clamp((x-x0)/dx,0,nx-1),b=clamp((y-y0)/dy,0,ny-1);
   const i=Math.min(nx-2,Math.floor(a)),j=Math.min(ny-2,Math.floor(b)),k=i+j*nx;
   const h=lerp(lerp(at(k),at(k+1),a-i),lerp(at(k+nx),at(k+nx+1),a-i),b-j);
   const wind=.0028*Math.sin(5.1*x+2.52*y-time*2.864)+.00194*Math.sin(-3.427*x+8.41*y+time*4.86);
   return pool.level+(h+wind)*wet-(1-wet)*(pool.depth??.25)
  }
 }
 function crestStore(){
  return {vertices:new Float32Array(crestStride*crestCols*(crestBands+1)),
    indices:new Uint16Array(6*crestSteps*crestBands),active:new Float32Array(crestCols),count:0}
 }
 function crestSheet(row,field,time,fps,store){
  if(!row.visible||row.pool!==field.pool.id)return;
  const phase=(time-row.event.second)/row.life;
  if(phase<.008||phase>.969)return;
  const {vertices:v,indices:idx,active}=store;
  const source=shoreline(field,time,fps),m=crestSteps,n=crestBands,w=crestCols;
  const growth=crestEnvelope((phase-.28)/.54),fade=crestEnvelope(phase/.083)*(1-crestEnvelope((phase-.786)/.192));
  const rays=row.rays??=Array.from({length:w},(_,i)=>DynamicsShore.lobe(row,!row.edge&&i===m?0:i/m));
  for(let i=0;i<=m;i++){
   const ray=rays[i],off=i*crestStride;
   DynamicsShore.film(row,ray,0,phase,row.base,v,off);
   const wet=DynamicsShore(field.pool,v[off],v[off+1]);
   active[i]=wet;
   const root=source(v[off],v[off+1],wet);
   for(let j=0;j<=n;j++){
    const u=j/n,k=(i+w*j)*crestStride;
    DynamicsShore.film(row,ray,u,phase,lerp(root,row.base,u*.78),v,k);
    const edge=crestEnvelope((u-.674)/.326);
    v[k+6]=.033+.15*(1-u)**5+edge*(.16+.135*ray.thin+.088*growth);
    v[k+7]=fade*wet
   }
  }
  let used=0;
  for(let j=0;j<=n;j++)for(let i=0;i<=m;i++){
   const p=i+w*j,k=p*crestStride,ray=rays[i];
   const l=i?k-crestStride:row.edge?k:k+(m-1)*crestStride,r=i<m?k+crestStride:row.edge?k:k-(m-1)*crestStride;
   const b=j?k-w*crestStride:k,t=j<n?k+w*crestStride:k;
   const ax=v[r]-v[l],ay=v[r+1]-v[l+1],az=v[r+2]-v[l+2];
   const bx=v[t]-v[b],by=v[t+1]-v[b+1],bz=v[t+2]-v[b+2];
   const x=ay*bz-az*by,y=az*bx-ax*bz,z=ax*by-ay*bx;
   const len=Math.sqrt(x*x+y*y+z*z);
   if(len>1e-12){v[k+3]=x/len;v[k+4]=y/len;v[k+5]=z/len}
   else {v[k+3]=ray.dx;v[k+4]=ray.dy;v[k+5]=0}
   if(i===m||j===n||active[i]<.045||active[i+1]<.045)continue;
   // Weak valleys rupture before the higher fingers. Elliptical perforations
   // grow in material coordinates; holes affect visibility and reflected rays.
   const u=(j+.5)/n;
   const limit=1-growth*(.69*ray.thin**2+.16*ray.split)*clamp(1.27-ray.shape,0,1);
   const hole=(u-.51-.16*ray.split)**2/.024+(1-ray.thin)*5.2;
   if(j>1&&(u>limit||hole<growth*1.84))continue;
   if(j>1&&(hole<growth*2.28||limit-u<.142))v[k+6]=Math.max(.31,v[k+6]);
   idx[used++]=p;idx[used++]=p+1;idx[used++]=p+w+1;
   idx[used++]=p;idx[used++]=p+w+1;idx[used++]=p+w
  }
  store.count=used;
  return used?store:undefined
 }
 class Crowns extends Owner{
  constructor(g,events,fields=[],fps=30){
   super(g);
   const pools=new Map(fields.map(f=>[f.pool.id,f.pool]));
   this.rows=[];this.byEvent=new Map();this.fps=fps;
   for(const e of events){
    if(e.type!=='splash'||!e.strength)continue;
    const pool=pools.get(e.pool)??(pools.size===1&&!e.pool?fields[0].pool:null);
    if(!pool)continue;
    const row=DynamicsShore.crown(pool,e);row.pool=pool.id;
    this.byEvent.set(e,row);if(row.visible)this.rows.push(row)
   }
   this.store=crestStore();this.mesh=this.vao();
   this.raw=this.buffer(this.store.vertices,g.ARRAY_BUFFER,g.DYNAMIC_DRAW);
   this.attr(0,3,g.FLOAT,32,0);this.attr(1,3,g.FLOAT,32,12);this.attr(2,2,g.FLOAT,32,24);
   this.faces=this.buffer(this.store.indices,g.ELEMENT_ARRAY_BUFFER,g.DYNAMIC_DRAW);
   g.bindVertexArray(null)
  }
  sheet(row,field,time){return crestSheet(row,field,time,this.fps,this.store)}
  draw(prog,field,mirror,time){
   const g=this.g,pool=field.pool;
   let ready=false;
   for(const row of this.rows){
    const mesh=this.sheet(row,field,time);if(!mesh)continue;
    if(!ready){
     bind(g,6,prog.u.reflection,mirror);
     g.uniform1f(prog.u.layerDepth,.041);g.uniform1f(prog.u.isPuddle,pool.puddle?1.:0.);
     g.uniform1i(prog.u.crest,1);
     g.bindVertexArray(this.mesh);g.bindBuffer(g.ARRAY_BUFFER,this.raw);ready=true
    }
    g.bufferSubData(g.ARRAY_BUFFER,0,mesh.vertices);
    g.bufferSubData(g.ELEMENT_ARRAY_BUFFER,0,mesh.indices,0,mesh.count);
    g.drawElements(g.TRIANGLES,mesh.count,g.UNSIGNED_SHORT,0)
   }
  }
 }

 class Spray extends Owner{
  constructor(g,events,panels=[],crowns=null){
   super(g);let rng=127,c=()=>((rng=Math.imul(1664525,rng)+1013904223>>>0)/4294967296);
   const particles=this.particles=[];
   const pigments=new Map(panels.map(p=>[p.id,color(p.color??0xaf764f)]));
   for(let e of events){
    if(!['splash','impact','crack','dent'].includes(e.type)||!e.strength)continue;
    if(e.type==='splash'){
     const row=crowns?.byEvent.get(e);
     if(row)DynamicsShore.spray(row,p=>{if(particles.length<13500)particles.push(p)});
     continue
    }
    const scale0=Math.min(2.41,Math.sqrt(e.strength));
    const amount=Math.floor((e.type==='impact'?3:37)*scale0);
    for(let k=0;k<amount&&particles.length<13500;k++){
     let a=c()*Math.PI*2,dx=Math.cos(a),dy=Math.sin(a);
     let pos=e.position,r=.057*c();
     let p=[pos[0]+dx*r,pos[1]+dy*r,pos[2]+.012];
     let dz=2.7*(.24+.86*c())*scale0;
     let v=c()*2.7*scale0;let speed=[v*dx,v*dy,dz];
     let dust=e.material!=='glass'&&e.type!=='impact'&&c()<.329;
     let style=dust?1:0;
     let col=dust?[.74,.697,.622]:pigments.get(e.id)??(e.material==='brick'?[.767,.429,.31]:[.828,.839,.86]);
     if(dust)speed=[dx*scale0*.339,dy*scale0*.221,.326*c()];
     let life=dust?.713+.775*c():(dz+Math.sqrt(dz*dz+19.62*Math.max(0,p[2])))/9.81;
     let size=dust?.21+.32*c():.003+.012*c();
     particles.push({p,speed,style,life,t:e.second+c()*.052,col,size,spin:23*c()-11})
    }
   }
   this.items=new Float32Array(10*particles.length);
   this.mesh=this.vao();this.raw=this.buffer(this.items,g.ARRAY_BUFFER,g.DYNAMIC_DRAW);
   this.attr(0,3,g.FLOAT,40,0);this.attr(1,4,g.FLOAT,40,12);this.attr(2,1,g.FLOAT,40,28);
   this.attr(3,1,g.FLOAT,40,32);this.attr(4,1,g.FLOAT,40,36);
   g.bindVertexArray(null)
  }
  draw(time){
   const g=this.g,a=this.items;let n=0;
   for(let p of this.particles){
    let t=time-p.t;if(t<0||t>p.life)continue;
    let u=t/p.life,d=p.style===1;
    let s=(1.-Math.exp(-t*.849))/.849;
    a[n++]=p.p[0]+p.speed[0]*s;a[n++]=p.p[1]+p.speed[1]*s;a[n++]=p.p[2]+p.speed[2]*t-(d?0:4.905*t*t);
    a[n++]=p.col[0];a[n++]=p.col[1];a[n++]=p.col[2];
    a[n++]=d?.129*(1-u):.874;
    a[n++]=p.size*(d?(.385+1.53*u):Math.min(1,(1-u)*6));a[n++]=p.style;a[n++]=t*p.spin
   }
   if(!n)return;
   g.bindVertexArray(this.mesh);g.bindBuffer(g.ARRAY_BUFFER,this.raw);g.bufferSubData(g.ARRAY_BUFFER,0,a,0,n);
   g.drawArrays(g.POINTS,0,n/10)
  }
 }


 class Powder extends Owner{
  constructor(g,plumes){
   super(g);this.plumes=plumes;
   const sh=DynamicsShaders;
   this.prog=ActorStream.link(g,sh.cloudVertex,sh.cloudColor);
   this.own('Program',this.prog.program);
   let counter=9413;
   const bytes=Uint8Array.from({length:48**3},()=>((counter=Math.imul(counter,1664525)+1013904223>>>0)>>>24));
   const tex=this.tex=this.own('Texture',g.createTexture());
   g.bindTexture(g.TEXTURE_3D,tex);g.texStorage3D(g.TEXTURE_3D,1,g.R8,48,48,48);
   g.texSubImage3D(g.TEXTURE_3D,0,0,0,0,48,48,48,g.RED,g.UNSIGNED_BYTE,bytes);
   for(const flag of [g.TEXTURE_MIN_FILTER,g.TEXTURE_MAG_FILTER])g.texParameteri(g.TEXTURE_3D,flag,g.LINEAR);
   this.va=this.vao();
   this.items=new Float32Array(12*12*Math.min(72,plumes.length));
   this.data=this.buffer(this.items,g.ARRAY_BUFFER,g.DYNAMIC_DRAW);
   for(let i=0;i<3;i++){
    this.attr(i,4,g.FLOAT,48,i*16);
    g.vertexAttribDivisor(i,1)
   }
   g.bindVertexArray(null)
  }
  draw(time,view,cam,cinema=null){
   const g=this.g,instances=[],u=this.prog.u;
   const front=unit(sub(cam.aim,cam.eye)),side=unit(cross(front,[0,0,1])),up=cross(side,front);
   const colors={brick:[.84,.63,.474],concrete:[.72,.716,.677],plaster:[.89,.84,.763],earth:[.714,.543,.37]};
   let count=0;
   for(let c of this.plumes){
    const age=time-c.second;
    if(age<0||age>=c.life)continue;
    const t=age/c.life;
    const envelope=Math.min(1,t/.103)*(1.-t)**2.15;
    if(envelope*c.density<.006)continue;
    if(++count>72)break;
    const center=add(c.position,scale(c.velocity,(1-Math.exp(-1.94*age))/1.94));
    center[2]+=.071*age;
    const radius=c.radius*(.198+1.33*t**.659);
    const span=sub(center,cam.eye).reduce((v,x,i)=>v+x*front[i],0);
    const albedo=colors[c.material]||[.758,.71,.63];
    const layers=t<.596?12:7;
    const opacity=envelope*c.density*radius*2/layers*3.98;
    const seed=c.seed;
    const phase=[(seed%179)/179+t*.039,(seed%257)/257+t*.021,(seed%439)/439-t*.051];
    for(let i=0;i<layers;i++){
     let slice=((i+.5)/layers)*2-1;
     instances.push([span+radius*slice,[...center,radius,...albedo,opacity,slice,...phase]])
    }
   }
   this.samples=instances.length;
   if(!instances.length)return;
   instances.sort((a,b)=>b[0]-a[0]);
   for(let i=0;i<instances.length;i++)this.items.set(instances[i][1],i*12);
   g.useProgram(this.prog.program);
   g.uniform1i(u.linearOutput,cinema?.hdr?1:0);
   if(cinema?.hdr)g.uniform3fv(u.keyDirection,cinema.world.sun);
   g.uniformMatrix4fv(u.vp,false,view);g.uniformMatrix3fv(u.axes,false,[...side,...up,...front]);
   bind(g,6,u.turbulence,this.tex,g.TEXTURE_3D);
   g.bindVertexArray(this.va);g.bindBuffer(g.ARRAY_BUFFER,this.data);
   g.bufferSubData(g.ARRAY_BUFFER,0,this.items,0,instances.length*12);
   g.drawArraysInstanced(g.TRIANGLE_STRIP,0,4,instances.length)
  }
 }
 class World extends Owner{
  constructor(canvas,options={}){
   let gl=canvas.getContext('webgl2',{alpha:false,antialias:true,premultipliedAlpha:false,preserveDrawingBuffer:false,powerPreference:'high-performance'});
   if(!gl)throw Error('请在 Chrome 或 Edge 中开启 WebGL2 硬件加速');
   super(gl);const g=this.g;
   this.canvas=canvas;
   this.shadowPasses=0;this.beforeDraw=null;this.afterDraw=null;
   const sh=DynamicsShaders;
   const link=(v,f)=>{
    let p=ActorStream.link(g,v,f);this.own('Program',p.program);return p
   };
   this.rigidShader=link(sh.rigid,sh.fragment);
   this.actorShader=link(sh.actor,sh.fragment);
   this.preBody=link(sh.actor,sh.shadowActor);this.preRigid=link(sh.rigid,sh.shadow);
   this.waterShader=link(sh.waterVertex,sh.waterFragment);
   this.crestShader=link(sh.crestVertex,sh.waterFragment);
   this.particleShader=link(sh.grains,sh.grainColor);
   this.shadowSize=Math.min(options.shadow||2048,g.getParameter(g.MAX_TEXTURE_SIZE));
   this.depth=this.texture(this.shadowSize,this.shadowSize,g.DEPTH_COMPONENT24,g.LINEAR);
   g.texParameteri(g.TEXTURE_2D,g.TEXTURE_COMPARE_MODE,g.COMPARE_REF_TO_TEXTURE);
   g.texParameteri(g.TEXTURE_2D,g.TEXTURE_COMPARE_FUNC,g.LEQUAL);
   const f=this.depthFB=this.own('Framebuffer',g.createFramebuffer());
   g.bindFramebuffer(g.FRAMEBUFFER,f);g.framebufferTexture2D(g.FRAMEBUFFER,g.DEPTH_ATTACHMENT,g.TEXTURE_2D,this.depth,0);
   g.drawBuffers([g.NONE]);g.readBuffer(g.NONE);
   if(g.checkFramebufferStatus(g.FRAMEBUFFER)!==g.FRAMEBUFFER_COMPLETE)throw Error('阴影缓冲创建失败');
   g.bindFramebuffer(g.FRAMEBUFFER,null);
   this.fallback=this.own('Texture',g.createTexture());
   g.bindTexture(g.TEXTURE_2D_ARRAY,this.fallback);g.texStorage3D(g.TEXTURE_2D_ARRAY,1,g.RGBA8,1,1,1);
   this.meshes=[];this.water=[];this.dynamic=null;
   this.feet=new Float32Array(6);this.spots=new Float32Array(12);
   this.size=0;this.mode=0;this.invalid=true;
   this.useCoverage=Boolean(g.getContextAttributes().antialias);
   this.sun=unit([.627,-.437,.965]);
   this.exposure=options.exposure??1.03;
   this.time=0;this.actor=null;this.shouldDrawBody=false;
  }
  reset(){
   for(let m of [...this.meshes,...this.water])m.close();
   this.meshes=[];this.water=[];this.dynamic=null;
   this.depthRevisions=null;
   if(this.fx)this.fx.close();
   this.powder?.close();this.powder=null;
   this.crowns?.close();this.crowns=null;this.levels=null;
   for(const extra of (this.cast||[]))extra.body.close();
   this.cast=[];
   this.pane?.close();this.pane=null;this.fx=null;this.structure=null;this.soil=null;
   this.invalid=true;this.feet.fill(-1000);this.spots.fill(0);
   this.shouldDrawBody=false;this.floorZ=0;this.cargo=null;this.clip=null
  }
  close(){
   this.cinema?.close();this.cinema=null;
   this.reset();this.actor?.close();this.reflection?.close();this.through?.close();super.close()
  }
  attachBody(body){
   if(this.actor!==body){this.actor?.close();this.actor=body}
   this.invalid=true
  }
  showClip(clip,cast=[]){
   for(const a of cast)if(a.clip.fps!==clip.fps||a.clip.length!==clip.length)throw Error('多角色时间轴长度或帧率不同');
   this.reset();this.cast=cast;
   this.mode=0;this.clip=clip;this.actor.comparison=clip.raw;
   let geo=new Geometry();
   const soil=clip.info.terrain;
   if(soil){
    this.soil=new Soil(this.g,soil);this.meshes.push(this.soil);
    this.floorZ=soil.base-soil.depth-.008;
    const [w,h]=soil.size,[cx,cy]=soil.center;
    for(let sign of [-1,1]){
     geo.box([cx+sign*(w*.5-.006),cy,soil.base-.5*soil.depth-.005],[.012,h,soil.depth+.009],0x8a6445);
     geo.box([cx,cy+sign*(h*.5-.006),soil.base-.5*soil.depth-.005],[w,.012,soil.depth+.009],0x8a6445)
    }
   }
   geo.testFloor(this.floorZ);
   if(clip.load){geo.object([0,0,0,1,0,0,0]);geo.crate(clip.load.size,0xec892d,clip.load.rail)}
   this.stage=new Rigid(this.g,geo);this.cargo=this.stage;this.meshes.push(this.stage);this.shouldDrawBody=true
  }
  showScene(scene,fields=[]){
   this.reset();this.mode=1;this.structure=scene;this.clip=null;
   let geo=new Geometry();
   const base=scene.statics.find(o=>o.id==='__ground__');
   this.floorZ=base?base.position[2]+base.size[2]/2:0;
   if(scene.terrain){
    this.soil=new Soil(this.g,scene.terrain);this.meshes.push(this.soil)
   }
   geo.testFloor(this.floorZ);
   this.propIds=geo.physical(scene);
   const glass=scene.panels.filter(p=>p.material==='glass');
   if(glass.length){
    let panes=new Geometry();
    for(let panel of glass)for(let cell of panel.cells)panes.cell(panel,cell);
    this.pane=new Rigid(this.g,panes)
   }
   this.stage=new Rigid(this.g,geo);this.meshes.push(this.stage);
   this.water=fields.map(field=>new Water(this.g,field));
   this.levels=new Map();
   for(const water of this.water){let z=water.field.pool.level;if(!this.levels.has(z))this.levels.set(z,[]);this.levels.get(z).push(water)}
   if(fields.length)this.crowns=new Crowns(this.g,scene.events,fields,scene.fps);
   if(scene.plumes?.length)this.powder=new Powder(this.g,scene.plumes);
   this.fx=new Spray(this.g,scene.events,scene.panels,this.crowns)
  }
  setPerformer(clip,cast=[]){
   if(!this.structure||Math.round(this.structure.duration*this.structure.fps)!==clip.length||clip.fps!==this.structure.fps)
    throw Error('角色和场景的时间轴不同');
   this.cast=cast;this.clip=clip;this.shouldDrawBody=true;
   this.actor.comparison=clip.raw;
   if(clip.load){
     const geo=new Geometry();
     geo.object([0,0,0,1,0,0,0]);geo.crate(clip.load.size,0xec892d,clip.load.rail);
     this.cargo=new Rigid(this.g,geo);
     this.meshes.push(this.cargo)
   }
   this.invalid=true
  }
  seekClip(frame,raw=false){
   let state=this.clip.state(frame,raw);
   const previous=this.actor.last;
   this.actor.seek(state);this.time=frame/this.clip.fps;
   if(this.actor.last!==previous)this.invalid=true;
   if(this.soil?.deform(this.time))this.invalid=true;
   for(const [i,actor]of this.cast.entries()){
    const other=actor.clip.state(frame,raw);
    if(actor.partner&&this.cast[i-1]?.person===actor.person){
     const leader=this.cast[i-1].clip.state(frame,raw);
     other.load=leader.load;other.rail=leader.rail;other.gripIndex=1
    }else if(!other.load&&state.load&&actor.partner!==false){
     other.load=state.load;other.rail=state.rail?.centres.length>=(i+2)*2?state.rail:null;other.gripIndex=i+1
    }
    const previous=actor.body.last;
    actor.body.seek(other);
    if(actor.body.last!==previous)this.invalid=true;
    if(i<2)this.spots.set([other.root[0],other.root[1],.276],6+i*3)
   }
   if(state.load){
    if(this.cargo.seek(this.time,{1:state.load}))this.invalid=true;
    this.spots.set([state.load[0],state.load[1],.184*Math.max(0,1.-(state.load[2]-.157)*1.667)],0)
   }
   for(let i=0;i<2;i++){
    let foot='foot_'+(i?'r':'l');
    let p=this.actor.point(foot,[.061,0,0]);
    this.feet.set(p,3*i)
   }
   this.spots.set([state.root[0],state.root[1],.295],3);
   return state
  }
  seekScene(t){
   if(this.shouldDrawBody)this.seekClip(t*this.clip.fps);
   this.time=t;this.stage.seek(t);this.pane?.seek(t);this.soil?.deform(t);
   let i=this.shouldDrawBody?2:0;
   for(let s of this.structure.props){
    if(i===4)break;
    let k=this.propIds[s.id]*8;
    let p=this.stage.rows;
    let r=s.radius??Math.max(...s.size)*.487;
    this.spots.set([p[k+4],p[k+5],r*.89*Math.max(0,1.-(p[k+6]-this.floorZ-r)*.75)],3*i++)
   }
  }
  prepareMirror(w,h){
   if(this.reflection&&this.reflection.w===w&&this.reflection.h===h)return this.reflection;
   this.reflection?.close();
   let g=this.g,a=this.reflection=new Owner(g);a.w=w;a.h=h;
   a.tex=a.texture(w,h,g.RGBA8,g.LINEAR);
   a.fb=a.own('Framebuffer',g.createFramebuffer());g.bindFramebuffer(g.FRAMEBUFFER,a.fb);
   g.framebufferTexture2D(g.FRAMEBUFFER,g.COLOR_ATTACHMENT0,g.TEXTURE_2D,a.tex,0);
   let rb=a.own('Renderbuffer',g.createRenderbuffer());g.bindRenderbuffer(g.RENDERBUFFER,rb);
   g.renderbufferStorage(g.RENDERBUFFER,g.DEPTH_COMPONENT24,w,h);
   g.framebufferRenderbuffer(g.FRAMEBUFFER,g.DEPTH_ATTACHMENT,g.RENDERBUFFER,rb);
   if(g.checkFramebufferStatus(g.FRAMEBUFFER)!==g.FRAMEBUFFER_COMPLETE)throw Error('反射缓冲创建失败');
   return a
  }
  captureDry(source,w,h){
   const g=this.g;
   // A browser-owned opaque back buffer can be RGB8 even on RGBA8 desktop GPUs.
   // Allow the browser to resolve it. Only explicit RGBA targets use a multisample blit.
   const fmt=this.cinema?.hdr?g.RGBA16F:source||g.getContextAttributes().alpha?g.RGBA8:g.RGB8;
   if(!this.through||this.through.w!==w||this.through.h!==h||this.through.fmt!==fmt){
     this.through?.close();
     let a=this.through=new Owner(g);a.w=w;a.h=h;a.fmt=fmt;
     a.tex=a.texture(w,h,fmt,g.LINEAR);
     a.fb=a.own('Framebuffer',g.createFramebuffer());g.bindFramebuffer(g.FRAMEBUFFER,a.fb);
     g.framebufferTexture2D(g.FRAMEBUFFER,g.COLOR_ATTACHMENT0,g.TEXTURE_2D,a.tex,0);
     if(g.checkFramebufferStatus(g.FRAMEBUFFER)!==g.FRAMEBUFFER_COMPLETE)throw Error('折射缓冲创建失败')
   }
   if(!source){
     g.bindFramebuffer(g.FRAMEBUFFER,null);g.bindTexture(g.TEXTURE_2D,this.through.tex);
     g.copyTexSubImage2D(g.TEXTURE_2D,0,0,0,0,0,w,h);
     return
   }
   g.bindFramebuffer(g.READ_FRAMEBUFFER,source);
   g.bindFramebuffer(g.DRAW_FRAMEBUFFER,this.through.fb);
   g.blitFramebuffer(0,0,w,h,0,0,w,h,g.COLOR_BUFFER_BIT,g.NEAREST);
   g.bindFramebuffer(g.FRAMEBUFFER,source)
  }
  activate(prog,view,eye,below=-500){
   const g=this.g,u=prog.u;
   g.useProgram(prog.program);g.uniformMatrix4fv(u.vp,false,view);
   if(u.eye!=null){
    g.uniform3fv(u.eye,eye);g.uniform3fv(u.sun,this.sun);
    if(u.aim)g.uniform3fv(u.aim,this.aim);
    if(u.feet)g.uniform3fv(u.feet,this.feet);
    if(u.spots)g.uniform3fv(u.spots,this.spots);
    if(u.mode)g.uniform1i(u.mode,this.mode);
    if(u.floorZ)g.uniform1f(u.floorZ,this.floorZ);
    if(u.discardBelow)g.uniform1f(u.discardBelow,below);
    if(u.exposure)g.uniform1f(u.exposure,this.exposure);
    g.uniformMatrix4fv(u.light,false,this.light);
    bind(g,7,u.shadow,this.depth);g.uniform1f(u.texel,1/this.shadowSize);
    if(u.diffuse)bind(g,3,u.diffuse,this.fallback,g.TEXTURE_2D_ARRAY);
    this.cinema?.activate(prog,eye,below)
   }
  }
  pass(vp,eye,below=-500,depth=false){
   const shader=depth?this.preRigid:this.rigidShader;
   this.activate(shader,vp,eye,below);
   const pass=this.cinema?.pass?.(vp,below);
   for(let r of this.meshes)r.draw(shader,pass);
   if(this.shouldDrawBody&&this.actor){
    const p=depth?this.preBody:this.actorShader;
    this.activate(p,vp,eye,below);
    const aa=!depth&&this.useCoverage&&below===-500;
    if(!depth)this.g.uniform1i(p.u.coverageAA,aa?1:0);
    if(aa)this.g.enable(this.g.SAMPLE_ALPHA_TO_COVERAGE);
    this.actor.draw(p);
    for(const other of this.cast)other.body.draw(p);
    if(aa)this.g.disable(this.g.SAMPLE_ALPHA_TO_COVERAGE)
   }
   // The transparent plate must blend over the complete opaque scene. A glass
   // wall written before the cast used to erase actors behind an intact cell.
   if(this.pane&&!depth){
    const g=this.g;this.activate(shader,vp,eye,below);
    g.enable(g.BLEND);g.blendFunc(g.SRC_ALPHA,g.ONE_MINUS_SRC_ALPHA);
    g.enable(g.CULL_FACE);g.cullFace(g.BACK);
    if(this.shouldDrawBody)g.depthMask(false);
    this.pane.draw(shader);
    g.depthMask(true);g.disable(g.BLEND);g.disable(g.CULL_FACE)
   }
  }
  draw(cam,options={}){
   this.beforeDraw?.(cam,options);
   const g=this.g,w=this.canvas.width,h=this.canvas.height;
   this.aim=cam.aim;
   const view=this.view=Miniature.vp({near:.074,...cam},w,h);
   const size=this.shadowSize;
   const center=cam.shadow||cam.aim;
   let span=cam.span||6;
   const light=this.cinema?.light(center,span,cam)??Miniature.vp({eye:add(center,scale(this.sun,span*2.9)),aim:center,mm:36*2.9},size,size);
   let changed=!this.light||light.some((x,i)=>Math.abs(x-this.light[i])>1.e-7);
   this.light=light;
   g.enable(g.DEPTH_TEST);g.depthMask(true);g.disable(g.BLEND);g.disable(g.CULL_FACE);
   // Keep camera-only edits, still poses and sleeping rigid islands out of
   // the depth pass. Any mesh insertion or upload invalidates on its own.
   const stamps=this.depthRevisions||(this.depthRevisions=[]);
   if(stamps.length!==this.meshes.length*2)changed=true;
   for(let i=0;i<this.meshes.length;i++){
    const m=this.meshes[i];
    if(stamps[2*i]!==m||stamps[2*i+1]!==m.revision)changed=true;
    stamps[2*i]=m;stamps[2*i+1]=m.revision
   }
   stamps.length=this.meshes.length*2;
   if(changed||this.invalid){
    this.shadowPasses++;
    g.enable(g.POLYGON_OFFSET_FILL);g.polygonOffset(1.142,1.57);
    g.bindFramebuffer(g.FRAMEBUFFER,this.depthFB);g.viewport(0,0,size,size);g.clear(g.DEPTH_BUFFER_BIT);
    this.pass(light,cam.eye,-500,true);
    g.disable(g.POLYGON_OFFSET_FILL);this.invalid=false
   }
   this.cinema?.reflect(cam,view);
   const target=options.framebuffer??null;
   g.bindFramebuffer(g.FRAMEBUFFER,target);g.viewport(0,0,w,h);
   g.clearColor(.215,.248,.286,1);g.clear(g.COLOR_BUFFER_BIT|g.DEPTH_BUFFER_BIT);
   this.cinema?.sky(cam);
   this.pass(view,cam.eye);
   if(this.water.length){
    this.captureDry(target,w,h);
    const mirror=this.prepareMirror(Math.max(1,w>>1),Math.max(1,h>>1));
    const waterPass=shader=>{
     this.activate(shader,view,cam.eye);
     bind(g,8,shader.u.refracted,this.through.tex);
     g.uniform1f(shader.u.time,this.time);g.uniform2f(shader.u.resolution,w,h);
     g.enable(g.BLEND);g.blendFunc(g.SRC_ALPHA,g.ONE_MINUS_SRC_ALPHA)
    };
    // One planar reflection per occupied level. Reuse the target across all pools.
    for(const [z,bodies] of this.levels){
     g.disable(g.BLEND);g.depthMask(true);
     g.bindFramebuffer(g.FRAMEBUFFER,mirror.fb);g.viewport(0,0,mirror.w,mirror.h);
     g.clearColor(.266,.391,.479,1);g.clear(g.COLOR_BUFFER_BIT|g.DEPTH_BUFFER_BIT);
     this.cinema?.sky(cam,true);
     const reflection=E.transform([0,0,2*z],[0,0,0],[1,1,-1]);
     this.pass(E.mul(view,reflection),[cam.eye[0],cam.eye[1],2*z-cam.eye[2]],z-.002);
     g.bindFramebuffer(g.FRAMEBUFFER,target);g.viewport(0,0,w,h);
     waterPass(this.waterShader);
     for(let water of bodies)water.draw(this.waterShader,mirror.tex,this.time*this.structure.fps);
     if(options.effects!==false&&this.crowns.rows.length){
      waterPass(this.crestShader);g.depthMask(false);
      for(let water of bodies)this.crowns.draw(this.crestShader,water.field,mirror.tex,this.time);
      g.depthMask(true)
     }
    }
   }
   if(this.fx&&options.effects!==false){
    let prog=this.particleShader;this.activate(prog,view,cam.eye);
    g.uniform1f(prog.u.focal,2.*cam.mm/36*w);
    g.uniform1i(prog.u.linearOutput,this.cinema?.hdr?1:0);
    g.enable(g.BLEND);g.blendFunc(g.SRC_ALPHA,g.ONE_MINUS_SRC_ALPHA);
    g.depthMask(false);this.fx.draw(this.time);
    this.powder?.draw(this.time,view,cam,this.cinema);
    g.depthMask(true)
   }
   g.disable(g.BLEND);g.bindVertexArray(null);
   this.afterDraw?.(cam,options);
   if(options.framebuffer)g.bindFramebuffer(g.FRAMEBUFFER,null)
  }
  project(p,w=this.canvas.width,h=this.canvas.height){
   let m=this.view;
   let f=i=>p[0]*m[i]+p[1]*m[4+i]+p[2]*m[8+i]+m[12+i];
   let z=f(3);
   if(z<=0)return null;
   return [(f(0)/z+1)*w*.5,(1-f(1)/z)*h*.5,f(2)/z]
  }
 }
 return {World,Owner,Body,Clip,Rigid,Geometry,Water,Crowns,Powder,Soil,decode,unpack,sample,turn,unit,add,sub,scale,mix,clamp}
})();
