// Indexed frame submitted by Miniature World. Geometry and authored camera are
// in metres, radiance, albedo and the image filter operate in linear light.
RaytracingAccelerationStructure world:register(t0);
struct Vertex{float3 p;uint normal;uint rgb;uint surface;};
StructuredBuffer<Vertex> vertices:register(t1);
StructuredBuffer<uint> ids:register(t2);
StructuredBuffer<uint> maps:register(t3);
RWStructuredBuffer<float4> beauty:register(u0);
RWStructuredBuffer<float4> guide:register(u1);
RWStructuredBuffer<float4> alternate:register(u2);
RWStructuredBuffer<uint> pixels:register(u3);
RWStructuredBuffer<float4> albedo:register(u4);
cbuffer Frame:register(b0){
 uint width,height,firstSample,batch;
 uint totalSamples,maxDepth,phase,pass;
 uint passCount,seed,flags,reserved;
};
cbuffer Stage:register(b1){
 uint4 format,options;
 float4 eyeMm,aimFocus,lightRadius,keyExposure,fillAperture,skyLowFog,skyHighFloor;
 float4 hazeVignette,rimAxis,rim,groundRough,toneSat,grade,ordinal;
 float4 lamps[16];
};
#define exposure keyExposure.w
static const float pi=3.14159265359,farAway=1500.;
float lum(float3 c){return dot(c,float3(.2126,.7152,.0722));}
uint hash1(uint v){v^=v>>16;v*=0x7feb352d;v^=v>>15;v*=0x846ca68b;return v^(v>>16);}
float fraction01(uint x){return (float(x>>8)+.5)/16777216.;}
float rng(inout uint s){s=hash1(s+0x9e3779b9);return fraction01(s);}
float3 baseX(float3 n){return normalize(cross(abs(n.z)<.85?float3(0,0,1):float3(0,1,0),n));}
float2 disk(inout uint s){float a=2*pi*rng(s);return sqrt(rng(s))*float2(cos(a),sin(a));}
float3 hemi(float3 n,float2 q){float3 x=baseX(n);return q.x*x+q.y*cross(n,x)+sqrt(saturate(1-dot(q,q)))*n;}
float3 unpackN(uint v){
 float2 a=float2(v&65535,v>>16)/32767.5-1.;
 float3 d=float3(a,1.-abs(a.x)-abs(a.y));
 if(d.z<0)d.xy=(1.-abs(a.yx))*lerp(-1.,1.,step(0.,a));
 return normalize(d);
}
float2 unpackUV(uint v){return float2(v&16383,(v>>14)&16383)/16383.;}
float3 unpackRGB(uint v){
 float3 c=float3(v&1023,(v>>10)&1023,(v>>20)&1023)*(2./1023.);
 return c*c;
}
float3 sky(float3 d){
 float t=saturate(.5+.5*d.z);
 float3 y=lerp(skyLowFog.rgb,skyHighFloor.rgb,pow(t,1.42));
 float l=pow(saturate(dot(d,lightRadius.xyz)),87.);
 return y*.21+fillAperture.rgb*(.28+1.31*t)+l*keyExposure.rgb*.61;
}
// Sun and soft panels are sampled explicitly. Reflected paths see diffuse sky
// energy, not the display background plus a second direct sun.
float3 skylight(float3 d){
 float f=.5+.5*d.z;
 float3 indirect=lerp(fillAperture.rgb,.98*lum(fillAperture.rgb).xxx,.181);
 float3 low=indirect*float3(.456,.329,.249);
 if(ordinal.z==3.)low=indirect*float3(.19,.17,.31);
 return lerp(low,.71*indirect,f)+skyLowFog.rgb*.049;
}
float3 backdrop(float3 d){
 // Soft horizonless cyclorama. Blend out the real floor only behind the set.
 float3 F=normalize(aimFocus.xyz-eyeMm.xyz);
 float t=smoothstep(-.258,.34,d.z-F.z);
 float hot=pow(max(0.,dot(d,F)),17.6);
 return lerp(skyLowFog.rgb*.531+.24*groundRough.rgb,skyHighFloor.rgb*.592,t)+hot*float3(.014,.018,.021);
}
float noise2(float2 xy){
 int2 p=int2(floor(xy));
 return fraction01(hash1(uint(p.x)*1597334677u^uint(p.y)*3812015801u));
}
struct Hit{float t;float3 n;float3 ng;float3 c;float rough,metal,emission;uint kind;
#ifdef CINEMA
 uint primitive;float3 originalN;float coat;
#endif
};
#include "surfaces.hlsl"
#ifdef CINEMA
StructuredBuffer<float4> emitTable:register(t4);
uint packetID(uint geometryID,uint localID){return localID+geometryID*uint(emitTable[3].x);}
#endif
Hit intersect(float3 p,float3 d,bool first){
 Hit h=(Hit)0;h.t=farAway;
 RayDesc r;r.Origin=p;r.Direction=d;r.TMin=.00011;r.TMax=farAway;
 RayQuery<RAY_FLAG_FORCE_OPAQUE> ray;
 ray.TraceRayInline(world,RAY_FLAG_NONE,1,r);while(ray.Proceed()){}
 if(ray.CommittedStatus()==COMMITTED_TRIANGLE_HIT){
#ifdef CINEMA
  uint i=3u*packetID(ray.CommittedGeometryIndex(),ray.CommittedPrimitiveIndex());
#else
  uint i=3*ray.CommittedPrimitiveIndex();
#endif
  Vertex a=vertices[ids[i]],b=vertices[ids[i+1]],c=vertices[ids[i+2]];
  float2 uv=ray.CommittedTriangleBarycentrics();float f=1.-uv.x-uv.y;
  h.t=ray.CommittedRayT();
  float3 ng=normalize(cross(b.p-a.p,c.p-a.p));h.ng=dot(ng,d)>0?-ng:ng;
  float3 n=unpackN(a.normal)*f+unpackN(b.normal)*uv.x+unpackN(c.normal)*uv.y;
  n=dot(n,n)>.00001?normalize(n):ng;
  h.n=dot(h.ng,n)<0?-n:n;if(dot(h.n,d)>=-.00001)h.n=h.ng;
  h.c=unpackRGB(a.rgb)*f+unpackRGB(b.rgb)*uv.x+unpackRGB(c.rgb)*uv.y;
  uint v=a.surface;
  h.rough=max(.054,float(v&255)/255.);
  h.metal=float((v>>8)&255)/255.;
  float e=float((v>>16)&4095)*(8./4095.);h.emission=e*e;
  h.kind=v>>28;
  if(format.y==3u&&(a.rgb&0x80000000u)){
   h.c=texColor(a,b,c,float3(f,uv),h.kind);
  }
#ifdef CINEMA
  h.primitive=i/3;h.originalN=n;
  if(h.kind==15){
   uint cls=(v>>24)&15u;
   h.coat=(cls==4u||cls==8u)?.265:cls==3u?.07:0.;
  }
#endif
  if(h.kind==10){
   float2 st=unpackUV(a.surface)*f+unpackUV(b.surface)*uv.x+unpackUV(c.surface)*uv.y;
   float band=abs(.5-st.x+.323*(st.y-.5));
   float border=min(min(st.x,1.-st.x)/.03,min(st.y,1.-st.y)/.05);
   if(band<.08||border<1.)h.c=float3(.851,.315,.03);
   else if(band<.11||abs(band-.301)<.025)h.c=float3(.883,.819,.59);
   h.rough=.737;h.metal=.02;h.emission=0.;
  }
  if(h.kind==15)finishMaterial(h,a,b,c,float3(f,uv),first);
  else if(h.kind==7){
   float3 xyz=p+d*h.t;
   float grain=.81+.124*noise2(xyz.xy*64.)+.117*noise2(xyz.xy*float2(3.1,141.));
   h.c*=grain;
  }
  if(h.kind==1){
   float2 xy=p.xy+d.xy*h.t;
   float r=length(xy-aimFocus.xy);
   float2 tiles=xy*.444+float2(.115,.539);
   float2 edge=abs(frac(tiles+.5)-.5);
   float variation=.885+.13*noise2(tiles)+.101*noise2(xy*81.7);
   variation*=.798+.202*smoothstep(.0006,.0029,min(edge.x,edge.y));
   if(skyHighFloor.w==1.){float2 g=abs(frac(xy*2.+.5)-.5);variation=1.+.44*(1.-smoothstep(.002,.009,min(g.x,g.y)));}
   if(skyHighFloor.w==2.)variation=.201;
#ifdef CINEMA
   h.c=groundRough.xyz*variation;
   if(skyHighFloor.w==3.){h.coat=.74;h.c*=.63;}
#else
   h.c=groundRough.xyz*variation*lerp(.58,1.,exp(-.078*r*r));
#endif
   h.rough=groundRough.w;
  }
 }
 return h;
}
bool shadow(float3 p,float3 l,float distance){
 RayDesc r;r.Origin=p;r.Direction=l;r.TMin=.00013;r.TMax=max(.0002,distance);
 RayQuery<RAY_FLAG_FORCE_NON_OPAQUE | RAY_FLAG_ACCEPT_FIRST_HIT_AND_END_SEARCH> q;
 q.TraceRayInline(world,RAY_FLAG_NONE,1,r);
 while(q.Proceed())if(q.CandidateType()==CANDIDATE_NON_OPAQUE_TRIANGLE){
  uint k=vertices[ids[3*q.CandidatePrimitiveIndex()]].surface>>28;
  if(k!=2&&k!=3&&k!=5&&k!=6)q.CommitNonOpaqueTriangleHit();
 }
 return q.CommittedStatus()==COMMITTED_TRIANGLE_HIT;
}
float3 direct(Hit h,float3 V,float3 L,float3 base){
 float nl=dot(h.n,L),nv=max(.001,dot(h.n,V));
 if(nl<.0001)return 0;
 float3 H=normalize(V+L);
 float nh=saturate(dot(h.n,H)),a2=pow(h.rough,4);
 float G=(h.rough+1)*(h.rough+1)*.125;
 float D=a2/(pi*pow(max(nh*nh*(a2-1.)+1.,.0002),2));
 float3 F=lerp(base,1.,pow(1.-saturate(dot(L,H)),5));
 float3 S=D*F/(4*max(.001,(nl*(1-G)+G)*(nv*(1-G)+G)));
 return nl*(h.c*(1.-h.metal)*(1.-F)/pi+min(S,10.));
}
void camera(uint2 xy,float2 jitter,uint sampleID,uint idx,out float3 p,out float3 d){
 p=eyeMm.xyz;float3 front=normalize(aimFocus.xyz-p);
 float3 side=normalize(cross(front,float3(0,0,1))),up=cross(side,front);
 float2 q=(float2(xy)+jitter-float2(width,height)*.5)*(36./(float(width)*eyeMm.w));
 d=front+q.x*side-q.y*up;
 if(fillAperture.w>0.){
  // A shifted low-discrepancy lens sequence reduces noise around a defocused
  // high-contrast edge, even when the predictor early-outs after a few paths.
  float2 xi=frac(float2(.569840291,.754877666)*(sampleID+.5)+float2(fraction01(hash1(idx+301)),fraction01(hash1(idx+879))));
  float2 z=sqrt(xi.y)*float2(sin(2.*pi*xi.x),cos(2.*pi*xi.x))*fillAperture.w;
  float3 shift=z.x*side+z.y*up;
  p+=shift;d-=shift/aimFocus.w;
 }
 d=normalize(d);
}

