// A single stratified index follows each path over all shutter slices.
// Owen-style nested permutations preserve dyadic strata and remain stable on
// a random-access seek. The counter banks use wave reductions, then CPU u64.
StructuredBuffer<uint> sobolTable:register(t5);
RWStructuredBuffer<uint4> lightMap:register(u5);
RWStructuredBuffer<uint> counters:register(u6);
struct CineSampler{uint x,salt;};
struct CineCounters{uint4 rays,detail;};
float sample1(CineSampler seq,uint dimension){
 uint bits=sobolTable[seq.x*192u+(dimension%192u)];
 // Each prefix maps bijectively to an output prefix. Reversing the bits
 // lets integer carry chains act only on less significant Sobol digits.
 uint key=hash1(seq.salt^(0xb33fee31u*dimension+0x41c64e6du));
 uint w=reversebits(bits);
 w^=w*0x73a4b9b5u<<1u;w+=key;
 w*=hash1(key+17u)|1u;
 w^=w*0xa291ab5du<<1u;w^=w*0x63df872bu<<1u;
 return min(.99999994,fraction01(reversebits(w)));
}
float2 sample2(CineSampler seq,uint dimension){
 return float2(sample1(seq,dimension),sample1(seq,dimension+1));
}
float2 unitDisk(float2 q){
 float s,c;sincos(2.*pi*q.x,s,c);
 return sqrt(max(0.,q.y))*float2(c,s);
}
float3 fromLocal(float3 n,float3 q){float3 t=baseX(n);return q.x*t+q.y*cross(n,t)+q.z*n;}
float3 cosineSample(float3 n,float2 u){
 float2 a=unitDisk(u);return fromLocal(n,float3(a,sqrt(saturate(1.-u.y))));
}
float3 capSample(float3 axis,float cosEdge,float2 u){
 float z=lerp(1.,cosEdge,u.y),r=sqrt(saturate(1.-z*z));
 float s,c;sincos(u.x*2.*pi,s,c);
 return fromLocal(axis,float3(r*c,r*s,z));
}
float coneArea(float edge){return 2.*pi*max(1.e-7,1.-edge);}
float misWeight(float a,float b){
 float f=b/max(1.e-12,a);return rcp(1.+f*f);
}
float fifth(float a){float b=a*a;return b*b*a;}
float3 safeNorm(float3 v,float3 other){
 float l=dot(v,v);return l>1.e-18?v*rsqrt(l):other;
}
float3 softClip(float3 c,float maxL){
 float y=lum(max(0.,c));
 if(y<=maxL)return c;
 float l=maxL+(y-maxL)/(1.+(y-maxL)/maxL);
 return c*l/y;
}
bool maForBudget(float kind){return kind==2.||kind==3.||kind==6.||kind==9.||kind>=11.;}
void cineCamera(uint2 xy,CineSampler seq,out float3 pos,out float3 dir){
 float3 f=normalize(aimFocus.xyz-eyeMm.xyz),u=normalize(cross(f,float3(0,0,1))),v=cross(u,f);
 float2 p=(float2(xy)+sample2(seq,0u)-.5*float2(width,height))*(36./(width*eyeMm.w));
 pos=eyeMm.xyz;dir=f+p.x*u-p.y*v;
 if(fillAperture.w>0.){
  // Uniform aperture, sampled on eight equal-area triangles. The pupil
  // shifts the world-space ray origin, without blurring a finished picture.
  float2 a=sample2(seq,2u);
  float blade=floor(a.x*8.);float q=frac(a.x*8.);
  float phase=pi*(.125+.25*blade);
  float2 P=float2(cos(phase),sin(phase));
  float2 Q=.70710678*float2(P.x-P.y,P.y+P.x);
  float2 uv=sqrt(a.y)*lerp(P,Q,q)*fillAperture.w;
  float3 shift=u*uv.x+v*uv.y;
  pos+=shift;dir-=shift/aimFocus.w;
 }
 dir=normalize(dir);
}
uint bucket(uint2 p){return (((p.x>>3)+p.y*167u)&511u)*16u;}
void cineStore(uint2 p,CineCounters x){
 uint4 a=WaveActiveSum(x.rays),b=WaveActiveSum(x.detail);
 if(WaveIsFirstLane()){
  uint k=bucket(p);
  InterlockedAdd(counters[k],a.x);InterlockedAdd(counters[k+1],a.y);
  InterlockedAdd(counters[k+2],a.z);
  if(a.w)InterlockedAdd(counters[k+3],a.w);
  if(b.x)InterlockedAdd(counters[k+4],b.x);
  if(b.y)InterlockedAdd(counters[k+5],b.y);
  if(b.z)InterlockedAdd(counters[k+6],b.z);
  if(b.w)InterlockedAdd(counters[k+7],b.w);
 }
}
void cineClear(uint2 p){
 uint side=uint(emitTable[0].z);
 if(!(flags&2u)&&p.x<128u&&p.y<64u)counters[128u*p.y+p.x]=0;
 if(all(p<side))lightMap[p.x+side*p.y]=0;
}
float3 offsetOrigin(float3 p,float3 n){
 return p+n*max(.00019,3.e-6*max(abs(p.x),max(abs(p.y),abs(p.z))));
}
// The first opaque blocker terminates the query. Glass, crest membranes
// and shallow water transmit light instead of casting fully black shadows.
float3 visibility(float3 p,float3 l,float len){
 RayDesc r;r.Origin=p;r.Direction=l;r.TMin=.00012;r.TMax=max(.00013,len);
 float3 tr=1.;
 RayQuery<RAY_FLAG_ACCEPT_FIRST_HIT_AND_END_SEARCH> q;
 q.TraceRayInline(world,RAY_FLAG_NONE,1,r);
 while(q.Proceed())if(q.CandidateType()==CANDIDATE_NON_OPAQUE_TRIANGLE){
  Vertex v=vertices[ids[3*packetID(q.CandidateGeometryIndex(),q.CandidatePrimitiveIndex())]];
  uint k=v.surface>>28;
  if(k==3u)tr*=.958*lerp(1.,saturate(unpackRGB(v.rgb)),.21);
  else if(k==2u)tr*=float3(.762,.906,.94);
  else if(k==6u)tr*=float3(.866,.921,.936);
  else if(k!=5u)q.CommitNonOpaqueTriangleHit();
 }
 return q.CommittedStatus()==COMMITTED_TRIANGLE_HIT?0.:tr;
}
float3 shadowRay(float3 p,float3 d,float len,uint depth,inout CineCounters x){
 x.rays.z++;x.detail.y+=depth>0u?1u:0u;
 return visibility(p,d,len);
}


