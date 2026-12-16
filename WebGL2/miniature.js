'use strict';
// Z-up WebGL2 shooting monitor. Mesh and joint buffers are the same data used by the offline adapter.
const Miniature = (()=>{
 const D=Math.PI/180,clamp=(x,a,b)=>Math.max(a,Math.min(x,b));
 const mul=E.mul,dist=(a,b)=>Math.hypot(...a.map((k,i)=>k-b[i]));
 const U=E.transform([0,0,0],[-90,0,0],[1,1,1]);
 const swap=([x,y,z])=>[x,z,-y];
 const view=(eye,at)=>E.mul(E.look(swap(eye),swap(at)),U);
 const plane=E.transform([0,0,0],[0,0,0],[1,1,-1]);
 const near=.5,far=190.;
 function vp(p,w,h){
  const x=2*p.mm/36,n=p.near??near,f=p.far??far;
  return mul([x,0,0,0,0,x*w/h,0,0,-2*(p.shift?.[0]||0),-2*(p.shift?.[1]||0)*w/h,(f+n)/(n-f),-1,0,0,2*f*n/(n-f),0],view(p.eye,p.aim));
 }
 const vertex=`#version 300 es
 precision highp float;
 precision highp int;
 precision highp sampler2D;
 layout(location=0)in vec3 raw;
 layout(location=1)in vec3 nrm;
 layout(location=2)in float weight;
 layout(location=3)in uvec2 bones;
 layout(location=4)in uint mat;
 layout(location=5)in vec2 coords;
 uniform mat4 projection;
 uniform sampler2D joints;
 uniform sampler2D surface;
 uniform int mode;
 out vec3 world;
 out vec3 smoothNormal;
 out vec2 uv;
 flat out int material;
 mat3x4 transformBone(uint id){
  ivec2 ix=ivec2((int(id)&63)*3,int(id)>>6);
  return mat3x4(texelFetch(joints,ix,0),texelFetch(joints,ix+ivec2(1,0),0),texelFetch(joints,ix+ivec2(2,0),0));
 }
 void main(){
  vec3 p;
  smoothNormal=nrm;
  if(mode==1){
   mat3x4 A=transformBone(bones.x);
   if(weight>0.)A=A*(1.-weight)+transformBone(bones.y)*weight;
   p=vec4(raw/vec3(4096.,4096.,2048.),1.)*A;
   smoothNormal=vec4(nrm,0.)*A;
  }else{
   p=raw/vec3(512.,512.,1024.);
   if(mode==2){
    ivec2 k=ivec2(gl_VertexID&255,gl_VertexID>>8);
    p.z+=texelFetch(surface,k,0).r*(127./21000.);
    smoothNormal=vec3(0.);
   }
  }
  world=p;uv=coords/512.;material=int(mat);
  gl_Position=projection*vec4(p,1.);
 }`;
 const depth=`#version 300 es
 precision highp float;
 void main(){}`;
 const fragment=`#version 300 es
 precision highp float;
 precision highp int;
 precision highp sampler2DArray;
 precision highp sampler2DShadow;
 precision highp sampler2D;
 in vec3 world;
 in vec3 smoothNormal;
 in vec2 uv;
 flat in int material;
 uniform vec3 sunDir,eye;
 uniform float power,wet,expo;
 uniform float flash[12];
 uniform mat4 lightVP;
 uniform sampler2D matLibrary,reflection;
 uniform sampler2DShadow terrainShadow,liveShadow;
 uniform sampler2DArray atlas;
 uniform bool reflecting,cheap;
 uniform vec2 inverseSize;
 out vec4 pixel;
 float hsh(vec2 v){
  vec3 d=fract(v.xyx*vec3(.1031,.1030,.0973));
  d+=dot(d,d.yzx+33.33);return fract((d.x+d.y)*d.z);
 }
 float fb(vec2 q){
  vec2 f=fract(q),z=f*f*(3.-2.*f);vec2 a=floor(q);
  return mix(mix(hsh(a),hsh(a+vec2(1.,0.)),z.x),mix(hsh(a+vec2(0.,1.)),hsh(a+1.),z.x),z.y);
 }
 float compareSun(vec3 p,vec2 delta){
  p.xy+=delta;
  return min(texture(terrainShadow,p),texture(liveShadow,p));
 }
 float shade(vec3 p,float nl){
  vec3 q=(lightVP*vec4(p,1.)).xyz*.5+.5;
  if(any(greaterThan(abs(q.xy-.5),vec2(.498))))return 1.;
  q.z-=.000128+.000354*(1.-nl);
  float v=compareSun(q,vec2(0.));
  if(cheap||reflecting)return v;
  vec2 d=vec2(.000222,.000096);
  v+=compareSun(q,d)+compareSun(q,-d);
  d=vec2(-d.y,d.x);
  v+=compareSun(q,d)+compareSun(q,-d);
  return (v*.2);
 }
 vec3 display(vec3 v){
  v*=expo;
  vec3 a=v*(v*1.56+.047),b=v*(1.43*v+.535)+.084;
  vec3 c=clamp(a/b,0.,1.);
  return sqrt(c)*.946+.022;
 }
 void main(){
  if(reflecting && world.z<.085)discard;
  vec3 v=normalize(eye-world);vec3 face=cross(dFdx(world),dFdy(world));
  vec3 n=normalize(dot(smoothNormal,smoothNormal)>.015?smoothNormal:face);
  if(dot(n,v)<0.)n=-n;
  vec4 sr=texelFetch(matLibrary,ivec2(0,material),0);
  vec4 mr=texelFetch(matLibrary,ivec2(1,material),0);
  vec4 extra=texelFetch(matLibrary,ivec2(2,material),0);
  vec3 c=sr.xyz;float rough=sr.a;int type=int(extra.x);
  float metal=mr.x;float emit=mr.z;
  vec2 st=uv*extra.y;st.y=1.-st.y;
  if(mr.y>-.5){
   vec3 t=texture(atlas,vec3(st,mr.y)).rgb;
   c*=t*t;
   if(mr.w<1.5){
    if(extra.w>-.5 && !cheap){
     vec3 bump=texture(atlas,vec3(st,extra.w)).rgb*2.-1.;
     vec3 T=abs(n.x)>.6?vec3(0.,1.,0.):vec3(1.,0.,0.);
     n=normalize(n+(.34*rough+.08)*(bump.x*T+bump.y*cross(n,T)));
    }
    if(type==6)c*=1.38;
    c*=.839+.206*fb(world.xy*.63+world.z*.75);
   }
  }
  if(type>=10&&type<22)emit=flash[type-10];
  float reflectance=0.;
  vec2 q=world.xy;
  float surface=fb(q*.654)+.43*fb(q*1.711)+.214*fb(q*5.3+.11);
  float fine=fb(q*16.78);
  if(type==1||type==2||type==3){
   float d=smoothstep(.637,.895,surface+.052*fine)*wet;
   if(type==1){
    c*=vec3(.733,.721,.718)*mix(1.,.33,d);
    rough=mix(.68,.18,d);
    reflectance=.195*d;
   }
   if(type==2){
    float rub=smoothstep(.244,.493,fine+.34*fb(q*4.08));
    c=mix(vec3(.174,.159,.125),c,rub);
    reflectance=.071*d;
   }
   if(type==3){
    c=vec3(.033,.043,.052)*(.65+.38*fine);rough=.08;
    reflectance=.24+.062*(1.-fine);
   }
  }
  if(type==6)c*=vec3(1.04,.93,.79);
  float nl=max(0.,dot(n,sunDir)),nv=max(0.,dot(n,v)),fres=pow(1.-nv,4.);
  float occ=shade(world,nl);
  float floorBounce=smoothstep(-.04,.39,world.z);
  float up=n.z*.5+.5;
  vec3 sky=mix(vec3(.168,.128,.115),vec3(.415,.547,.68),up);
  vec3 warmth=vec3(1.078,.966,.828);
  vec3 sun=warmth*occ*nl*(power*.334);
  vec3 light=(.835+.165*floorBounce)*sky+sun;
  vec3 h=normalize(sunDir+v);
  float tight=mix(398.,2.7,sqrt(clamp(rough,.0,1.)));
  float spec=pow(max(dot(h,n),0.),max(2.,tight))*.052*sqrt(tight)*(1.-rough*.81);
  float sh=spec*occ*(.32+1.137*nl);
  vec3 glossy=vec3(.346,.394,.462)*max(0.,.24+.76*reflect(-v,n).z);
  vec3 scene=c*light*(1.-metal*.425)+sh*mix(warmth,c,metal)
    +glossy*(.046+fres*.258+metal*.46+extra.z*.349)*(1.-rough*.93)+c*emit;
  scene=mix(scene,vec3(.351,.44,.506),smoothstep(67.,120.,length(eye-world))*.17);
  vec3 rendered=display(scene);
  float luminance=dot(rendered,vec3(.245,.69,.065));
  rendered=mix(rendered,vec3(luminance),.095+.23*smoothstep(.548,.931,luminance));
  rendered+=vec3(.007,.004,.004);
  if(!reflecting && reflectance>.001 && !cheap){
   vec2 dst=gl_FragCoord.xy*inverseSize;
   vec2 warp=n.xy*vec2(.027,.052)+(fine-.5)*vec2(.00047,.00084);
   vec3 r=texture(reflection,clamp(dst+warp,.002,.998)).rgb;
   rendered=mix(rendered,r,(reflectance+.2*fres)*smoothstep(.001,.039,reflectance));
  }
  pixel=vec4(rendered,1.);
 }`;
 const dropVS=`#version 300 es
 precision highp float;
 layout(location=0)in vec4 particle;
 uniform mat4 projection;
 uniform float focal;
 out float visible;
 void main(){
  gl_Position=projection*vec4(particle.xyz,1.);
  visible=float(particle.w>0.);
  gl_PointSize=clamp(1.65*focal*particle.w/gl_Position.w,1.18,12.5);
 }`;
 const dropFS=`#version 300 es
 precision highp float;
 in float visible;
 out vec4 pixel;
 void main(){
  vec2 p=gl_PointCoord-.5;
  if(visible==0.||dot(p,p)>.25)discard;
  pixel=vec4(vec3(.69,.81,.87)+.18*step(.14,p.y-p.x),.77);
 }`;
 const steamVS=`#version 300 es
 precision highp float;
 uniform vec3 centre;
 uniform vec3 shape;
 uniform float seconds,seed,focal;
 uniform mat4 projection;
 out float alpha,phase;
 void main(){
  float i=float(gl_VertexID)+.43;
  float k=fract((i/15.)+seconds*(.782+.013*seed));
  float t=seconds*3.417+seed*6.19+i*4.336;
  vec3 p=centre+vec3(k*shape.z*1.37-.094+sin(t)*.065,.078*cos(.67*t),(k-.48)*shape.y*.959);
  gl_Position=projection*vec4(p,1.);
  gl_PointSize=clamp(shape.x*(.56+1.35*k)*focal/gl_Position.w,1.,218.);
  phase=t*.86;
  alpha=sin(3.14159*k)*.154;
 }`;
 const steamFS=`#version 300 es
 precision highp float;
 in float alpha,phase;
 out vec4 px;
 void main(){
  vec2 q=gl_PointCoord*2.-1.;
  float vapor=.71+.214*sin(6.*q.x+phase)*cos(11.56*q.y-phase)+.147*cos(17.3*q.x-2.74*phase+5.23*q.y);
  float a=alpha*vapor*(1.-smoothstep(.016,.963,length(q)));
  px=vec4(.9619,.945,.878,a);
 }`;
 const callerVS=`#version 300 es
 precision highp float;
 uniform vec3 at;
 uniform float px;
 uniform mat4 projection;
 out float dist;
 out vec2 pixelCentre;
 void main(){
  gl_Position=projection*vec4(at,1.);
  gl_PointSize=px;dist=gl_Position.w;
  pixelCentre=gl_Position.xy/gl_Position.w*.5+.5;
 }`;
 const callerFS=`#version 300 es
 precision highp float;
 precision highp sampler2D;
 uniform sampler2D z;
 uniform float amplitude,rotation,age,opacity,aa;
 uniform vec3 tint,strengths;
 in float dist;
 in vec2 pixelCentre;
 out vec4 frag;
 float stroke(vec2 p,float angle,float r,float tall,float thick,float strength){
  vec2 u=vec2(cos(angle),sin(angle));
  float t=clamp((dot(p,u)-r)/(tall*(.557+.512*strength)),0.,1.);
  float l=r+t*tall*(.557+.512*strength);
  return length(p-u*l)-mix(1.14,thick*(.771+.217*strength),t);
 }
 void main(){
  float surface=95./(190.-texture(z,pixelCentre).x*189.5);
  if(surface<dist-.5)discard;
  vec2 p=(gl_PointCoord-.5)*132.;
  float h=stroke(p,rotation-.556+.021*sin(age*.79),17.7,22.,3.16,strengths.x);
  h=min(h,stroke(p,rotation-.036+.021*sin(age*.79+1.),20.3,31.,4.18,strengths.y));
  h=min(h,stroke(p,rotation+.559+.021*sin(age*.79+2.),17.7,19.7,3.44,strengths.z));
  float core=1.-smoothstep(-aa,aa,h);
  float a=(1.-smoothstep(2.1-aa,2.1+aa,h))*(.55+.45*core);
  frag=vec4(mix(vec3(.083,.071,.059),tint,core),a*opacity*(.65+.35*amplitude));
 }`;
 const fullscreen=`#version 300 es
 precision highp float;
 out vec2 uv;
 void main(){
  vec2 t=vec2((gl_VertexID<<1)&2,gl_VertexID&2);uv=t;gl_Position=vec4(t*2.-1.,0.,1.);
 }`;
 const grade=`#version 300 es
 precision highp float;
 precision highp sampler2D;
 in vec2 uv;
 uniform sampler2D picture,zMap;
 uniform vec2 stepUV;
 uniform float zfocus,pupil,time,farClip,nearClip;
 uniform bool cheap;
 out vec4 px;
 float zAt(vec2 p){float d=texture(zMap,p).x;return (nearClip*farClip)/(farClip-d*(farClip-nearClip));}
 float hash(vec2 c){return fract(52.982*fract(dot(c,vec2(.06711,.005837))));}
 float radius(float z){return min(19.,pupil*abs(1.-zfocus/z));}
 vec3 dof(vec2 p,float z,vec3 base,float coc){
  if(coc<.61){
   vec3 f=texture(picture,p+stepUV*vec2(0.,.66)).rgb+texture(picture,p-stepUV*vec2(0.,.66)).rgb;
   vec3 g=texture(picture,p+stepUV*vec2(.66,0.)).rgb+texture(picture,p-stepUV*vec2(.66,0.)).rgb;
   return base*.684+(f+g)*.079;
  }
  const mat2 rot=mat2(-.737369,.67549,-.67549,-.737369);
  float a=hash(gl_FragCoord.xy)*1.638;
  vec2 d=vec2(cos(a),sin(a));
  float w=1.;vec3 col=base*base;
  int N=cheap?10:(coc<2.6?14:26);
  for(int i=1;i<=26;i++){
   if(i>N)break;
   d=rot*d;float r=sqrt(float(i)/float(N))*coc;
   vec2 pp=p+d*stepUV*r;
   float zj=zAt(pp),q=radius(zj);
   float weight=zj<z-.15?clamp(q-r+1.06,.015,1.):1.;
   if(zj>z+.19&&z<zfocus)weight*=.58;
   vec3 c=texture(picture,pp).rgb;
   col+=c*c*weight;w+=weight;
  }
  return sqrt(col/w);
 }
 void main(){
  float z=zAt(uv),coc=radius(z);
  vec3 col=texture(picture,uv).rgb;
  vec3 c=dof(uv,z,col,coc);
  float ao=0.;
  vec2 dz=vec2(dFdx(z),dFdy(z));
  if(!cheap&&coc<4.8){
   vec2 d=vec2(.48,.873);
   float span=clamp(.43/stepUV.x/z,2.,22.);
   for(int i=0;i<10;i++){
    d=mat2(-.737369,.67549,-.67549,-.737369)*d;
    vec2 offset=d*(.095+.09*float(i))*span;
    float dd=z-zAt(uv+stepUV*offset)+clamp(dot(offset,dz),-.37,.37);
    ao+=smoothstep(.022,.14,dd)*(1.-smoothstep(.48,1.8,dd));
   }
  }
  c*=1.-min(.37,ao*.048);
  c=mix(vec3(dot(c,vec3(.24,.672,.088))),c,1.121);
  c=(c-.385)*1.046+.374;
  vec2 edge=(uv-.5)*vec2(1.,.85);
  c*=1.035-.357*dot(edge,edge);
  c+=vec3(.01,.008,.002)+(hash(gl_FragCoord.xy+time)-.5)/245.;
  px=vec4(c,1.);
 }`;


 function compile(g,src,kind){
  const shader=g.createShader(kind);
  g.shaderSource(shader,src);g.compileShader(shader);
  if(!g.getShaderParameter(shader,g.COMPILE_STATUS))throw Error(g.getShaderInfoLog(shader));
  return shader;
 }
 function program(g,vs,fs){
  const p=g.createProgram();
  const sv=compile(g,vs,g.VERTEX_SHADER),sf=compile(g,fs,g.FRAGMENT_SHADER);
  g.attachShader(p,sv);g.attachShader(p,sf);g.linkProgram(p);g.deleteShader(sv);g.deleteShader(sf);
  if(!g.getProgramParameter(p,g.LINK_STATUS))throw Error(g.getProgramInfoLog(p));
  const loc={};
  const n=g.getProgramParameter(p,g.ACTIVE_UNIFORMS);
  for(let i=0;i<n;i++){
   const name=g.getActiveUniform(p,i).name;loc[name.replace(/\[0\]$/,'')]=g.getUniformLocation(p,name);
  }
  return {p,loc};
 }
 async function unzip(archive,key){
  const s=archive[key];if(!s)return null;
  const x=Uint8Array.fromBase64?Uint8Array.fromBase64(s):Uint8Array.from(atob(s),ch=>ch.charCodeAt(0));
  if(!globalThis.DecompressionStream)throw Error('请使用支持本地解压的新版 Chrome 或 Edge');
  const stream=new Blob([x]).stream().pipeThrough(new DecompressionStream('gzip'));
  return await new Response(stream).arrayBuffer();
 }
 function tex2D(g,w,h,fmt,filter,repeat=false){
  let t=g.createTexture();g.bindTexture(g.TEXTURE_2D,t);
  g.texStorage2D(g.TEXTURE_2D,1,fmt,w,h);
  for(let param of [g.TEXTURE_MIN_FILTER,g.TEXTURE_MAG_FILTER])g.texParameteri(g.TEXTURE_2D,param,filter);
  for(let param of [g.TEXTURE_WRAP_S,g.TEXTURE_WRAP_T])g.texParameteri(g.TEXTURE_2D,param,repeat?g.REPEAT:g.CLAMP_TO_EDGE);
  return t;
 }
 function target(g,w,h,shadow=false){
  const fb=g.createFramebuffer();g.bindFramebuffer(g.FRAMEBUFFER,fb);
  const color=shadow?null:tex2D(g,w,h,g.RGBA8,g.LINEAR);
  if(color)g.framebufferTexture2D(g.FRAMEBUFFER,g.COLOR_ATTACHMENT0,g.TEXTURE_2D,color,0);
  else {g.drawBuffers([g.NONE]);g.readBuffer(g.NONE)}
  const depth=tex2D(g,w,h,g.DEPTH_COMPONENT24,shadow?g.LINEAR:g.NEAREST);
  if(shadow){
   g.texParameteri(g.TEXTURE_2D,g.TEXTURE_COMPARE_MODE,g.COMPARE_REF_TO_TEXTURE);
   g.texParameteri(g.TEXTURE_2D,g.TEXTURE_COMPARE_FUNC,g.LEQUAL);
  }
  g.framebufferTexture2D(g.FRAMEBUFFER,g.DEPTH_ATTACHMENT,g.TEXTURE_2D,depth,0);
  if(g.checkFramebufferStatus(g.FRAMEBUFFER)!==g.FRAMEBUFFER_COMPLETE)throw Error('显卡不支持该深度缓存');
  g.bindFramebuffer(g.FRAMEBUFFER,null);
  return {fb,w,h,color,depth,dispose(){if(color)g.deleteTexture(color);g.deleteTexture(depth);g.deleteFramebuffer(fb)}};
 }
 class Monitor{
  constructor(canvas,meta){
   const g=canvas.getContext('webgl2',{alpha:false,antialias:false,depth:false,stencil:false,preserveDrawingBuffer:true,powerPreference:'high-performance'});
   if(!g)throw Error('该浏览器没有启用 WebGL 2');
   this.g=g;this.canvas=canvas;this.meta=meta;this.layers={};
   this.programs={main:program(g,vertex,fragment),depth:program(g,vertex,depth),grade:program(g,fullscreen,grade),calling:program(g,callerVS,callerFS),vapour:program(g,steamVS,steamFS),splashes:program(g,dropVS,dropFS)};
   this.step=-1;this.shadowsChanged=true;this.dynamicShadow=-1;
   this.light=meta.solar;
   let centre=meta.camera[Math.floor(meta.frames/2)].slice(3,6);
   this.sunVP=mul(E.projection(1,48,false),view(this.light.map((v,i)=>v*49+centre[i]),centre));
   this.lightStatic=target(g,Math.min(4096,g.getParameter(g.MAX_TEXTURE_SIZE)),Math.min(4096,g.getParameter(g.MAX_TEXTURE_SIZE)),true);
   this.lightDynamic=target(g,2048,2048,true);
   this.blank=tex2D(g,1,1,g.RGBA8,g.NEAREST);
   this.materials=tex2D(g,3,meta.materials.length,g.RGBA32F,g.NEAREST);
   g.texSubImage2D(g.TEXTURE_2D,0,0,0,3,meta.materials.length,g.RGBA,g.FLOAT,new Float32Array(meta.materials.flat()));
   this.rows=Math.max(1,Math.ceil(meta.joints/64));
   this.palette=tex2D(g,192,this.rows,g.RGBA32F,g.NEAREST);
   this.mats=new Float32Array(this.rows*192*4);
   this.scale=meta.paletteScale.map(s=>1/s);
   this.free=g.createVertexArray();
   this.ready=false;
  }
  async load(archive,textures,report=()=>{}){
   const {g,meta}=this;
   let progress=0;
   for(let l of meta.layers){
    const vertexData=new Uint8Array(await unzip(archive,l.name+'V'));
    const indices=new Uint32Array(await unzip(archive,l.name+'I'));
    if(vertexData.length!==l.nv*20 || indices.length!==l.ni)throw Error('网格数据不全');
    for(let i=1;i<indices.length;i++)indices[i]+=indices[i-1];
    const vao=g.createVertexArray();g.bindVertexArray(vao);
    const V=g.createBuffer(),I=g.createBuffer();
    g.bindBuffer(g.ARRAY_BUFFER,V);g.bufferData(g.ARRAY_BUFFER,vertexData,g.STATIC_DRAW);
    for(let i=0;i<6;i++)g.enableVertexAttribArray(i);
    g.vertexAttribPointer(0,3,g.SHORT,false,20,0);
    g.vertexAttribPointer(1,3,g.BYTE,true,20,6);
    g.vertexAttribPointer(2,1,g.UNSIGNED_BYTE,true,20,9);
    g.vertexAttribIPointer(3,2,g.UNSIGNED_SHORT,20,10);
    g.vertexAttribIPointer(4,1,g.UNSIGNED_SHORT,20,14);
    g.vertexAttribPointer(5,2,g.SHORT,false,20,16);
    g.bindBuffer(g.ELEMENT_ARRAY_BUFFER,I);g.bufferData(g.ELEMENT_ARRAY_BUFFER,indices,g.STATIC_DRAW);
    this.layers[l.name]={vao,ni:l.ni,nv:l.nv,mode:l.name==='fixed'?0:l.name==='water'?2:1};
    g.bindVertexArray(null);report(++progress*11);
   }
   if(meta.joints){
    let binary=new Uint8Array(await unzip(archive,'joints'));
    const half=binary.length>>>1,mat=new Int16Array(half),stride=meta.joints*12;
    if(half!==stride*meta.frames)throw Error('动作长度与镜头不符');
    for(let i=0;i<half;i++)mat[i]=binary[i]+(binary[i+half]<<8)+(i>=stride?mat[i-stride]:0);
    this.animation=mat;report(57);
   }
   this.waterCount=this.layers.water?.nv||0;
   this.waterRows=Math.max(1,Math.ceil(this.waterCount/256));
   this.water=tex2D(g,256,this.waterRows,g.R8_SNORM,g.NEAREST);
   if(this.waterCount){
    this.waterHeight=new Int8Array(await unzip(archive,'height'));this.waterBuffer=new Int8Array(256*this.waterRows);
   }
   if(meta.spray){
    this.drops=new Float32Array(await unzip(archive,'spray'));
    this.points=g.createVertexArray();g.bindVertexArray(this.points);
    this.b=g.createBuffer();g.bindBuffer(g.ARRAY_BUFFER,this.b);
    g.bufferData(g.ARRAY_BUFFER,meta.spray*16,g.DYNAMIC_DRAW);
    g.enableVertexAttribArray(0);g.vertexAttribPointer(0,4,g.FLOAT,false,16,0);g.bindVertexArray(null);
   }
   const cap=meta.textureSize;
   const A=g.TEXTURE_2D_ARRAY;this.atlas=g.createTexture();g.bindTexture(A,this.atlas);
   g.texStorage3D(A,Math.floor(Math.log2(cap))+1,g.RGBA8,cap,cap,Math.max(1,textures.length));
   for(const p of [g.TEXTURE_WRAP_S,g.TEXTURE_WRAP_T])g.texParameteri(A,p,g.REPEAT);
   g.texParameteri(A,g.TEXTURE_MIN_FILTER,g.LINEAR_MIPMAP_LINEAR);g.texParameteri(A,g.TEXTURE_MAG_FILTER,g.LINEAR);
   for(let i=0;i<textures.length;i++){
    const im=new Image();im.src=textures[i];await im.decode();
    g.texSubImage3D(A,0,0,0,i,cap,cap,1,g.RGBA,g.UNSIGNED_BYTE,im);
    if(i%3===0)report(Math.round(61+37*i/textures.length));
   }
   g.generateMipmap(A);
   const extra=g.getExtension('EXT_texture_filter_anisotropic');
   if(extra)g.texParameterf(A,extra.TEXTURE_MAX_ANISOTROPY_EXT,Math.min(g.getParameter(extra.MAX_TEXTURE_MAX_ANISOTROPY_EXT),6));
   const err=g.getError();if(err!==g.NO_ERROR)throw Error('显卡上传失败 '+err);
   this.ready=true;report(100);
   return this;
  }
  resize(w,h){
   const {g,canvas}=this;
   if(this.scene&&this.scene.w===w&&this.scene.h===h)return;
   if(this.scene){this.scene.dispose();this.mirror.dispose()}
   canvas.width=w;canvas.height=h;
   this.scene=target(g,w,h);this.mirror=target(g,Math.ceil(w*.42),Math.ceil(h*.42));
  }
  seek(position){
   if(this.step===position)return;
   const {g,meta,scale,mats}=this;this.step=position;
   const i=Math.floor(position),k=position-i,closest=Math.round(position);
   g.activeTexture(g.TEXTURE0);
   if(meta.joints){
    const count=meta.joints*12,start=count*i;
    if(k>1e-5){
     const next=start+count;
     for(let j=0;j<count;j++)mats[j]=(this.animation[start+j]*(1-k)+this.animation[next+j]*k)*scale[j%12];
    }else for(let j=0;j<count;j++)mats[j]=this.animation[start+j]*scale[j%12];
    g.bindTexture(g.TEXTURE_2D,this.palette);
    g.texSubImage2D(g.TEXTURE_2D,0,0,0,192,this.rows,g.RGBA,g.FLOAT,mats);
   }
   if(this.waterCount){
    this.waterBuffer.set(this.waterHeight.subarray(i*this.waterCount,(i+1)*this.waterCount));
    if(k>1e-5)for(let j=0;j<this.waterCount;j++){
     const n=this.waterCount*i+j;
     this.waterBuffer[j]=(1-k)*this.waterHeight[n]+k*this.waterHeight[n+this.waterCount];
    }
    g.bindTexture(g.TEXTURE_2D,this.water);
    g.texSubImage2D(g.TEXTURE_2D,0,0,0,256,this.waterRows,g.RED,g.BYTE,this.waterBuffer);
   }
   if(meta.spray){
    g.bindBuffer(g.ARRAY_BUFFER,this.b);
    g.bufferSubData(g.ARRAY_BUFFER,0,this.drops.subarray(closest*meta.spray*4,(closest+1)*meta.spray*4));
   }
  }
  getPoint(i,slot,local=[0,0,0]){
   if(slot<0||slot>=this.meta.joints)return;
   const offset=(i*this.meta.joints+slot)*12;
   return [0,4,8].map(k=>this.animation[offset+k+3]*this.scale[k+3]+
    local.reduce((sum,a,n)=>sum+a*this.animation[offset+k+n]*this.scale[k+n],0));
  }
  character(i,name){
   const id=this.meta.actors.indexOf(name);
   if(id<0)return;
   return this.getPoint(i,id*this.meta.keys.length+1,[0,0,.913]);
  }
  camera(i){
   const c=this.meta.camera[i];
   return {eye:c.slice(0,3),aim:c.slice(3,6),focus:c.slice(6,9),mm:c[9],fstop:c[10],shift:c.slice(11,13),scale:this.meta.scale};
  }
  bind(loc,name,unit,tex,array=false){
   const g=this.g;g.activeTexture(g.TEXTURE0+unit);
   g.bindTexture(array?g.TEXTURE_2D_ARRAY:g.TEXTURE_2D,tex);
   g.uniform1i(loc[name],unit);
  }
  meshPass(loc,keys,hideLeaves=false){
   const g=this.g;
   this.bind(loc,'joints',0,this.palette);this.bind(loc,'surface',1,this.water);
   for(let name of keys){
    const layer=this.layers[name];
    if(!layer || (hideLeaves&&name==='leaves'))continue;
    g.uniform1i(loc.mode,layer.mode);g.bindVertexArray(layer.vao);
    g.drawElements(g.TRIANGLES,layer.ni,g.UNSIGNED_INT,0);
   }
  }
  shadow(target,layers){
   const g=this.g,{p,loc}=this.programs.depth;
   g.bindFramebuffer(g.FRAMEBUFFER,target.fb);g.viewport(0,0,target.w,target.h);
   g.clear(g.DEPTH_BUFFER_BIT);g.useProgram(p);
   g.uniformMatrix4fv(loc.projection,false,this.sunVP);
   g.enable(g.POLYGON_OFFSET_FILL);g.polygonOffset(2.322,2.21);
   this.meshPass(loc,layers);
   g.disable(g.POLYGON_OFFSET_FILL);
  }
  mainPass(dst,camera,projection,reflecting,opt){
   const {g,meta}=this,{p,loc}=this.programs.main;
   g.bindFramebuffer(g.FRAMEBUFFER,dst.fb);g.viewport(0,0,dst.w,dst.h);
   g.clearColor(.605,.694,.764,1.);g.clear(g.COLOR_BUFFER_BIT|g.DEPTH_BUFFER_BIT);
   g.useProgram(p);
   g.uniformMatrix4fv(loc.projection,false,reflecting?mul(projection,plane):projection);
   g.uniformMatrix4fv(loc.lightVP,false,this.sunVP);
   g.uniform3fv(loc.sunDir,this.light);g.uniform1f(loc.power,meta.sun);
   g.uniform1f(loc.expo,Math.pow(2,opt.exposure||0));g.uniform1f(loc.wet,opt.wet??meta.config.wet??.8);
   let eye=[...camera.eye];if(reflecting)eye[2]*=-1;
   g.uniform3fv(loc.eye,eye);g.uniform1i(loc.reflecting,+reflecting);g.uniform1i(loc.cheap,+!!opt.fast);
   if(meta.lamps[Math.round(this.step)]?.length)g.uniform1fv(loc.flash,meta.lamps[Math.round(this.step)].slice(0,12));
   g.uniform2f(loc.inverseSize,1/dst.w,1/dst.h);
   this.bind(loc,'matLibrary',2,this.materials);
   this.bind(loc,'atlas',3,this.atlas,true);
   this.bind(loc,'terrainShadow',4,this.lightStatic.depth);
   this.bind(loc,'liveShadow',5,this.lightDynamic.depth);
   this.bind(loc,'reflection',6,reflecting?this.blank:this.mirror.color);
   this.meshPass(loc,reflecting?['fixed','moving']:['fixed','moving','water','leaves'],opt.hideLeaves);
   if(!reflecting&&meta.volumes?.length){
    const steam=this.programs.vapour,v=steam.loc;g.useProgram(steam.p);g.bindVertexArray(this.free);
    g.uniformMatrix4fv(v.projection,false,projection);
    g.uniform1f(v.focal,camera.mm*this.scene.w/36.);g.uniform1f(v.seconds,this.step/meta.fps);
    g.enable(g.BLEND);g.blendFunc(g.SRC_ALPHA,g.ONE_MINUS_SRC_ALPHA);g.depthMask(false);
    for(const [i,s]of meta.volumes.entries()){
     g.uniform3fv(v.centre,s.slice(0,3));g.uniform3fv(v.shape,s.slice(3,6));
     g.uniform1f(v.seed,i+1);g.drawArrays(g.POINTS,0,15)
    }
    g.disable(g.BLEND);g.depthMask(true);
   }
   if(!reflecting&&this.points){
    const spl=this.programs.splashes;
    g.useProgram(spl.p);g.uniformMatrix4fv(spl.loc.projection,false,projection);
    g.uniform1f(spl.loc.focal,camera.mm*this.scene.w/36.);
    g.enable(g.BLEND);g.blendFunc(g.SRC_ALPHA,g.ONE_MINUS_SRC_ALPHA);
    g.bindVertexArray(this.points);g.drawArrays(g.POINTS,0,meta.spray);g.disable(g.BLEND);
   }
  }
  grade(camera,fast){
   const {g,scene:s}=this,{p,loc}=this.programs.grade;
   g.bindFramebuffer(g.FRAMEBUFFER,null);g.viewport(0,0,s.w,s.h);g.disable(g.DEPTH_TEST);
   g.useProgram(p);g.bindVertexArray(this.free);
   this.bind(loc,'picture',0,s.color);this.bind(loc,'zMap',1,s.depth);
   g.uniform2f(loc.stepUV,1/s.w,1/s.h);
   const dir=camera.aim.map((k,j)=>(k-camera.eye[j])/dist(camera.aim,camera.eye));
   const depth=Math.max(.71,camera.focus.reduce((x,v,i)=>x+(v-camera.eye[i])*dir[i],0));
   const f=camera.mm/1000;
   const coc=camera.fstop ? 0.5*s.w*f*f*camera.scale/(.036*camera.fstop*(depth-f)):0;
   g.uniform1f(loc.zfocus,depth);g.uniform1f(loc.pupil,coc);
   g.uniform1f(loc.nearClip,near);g.uniform1f(loc.farClip,far);g.uniform1i(loc.cheap,+fast);
   g.uniform1f(loc.time,this.step*.358);
   g.drawArrays(g.TRIANGLES,0,3);
  }
  speaking(frame,projection,camera){
   const {g,meta,scene}=this;
   if(!meta.config.speakerMarks||!meta.voices?.length)return;
   for(const line of meta.voices){
    const data=line.pulses;
    if(!(frame in data))continue;
    const id=meta.actors.indexOf(line.actor),joint=meta.keys.indexOf('Head');
    if(id<0||joint<0)continue;
    const position=this.getPoint(frame,id*meta.keys.length+joint,[.13,0,1.655]);
    const {p,loc}=this.programs.calling;
    const factor=scene.w/2560*Math.max(1.,.65*camera.mm/dist(camera.eye,position));
    g.useProgram(p);g.bindVertexArray(this.free);g.uniform3fv(loc.at,position);
    g.uniform1f(loc.px,132*factor);g.uniform1f(loc.aa,clamp(.85/factor,.44,3.));
    this.bind(loc,'z',0,scene.depth);g.uniformMatrix4fv(loc.projection,false,projection);
    const ids=Object.keys(data).map(Number),start=Math.min(...ids),end=Math.max(...ids);
    g.uniform1f(loc.rotation,line.direction*D);g.uniform1f(loc.age,frame-start);
    g.uniform1f(loc.amplitude,data[frame]);g.uniform3f(loc.strengths,data[frame],data[frame-1]??data[frame],data[frame]);
    g.uniform1f(loc.opacity,Math.min(1,(frame-start+1)*.5,(end-frame+.3)/2.25));
    g.uniform3fv(loc.tint,line.color.slice(1).match(/../g).map(x=>parseInt(x,16)/255));
    g.enable(g.BLEND);g.blendFunc(g.SRC_ALPHA,g.ONE_MINUS_SRC_ALPHA);g.drawArrays(g.POINTS,0,1);g.disable(g.BLEND);
   }
  }
  draw(frame,custom=null,opt={}){
   if(!this.ready)return;
   const {g,meta}=this;
   frame=clamp(opt.subframe?frame:Math.round(frame),0,meta.frames-1);
   this.seek(frame);
   const camera=custom||this.camera(frame);
   const projection=vp(camera,this.scene.w,this.scene.h);
   g.enable(g.DEPTH_TEST);g.depthFunc(g.LEQUAL);g.disable(g.CULL_FACE);
   if(this.shadowsChanged){
    this.shadow(this.lightStatic,['fixed','leaves']);this.shadowsChanged=false;
   }
   if(this.dynamicShadow!==frame){
    this.shadow(this.lightDynamic,['moving']);this.dynamicShadow=frame;
   }
   if(!opt.fast)this.mainPass(this.mirror,camera,projection,true,opt);
   this.mainPass(this.scene,camera,projection,false,opt);
   if(opt.sample>0){
    g.enable(g.BLEND);g.blendColor(1,1,1,1/(opt.sample+1));
    g.blendFunc(g.CONSTANT_ALPHA,g.ONE_MINUS_CONSTANT_ALPHA);
   }
   this.grade(camera,!!opt.fast);
   if(opt.sample>0)g.disable(g.BLEND);
   this.viewProjection=projection;
   if(!opt.subframe)this.speaking(frame,projection,camera);
  }
  capture(frame,width,height,samples=2,shutter=.32,options={}){
   const n=clamp(samples|0,1,8);
   this.resize(width,height);
   for(let j=0;j<n;j++){
    const x=(j+.5)/n-.5;
    const t=clamp(frame+x*shutter,0,this.meta.frames-1);
    const a=Math.floor(t),b=Math.ceil(t),f=t-a;
    const cam=this.camera(a),other=this.camera(b);
    for(let k of ['eye','aim','focus','shift'])cam[k]=cam[k].map((v,i)=>v+(other[k][i]-v)*f);
    for(let k of ['mm','fstop'])cam[k]=cam[k]+(other[k]-cam[k])*f;
    const y=(((j*(n%3===0?5:3))%n)+.5)/n-.5;
    cam.shift[0]+=x/width;cam.shift[1]+=y/width;
    this.draw(t,cam,{exposure:(this.meta.config.exposure??.25)-.25,...options,sample:j,subframe:true});
   }
   const base=this.camera(frame);this.speaking(frame,vp(base,width,height),base);
   return this.canvas;
  }
 }
 return {Monitor,view,vp};
})();