#ifdef CINEMA
#include "cinema_ray.hlsl"
#else
float3 trace(float3 p,float3 d,inout uint s,out float4 gv,out float4 gc){
 float3 col=0,beta=1;
 float3 L=normalize(lightRadius.xyz);
 gv=float4(0,0,0,farAway);gc=0;
 int lampCount=clamp(int(grade.z),0,8);
 float mist=0,cyclo=0;float3 bg=0;
 [loop]for(uint bounce=0;bounce<maxDepth;bounce++){
  Hit h=intersect(p,d,bounce==0);
  if(!bounce&&(options.w&8u)&&(h.kind==1||h.t>=farAway)){
   bg=backdrop(d);
   cyclo=h.t>=farAway?1.:smoothstep(.245,.96,(h.t-aimFocus.w)/max(2.3,aimFocus.w));
   if(cyclo>.9999)return bg;
  }
  if(h.t>=farAway){col+=beta*(ordinal.z<.5||bounce==0?sky(d):skylight(d));break;}
  p+=d*h.t;
  if(!bounce){
   gv=float4(h.n,h.t);gc=float4(h.c,float(h.kind));
   float offset=h.t*h.t/(h.t+max(2.,aimFocus.w*1.44));
   mist=1.-exp(-skyLowFog.w*(ordinal.z<.5?.69:.419)*offset);
  }
  if(h.kind==2||h.kind==3||h.kind==6){
   bool water=h.kind==2;
   if(h.kind==6){
    // Thin, aerated crest or drop. The two interfaces are within one mesh
    // thickness, so use a single transmitted direction plus a rim and foam.
    float face=saturate(-dot(d,h.n)),edge=pow(1.-face,2.47);
    float3 r=reflect(d,h.n);
    float hot=pow(saturate(dot(L,r)),116.);
    float cold=pow(saturate(dot(rimAxis.xyz,r)),71.);
    float3 spec=sky(r)*(.161+.67*edge)+keyExposure.rgb*hot*2.07+rim.rgb*cold*.83;
    float3 air=h.c*(.081+min(.41,h.emission*1.73))*(.78+fillAperture.rgb);
    col+=beta*(spec+air);beta*=.71-.44*edge;
    p-=h.ng*.00023;continue;
   }
   float facing=saturate(-dot(d,h.n));
   float F=lerp(water?.021:.045,1.,pow(1.-facing,5.));
   float3 tx=water?refract(d,h.n,d.z<0.?1./1.333:1.333):d;
   if(dot(tx,tx)<.0001)F=1.;
   float odds=F==1.?1.:clamp(F,.139,.937);
   if(water)col+=beta*(.013+.12*h.emission)*float3(.396,.779,.931);
   if(rng(s)<odds){
    d=normalize(reflect(d,h.n));
    beta*=F/max(.001,odds);p+=h.ng*.00027;
    float glint=pow(saturate(dot(d,L)),381.);
    col+=beta*keyExposure.rgb*glint*1.35;
   }else{
    p-=h.ng*.00027;d=normalize(tx);
    beta*=lerp(1.,h.c,water?.52:h.kind==6?.22:.156)*(1.-F)/max(.001,1.-odds);
   }
   continue;
  }
  if(h.kind==5){
   float a=saturate(abs(dot(d,h.n))*h.emission*.58);
   col+=beta*h.c*a*(fillAperture.rgb+.216*keyExposure.rgb);
   beta*=1.-a;p-=h.ng*.00031;continue;
  }
  p+=h.ng*.00018;
  if(h.emission>0.)col+=beta*h.c*min(h.emission,bounce==0?64.:.68);
  if(bounce==1&&ordinal.z>.5)beta*=lerp(1.,max(.51,1.-.21*ordinal.w),exp(-h.t*9.75));
  float3 base=lerp(.042.xxx,h.c,h.metal);
  float nv=saturate(-dot(d,h.n));
  float3 F=lerp(base,1.,pow(1.-nv,5));
  float rad=lightRadius.w;
  if(ordinal.z>=.5)rad*=ordinal.z==1.?7.43:ordinal.z==4.?1.92:.735;
  float3 Li=normalize(L+rad*hemi(L,disk(s)));
  if(dot(h.n,Li)>0&&!shadow(p,Li,farAway))col+=beta*keyExposure.rgb*direct(h,-d,Li,base)*(ordinal.z>.5?1.11:1.);
  if(!bounce){
   float3 r=normalize(rimAxis.xyz);
   if(h.kind==11||h.kind==12||h.kind==13||h.kind==14)col+=beta*h.c*fillAperture.rgb*.055;
   if(h.kind==12){
    float scatter=(1.-abs(dot(h.n,L)))*(.49+.51*(1.-nv));
    col+=h.c*(float3(.167,.046,.024)*scatter+float3(.113,.078,.061));
   }
   if(h.kind==11){
    float3 U=normalize(cross(d,abs(d.z)>.99?float3(0,1,0):float3(0,0,1))),V=cross(U,d);
    float3 glint=normalize(-d-.143*U+.203*V);
    float spot=smoothstep(.9933,.9987,dot(h.n,glint));
    float soft=pow(saturate(dot(h.n,normalize(-d+.21*U+.12*V))),71.);
    col+=(.22+keyExposure.rgb*.41)*spot+(.04+.36*fillAperture.rgb)*soft;
    col+=.211*h.c*(.77+fillAperture.rgb);
   }
   if(h.kind==13||h.kind==14)col+=rim.rgb*pow(1.-nv,2.55)*(.028+.211*sqrt(h.c));
   float edge=.74*pow(1.-nv,2.9)*saturate(dot(r,h.n));
   if(ordinal.z<.5)col+=beta*rim.rgb*(direct(h,-d,r,base)*.391+edge*.114);
   else{
    // Importance-sample one of two area emitters. Both cast shadows. Front
    // panel hue is slightly desaturated to keep skin tones and neutral paint.
    const float3 front=float3(.05216,-.92453,.37749);
    bool soft=rng(s)<.61;
    float3 axis=soft?front:r;
    float spread=soft?.467:.284;
    float3 direction=normalize(axis+spread*hemi(axis,disk(s)));
    float energy=soft?(ordinal.z==1.?1.89:ordinal.z==2.?2.46:2.19):(ordinal.z==1.?2.74:1.74);
    float3 lamp=soft?lerp(fillAperture.rgb,lum(fillAperture.rgb).xxx,.206):rim.rgb;
    if(dot(h.n,direction)>0&&!shadow(p,direction,5.42)){
     col+=lamp*direct(h,-d,direction,base)*(energy/(soft?.61:.39));
    }
    if(h.kind==13||h.kind==14||h.kind==8)col+=rim.rgb*edge*.142;
   }
   [loop]for(int j=0;j<lampCount;j++){
    float4 pt=lamps[2*j];float4 w=lamps[2*j+1];
    float3 target=pt.xyz-p;float len=length(target);
    if(len<w.w&&len>.001){
     float3 axis=target/len;
     float3 ray=normalize(target+pt.w*hemi(axis,disk(s)));
     if(dot(h.n,ray)>0&&!shadow(p,ray,max(.0002,len-pt.w*.79))){
      float q=saturate(1.-pow(len/max(.01,w.w),4));
      col+=beta*w.rgb*direct(h,-d,ray,base)*q*q*1.14/max(.012,dot(target,target)+pt.w*pt.w);
     }
    }
   }
  }
  if(bounce+1==maxDepth)break;
  float odds=clamp(.102+lum(F)*.82,.11,.92);
  if(h.kind==9)odds=max(odds,.66);
  float2 scatter=disk(s);
  if(rng(s)<odds){
   if(ordinal.z>.5){
    // Sample the microfacet normal from the visible part of the GGX lobe.
    float3 T=baseX(h.n),B=cross(h.n,T);
    float a=max(.003,h.rough*h.rough);
    float3 v=normalize(float3(-a*dot(d,T),-a*dot(d,B),nv));
    float3 tx=normalize(abs(v.z)<.99999?cross(float3(0,0,1),v):float3(1,0,0));
    float3 ty=cross(v,tx);
    float u=lerp(sqrt(saturate(1.-scatter.x*scatter.x)),scatter.y,.5+.5*v.z);
    float3 H=tx*scatter.x+ty*u+v*sqrt(saturate(1.-scatter.x*scatter.x-u*u));
    H=normalize(a*H.x*T+a*H.y*B+max(.0001,H.z)*h.n);
    float3 ray=reflect(d,H);
    float nl=dot(h.n,ray);
    if(nl<=0.)break;
    float visible=(2.*nl)/(nl+sqrt(a*a+(1.-a*a)*nl*nl));
    F=visible*lerp(base,1.,pow(1.-saturate(dot(H,-d)),5));
    d=ray;
   }else d=normalize(lerp(reflect(d,h.n),hemi(h.n,scatter),h.rough*h.rough));
   if(dot(h.ng,d)<0)break;
   beta*=F/odds;
  }else{
   d=hemi(h.n,scatter);
   beta*=h.c*(1.-h.metal)*(1.-F)/(1.-odds);
  }
  if(bounce>=2){
   float q=clamp(max(beta.x,max(beta.y,beta.z)),.12,.913);
   if(rng(s)>q)break;beta/=q;
  }
 }
 float3 lit=lerp(lerp(min(20.,col),hazeVignette.rgb,mist),bg,cyclo);
 return all(isfinite(lit))?max(lit,0.):0.;
}
#endif
#ifdef LEARNED_RAYS
#include "adaptive/tile.hlsl"
#endif
float3 pixel(uint idx){return (passCount&1)?alternate[idx].rgb:beauty[idx].rgb;}
#include "optical.hlsl"
float3 unitNormal(float2 p){
 float3 n=float3(p,1.-abs(p.x)-abs(p.y));
 if(n.z<0.)n.xy=(1.-abs(p.yx))*lerp(-1.,1.,step(0.,p));
 return normalize(n);
}
float3 vapour(float3 col,uint2 xy,uint idx){
 uint count=min((uint)ordinal.y,384u);
 if(count==0)return col;
 float3 p=eyeMm.xyz,F=normalize(aimFocus.xyz-p);
 float3 right=normalize(cross(F,float3(0,0,1))),up=cross(right,F);
 float2 uv=(float2(xy)+.5-float2(width,height)*.5)*(36./(float(width)*eyeMm.w));
 float3 d=normalize(F+uv.x*right-uv.y*up);
 float depth=guide[idx].w,density=0;float3 scatter=0;
#ifdef CINEMA
 float weightedDepth=0.;
#endif
 [loop]for(uint slot=0;slot<(count+31)/32;++slot){
  uint bits=fogSet[slot];
  [loop]while(bits){
  uint i=firstbitlow(bits)+32*slot;
  bits&=bits-1;
  Vertex v=vertices[format.z-1-i];float3 diff=v.p-p;float r=asfloat(v.normal);
  float k=dot(diff,d);
  if(k<=0.||k>depth+r)continue;
  float3 rel=diff-k*d;
  float a=dot(rel,rel)/(r*r);
  if(a>1.)continue;
  float w=asfloat(v.surface)*(1.-a)*(1.-a)*smoothstep(-r,r,depth-k);
  density+=w;scatter+=w*unpackRGB(v.rgb);
#ifdef CINEMA
  weightedDepth+=k*w;
#endif
  }
 }
#ifdef CINEMA
 return scatterSpray(col,xy,p,d,scatter,density,weightedDepth);
#else
 return lerp(col,(fillAperture.rgb+.24*keyExposure.rgb)*(scatter/max(.0001,density)),1.-exp(-.72*density));
#endif
}
float3 toned(float3 rgb){
#ifdef CINEMA
 // A wide smooth shoulder in scene luminance. Preserve the hues of
 // practical lights until the display gamut itself requires contraction.
 float Y=max(.0,lum(rgb));
 float a=Y*(1.812*Y+.28);
 float v=saturate(a/(Y*(1.812*Y+1.013)+.391));
 float exponent=max(.51,grade.x);
 float l=pow(v,exponent)/(pow(v,exponent)+pow(1.-v,exponent));
 float3 color=rgb*(l/max(.000001,Y))*toneSat.rgb;
 float neutral=lum(color);
 float3 delta=color-neutral;
 float maxDelta=max(delta.r,max(delta.g,delta.b));
 float minDelta=min(delta.r,min(delta.g,delta.b));
 float range=min((1.-neutral)/max(.00001,maxDelta),neutral/max(.00001,-minDelta));
 float sat=toneSat.w*(1.-.43*smoothstep(.684,1.,l));
 return saturate(neutral+delta*min(sat,max(0.,range)));
#else
 // Smooth luminance roll-off followed by a hue-preserving gamut contraction.
 float y=lum(rgb);
 float3 graded=rgb*(1.+.083*y)/(1.+.817*y);
 if(ordinal.z>.5){
  // Preserve detail on near-white clothing while hot emitters gently approach white.
  float luma=lum(graded);
  float3 neutral=lerp(rgb,lum(rgb).xxx,.127*smoothstep(.26,1.7,y));
  graded=neutral*(1.115+.087*y)/(1.+.907*y);
  graded=lerp(graded,min(.98,luma).xxx,.716*smoothstep(1.7,6.4,y));
 }
 float l=lum(graded),m=max(graded.r,max(graded.g,graded.b));
 float sat=(m>1.&&l<1.)?(1.-l)/max(.001,m-l):1.;
 graded=lerp(l.xxx,graded,sat*toneSat.w);
 graded=.18*pow(max(graded,0.)/.18,grade.x);
 return saturate(graded*toneSat.rgb);
#endif
}
[numthreads(8,8,1)]
void main(uint3 id:SV_DispatchThreadID,uint lane:SV_GroupIndex){
#ifdef CINEMA
 if(phase==4u){cineClear(id.xy);return;}
 if(phase==5u){cineFocus(id.xy);return;}
#endif
 if(phase==3){lensReduce(id.xy,pass);return;}
 if(phase==2&&ordinal.y>=1.)buildFogSet(id.xy,lane);
 if(id.x>=width||id.y>=height)return;
 uint idx=id.y*width+id.x;
 if(phase==0){
  uint quota=(reserved>>11)&2047u;
  uint parts=reserved>>22;
  uint cap=quota;
#ifdef CINEMA
  CineCounters ctr=(CineCounters)0;
  bool adapt=(options.w&1u)&&totalSamples>=12u&&quota>12u;
  if(firstSample>0&&adapt)cap=uint(beauty[idx].w);
  if(firstSample>=cap)return;
#endif
#ifdef LEARNED_RAYS
  bool whole=all((id.xy|7u)<uint2(width,height))&&totalSamples>=12;
  if(firstSample>0&&whole)cap=uint(beauty[idx].w);
  if(firstSample>=cap)return;
#endif
  float3 total=0;
  float lo=100000.,hi=0.;float4 g=0,m=0;
  float varianceSum=0.;float3 materialMean=0.,normalMean=0.;
  [loop]for(uint k=0;k<batch;k++){
   uint sampleID=k+firstSample+(reserved&2047u);
#ifdef CINEMA
   CineSampler samplerState;
   samplerState.x=sampleID;samplerState.salt=hash1(idx+seed);
   float3 eye,d;cineCamera(id.xy,samplerState,eye,d);
   float4 gn,ma;float3 c=traceCinema(eye,d,samplerState,gn,ma,ctr);
#else
   uint s=hash1(idx+seed)^hash1(sampleID+75899);
   float2 offset=frac(float2(.754877666,.569840296)*(sampleID+.5)+float2(hash1(idx)>>8,hash1(idx+19)>>8)/16777216.);
   float3 eye,d;camera(id.xy,offset,sampleID,idx,eye,d);
   float4 gn,ma;float3 c=trace(eye,d,s,gn,ma);
#endif
   if(!k){g=gn;m=ma;}
   if(flags&1u){materialMean+=saturate(ma.rgb);normalMean+=gn.xyz;}
   total+=c;hi=max(hi,lum(c));lo=min(lo,lum(c));
   varianceSum+=lum(c)*lum(c);
  }
#ifdef CINEMA
  cineStore(id.xy,ctr);
  if(!firstSample&&adapt&&batch==4u){
    // Keep a conservative floor on contact shadows and defocused highlights.
    float y=lum(total)*.25;
    float dev=sqrt(max(0.,varianceSum*.25-y*y))/(.052+y);
    float attention=(maForBudget(m.w)||g.w<aimFocus.w*.53)?.81:.58;
    float fraction=lerp(attention,1.,smoothstep(.082,.8,dev));
    cap=min(quota,max(12u,4u*uint(ceil(quota*fraction*.25))));
  }
#endif
  if(!firstSample){
   // A compact octahedral guide leaves one component for the second moment.
   float3 en=g.xyz/max(.00001,dot(abs(g.xyz),float3(1.,1.,1.)));
   float2 enc=en.z<0.?(1.-abs(en.yx))*lerp(-1.,1.,step(0.,en.xy)):en.xy;
   if((flags&2u)==0u){guide[idx]=float4(enc,0.,g.w);albedo[idx]=m;}
   else if(flags&4u){
    float4 gv=guide[idx];gv.w=g.w;
    if(!(flags&1u)){gv.xy=enc;albedo[idx]=m;}
    guide[idx]=gv;
   }
#ifdef LEARNED_RAYS
   if(whole&&batch==4){
    cap=allocateSamples(lane,idx,total*.25,lo,hi,g,m);
    if(parts>1u)cap=min(quota,max(4u,4u*uint(ceil(.25*cap*float(quota)/totalSamples))));
   }
#endif
  }
  bool accumulate=firstSample!=0||(flags&2u)!=0;
  float weight=1./(float(parts)*cap);
  if(flags&1u){
   // OIDN receives anti-aliased feature images, sampled through the same
   // physical lens as linear radiance. Normals are signed world directions.
   float4 gv=guide[idx],av=albedo[idx];
   guide[idx]=float4((accumulate?gv.xyz:0.)+normalMean*weight,gv.w);
   albedo[idx]=float4((accumulate?av.xyz:0.)+materialMean*weight,av.w);
  }else{
   float4 aux=guide[idx];aux.z+=varianceSum*weight;guide[idx]=aux;
  }
  beauty[idx]=float4((accumulate?beauty[idx].xyz:0.)+total*weight,cap);
  return;
 }
 if(phase==1){
  float4 g=guide[idx],a=albedo[idx];int span=int(1u<<pass);
  bool odd=(pass&1)!=0;
  float3 center=odd?alternate[idx].xyz:beauty[idx].xyz;
  float3 total=0;float sum=0,level=log2(.071+lum(center));
  float noise=rsqrt(max(4.,beauty[idx].w*(reserved>>22)));
  float sy=abs(lum(center));
  float deviation=noise*sqrt(max(0.,g.z-sy*sy))/(.06+sy);
  // A world-space depth discontinuity is only a reliable guide where the
  // lens resolves that surface. Fade it out across the circle of confusion.
  float coc=width*eyeMm.w*fillAperture.w/36.*abs(1./aimFocus.w-1./max(.16,g.w));
  float blur=smoothstep(.65,4.22,coc);
  float3 gn=unitNormal(g.xy);
  [loop]for(int j=-2;j<=2;j++)[loop]for(int i=-2;i<=2;i++){
   int2 q=clamp(int2(id.xy)+span*int2(i,j),0,int2(width-1,height-1));
   uint k=q.y*width+q.x;
   float4 v=guide[k],b=albedo[k];if(a.w!=b.w)continue;
   float3 col=odd?alternate[k].xyz:beauty[k].xyz;
   float n=pow(saturate(dot(gn,unitNormal(v.xy))),26.);
   float z=abs(g.w-v.w)/(.005+span*.012*min(v.w,g.w));
   float c=length(sqrt(a.rgb)-sqrt(b.rgb));
   float c2=width*eyeMm.w*fillAperture.w/36.*abs(1./aimFocus.w-1./max(.16,v.w));
   float relax=min(blur,smoothstep(.75,3.7,c2));
   float geom=n*exp(-z-10.1*c);
   float w=lerp(geom,1.,relax)*exp(-.423*(i*i+j*j));
   float importance=.363+2.03*noise+.763*min(deviation,.89)+relax*.23;
   w*=exp(-abs(level-log2(.071+lum(col)))/importance);
   total+=w*col;sum+=w;
  }
  float f=clamp(.746+noise*1.47+.07*blur-.14*pass,.48,.984);
  float4 color=float4(lerp(center,total/max(sum,.0001),sum>0.?f:0.),beauty[idx].w);
  if(odd)beauty[idx]=color;else alternate[idx]=color;
  return;
 }
 float3 rgb=vapour(pixel(idx),id.xy,idx);
#ifdef CINEMA
 if((options.w&32u)!=0u)archivePixel(id.xy,idx,rgb);
#endif
 if(grade.y>.01&&ordinal.z>.5)rgb+=opticalGlow(id.xy)*grade.y;
 else if(grade.y>.01){
  float3 glow=0;
  int radius=max(1,int(float(width)*.0028));
  [unroll]for(int i=0;i<12;i++){
   float angle=(float(i)+.5)*2.39996;
   int2 q=clamp(int2(id.xy)+int2(cos(angle)*radius*(1.+.17*i),sin(angle)*radius*(1.+.17*i)),0,int2(width-1,height-1));
   float3 col=pixel(q.x+q.y*width);
   glow+=min(5.,max(0.,col-1.));
  }
  rgb+=grade.y*.019*glow;
 }
 float2 uv=(float2(id.xy)+.5)/float2(width,height)-.5;
 float vignette=1.-hazeVignette.w*1.42*dot(uv,uv);
 rgb=toned(rgb*exposure*max(.38,vignette));
 float jitter=(fraction01(hash1(idx+7552))-.5)*.872;
 uint3 c=uint3(clamp(255.*lerp(12.92*rgb,1.055*pow(max(0.,rgb),1./2.4)-.055,step(.0031308,rgb))+.5+jitter,0.,255.));
 pixels[idx]=c.z|(c.y<<8)|(c.x<<16)|0xff000000;
}

