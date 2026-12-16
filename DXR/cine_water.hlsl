// Media and refracted sunlight. The photon pass follows the actual animated
// DXR mesh for every subframe. Its receiver cache is a top-down height field,
// never a texture attached to the view or an animated noise pattern.
float fresnelDielectric(float ci,float ratio){
 ci=saturate(ci);
 float ct2=1.-ratio*ratio*saturate(1.-ci*ci);
 if(ct2<=0.)return 1.;
 float ct=sqrt(ct2);
 float a=(ratio*ci-ct)/max(.00001,ratio*ci+ct);
 float b=(ci-ratio*ct)/max(.00001,ci+ratio*ct);
 return saturate(.5*(a*a+b*b));
}
float3 waterLoss(float distanceTravelled){
 return exp(-max(0.,distanceTravelled)*float3(1.076,.384,.214));
}
float2 photonCoord(float2 xy){
 float4 bounds=emitTable[1];
 return (xy-bounds.xy)/(bounds.zw-bounds.xy);
}
// Each of four interleaved lattices illuminates a different sub-aperture.
// Bilinear, fixed-point splats make the flux constant on a flat pool even
// when a projected source moves by a fraction of one texel.
void depositFlux(int2 g,uint side,float w,float energy,float z,float dist){
 if(any(g<0)||any(g>=int(side))||w<.00012)return;
 uint j=g.x+side*g.y;
 uint a=uint(.5+w*1024.);
 InterlockedAdd(lightMap[j].x,uint(4096.*w*energy+.5));
 InterlockedAdd(lightMap[j].y,a);
 InterlockedAdd(lightMap[j].z,uint(4.*a*z+.5));
 InterlockedAdd(lightMap[j].w,uint(4.*a*dist+.5));
}
void cineFocus(uint2 xy){
 uint side=uint(emitTable[0].z),size=side*2u;
 if(any(xy>=size))return;
 uint k=bucket(xy)+8u;
 InterlockedAdd(counters[k],1u);
 float4 bounds=emitTable[1],zRange=emitTable[2];
 uint lattice=(xy.x&1u)+2u*(xy.y&1u);
 float2 uv=(float2(xy)+.5)/size;
 RayDesc r;r.Origin=float3(lerp(bounds.xy,bounds.zw,uv),zRange.y+.025);
 r.Direction=float3(0,0,-1);r.TMin=.0001;r.TMax=zRange.y-zRange.x+.05;
 RayQuery<RAY_FLAG_CULL_OPAQUE> q;
 q.TraceRayInline(world,RAY_FLAG_NONE,1,r);
 while(q.Proceed())if(q.CandidateType()==CANDIDATE_NON_OPAQUE_TRIANGLE){
  if((vertices[ids[packetID(q.CandidateGeometryIndex(),q.CandidatePrimitiveIndex())*3u]].surface>>28)==2u)q.CommitNonOpaqueTriangleHit();
 }
 InterlockedAdd(counters[k+3u],1u);
 if(q.CommittedStatus()!=COMMITTED_TRIANGLE_HIT)return;
 InterlockedAdd(counters[k+1u],1u);
 float3 entry=r.Origin+r.Direction*q.CommittedRayT();
 uint i=packetID(q.CommittedGeometryIndex(),q.CommittedPrimitiveIndex())*3;
 float2 ab=q.CommittedTriangleBarycentrics();
 float3 n=unpackN(vertices[ids[i]].normal)*(1.-ab.x-ab.y)+unpackN(vertices[ids[i+1]].normal)*ab.x+unpackN(vertices[ids[i+2]].normal)*ab.y;
 n=safeNorm(n,float3(0,0,1));if(n.z<0.)n=-n;
 // A finite solar disk softens the focus. Same grid and seed at every time.
 float solar=clamp(lightRadius.w*(ordinal.z==1.?5.4:ordinal.z==4.?1.8:.735),.003,.34);
 float2 quadSample=float2(frac(.129+.5*float(lattice&1u)+.25*float(lattice>>1u)),.23+.53*float(lattice>>1u));
 float3 l=capSample(normalize(lightRadius.xyz),cos(solar),quadSample);
 float ci=dot(n,l);if(ci<.001)return;
 float3 inside=refract(-l,n,1./1.333);
 if(inside.z>=-.005)return;
 float3 vis=visibility(offsetOrigin(entry,n),l,farAway);
 InterlockedAdd(counters[k+3u],1u);
 if(lum(vis)<.001)return;
 r.Origin=offsetOrigin(entry,-n);r.Direction=inside;r.TMax=12.;
 RayQuery<RAY_FLAG_FORCE_OPAQUE> deposit;
 deposit.TraceRayInline(world,RAY_FLAG_NONE,1,r);while(deposit.Proceed()){}
 InterlockedAdd(counters[k+3u],1u);
 if(deposit.CommittedStatus()!=COMMITTED_TRIANGLE_HIT)return;
 uint material=vertices[ids[3*packetID(deposit.CommittedGeometryIndex(),deposit.CommittedPrimitiveIndex())]].surface>>28;
 if(material==2u||material==3u||material==5u||material==6u)return;
 float len=deposit.CommittedRayT();
 float3 receiver=r.Origin+inside*len;
 float2 pixelCoord=photonCoord(receiver.xy);
 if(any(pixelCoord<0.)||any(pixelCoord>=1.))return;
 float2 center=pixelCoord*side-.5;
 int2 g=int2(floor(center));
 float2 f=frac(center);
 float flux=lum(vis)*(1.-fresnelDielectric(ci,1./1.333))*ci/max(.24,n.z);
 float z=max(0.,zRange.y-receiver.z);
 depositFlux(g,side,(1.-f.x)*(1.-f.y),flux,z,len);
 depositFlux(g+int2(1,0),side,f.x*(1.-f.y),flux,z,len);
 depositFlux(g+int2(0,1),side,(1.-f.x)*f.y,flux,z,len);
 depositFlux(g+1,side,f.x*f.y,flux,z,len);
 InterlockedAdd(counters[k+2u],1u);
}
float3 focusedSun(float3 p,float3 inside){
 int side=int(emitTable[0].z);
 float2 st=photonCoord(p.xy)*side-.5;
 if(any(st<1.)||any(st>side-2.))return -1.;
 int2 center=int2(floor(st+.5));
 float3 flux=0.;
 float dz=emitTable[2].y-p.z;
 float footprint=max(emitTable[2].z,emitTable[2].w)/side;
 [unroll]for(int t=-1;t<=1;t++)[unroll]for(int s=-1;s<=1;s++){
  int2 ij=center+int2(s,t);
  uint4 v=lightMap[ij.x+side*ij.y];
  float2 a=abs(st-float2(ij));
  // Quadratic B-spline, sums to one over the 3x3 reconstruction footprint.
  float2 w=lerp(.75-a*a,.5*(1.5-a)*(1.5-a),step(.5,a));
  float inv=1./(4.*max(1u,v.y));
  float same=1.-smoothstep(.004+1.8*footprint,.024+4.2*footprint,abs(dz-float(v.z)*inv));
  flux+=same*w.x*w.y*float(v.x)/(4.*4096.)*waterLoss(float(v.w)*inv);
 }
 // Convert flux per horizontal area back to irradiance normal to the beam.
 return min(6.,flux/max(.23,abs(inside.z)));
}
struct MediumState{bool water,glass;float3 glassExtinction;};
float3 mediumSegment(MediumState medium,float len,inout float3 beta){
 float3 scatter=0.;
 if(medium.water){
  float3 tr=waterLoss(min(len,18.));
  scatter=beta*(1.-tr)*float3(.019,.084,.129)*(fillAperture.rgb+.142*keyExposure.rgb);
  beta*=tr;
 }
 if(medium.glass)beta*=exp(-medium.glassExtinction*min(3.,len));
 return scatter;
}
float3 interfaceStep(Hit h,inout MediumState medium,inout float3 p,inout float3 d,inout float3 beta,float xi,float2 jitter){
 bool water=h.kind==2u,foam=h.kind==6u;
 float ratio=water?(medium.water?1.333:1./1.333):(medium.glass?1.505:1./1.505);
 if(foam)ratio=1./1.333;
 float3 n=h.n;
 float roughness=foam?.051:clamp(h.rough*h.rough,.0001,.072);
 float3 hairline=fromLocal(n,float3(unitDisk(jitter)*roughness,1.));
 if(dot(hairline,d)<-.0001)n=normalize(hairline);
 float F=fresnelDielectric(-dot(d,n),ratio);
 float3 front=reflect(d,n),behind=refract(d,n,ratio);
 // A thin splash has two faces but only a single triangulated sheet.
 // Trace a short interior segment before leaving the curved back face.
 float3 shift=0.;
 if(foam){
  float3 mask=behind;
  float thickness=.00138+.0022*saturate(h.emission*5.);
  shift=thickness*mask/max(.25,-dot(mask,n));
  float3 back=safeNorm(lerp(n,h.ng,.235),n);
  float3 exitRay=refract(mask,back,1.333);
  if(dot(exitRay,exitRay)>.1&&dot(exitRay,h.ng)<0.)behind=exitRay;
  else behind=d;
  F=(2.*F)/(1.+F);
 }
 if(dot(front,h.ng)<0.)front=reflect(d,h.ng);
 if(!foam&&F<1.&&dot(behind,h.ng)>=-.00001)behind=refract(d,h.ng,ratio);
 if(dot(behind,behind)<.01)F=1.;
 float prob=F==1.?1.:clamp(F,.142,.949);
 float3 scatter=0.;
 if(foam||water){
  float airy=foam?clamp(.141+h.emission*1.32,.083,.42):min(.21,h.emission*.63);
  scatter=beta*airy*lerp(h.c,1.,.578)*(fillAperture.rgb+.107*keyExposure.rgb);
  beta*=1.-airy;
 }
 if(xi<prob){
  beta*=F/prob;d=front;p=offsetOrigin(p,h.ng);
 }else{
  beta*=(1.-F)/max(.00001,1.-prob);d=behind;p=offsetOrigin(p+shift,-h.ng);
  if(water)medium.water=!medium.water;
  else if(!foam){
   medium.glass=!medium.glass;
   medium.glassExtinction=-log(clamp(h.c,.02,1.))*.718;
  }
 }
 d=normalize(d);return scatter;
}
