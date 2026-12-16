// Generic Z-up camera for the editor. All project triangles are in groups 1..3.
// The masked first group is a private metadata block, never visible to rays.
RaytracingAccelerationStructure world:register(t0);
struct Vertex{float3 p;float3 n;uint material;};
struct Surface{float3 color;float rough;float metal,emission,kind,pad;};
StructuredBuffer<Vertex> vertices:register(t1);
StructuredBuffer<Surface> materials:register(t2);
RWStructuredBuffer<float4> beauty:register(u0);
RWStructuredBuffer<float4> guide:register(u1);
RWStructuredBuffer<float4> alternate:register(u2);
RWStructuredBuffer<uint> outputPixels:register(u3);
RWStructuredBuffer<float4> albedo:register(u4);
cbuffer Frame:register(b0){
 uint width,height,firstSample,batch;
 uint totalSamples,maxDepth,mode,phase;
 float seconds,reservedX,exposure,wind;
 uint pass,passCount,seed,waterCols;
 uint cameraMode,rangeWidth,rangeHeight,reserved;
};
static const float pi=3.14159265,farAway=1500.;
float lum(float3 c){return dot(c,float3(.2126,.7152,.0722));}
uint hash1(uint v){
 v^=v>>16;v*=0x7feb352d;v^=v>>15;v*=0x846ca68b;return v^(v>>16);
}
float rng(inout uint seed){seed=hash1(seed+0x9e3779b9);return (float(seed>>8)+.5)/16777216.;}
float3 baseX(float3 n){return normalize(cross(abs(n.z)<.85?float3(0,0,1):float3(0,1,0),n));}
float2 disk(inout uint s){float a=2*pi*rng(s);return sqrt(rng(s))*float2(cos(a),sin(a));}
float3 hemisphere(float3 n,float2 r){float3 x=baseX(n);return r.x*x+r.y*cross(n,x)+sqrt(saturate(1-dot(r,r)))*n;}
struct Hit{float t;float3 n;float3 ng;Surface m;};
Hit intersect(float3 p,float3 d){
 Hit h=(Hit)0;h.t=farAway;
 RayDesc r;r.Origin=p;r.Direction=d;r.TMin=.00023;r.TMax=farAway;
 RayQuery<RAY_FLAG_FORCE_OPAQUE> ray;
 ray.TraceRayInline(world,RAY_FLAG_NONE,1,r);
 while(ray.Proceed()){}
 if(ray.CommittedStatus()==COMMITTED_TRIANGLE_HIT){
  uint i=3*(ray.CommittedInstanceID()+ray.CommittedPrimitiveIndex());
  Vertex a=vertices[i],b=vertices[i+1],c=vertices[i+2];float2 uv=ray.CommittedTriangleBarycentrics();
  h.t=ray.CommittedRayT();
  h.m=materials[a.material];
#ifdef STUDIO_STILL
  if(a.material!=b.material||a.material!=c.material)
    h.m.color+=(materials[b.material].color-h.m.color)*uv.x+(materials[c.material].color-h.m.color)*uv.y;
#endif
  float3 normal=a.n*(1.-uv.x-uv.y)+b.n*uv.x+c.n*uv.y;
  float3 ng=normalize(cross(b.p-a.p,c.p-a.p));
  h.ng=dot(ng,d)>0?-ng:ng;
  if(dot(normal,normal)<1.e-10)normal=ng;
  normal=normalize(normal);
  h.n=dot(h.ng,normal)<0?-normal:normal;
  if(dot(h.n,d)>=0)h.n=h.ng;
 }
 return h;
}
bool blocked(float3 p,float3 d){
 RayDesc r;r.Origin=p;r.Direction=d;r.TMin=.00029;r.TMax=farAway;
#ifdef STUDIO_STILL
 RayQuery<RAY_FLAG_FORCE_NON_OPAQUE | RAY_FLAG_ACCEPT_FIRST_HIT_AND_END_SEARCH> ray;
 ray.TraceRayInline(world,RAY_FLAG_NONE,1,r);
 while(ray.Proceed()){
  if(ray.CandidateType()==CANDIDATE_NON_OPAQUE_TRIANGLE){
   uint k=3*(ray.CandidateInstanceID()+ray.CandidatePrimitiveIndex());
   float material=materials[vertices[k].material].kind;
   if(material!=2&&material!=3)ray.CommitNonOpaqueTriangleHit();
  }
 }
#else
 RayQuery<RAY_FLAG_FORCE_OPAQUE | RAY_FLAG_ACCEPT_FIRST_HIT_AND_END_SEARCH> ray;
 ray.TraceRayInline(world,RAY_FLAG_NONE,1,r);while(ray.Proceed()){}
#endif
 return ray.CommittedStatus()==COMMITTED_TRIANGLE_HIT;
}
void camera(uint2 xy,float2 jitter,out float3 eye,out float3 d){
 Vertex v=vertices[0];float3 aim=v.n;
 eye=v.p;
#ifdef STUDIO_STILL
 float angle=0.;
#else
 float angle=vertices[1].n.y*seconds;
#endif
 float2 local=eye.xy-aim.xy;
 if(angle!=0)eye.xy=aim.xy+local*cos(angle)+float2(-local.y,local.x)*sin(angle);
 float3 front=normalize(aim-eye),side=normalize(cross(front,float3(0,0,1))),up=cross(side,front);
 float2 q=(float2(xy)+jitter-float2(width,height)*.5)*(36./(width*max(8.,vertices[1].n.x)));
 d=normalize(front+q.x*side-q.y*up);
}
float3 sky(float3 d){
 float3 skyTint=lerp(float3(.12,.16,.207),float3(.66,.79,.94),.5+.5*d.z);
 float horizon=exp(-9.*abs(d.z-.07));
 float bar=pow(saturate(dot(d,normalize(float3(.52,-.4,.76)))),68.);
 return (skyTint+.36*horizon+bar*1.8)*vertices[2].n;
}
float3 trace(float3 p,float3 d,inout uint s,out float4 guideV,out float4 guideM){
 float3 radiance=0,weight=1;
 float3 light=normalize(vertices[1].p);
 float3 warm=vertices[2].p;
 guideV=float4(0,0,0,farAway);guideM=0;
 [loop]for(uint k=0;k<maxDepth;k++){
  Hit h=intersect(p,d);
  if(h.t>=farAway){radiance+=weight*sky(d);break;}
  if(k==0){guideV=float4(h.n,h.t);guideM=float4(h.m.color,h.m.kind);}
#ifdef STUDIO_STILL
  if(h.m.kind==2||h.m.kind==3){
    bool water=h.m.kind==2;
    float c=saturate(-dot(d,h.n));
    float reflectance=lerp(water?.021:.046,1.,pow(1.-c,5.));
    float3 transmitted=water?refract(d,h.n,d.z<0.?1./1.333:1.333):d;
    if(dot(transmitted,transmitted)<1e-5)reflectance=1.;
    float chance=reflectance>=1.?1.:clamp(reflectance,.12,.91);
    p+=d*h.t;
    bool mirror=rng(s)<chance;
    if(mirror){
     weight*=reflectance/max(chance,.001);
     d=normalize(reflect(d,h.n));p+=h.ng*.00051;
    }else{
     weight*=lerp(1.,h.m.color,water?.298:.09)*(1.-reflectance)/max(.001,1.-chance);
     d=normalize(transmitted);p-=h.ng*.00051;
    }
    if(dot(d,light)>.998)radiance+=weight*warm*2.;
    continue;
  }
#endif
  p+=d*h.t+h.ng*.00037;
  radiance+=weight*h.m.color*h.m.emission;
  float m=h.m.metal;
  float3 diffuse=h.m.color*(1-m);
  float rough=clamp(h.m.rough,.065,1.);
  float nv=saturate(-dot(h.n,d));
  float3 spec=lerp(.043.xxx,h.m.color,m);
  float3 F=lerp(spec,1.,pow(1-nv,5));
  float3 L=normalize(light+vertices[1].n.z*hemisphere(light,disk(s)));
  float nl=dot(h.n,L);
  if(nl>0&&!blocked(p,L)){
   float3 H=normalize(L-d);
   float nh=saturate(dot(h.n,H)),a2=pow(rough,4);
   float G=(rough+1)*(rough+1)*.125;
   float D=a2/(pi*pow(max(nh*nh*(a2-1.)+1.,.0002),2));
   float3 fres=lerp(spec,1.,pow(1.-saturate(dot(L,H)),5));
   float3 highlight=D*fres/(4*max(.001,(nl*(1-G)+G)*(nv*(1-G)+G)));
   radiance+=weight*warm*nl*(diffuse*(1.-F)/pi+min(highlight,9.));
  }
  if(k+1==maxDepth)break;
  float odds=clamp(.086+lum(F)*.87,.09,.94);
  float2 scatter=disk(s);
  if(rng(s)<odds){
   d=normalize(lerp(reflect(d,h.n),hemisphere(h.n,scatter),rough*rough));
   if(dot(d,h.ng)<=0.)break;
   weight*=F/odds;
  }else{
   d=hemisphere(h.n,scatter);weight*=diffuse*(1-F)/(1.-odds);
  }
  if(k>=2){float keep=clamp(max(weight.r,max(weight.g,weight.b)),.11,.93);
   if(rng(s)>keep)break;weight/=keep;}
 }
 return min(radiance,32.);
}
#ifdef LEARNED_RAYS
#include "adaptive/tile.hlsl"
#endif
[numthreads(8,8,1)]
void main(uint3 id:SV_DispatchThreadID,uint lane:SV_GroupIndex){
 if(id.x>=width||id.y>=height)return;
 uint idx=id.y*width+id.x;
 if(phase==0){
  uint cap=totalSamples;
#ifdef LEARNED_RAYS
  bool full=all((id.xy|7u)<uint2(width,height)) && totalSamples>=12;
  if(full&&firstSample)cap=uint(beauty[idx].w);
  if(firstSample>=cap)return;
#endif
  float3 total=0;
  float low=1.e9,high=0;float4 g=0,m=0;
  [loop]for(uint k=0;k<batch;k++){
   uint n=k+firstSample;
   uint s=hash1(idx+seed)^hash1(n+75899);
   float2 offset=frac(float2(.754877666,.569840296)*(n+.5)+float2(hash1(idx)>>8,hash1(idx+19)>>8)/16777216.);
   float3 p,d;camera(id.xy,offset,p,d);
#ifdef STUDIO_STILL
   if(cameraMode>0){
    float3 aim=vertices[0].n,front=normalize(aim-p),side=normalize(cross(front,float3(0,0,1))),up=cross(side,front);
    float distance=vertices[1].n.y>0.?vertices[1].n.y:length(aim-p);
    float3 pointOnPlane=p+d*distance/max(dot(d,front),1.e-5);
    float2 pupil=disk(s)*min(float(cameraMode)*.000001,1.8);
    p+=pupil.x*side+pupil.y*up;d=normalize(pointOnPlane-p);
   }
#endif
   float4 gn,ma;float3 c=trace(p,d,s,gn,ma);
   if(k==0){g=gn;m=ma;}
   total+=c;high=max(high,lum(c));low=min(low,lum(c));
  }
  if(firstSample==0){
   guide[idx]=g;albedo[idx]=m;
#ifdef LEARNED_RAYS
   if(full&&batch==4)cap=allocateSamples(lane,idx,total*.25,low,high,g,m);
#endif
  }
  beauty[idx]=float4((firstSample>0?beauty[idx].xyz:0)+total/cap,cap);
  return;
 }
#ifdef TILE_FEATURES
 return;
#endif
 if(phase==1){
  bool odd=(pass&1)!=0;float3 center=odd?alternate[idx].xyz:beauty[idx].xyz;
  float4 g=guide[idx],mat=albedo[idx];int stepSize=int(1u<<pass);
  float3 total=0;float sum=0;float level=log2(.06+lum(center));
  [loop]for(int j=-2;j<=2;j++)[loop]for(int i=-2;i<=2;i++){
   int2 q=clamp(int2(id.xy)+stepSize*int2(i,j),0,int2(width-1,height-1));
   uint k=q.y*width+q.x;float4 v=guide[k],a=albedo[k];if(mat.w!=a.w)continue;
   float3 col=odd?alternate[k].xyz:beauty[k].xyz;
   float normal=g.w>1400?1.:pow(saturate(dot(g.xyz,v.xyz)),48);
   float delta=abs(g.w-v.w)/(.003+stepSize*.014*min(v.w,g.w));
   float importance=.365+1.32/sqrt(float(max(4.,beauty[idx].w)));
   float w=normal*exp(-.43*(i*i+j*j)-delta-10.*length(mat.rgb-a.rgb)-abs(level-log2(.06+lum(col)))/importance);
   total+=w*col;sum+=w;
  }
  float4 rgba=float4(lerp(center,total/max(.0001,sum),sum>.0?.811:0),beauty[idx].w);
  if(odd)beauty[idx]=rgba;else alternate[idx]=rgba;
  return;
 }
 float3 rgb=exposure*((passCount&1)?alternate[idx].rgb:beauty[idx].rgb);
 float v=lum(rgb);rgb=rgb*(1.+v*.063)/(1.+v);
 rgb=lerp(rgb,min(1.,lum(rgb)).xxx,saturate(.55*(max(rgb.x,max(rgb.y,rgb.z))-1.)));
 uint3 c=uint3(255.*saturate(lerp(12.92*rgb,1.055*pow(max(0,rgb),1./2.4)-.055,step(.0031308,rgb)))+.5);
 outputPixels[idx]=c.x|(c.y<<8)|(c.z<<16)|0xff000000;
}
