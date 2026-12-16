// Higher quality transport is a separate DXIL program. Standard renders
// remain in direct.hlsl. No dependency on a DCC package or a cloud service.
#include "cine_sampling.hlsl"
#include "cine_surface.hlsl"
#include "cine_water.hlsl"
#include "cine_lights.hlsl"
#include "cine_volume.hlsl"
float3 traceCinema(float3 p,float3 d,CineSampler seq,out float4 gv,out float4 gc,inout CineCounters ctr){
 float3 col=0.,beta=1.,bg=0.;float cyclo=0.,prevPdf=0.;
 gv=float4(0,0,0,farAway);gc=0.;
 MediumState medium=(MediumState)0;
 ctr.rays.x++;
 [loop]for(uint b=0;b<maxDepth;b++){
  Hit h=intersect(p,d,b==0u);
  ctr.rays.y++;
  if(!b){
   if((options.w&8u)&&(h.kind==1u||h.t>=farAway)){
    bg=backdrop(d);
    cyclo=h.t>=farAway?1.:smoothstep(.245,.96,(h.t-aimFocus.w)/max(2.3,aimFocus.w));
    if(cyclo>.9999)return bg;
   }
   if(h.t<farAway){gv=float4(h.n,h.t);gc=float4(h.c,float(h.kind));}
   col+=scatterAir(p,d,h.t,seq,ctr,beta);
  }
  if(medium.water||medium.glass)col+=mediumSegment(medium,h.t,beta);
  if(h.t>=farAway){
   col+=b?softClip(beta*escapeLight(d,prevPdf),32.):beta*sky(d);
   break;
  }
  uint dim=8u+15u*b;
  p+=d*h.t;
  if(h.kind==2u||h.kind==3u||h.kind==6u){
   if(h.kind==2u)ctr.detail.x++;
   col+=interfaceStep(h,medium,p,d,beta,sample1(seq,dim+10u),sample2(seq,dim+11u));
   prevPdf=0.;
  }else if(h.kind==5u){
   float a=saturate(abs(dot(d,h.n))*h.emission*.58);
   col+=beta*h.c*a*(fillAperture.rgb+.216*keyExposure.rgb);
   beta*=1.-a;p=offsetOrigin(p,-h.ng);
  }else{
   float3 illuminated=hitEmission(h,d,prevPdf);
   col+=b?softClip(beta*illuminated,26.):beta*illuminated;
   p=offsetOrigin(p,h.ng);
   CineSurface m=makeSurface(h,-dot(h.n,d));
   float3 light=surfaceLighting(h,m,p,-d,seq,dim,b,medium.water,ctr);
   col+=softClip(beta*light,b?24.:48.);
   if(b+1u>=maxDepth)break;
   float3 wo=sampleSurface(m,h.n,-d,sample1(seq,dim+10u),sample2(seq,dim+11u));
   if(dot(h.ng,wo)<=0.)break;
   float3 energy=evalSurface(m,h.n,-d,wo,prevPdf);
   if(prevPdf<=1.e-8)break;
   beta*=energy/prevPdf;d=wo;
  }
  if(b>=3u){
   float survive=clamp(max(beta.x,max(beta.y,beta.z)),.071,.946);
   if(sample1(seq,dim+13u)>=survive)break;
   beta/=survive;
  }
 }
 float3 result=lerp(col,bg,cyclo);
 return all(isfinite(result))?max(0.,result):0.;
}
