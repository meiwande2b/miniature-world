'use strict';
// Each sample is a fresh scene evaluation. No history buffer is shared across frames or seeks.
// The input scene shades to sRGB. Resolve both the pixel footprint and shutter in linear light.
class FilmAA {
  constructor(gl) {
    this.gl=gl;this.vao=gl.createVertexArray();
    function link(fragment){
      const p=gl.createProgram();
      for(const [type,src] of [[gl.VERTEX_SHADER,'void main(){vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);gl_Position=vec4(2.*p-1.,0.,1.);}'],[gl.FRAGMENT_SHADER,fragment]]){
        const s=gl.createShader(type);gl.shaderSource(s,'#version 300 es\nprecision highp float;precision highp int;\n'+src);
        gl.compileShader(s);if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(s));
        gl.attachShader(p,s);gl.deleteShader(s);
      }
      gl.linkProgram(p);if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(p));return p;
    }
    const transfer=`vec3 linear(vec3 c){return mix(c/12.92,pow((c+.055)/1.055,vec3(2.4)),step(.04045,c));}
      vec3 srgb(vec3 c){return mix(c*12.92,1.055*pow(c,vec3(1./2.4))-.055,step(.0031308,c));}`;
    this.reduce=link(transfer+`uniform sampler2D src;uniform int scale;out vec4 color;
      void main(){ivec2 p=ivec2(gl_FragCoord.xy)*scale;vec3 c=linear(texelFetch(src,p,0).rgb);
        if(scale==2)c=(c+linear(texelFetch(src,p+ivec2(1,0),0).rgb)+linear(texelFetch(src,p+ivec2(0,1),0).rgb)+linear(texelFetch(src,p+ivec2(1,1),0).rgb))*.25;
        color=vec4(srgb(c),1.);}`);
    this.combine=link(transfer+`uniform sampler2D a,b,c,d;out vec4 color;
      void main(){ivec2 p=ivec2(gl_FragCoord.xy);vec3 s=linear(texelFetch(a,p,0).rgb)+linear(texelFetch(b,p,0).rgb)+linear(texelFetch(c,p,0).rgb)+linear(texelFetch(d,p,0).rgb);
        color=vec4(srgb(s*.25),1.);}`);
    this.scaleLoc=gl.getUniformLocation(this.reduce,'scale');gl.useProgram(this.reduce);gl.uniform1i(gl.getUniformLocation(this.reduce,'src'),0);
    gl.useProgram(this.combine);['a','b','c','d'].forEach((n,i)=>gl.uniform1i(gl.getUniformLocation(this.combine,n),i));
  }
  allocate(w,h,scale) {
    const g=this.gl;
    if(this.w===w&&this.h===h&&this.scale===scale)return;
    this.releaseTargets();
    const W=w*scale,H=h*scale;
    if(Math.max(W,H)>Math.min(g.getParameter(g.MAX_TEXTURE_SIZE),g.getParameter(g.MAX_RENDERBUFFER_SIZE)))throw Error('抗锯齿目标超过设备尺寸');
    this.w=w;this.h=h;this.scale=scale;this.fbs=[];this.textures=[];this.rbs=[];
    const fb=()=>{const f=g.createFramebuffer();this.fbs.push(f);g.bindFramebuffer(g.FRAMEBUFFER,f);return f;};
    const check=()=>{if(g.checkFramebufferStatus(g.FRAMEBUFFER)!==g.FRAMEBUFFER_COMPLETE)throw Error('抗锯齿帧缓冲不完整');};
    const texture=(width,height)=>{
      const f=fb(),t=g.createTexture();this.textures.push(t);g.bindTexture(g.TEXTURE_2D,t);
      g.texStorage2D(g.TEXTURE_2D,1,g.RGBA8,width,height);g.texParameteri(g.TEXTURE_2D,g.TEXTURE_MIN_FILTER,g.NEAREST);g.texParameteri(g.TEXTURE_2D,g.TEXTURE_MAG_FILTER,g.NEAREST);
      g.framebufferTexture2D(g.FRAMEBUFFER,g.COLOR_ATTACHMENT0,g.TEXTURE_2D,t,0);check();return {f,t};
    };
    this.source=texture(W,H);this.samples=Array.from({length:4},()=>texture(w,h));
    this.drawTarget=fb();
    const supported=g.getInternalformatParameter(g.RENDERBUFFER,g.RGBA8,g.SAMPLES);
    const depths=g.getInternalformatParameter(g.RENDERBUFFER,g.DEPTH_COMPONENT24,g.SAMPLES);
    this.coverage=Math.max(0,...Array.from(supported).filter(x=>x<=4&&depths.includes(x)));
    for(const [format,attachment] of [[g.RGBA8,g.COLOR_ATTACHMENT0],[g.DEPTH_COMPONENT24,g.DEPTH_ATTACHMENT]]){
      const r=g.createRenderbuffer();this.rbs.push(r);g.bindRenderbuffer(g.RENDERBUFFER,r);
      g.renderbufferStorageMultisample(g.RENDERBUFFER,this.coverage,format,W,H);g.framebufferRenderbuffer(g.FRAMEBUFFER,attachment,g.RENDERBUFFER,r);
    }check();g.bindFramebuffer(g.FRAMEBUFFER,null);
  }
  releaseTargets(){
    const g=this.gl;for(const f of this.fbs||[])g.deleteFramebuffer(f);
    for(const t of this.textures||[])g.deleteTexture(t);for(const r of this.rbs||[])g.deleteRenderbuffer(r);
    this.fbs=[];this.textures=[];this.rbs=[];this.w=0;
  }
  draw(w,h,seconds,shutter,render,scale=2,live=false){
    const g=this.gl;this.allocate(w,h,scale);const W=w*scale,H=h*scale;
    const offsets=live?[[-.25,-.25],[.25,.25]]:[[-.375,-.125],[.125,-.375],[-.125,.375],[.375,.125]];
    for(let i=0;i<offsets.length;i++){
      const [x,y]=offsets[i];
      render({fb:this.drawTarget,w:W,h:H,dx:2*x/W,dy:2*y/H,time:seconds+shutter*((i+.5)/offsets.length-.5)});
      g.bindFramebuffer(g.READ_FRAMEBUFFER,this.drawTarget);g.bindFramebuffer(g.DRAW_FRAMEBUFFER,this.source.f);
      g.blitFramebuffer(0,0,W,H,0,0,W,H,g.COLOR_BUFFER_BIT,g.NEAREST);
      g.bindFramebuffer(g.FRAMEBUFFER,this.samples[i].f);g.viewport(0,0,w,h);g.disable(g.DEPTH_TEST);g.disable(g.BLEND);
      g.bindVertexArray(this.vao);g.useProgram(this.reduce);g.uniform1i(this.scaleLoc,scale);g.activeTexture(g.TEXTURE0);g.bindTexture(g.TEXTURE_2D,this.source.t);g.drawArrays(g.TRIANGLES,0,3);
    }
    g.bindFramebuffer(g.FRAMEBUFFER,null);g.viewport(0,0,w,h);g.useProgram(this.combine);
    for(let i=0;i<4;i++){g.activeTexture(g.TEXTURE0+i);g.bindTexture(g.TEXTURE_2D,this.samples[i%offsets.length].t);}
    g.drawArrays(g.TRIANGLES,0,3);g.activeTexture(g.TEXTURE0);
  }
  dispose(){const g=this.gl;this.releaseTargets();g.deleteVertexArray(this.vao);g.deleteProgram(this.reduce);g.deleteProgram(this.combine);}
}
