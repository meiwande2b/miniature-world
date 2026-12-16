'use strict';
// Metre-scale, Z-up. Requires WebGL2, E (engine.js), Miniature (miniature.js).
// Packed bind vertices with a four-influence dual quaternion and sparse morph stream.
const ActorStream=(()=>{
const vertex=`#version 300 es
precision highp float; precision highp int;precision highp sampler2D;
layout(location=0)in vec3 p;
layout(location=1)in vec3 n;
layout(location=2)in vec4 color;
layout(location=3)in vec4 w;
layout(location=4)in uvec4 joints;
layout(location=5)in uint address;
uniform mat4 vp;uniform sampler2D bones;uniform sampler2D morph;uniform float keys[64];
out vec3 world;out vec3 nrm;out vec4 paint;
vec3 turn(vec4 q,vec3 x){return x+2.*cross(q.xyz,cross(q.xyz,x)+q.w*x);}
void main(){
 vec3 raw=p;
 int k=int(address>>4u);
 for(int i=0;i<int(address&15u);i++){
  int j=k+i;
  vec4 d=texelFetch(morph,ivec2(j&1023,j>>10),0);
  raw+=d.xyz*keys[int(d.w)];
 }
 vec4 R=vec4(0),D=vec4(0);
 for(int i=0;i<4;i++){
  if(w[i]<.00001)break;
  int j=int(joints[i]);vec4 r=texelFetch(bones,ivec2(0,j),0);
  vec4 d=texelFetch(bones,ivec2(1,j),0);
  float a=dot(R,r)<0.?-w[i]:w[i];R+=a*r;D+=a*d;
 }
 float inv=inversesqrt(max(dot(R,R),1.e-8));R*=inv;D*=inv;
 world=turn(R,raw)+2.*(R.w*D.xyz-D.w*R.xyz+cross(R.xyz,D.xyz));
 nrm=turn(R,n);paint=color;
 gl_Position=vp*vec4(world,1);
}`;
const ground=`#version 300 es
precision highp float;
uniform mat4 vp;uniform vec3 center;out vec3 world;out vec3 nrm;out vec4 paint;
void main(){
 vec2 pt=vec2(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.);
 world=vec3(center.xy+pt*60.,0.);nrm=vec3(0,0,1);paint=vec4(.22,.264,.319,0);
 gl_Position=vp*vec4(world,1.);
}`;
const fragment=`#version 300 es
precision highp float;precision highp sampler2DShadow;
in vec3 world;in vec3 nrm;in vec4 paint;
uniform mat4 light;uniform sampler2DShadow shadow;
uniform vec3 eye;uniform vec3 center;uniform vec3 sun;uniform float six;uniform int isFloor;uniform float shadowStep;
out vec4 outCol;
float occult(vec3 n){
 vec4 a=light*vec4(world+n*.0025,1.);vec3 q=a.xyz/a.w*.5+.5;
 if(any(greaterThan(abs(q.xy-.5),vec2(.497))))return 1.;
 float c=0.;float z=q.z-.000122;
 for(int i=-1;i<=1;i++)for(int j=-1;j<=1;j++)c+=texture(shadow,vec3(q.xy+vec2(i,j)*shadowStep,z));
 return c/9.;
}
void main(){
 vec3 V=normalize(eye-world);
 vec3 N=normalize(nrm);if(dot(N,V)<-.08)N*=-1.;
 float visibility=occult(N);
 vec3 albedo=pow(paint.rgb,vec3(2.2));
 float rim=pow(1.-clamp(dot(V,N),0.,1.),3.42);
 float hemi=clamp(N.z*.5+.5,0.,1.);
 float lambert=max(0.,dot(N,sun));float wrap=max(.0,.22+.78*dot(N,sun));
 vec3 key=vec3(1.16,.978,.791)*mix(lambert,wrap,.37)*visibility;
 vec3 fill=mix(vec3(.259,.249,.264),vec3(.593,.701,.849),hemi)*.83;
 vec3 edge=vec3(.416,.678,1.)*pow(max(.0,dot(N,normalize(vec3(-.68,.76,.38)))),2.)*.63;
 float spec=pow(max(0.,dot(N,normalize(sun+V))),36.)*visibility*.044;
 vec3 lit=albedo*(fill+key+edge)+spec+rim*(.012+edge*.276);
 if(paint.w>.994)lit+=albedo*min(9.,six)+vec3(.012,.083,.221)*six;
 else lit+=albedo*paint.w*3.85;
 if(isFloor>0){
  vec2 cell=world.xy;vec2 delta=abs(fract(cell-.5)-.5)/max(fwidth(cell),vec2(.0003));
  float grid=1.-min(min(delta.x,delta.y),1.);
  float r=length(world.xy-center.xy);
  float bounce=clamp(.345+.474*visibility+.06*grid,0.,1.);
  lit=mix(albedo*bounce*vec3(.96,.99,1.04),vec3(.009,.016,.026),smoothstep(1.3,7.5,r));
 }
 lit=min(lit,vec3(.753))+max(vec3(0),lit-.753)/(1.+4.05*max(vec3(0),lit-.753));
 outCol=vec4(pow(max(vec3(.0001),lit),vec3(1./2.2)),1.);
}`;
function link(g,V,F){
 const program=g.createProgram();
 for(const [ type,src ] of [[g.VERTEX_SHADER,V],[g.FRAGMENT_SHADER,F]]){
  const s=g.createShader(type);g.shaderSource(s,src);g.compileShader(s);
  if(!g.getShaderParameter(s,g.COMPILE_STATUS))throw Error(g.getShaderInfoLog(s));
  g.attachShader(program,s);g.deleteShader(s);
 }
 g.linkProgram(program);if(!g.getProgramParameter(program,g.LINK_STATUS))throw Error(g.getProgramInfoLog(program));
 const u={};
 for(let i=0;i<g.getProgramParameter(program,g.ACTIVE_UNIFORMS);i++){
  const name=g.getActiveUniform(program,i).name;u[name.replace('[0]','')]=g.getUniformLocation(program,name)
 }
 return {program,u};
}
class Stage{
 constructor(canvas,pack,data,size=1536){
  const g=this.g=canvas.getContext('webgl2',{alpha:false,antialias:true,preserveDrawingBuffer:true});
  if(!g)throw Error('WebGL2 未启用');
  this.reg=[];this.own=(k,o)=>{this.reg.push([k,o]);return o};
  const own=this.own;
  this.pack=pack;this.canvas=canvas;
  if(pack.morphs.length>64)throw Error('Morph palette overflow');
  const arr=(p,t=Float32Array)=>new t(data,p[0],p[1]);
  this.dual=arr(pack.duals);this.shapes=arr(pack.morphKeys);this.tracks=arr(pack.tracking);
  this.main=link(g,vertex,fragment);this.floor=link(g,ground,fragment);
  this.pre=link(g,vertex,'#version 300 es\nprecision highp float;void main(){}');
  const texture=(w,h,format)=>{
   const t=own('Texture',g.createTexture());g.bindTexture(g.TEXTURE_2D,t);
   g.texStorage2D(g.TEXTURE_2D,1,format,w,h);
   g.texParameteri(g.TEXTURE_2D,g.TEXTURE_MIN_FILTER,g.NEAREST);g.texParameteri(g.TEXTURE_2D,g.TEXTURE_MAG_FILTER,g.NEAREST);
   g.texParameteri(g.TEXTURE_2D,g.TEXTURE_WRAP_S,g.CLAMP_TO_EDGE);g.texParameteri(g.TEXTURE_2D,g.TEXTURE_WRAP_T,g.CLAMP_TO_EDGE);return t
  };
  this.meshes=pack.meshes.map(m=>{
   const vao=own('VertexArray',g.createVertexArray());g.bindVertexArray(vao);
   function buffer(target,a){
    const v=own('Buffer',g.createBuffer());g.bindBuffer(target,v);g.bufferData(target,a,g.STATIC_DRAW);
   }
   function attr(i,n,d,t,k,integer=false){
    buffer(g.ARRAY_BUFFER,arr(d,t));g.enableVertexAttribArray(i);
    if(integer)g.vertexAttribIPointer(i,n,k,0,0);else g.vertexAttribPointer(i,n,k,t!==Float32Array,0,0)
   }
   attr(0,3,m.positions,Float32Array,g.FLOAT);attr(1,3,m.normals,Int16Array,g.SHORT);
   attr(2,4,m.col,Uint8Array,g.UNSIGNED_BYTE);attr(3,4,m.weights,Uint8Array,g.UNSIGNED_BYTE);
   attr(4,4,m.bones,Uint16Array,g.UNSIGNED_SHORT,true);attr(5,1,m.address,Uint32Array,g.UNSIGNED_INT,true);
   buffer(g.ELEMENT_ARRAY_BUFFER,arr(m.indices,Uint32Array));
   const rows=Math.max(1,Math.ceil(m.delta[1]/4096));const u=new Float32Array(rows*4096);u.set(arr(m.delta));
   const morph=texture(1024,rows,g.RGBA32F);g.texSubImage2D(g.TEXTURE_2D,0,0,0,1024,rows,g.RGBA,g.FLOAT,u);
   return {vao,morph,count:m.indices[1],actor:m.actor}
  });
  g.bindVertexArray(null);
  this.bones=texture(2,pack.jointCount,g.RGBA32F);
  this.size=Math.min(size,g.getParameter(g.MAX_TEXTURE_SIZE));this.depth=texture(this.size,this.size,g.DEPTH_COMPONENT24);
  g.texParameteri(g.TEXTURE_2D,g.TEXTURE_COMPARE_MODE,g.COMPARE_REF_TO_TEXTURE);
  g.texParameteri(g.TEXTURE_2D,g.TEXTURE_COMPARE_FUNC,g.LEQUAL);
  g.texParameteri(g.TEXTURE_2D,g.TEXTURE_MIN_FILTER,g.LINEAR);g.texParameteri(g.TEXTURE_2D,g.TEXTURE_MAG_FILTER,g.LINEAR);
  this.fb=own('Framebuffer',g.createFramebuffer());g.bindFramebuffer(g.FRAMEBUFFER,this.fb);
  g.framebufferTexture2D(g.FRAMEBUFFER,g.DEPTH_ATTACHMENT,g.TEXTURE_2D,this.depth,0);g.drawBuffers([g.NONE]);g.readBuffer(g.NONE);
  if(g.checkFramebufferStatus(g.FRAMEBUFFER)!==g.FRAMEBUFFER_COMPLETE)throw Error('Shadow depth target failed');
  g.bindFramebuffer(g.FRAMEBUFFER,null);
 }
 close(){for(let [key,item]of this.reg)this.g['delete'+key](item);for(let p of [this.pre,this.main,this.floor])this.g.deleteProgram(p.program)}
 pose(f){
  f=Math.min(this.pack.frames-1,Math.max(0,Math.round(f)));
  const m=this.pack.morphs.length,n=this.pack.jointCount*8,l=this.pack.actors.length*7;
  return {shapes:this.shapes.slice(m*f,m*(f+1)),bones:this.dual.subarray(n*f,n*(f+1)),tracking:this.tracks.subarray(l*f,l*(f+1))}
 }
 draw(pose,cam,one=-1){
  const g=this.g,c=this.canvas,w=c.width,h=c.height;
  const {eye,aim}=cam;const view=Miniature.vp(cam,w,h);
  let sun=[.638,-.548,.88],r=Math.hypot(...sun);sun=sun.map(e=>e/r);
  let spread=cam.span||6,dist=spread*2.6;
  let light=Miniature.vp({eye:aim.map((n,k)=>n+sun[k]*dist),aim,mm:36*2.6},this.size,this.size);
  const bind=(i,x)=>{g.activeTexture(g.TEXTURE0+i);g.bindTexture(g.TEXTURE_2D,x)};
  bind(0,this.bones);g.texSubImage2D(g.TEXTURE_2D,0,0,0,2,this.pack.jointCount,g.RGBA,g.FLOAT,pose.bones);
  const draw=(p,mat,plane=false)=>{
   let u=p.u;g.useProgram(p.program);g.uniformMatrix4fv(u.vp,false,mat);
   if(p!==this.pre){
    g.uniformMatrix4fv(u.light,false,light);g.uniform3fv(u.eye,eye);g.uniform3fv(u.center,aim);
    g.uniform3fv(u.sun,sun);g.uniform1i(u.shadow,2);g.uniform1f(u.shadowStep,1/this.size);
    g.uniform1i(u.isFloor,plane?1:0);g.uniform1f(u.six,pose.tracking[6]);bind(2,this.depth);
   }
   if(plane){g.bindVertexArray(null);g.drawArrays(g.TRIANGLES,0,3);return}
   g.uniform1i(u.bones,0);g.uniform1i(u.morph,1);g.uniform1fv(u.keys,pose.shapes);
   for(const item of this.meshes){
    if(one>=0&&item.actor!==one)continue;
    g.bindVertexArray(item.vao);bind(1,item.morph);g.drawElements(g.TRIANGLES,item.count,g.UNSIGNED_INT,0)
   }
  };
  g.enable(g.DEPTH_TEST);g.disable(g.BLEND);g.disable(g.CULL_FACE);g.depthMask(true);g.enable(g.POLYGON_OFFSET_FILL);g.polygonOffset(1.7,1.1);
  g.bindFramebuffer(g.FRAMEBUFFER,this.fb);g.viewport(0,0,this.size,this.size);g.clear(g.DEPTH_BUFFER_BIT);
  draw(this.pre,light);g.disable(g.POLYGON_OFFSET_FILL);
  g.bindFramebuffer(g.FRAMEBUFFER,null);g.viewport(0,0,w,h);g.clearColor(.1173,.15265,.1896,1);g.clear(g.COLOR_BUFFER_BIT|g.DEPTH_BUFFER_BIT);
  draw(this.floor,view,true);draw(this.main,view);g.bindVertexArray(null);
 }
}
return {Stage,link};
})();