// Pinhole Z is sampled at the centre of the final (centre-time) subframe.
// Keep defocus, edge coverage and shutter blur out of the compositing depth.
RWStructuredBuffer<float4> linearPlane:register(u7);
void archivePixel(uint2 xy,uint idx,float3 hdrValue){
 float3 f=normalize(aimFocus.xyz-eyeMm.xyz);
 float3 u=normalize(cross(f,float3(0,0,1))),v=cross(u,f);
 float2 uv=(float2(xy)+.5-.5*float2(width,height))*(36./(width*eyeMm.w));
 RayDesc r;r.Origin=eyeMm.xyz;r.Direction=normalize(f+u*uv.x-v*uv.y);
 r.TMin=.00011;r.TMax=farAway;
 RayQuery<RAY_FLAG_FORCE_OPAQUE> z;
 z.TraceRayInline(world,RAY_FLAG_NONE,1,r);while(z.Proceed()){}
 float distanceZ=z.CommittedStatus()==COMMITTED_TRIANGLE_HIT?z.CommittedRayT()*dot(f,r.Direction):farAway;
 linearPlane[idx]=float4(all(isfinite(hdrValue))?max(0.,hdrValue):0.,distanceZ);
 InterlockedAdd(counters[bucket(xy)+13u],1u);
}
