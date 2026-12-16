// The inactive colour plane is scratch space only after denoising. A soft
// knee in scene-linear radiance feeds three separate halo scales.
uint2 lensSize(uint scale){return (uint2(width,height)+scale-1)/scale;}
uint lensBase(uint stepSize){return stepSize==4?0:stepSize==16?lensSize(4).x*lensSize(4).y:
 lensSize(4).x*lensSize(4).y+lensSize(16).x*lensSize(16).y;}
float3 lensRead(int2 p,uint stepSize){
 int2 sz=(int2)lensSize(stepSize);
 int2 q=clamp(p,0,sz-1);
 uint key=lensBase(stepSize)+q.x+q.y*sz.x;
 if((passCount&1)!=0)return beauty[key].rgb;
 return alternate[key].rgb;
}
void lensReduce(uint2 id,uint stepSize){
 uint2 dims=lensSize(stepSize);
 if(any(id>=dims))return;
 float3 light=0;
 [unroll]for(int y=0;y<4;y++)[unroll]for(int x=0;x<4;x++){
   int2 pix=4*id+uint2(x,y);
   if(stepSize==4){
    int2 ij=min(pix,int2(width,height)-1);
    float3 col=min(12.,pixel(ij.x+ij.y*width));
    float peak=lum(col)*exposure;
    light+=col*(smoothstep(.74,1.43,peak)*max(0.,peak-.737)/max(.001,peak));
   }else light+=lensRead(pix,stepSize/4);
 }
 uint slot=lensBase(stepSize)+id.x+id.y*dims.x;
 if((passCount&1)!=0)beauty[slot]=float4(light/16.,0);
 else alternate[slot]=float4(light/16.,0);
}
// Quadratic B-spline reconstruction gives a continuous first derivative when a
// highlight crosses a cell boundary. No per-frame randomised taps.
float3 glowAt(uint2 id,uint stepSize){
 float2 pos=(float2(id)+.5)/stepSize;
 int2 m=int2(floor(pos));float2 d=frac(pos)-.5;
 float2 a=.5*(.5-d)*(.5-d),b=.75-d*d,c=.5*(.5+d)*(.5+d);
 float3 wx=float3(a.x,b.x,c.x),wy=float3(a.y,b.y,c.y),total=0;
 [unroll]for(int j=0;j<3;j++)[unroll]for(int i=0;i<3;i++){
  total+=wx[i]*wy[j]*lensRead(m+int2(i,j)-1,stepSize);
 }
 return total;
}
float3 opticalGlow(uint2 id){
 return .221*glowAt(id,4)+.427*glowAt(id,16)+.709*glowAt(id,64);
}
// A conservative per-tile visibility list rejects atmospheric particles well
// outside the pixel cone. Sorting by vertex index keeps sums deterministic.
groupshared uint fogSet[12];
void buildFogSet(uint2 pixelID,uint lane){
 if(lane<12)fogSet[lane]=0;
 GroupMemoryBarrierWithGroupSync();
 float3 f=normalize(aimFocus.xyz-eyeMm.xyz);
 float3 right=normalize(cross(f,float3(0,0,1))),up=cross(right,f);
 float scale=36./(width*eyeMm.w);
 float2 uv=(float2(pixelID&~7u)+4.-.5*float2(width,height))*scale;
 float3 d=normalize(f+uv.x*right-uv.y*up);
 uint count=min((uint)ordinal.y,384u);
 [loop]for(uint i=lane;i<count;i+=64){
  Vertex v=vertices[format.z-1-i];float3 dp=v.p-eyeMm.xyz;
  float r=asfloat(v.normal),k=dot(dp,d);
  float margin=r+length(dp)*scale*6.02;
  float3 delta=dp-k*d;
  if(k+margin>=0.&&dot(delta,delta)<=margin*margin)InterlockedOr(fogSet[i>>5],1u<<(i&31));
 }
 GroupMemoryBarrierWithGroupSync();
}

