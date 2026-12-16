// Shared mesh buffers come from E.Renderer. Each instance uses three affine rows
// and a material vec4. A static stream and a pose stream can share geometry.
'use strict';
class InstanceStream {
  constructor(renderer, fixed=false) {
    this.renderer=renderer; this.g=renderer.g; this.fixed=fixed;
    this.groups=new Map(); this.count=0; this.submissions=0;
  }
  group(mesh) {
    const g=this.g, base=this.renderer.meshEntry(mesh), vao=g.createVertexArray();
    g.bindVertexArray(vao);g.bindBuffer(g.ARRAY_BUFFER,base.buffer);
    for(let i=0;i<2;i++){
      g.enableVertexAttribArray(i);g.vertexAttribPointer(i,3,g.FLOAT,false,24,i*12);
    }
    if(base.index)g.bindBuffer(g.ELEMENT_ARRAY_BUFFER,base.index);
    const buffer=g.createBuffer();g.bindBuffer(g.ARRAY_BUFFER,buffer);
    for(let i=0;i<4;i++){
      g.enableVertexAttribArray(i+3);g.vertexAttribPointer(i+3,4,g.FLOAT,false,64,i*16);
      g.vertexAttribDivisor(i+3,1);
    }
    const slot={base,vao,buffer,used:0,data:new Float32Array(16*64)};
    this.groups.set(mesh,slot);return slot;
  }
  add(mesh,m,rgb,style=0) {
    const slot=this.groups.get(mesh)||this.group(mesh),i=16*slot.used++;
    if(i>=slot.data.length){const a=new Float32Array(i*2);a.set(slot.data);slot.data=a;}
    const b=slot.data; this.count++;
    b[i]=m[0];b[i+1]=m[4];b[i+2]=m[8];b[i+3]=m[12];
    b[i+4]=m[1];b[i+5]=m[5];b[i+6]=m[9];b[i+7]=m[13];
    b[i+8]=m[2];b[i+9]=m[6];b[i+10]=m[10];b[i+11]=m[14];
    b[i+12]=rgb[0];b[i+13]=rgb[1];b[i+14]=rgb[2];b[i+15]=style;
  }
  reset(){for(const slot of this.groups.values())slot.used=0;this.count=0;}
  commit(){
    const g=this.g;
    for(const s of this.groups.values())if(s.used){
      g.bindBuffer(g.ARRAY_BUFFER,s.buffer);
      g.bufferData(g.ARRAY_BUFFER,s.data,this.fixed?g.STATIC_DRAW:g.STREAM_DRAW,0,s.used*16);
    }
  }
  draw(){
    const g=this.g;this.submissions=0;
    for(const s of this.groups.values())if(s.used){
      g.bindVertexArray(s.vao);const e=s.base;this.submissions++;
      if(e.index)g.drawElementsInstanced(g.TRIANGLES,e.count,e.indexType,0,s.used);
      else g.drawArraysInstanced(g.TRIANGLES,0,e.count,s.used);
    }
  }
  dispose(){for(const s of this.groups.values()){this.g.deleteVertexArray(s.vao);this.g.deleteBuffer(s.buffer);}this.groups.clear();}
}
