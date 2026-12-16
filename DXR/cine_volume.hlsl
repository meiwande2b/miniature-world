// A stratified free-flight distance conditioned on a collision before the
// first surface. Single-scattering HG phase, exact Beer transmittance for
// the homogeneous aerial segment. The environment is already sky coloured.
float hgPhase(float c,float g){
 float den=max(.0001,1.+g*g-2.*g*clamp(c,-1.,1.));
 return (1.-g*g)/(4.*pi*den*sqrt(den));
}
float3 scatterAir(float3 p,float3 dir,float distanceEnd,CineSampler seq,inout CineCounters ctr,inout float3 beta){
 float extinction=max(0.,skyLowFog.w)*.348;
 if(extinction<=.000001||distanceEnd<.001||distanceEnd>=farAway)return 0.;
 float coverage=1.-exp(-extinction*min(54.,distanceEnd));
 float dist=-log(max(.00001,1.-coverage*sample1(seq,4u)))/extinction;
 float3 x=p+dir*dist;
 float3 src=hazeVignette.rgb*.332+fillAperture.rgb*.171;
 if(lum(keyExposure.rgb)>.00001){
  float3 l=normalize(lightRadius.xyz);
  float3 vis=shadowRay(x,l,farAway,0u,ctr);ctr.detail.z++;
  src+=vis*keyExposure.rgb*hgPhase(dot(dir,l),.311);
 }
 uint n=min(uint(grade.z),8u);
 [loop]for(uint i=0;i<n;++i){
  float4 center=lamps[i*2u],lamp=lamps[i*2u+1u];
  float3 v=center.xyz-x;float dist2=dot(v,v);
  if(dist2>=lamp.w*lamp.w||dist2<=1.e-6)continue;
  float len=sqrt(dist2);float3 l=v/len;
  float3 lit=shadowRay(x,l,max(.00014,len-center.w),0u,ctr);ctr.detail.z++;
  float f=saturate(1.-dist2*dist2/max(.000001,lamp.w*lamp.w*lamp.w*lamp.w));
  src+=lit*lamp.rgb*hgPhase(dot(dir,l),.36)*f*f/max(.003,dist2+center.w*center.w);
 }
 float3 result=beta*coverage*src*.864;
 beta*=1.-coverage;return result;
}
float3 scatterSpray(float3 col,uint2 xy,float3 p,float3 d,float3 pigment,float density,float depth){
 if(density<=.00001)return col;
 float3 x=p+d*(depth/density);
 float3 L=normalize(lightRadius.xyz);
 float3 vis=visibility(x,L,farAway);
 InterlockedAdd(counters[bucket(xy)+12u],1u);
 float3 lit=fillAperture.rgb*.861+keyExposure.rgb*vis*min(.55,2.54*hgPhase(dot(d,L),.411));
 return lerp(col,pigment*lit/density,1.-exp(-.72*density));
}
