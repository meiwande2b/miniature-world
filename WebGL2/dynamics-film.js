'use strict';
// Optional WebGL2 finishing pass. Deterministic fractional exposure, lens blur, short-range
// ambient shading. Colour and depth stay on the GPU. Supports both MSAA and basic targets.
const DynamicsFilm=(()=>{
 const V=`#version 300 es
 precision highp float;
 out vec2 uv;
 void main(){
  vec2 p=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2));
  uv=p;gl_Position=vec4(2.*p-1.,0.,1.);
 }`;
 const F=`#version 300 es
 precision highp float;
 precision highp sampler2D;
 in vec2 uv;
 uniform sampler2D colorMap,depthMap,history;
 uniform vec2 px;
 uniform float focal,focus,radius,invCount,occlusion,grade;
 out vec4 frag;
 float zAt(vec2 p){
  float z=texture(depthMap,p).r;
  return (.074*190.)/(190.-z*(190.-.074));
 }
 vec3 channel(vec2 p){return texture(colorMap,p).rgb;}
 float nearShade(vec2 delta,float depth){
  float a=zAt(uv+delta),b=zAt(uv-delta);
  float t=max(depth*.00051,.001),m=max(.035,depth*.031);
  vec2 v=depth-vec2(a,b);
  // Discount planes whose opposite radius slopes cancel.
  float curved=smoothstep(t,4.5*t,max(v.x+v.y,0.));
  vec2 occ=smoothstep(vec2(t),vec2(5.4*t),v)*(1.-smoothstep(vec2(.29*m),vec2(m),abs(v)));
  return max(occ.x,occ.y)*mix(.216,1.,curved);
 }
 void main(){
  float depth=zAt(uv);
  float circle=clamp(radius*abs(1.-focus/depth),0.,min(13.,.009/px.x));
  vec3 rgb=channel(uv),sum=rgb*1.412;
  float norm=1.412;
  if(circle>.466){
    vec2 ray=vec2(1.,0.);
    for(int i=0;i<22;i++){
     ray=mat2(-.737369,.67549,-.67549,-.737369)*ray;
     float size=circle*sqrt((float(i)+.57)/22.);
     vec2 offset=px*ray*size;
     float other=zAt(uv+offset);
     float dz=depth-other;
     float edge=smoothstep(.007*depth,.036*depth,abs(dz));
     float disk=radius*abs(1.-focus/other);
     float weight=1.-edge*(dz>0.?1.-smoothstep(size-.71,size+.73,disk):.137);
     vec3 src=channel(uv+offset);
     sum+=src*src*weight;norm+=weight;
    }
    rgb=mix(rgb,sqrt(max(vec3(0.),(sum+(rgb*rgb-rgb)*1.412)/norm)),smoothstep(.466,1.42,circle));
  }
  if(occlusion>.001&&depth<47.&&circle<5.){
   vec2 d=px*clamp(.05*focal/depth,1.4,.0123/px.x);
   float ao=nearShade(vec2(d.x,0.),depth)+nearShade(vec2(0.,d.y),depth);
   ao+=nearShade(d*.55,depth)+nearShade(vec2(-.55,.55)*d,depth);
   ao+=nearShade(vec2(.237,-.064)*d,depth)+nearShade(vec2(.064,.237)*d,depth);
   rgb*=1.-min(.287,occlusion*ao*.083)*(1.-smoothstep(2.,5.,circle));
  }
  float lum=dot(rgb,vec3(.2126,.7152,.0722));
  vec2 d=uv-.5;
  vec3 tone=rgb+.054*(rgb-.415)*(.5+lum*(1.-lum)) +vec3(-.006,.002,.008)*(1.-lum);
  tone+=vec3(.008,.003,-.002)*smoothstep(.482,.883,lum);
  rgb=clamp(mix(rgb,tone*(1.-.146*dot(d,d)),grade),0.,1.);
  if(invCount<1.){
    vec3 a=texture(history,uv).rgb;
    rgb=sqrt(max(vec3(0.),mix(a*a,rgb*rgb,invCount)));
  }
  frag=vec4(rgb,1.);
 }`;
 class Target extends Dynamics.Owner{
  constructor(g,width,height){
   super(g);this.width=width;this.height=height;
   const supported=k=>Array.from(g.getInternalformatParameter(g.RENDERBUFFER,k,g.SAMPLES));
   let allowed=supported(g.DEPTH_COMPONENT24);
   const n=Math.max(0,...supported(g.RGBA8).filter(v=>allowed.includes(v)&&v<=4));
   const tex=(fmt,filter)=>this.texture(width,height,fmt,filter);
   this.color=tex(g.RGBA8,g.LINEAR);
   this.depth=tex(g.DEPTH_COMPONENT24,g.NEAREST);
   const framebuffer=(color,depth)=>{
    const fb=this.own('Framebuffer',g.createFramebuffer());
    g.bindFramebuffer(g.FRAMEBUFFER,fb);
    if(color)g.framebufferTexture2D(g.FRAMEBUFFER,g.COLOR_ATTACHMENT0,g.TEXTURE_2D,color,0);
    if(depth)g.framebufferTexture2D(g.FRAMEBUFFER,g.DEPTH_ATTACHMENT,g.TEXTURE_2D,depth,0);
    if(color&&g.checkFramebufferStatus(g.FRAMEBUFFER)!==g.FRAMEBUFFER_COMPLETE)throw Error('景深缓冲区不可用');
    return fb
   };
   this.output=framebuffer(this.color,this.depth);
   this.source=this.output;this.samples=1;
   if(n>1){
    let fb=framebuffer();
    for(const [fmt,key]of [[g.RGBA8,g.COLOR_ATTACHMENT0],[g.DEPTH_COMPONENT24,g.DEPTH_ATTACHMENT]]){
     const rb=this.own('Renderbuffer',g.createRenderbuffer());
     g.bindRenderbuffer(g.RENDERBUFFER,rb);
     g.renderbufferStorageMultisample(g.RENDERBUFFER,n,fmt,width,height);
     g.framebufferRenderbuffer(g.FRAMEBUFFER,key,g.RENDERBUFFER,rb)
    }
    if(g.checkFramebufferStatus(g.FRAMEBUFFER)===g.FRAMEBUFFER_COMPLETE){this.source=fb;this.samples=n}
   }
   this.sums=[];this.plates=[];this.setup=framebuffer;
   g.bindFramebuffer(g.FRAMEBUFFER,null)
  }
  buildSums(){
   if(this.sums.length)return;
   const g=this.g;
   for(let i=0;i<2;i++){
    let tex=this.texture(this.width,this.height,g.getExtension('EXT_color_buffer_float')?g.RGBA16F:g.RGBA8,g.NEAREST);
    this.plates.push(tex);this.sums.push(this.setup(tex))
   }
   g.bindFramebuffer(g.FRAMEBUFFER,null)
  }
  resolve(){
   if(this.output===this.source)return;
   const g=this.g,w=this.width,h=this.height;
   g.bindFramebuffer(g.READ_FRAMEBUFFER,this.source);g.bindFramebuffer(g.DRAW_FRAMEBUFFER,this.output);
   g.blitFramebuffer(0,0,w,h,0,0,w,h,g.COLOR_BUFFER_BIT|g.DEPTH_BUFFER_BIT,g.NEAREST);
   g.bindFramebuffer(g.FRAMEBUFFER,null)
  }
 }
 function offset(i,b,count){
  // Three consecutive Halton points nearly line up. A triangle avoids a
  // directional bias in 3-sample previews on the legacy rendering path.
  if(count===3)return (b===2?[-.318,.065,.253]:[-.109,.331,-.222])[i];
  let num=0,p=1;
  for(i++;i;i=Math.floor(i/b)){p/=b;num+=p*(i%b)}
  return num-.5
 }
 class Lens extends Dynamics.Owner{
  constructor(world){
   super(world.g);
   this.world=world;this.p=ActorStream.link(this.g,V,F);
   this.own('Program',this.p.program);
   this.screen=this.vao();this.g.bindVertexArray(null)
  }
  close(){this.target?.close();super.close()}
  render(sample,options={}){
   if(this.world.cinema)return this.world.cinema.render(sample,options);
   const g=this.g,world=this.world,w=world.canvas.width,h=world.canvas.height;
   let n=options.samples??1,shutter=options.shutter??.32;
   if(!Number.isInteger(n)||n<1||n>8||!(shutter>=0&&shutter<=2))throw Error('镜头采样参数错误');
   if(!this.target||w!==this.target.width||h!==this.target.height){
    this.target?.close();this.target=new Target(g,w,h)
   }
   const target=this.target,u=this.p.u;
   if(n>1)target.buildSums();
   const coverage=world.useCoverage;
   world.useCoverage=target.samples>1;
   const bind=(i,uni,t)=>{g.activeTexture(g.TEXTURE0+i);g.bindTexture(g.TEXTURE_2D,t);g.uniform1i(uni,i)};
   let avgX=0,avgY=0;
   if(n>1)for(let i=0;i<n;i++){avgX+=offset(i,2,n)/n;avgY+=offset(i,3,n)/n}
   try{
    for(let i=0;i<n;i++){
     let cam=sample(((i+.5)/n-.5)*shutter);
     // Both axes in Miniature.vp are in units of the sensor width.
     if(n>1)cam={...cam,shift:[(cam.shift?.[0]??0)+(offset(i,2,n)-avgX)/w,(cam.shift?.[1]??0)+(offset(i,3,n)-avgY)/w]};
     world.draw(cam,{framebuffer:target.source,effects:options.effects!==false});
     target.resolve();
     g.bindFramebuffer(g.FRAMEBUFFER,i===n-1?null:target.sums[i%2]);
     g.disable(g.DEPTH_TEST);g.disable(g.BLEND);g.disable(g.CULL_FACE);g.viewport(0,0,w,h);
     g.useProgram(this.p.program);
     g.bindVertexArray(this.screen);
     bind(0,u.colorMap,target.color);bind(1,u.depthMap,target.depth);
     bind(2,u.history,i?target.plates[(i-1)%2]:target.color);
     let focus=cam.focus||Math.hypot(...Dynamics.sub(cam.eye,cam.aim));
     let fstop=cam.fstop??5.6;
     let radius=fstop>0?.5*w/36*cam.mm*cam.mm*(cam.scale||1)/fstop/Math.max(75,focus*1000-cam.mm):0;
     g.uniform2f(u.px,1/w,1/h);g.uniform1f(u.focus,focus);
     g.uniform1f(u.focal,cam.mm*w/36);
     g.uniform1f(u.radius,radius*(options.dof??1));
     g.uniform1f(u.occlusion,options.ao??1);g.uniform1f(u.grade,options.grade??1);
     g.uniform1f(u.invCount,1/(i+1));g.drawArrays(g.TRIANGLES,0,3)
    }
   }finally{world.useCoverage=coverage;g.bindVertexArray(null);g.bindFramebuffer(g.FRAMEBUFFER,null)}
   return world.canvas
  }
 }
 return Lens
})();
