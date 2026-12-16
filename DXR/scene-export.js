'use strict';
// Serializes evaluated engine triangles and normals in world space for a native
// DXR scene. The caller assigns material and motion groups and writes the bytes.
function exportRayMesh(node, material, transformGroup, decalMask) {
  const geo = node.geo, world = node.world;
  const inv = new DOMMatrix(world).inverse().toFloat32Array();
  const triangles = [];
  // Bake alpha-tested lettering to a tiny mesh at export time. Only the four
  // postcard decals need this path; rays and shadows then share the same cutout.
  if (decalMask) {
    const ctx = decalMask.getContext('2d'), w=decalMask.width, h=decalMask.height;
    const pixels=ctx.getImageData(0,0,w,h).data;
    const p00=geo.slice(30,33), p10=geo.slice(12,15), p01=geo.slice(0,3);
    function vertex(x,y) {
      for(let k=0;k<3;k++)triangles.push(p00[k]+(p10[k]-p00[k])*x/w+(p01[k]-p00[k])*y/h);
      triangles.push(...geo.slice(3,6));
    }
    for(let y=0;y<h;y++)for(let x=0;x<w;) {
      if(pixels[4*(y*w+x)+3]<127){x++;continue;}
      const start=x++;while(x<w&&pixels[4*(y*w+x)+3]>=127)x++;
      vertex(start,y); vertex(x,y); vertex(x,y+1);
      vertex(start,y); vertex(x,y+1); vertex(start,y+1);
    }
  }
  const src=decalMask?triangles:geo;
  const buffer=new ArrayBuffer(src.length/6*28), f=new Float32Array(buffer), u=new Uint32Array(buffer);
  for(let i=0,j=0;i<src.length;i+=6,j+=7) {
    const [x,y,z,nx,ny,nz]=src.subarray?src.subarray(i,i+6):src.slice(i,i+6);
    for(let k=0;k<3;k++) {
      f[j+k]=world[k]*x+world[4+k]*y+world[8+k]*z+world[12+k];
      f[j+3+k]=inv[k*4]*nx+inv[k*4+1]*ny+inv[k*4+2]*nz;
    }
    const len=Math.hypot(f[j+3],f[j+4],f[j+5])||1;
    for(let k=3;k<6;k++)f[j+k]/=len;
    u[j+6]=material;
  }
  return {buffer, transformGroup};
}