// Single-pixel depth readback through a colour attachment, supported on WebGL2.
Miniature.Monitor.prototype.pick=function(x,y,cam){
 const g=this.g;
 if(!this.probe){
  const p=g.createProgram();
  for(const [type,src]of [[g.VERTEX_SHADER,`#version 300 es
  void main(){vec2 t=vec2((gl_VertexID<<1)&2,gl_VertexID&2);gl_Position=vec4(t*2.-1.,0.,1.);}`],
  [g.FRAGMENT_SHADER,`#version 300 es
  precision highp float;precision highp sampler2D;
  uniform sampler2D z;uniform vec2 pt;out vec4 rgba;
  void main(){float k=floor(texture(z,pt).x*16777215.+.5);rgba=vec4(floor(k/65536.),mod(floor(k/256.),256.),mod(k,256.),255.)/255.;}`]]){
   const s=g.createShader(type);g.shaderSource(s,src);g.compileShader(s);g.attachShader(p,s);g.deleteShader(s);
  }
  g.linkProgram(p);
  const fb=g.createFramebuffer(),c=g.createTexture();g.bindTexture(g.TEXTURE_2D,c);g.texStorage2D(g.TEXTURE_2D,1,g.RGBA8,1,1);
  g.bindFramebuffer(g.FRAMEBUFFER,fb);g.framebufferTexture2D(g.FRAMEBUFFER,g.COLOR_ATTACHMENT0,g.TEXTURE_2D,c,0);
  this.probe={p,fb,z:g.getUniformLocation(p,'z'),pt:g.getUniformLocation(p,'pt')};
 }
 const {p,fb,z,pt}=this.probe;
 g.bindFramebuffer(g.FRAMEBUFFER,fb);g.useProgram(p);g.viewport(0,0,1,1);g.disable(g.DEPTH_TEST);g.disable(g.DITHER);
 g.activeTexture(g.TEXTURE0);g.bindTexture(g.TEXTURE_2D,this.scene.depth);g.uniform1i(z,0);g.uniform2f(pt,x,1-y);g.bindVertexArray(this.free);
 g.drawArrays(g.TRIANGLES,0,3);
 const b=new Uint8Array(4);g.readPixels(0,0,1,1,g.RGBA,g.UNSIGNED_BYTE,b);
 g.bindFramebuffer(g.FRAMEBUFFER,null);g.enable(g.DITHER);
 const d=(b[0]*65536+b[1]*256+b[2])/16777215;
 const distance=95/(190-d*189.5);
 if(d>.999999)return null;
 const m=Miniature.view(cam.eye,cam.aim);
 const u=(x-.5-(cam.shift?.[0]||0))*36/cam.mm, v=((.5-y)*this.scene.h/this.scene.w-(cam.shift?.[1]||0))*36/cam.mm;
 return cam.eye.map((s,j)=>s+distance*(u*m[j*4]+v*m[j*4+1]-m[j*4+2]));
};

