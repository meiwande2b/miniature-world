'use strict';
// A finite one-sided emitter. Its shadow cameras, diffuse samples and visible
// reflection all use the same world-space rectangle. The scene owns the BRDF.
class RectLight {
  constructor(gl,{resolution=1024,fov=108}={}){
    this.g=gl;this.res=resolution;this.fov=fov;this.positions=new Float32Array(27);this.matrices=new Float32Array(144);
    this.texture=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D_ARRAY,this.texture);
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY,1,gl.DEPTH_COMPONENT24,resolution,resolution,9);
    for(const k of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER])gl.texParameteri(gl.TEXTURE_2D_ARRAY,k,gl.LINEAR);
    for(const k of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.texParameteri(gl.TEXTURE_2D_ARRAY,k,gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY,gl.TEXTURE_COMPARE_MODE,gl.COMPARE_REF_TO_TEXTURE);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY,gl.TEXTURE_COMPARE_FUNC,gl.LEQUAL);
    this.fb=gl.createFramebuffer();gl.bindFramebuffer(gl.FRAMEBUFFER,this.fb);
    gl.framebufferTextureLayer(gl.FRAMEBUFFER,gl.DEPTH_ATTACHMENT,this.texture,0,0);
    gl.drawBuffers([gl.NONE]);gl.readBuffer(gl.NONE);
    if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)throw Error('面光源阴影缓冲区不完整');
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);this.locations=new WeakMap();
  }
  set({center,aim,width,height,radiance}){
    if(!(width>0&&height>0)||Math.hypot(...center.map((x,i)=>x-aim[i]))<1e-5)throw Error('面光源的位置或尺寸无效');
    this.radiance=radiance;const values=[...center,...aim,width,height,this.fov];
    if(this.state&&values.every((v,i)=>v===this.state[i]))return;
    const unit=a=>{const l=Math.hypot(...a);return a.map(x=>x/l);};
    const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
    const face=unit(aim.map((v,i)=>v-center[i])),right=unit(cross(face,Math.abs(face[1])>.995?[0,0,1]:[0,1,0])),up=unit(cross(right,face));
    this.center=center.slice();this.right=right;this.up=up;this.face=face;this.size=[width,height];this.state=values;this.dirty=true;
    const projection=E.projection(1,this.fov,true);
    for(let i=0;i<9;i++){
      const x=((i%3+.5)/3-.5)*width,y=((Math.floor(i/3)+.5)/3-.5)*height;
      const p=center.map((v,k)=>v+x*right[k]+y*up[k]);this.positions.set(p,i*3);
      this.matrices.set(E.mul(projection,E.look(p,aim)),16*i);
    }
  }
  shadows(sceneKey,drawCasters){
    if(!this.dirty&&this.sceneKey===sceneKey)return;
    const g=this.g,oldDraw=g.getParameter(g.DRAW_FRAMEBUFFER_BINDING),oldRead=g.getParameter(g.READ_FRAMEBUFFER_BINDING),vp=g.getParameter(g.VIEWPORT);
    try{
      g.bindFramebuffer(g.FRAMEBUFFER,this.fb);g.viewport(0,0,this.res,this.res);
      for(let i=0;i<9;i++){
        g.framebufferTextureLayer(g.FRAMEBUFFER,g.DEPTH_ATTACHMENT,this.texture,0,i);g.clear(g.DEPTH_BUFFER_BIT);
        drawCasters(this.matrices.subarray(i*16,i*16+16));
      }
      this.sceneKey=sceneKey;this.dirty=false;
    }finally{g.bindFramebuffer(g.DRAW_FRAMEBUFFER,oldDraw);g.bindFramebuffer(g.READ_FRAMEBUFFER,oldRead);g.viewport(...vp);}
  }
  bind(program,unit=2){
    const g=this.g;let u=this.locations.get(program);
    if(!u){u={};for(const k of ['boxCenter','boxRight','boxUp','boxFace','boxSize','boxRadiance','boxPoints[0]','boxMatrices[0]','boxShadow'])u[k]=g.getUniformLocation(program,k);this.locations.set(program,u);}
    g.uniform3fv(u.boxCenter,this.center);g.uniform3fv(u.boxRight,this.right);g.uniform3fv(u.boxUp,this.up);g.uniform3fv(u.boxFace,this.face);
    g.uniform2fv(u.boxSize,this.size);g.uniform3fv(u.boxRadiance,this.radiance);g.uniform3fv(u['boxPoints[0]'],this.positions);g.uniformMatrix4fv(u['boxMatrices[0]'],false,this.matrices);
    g.activeTexture(g.TEXTURE0+unit);g.bindTexture(g.TEXTURE_2D_ARRAY,this.texture);g.uniform1i(u.boxShadow,unit);
  }
  dispose(){this.g.deleteTexture(this.texture);this.g.deleteFramebuffer(this.fb);}
}
RectLight.glsl=`
uniform vec3 boxCenter,boxRight,boxUp,boxFace,boxRadiance,boxPoints[9];
uniform vec2 boxSize;
uniform mat4 boxMatrices[9];
uniform highp sampler2DArrayShadow boxShadow;
float lightVisibility(int i,vec3 p,vec3 n,float cosine){
  vec4 h=boxMatrices[i]*vec4(p+n*.0007,1.);
  vec3 q=h.xyz/h.w*.5+.5;
  if(h.w<=0.||any(lessThan(q,vec3(0)))||any(greaterThan(q,vec3(1))))return 1.;
  vec2 texel=1./vec2(textureSize(boxShadow,0).xy);
  float ref=q.z-.000006-.000008*(1.-cosine),layer=float(i);
  return .25*(texture(boxShadow,vec4(q.xy+texel*vec2(-.65,-.25),layer,ref))+
              texture(boxShadow,vec4(q.xy+texel*vec2(.25,-.65),layer,ref))+
              texture(boxShadow,vec4(q.xy+texel*vec2(.65,.25),layer,ref))+
              texture(boxShadow,vec4(q.xy+texel*vec2(-.25,.65),layer,ref)));
}
// Solid-angle-weighted incident light, including per-sample occlusion.
vec3 boxDiffuse(vec3 p,vec3 n,out float visibility){
  float sum=0.,lit=0.;
  for(int i=0;i<9;i++){
    vec3 delta=boxPoints[i]-p;float rr=max(dot(delta,delta),.0001);vec3 l=delta*inversesqrt(rr);
    float c=max(0.,dot(n,l)),w=c*max(0.,dot(-l,boxFace))/rr;
    sum+=w;if(w>0.)lit+=w*lightVisibility(i,p,n,c);
  }
  visibility=lit/max(sum,.00001);
  return boxRadiance*(lit*boxSize.x*boxSize.y/(9.*3.14159265));
}
// Approximate rough reflection by filtering the reflected footprint of the panel.
vec3 boxReflection(vec3 p,vec3 r,float rough,float visibility){
  float front=dot(boxFace,p-boxCenter),toward=-dot(boxFace,r);
  if(front<=0.||toward<=.0001)return vec3(0.);
  float travel=front/toward;vec3 hit=p+r*travel-boxCenter;
  vec2 uv=vec2(dot(hit,boxRight),dot(hit,boxUp)),ext=boxSize*.5;
  vec2 blur=vec2(.012+travel*rough*rough*.8)+min(fwidth(uv),ext)*.33;
  vec2 lo=(uv-ext)/blur,hi=(uv+ext)/blur;
  vec2 a=.5*(tanh(hi)-tanh(lo));
  return boxRadiance*a.x*a.y*visibility;
}`;
