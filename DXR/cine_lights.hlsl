// Explicit light sampling at every rough interaction. Sun, broad panels and
// actual two-sided mesh emitters have a matching BSDF strategy on escape/hit.
struct AngularLight{float3 axis,E;float edge,odds;};
AngularLight mainSun(){
 AngularLight a;
 a.axis=normalize(lightRadius.xyz);
 float r=lightRadius.w*(ordinal.z==1.?7.34:ordinal.z==4.?1.92:ordinal.z>.5?.735:1.);
 a.edge=cos(clamp(r,.003,.66));a.E=keyExposure.rgb*(ordinal.z>.5?1.11:1.);
 a.odds=1.;return a;
}
// The single-bounce preview fill was boosted to open shadows. In a room
// with true interreflection the same boost would occur at every vertex.
float frontPower(){return ordinal.z==1.?1.68:ordinal.z==2.?1.29:ordinal.z==3.?1.51:1.68;}
float frontOdds(){
 if(ordinal.z<.5)return 0.;
 float A=lum(fillAperture.rgb)*frontPower();
 float B=lum(rim.rgb)*(ordinal.z==1.?2.74:1.74);
 return clamp(A/max(.00001,A+B),.21,.79);
}
AngularLight panel(bool soft,float odds){
 AngularLight a;
 if(soft){
  a.axis=normalize(float3(.05216,-.92453,.37749));a.edge=cos(.434);
  a.E=lerp(fillAperture.rgb,lum(fillAperture.rgb).xxx,.206)*frontPower();
  a.odds=odds;
 }else{
  a.axis=safeNorm(rimAxis.xyz,float3(0,1,0));a.edge=cos(.274);
  a.E=rim.rgb*(ordinal.z==1.?2.74:ordinal.z>.5?1.74:.391);
  a.odds=1.-odds;
 }
 return a;
}
float3 capVisible(AngularLight src,float3 d,float lastPdf){
 if(src.odds<=0.||dot(src.axis,d)<src.edge)return 0.;
 float joint=src.odds/coneArea(src.edge);
 float weight=lastPdf>0.?misWeight(lastPdf,joint):1.;
 return src.E*(weight/(pi*max(1.e-7,1.-src.edge*src.edge)));
}
float3 escapeLight(float3 d,float prevPdf){
 float odds=frontOdds();
 float3 e=skylight(d)*(ordinal.z==2.?.87:1.)+capVisible(mainSun(),d,prevPdf);
 e+=capVisible(panel(true,odds),d,prevPdf);
 e+=capVisible(panel(false,odds),d,prevPdf);
 return e;
}
float3 directCap(AngularLight src,Hit h,CineSurface m,float3 p,float3 v,float2 xi,uint b,
 bool inWater,bool primaryLight,inout CineCounters ctr,out float3 l,out float3 vis,out float3 energy){
 l=capSample(src.axis,src.edge,xi);vis=0.;energy=0.;
 if(src.odds<=.0||lum(src.E)<.000001)return 0.;
 bool focused=false;
 float3 intensity=1.;
 if(primaryLight&&inWater&&emitTable[0].z>0.&&src.axis.z>.0){
  float3 under=-refract(-src.axis,float3(0,0,1),1./1.333);
  float3 flux=focusedSun(p,under);
  if(flux.x>=0.){focused=true;intensity=flux;l=under;}
 }
 if(dot(l,h.n)<=.0||dot(l,h.ng)<=0.||lum(intensity)<.000001)return 0.;
 float pdf;
 float3 f=evalSurface(m,h.n,v,l,pdf);
 vis=focused?intensity:shadowRay(p,l,farAway,b,ctr);
 float weight=focused||b+1u>=maxDepth?1.:misWeight(src.odds/coneArea(src.edge),pdf);
 energy=src.E*(2./((1.+src.edge)*src.odds));
 return f*vis*energy*weight;
}
float3 meshLuminaire(Hit h,CineSurface m,float3 pos,float3 V,uint b,float pick,float2 uv,inout CineCounters ctr){
 uint count=(uint)emitTable[0].x;
 if(!count)return 0.;
 uint lo=0,hi=count-1u;
 uint bins=uint(emitTable[3].y);
 if(bins){
  uint cell=min(uint(pick*bins),bins-1u);
  lo=uint(emitTable[4+cell].w);
  if(cell+1<bins)hi=uint(emitTable[5+cell].w);
 }
 [loop]while(lo<hi){
  uint mid=(lo+hi)>>1u;
  if(emitTable[4+mid].y<=pick)lo=mid+1u;else hi=mid;
 }
 float4 entry=emitTable[4+lo];uint id=uint(entry.x);
 if(h.primitive==id||entry.z<=0.)return 0.;
 ctr.detail.w++;
 uint i=id*3u;
 Vertex a=vertices[ids[i]],r=vertices[ids[i+1]],c=vertices[ids[i+2]];
 float side=sqrt(uv.x);float3 bary=float3(1.-side,side*(1.-uv.y),side*uv.y);
 float3 toLight=a.p*bary.x+r.p*bary.y+c.p*bary.z-pos;
 float d2=dot(toLight,toLight);
 if(d2<1.e-6||dot(toLight,h.n)<=0.||dot(toLight,h.ng)<=0.)return 0.;
 float len=sqrt(d2);float3 l=toLight/len;
 float3 nLight=safeNorm(cross(r.p-a.p,c.p-a.p),-l);
 float cosIncident=abs(dot(l,nLight));if(cosIncident<=.00002)return 0.;
 float density=entry.z*d2/cosIncident;
 float e=float((a.surface>>16)&4095u)*(8./4095.);
 float3 Le=(unpackRGB(a.rgb)*bary.x+unpackRGB(r.rgb)*bary.y+unpackRGB(c.rgb)*bary.z)*e*e;
 float pdf;float3 f=evalSurface(m,h.n,V,l,pdf);
 float weight=b+1u<maxDepth?misWeight(density,pdf):1.;
 float3 vis=shadowRay(pos,l,max(.00014,len-max(.00032,len*.000009)),b,ctr);
 return f*vis*Le*(weight/max(1.e-9,density));
}
float3 hitEmission(Hit h,float3 d,float prevPdf){
 if(h.emission<.000001)return 0.;
 float w=1.;
 if(prevPdf>0.&&h.kind==0u&&emitTable[0].y>.0){
  uint i=h.primitive*3u;
  float3 meanRGB=(unpackRGB(vertices[ids[i]].rgb)+unpackRGB(vertices[ids[i+1]].rgb)+unpackRGB(vertices[ids[i+2]].rgb))/3.;
  float pdf=h.emission*lum(meanRGB)/emitTable[0].y*h.t*h.t/max(1.e-8,abs(dot(d,h.ng)));
  w=misWeight(prevPdf,pdf);
 }
 return h.c*(w*h.emission);
}
// Artist-authored spherical local lights use an inverse-square law with a
// finite solid angle and explicit range, so there is no singularity at centre.
float3 localLamps(Hit h,CineSurface m,float3 p,float3 v,float2 u,uint b,inout CineCounters ctr){
 uint n=min(uint(grade.z),8u);
 float3 sum=0.;
 [loop]for(uint k=0;k<n;k++){
  float4 pt=lamps[k*2u],w=lamps[k*2u+1u];
  float3 delta=pt.xyz-p;float d2=dot(delta,delta);
  if(d2<.000001||d2>w.w*w.w)continue;
  float len=sqrt(d2);
  float3 axis=delta/len;
  float3 l=capSample(axis,sqrt(saturate(1.-pt.w*pt.w/d2)),frac(u+float(k)*float2(.59278,.32716)));
  if(dot(l,h.n)<=0.||dot(l,h.ng)<=0.)continue;
  float pdf;float3 f=evalSurface(m,h.n,v,l,pdf);
  float cosTheta=dot(l,axis);
  float endT=len*cosTheta-sqrt(max(0.,pt.w*pt.w-d2*(1.-cosTheta*cosTheta)));
  float3 vis=shadowRay(p,l,max(.00018,endT-.0005),b,ctr);
  float cutoff=saturate(1.-d2*d2/max(.0000001,w.w*w.w*w.w*w.w));
  sum+=w.rgb*f*vis*(1.14*cutoff*cutoff/max(.002,d2+pt.w*pt.w));
 }
 return sum;
}
float3 surfaceLighting(Hit h,CineSurface m,float3 p,float3 v,CineSampler seq,uint baseDim,uint b,bool under,inout CineCounters ctr){
 float3 L,vis,energy;
 float3 result=directCap(mainSun(),h,m,p,v,sample2(seq,baseDim),b,under,true,ctr,L,vis,energy);
 if(h.kind==12u&&b==0u&&lum(keyExposure.rgb)>0.){
  float3 lit=mainSun().E*(2./(1.+mainSun().edge));
  result=max(0.,result+skinDiffuse(h,p,L,vis,lit,sample2(seq,5u),sample1(seq,7u),ctr));
 }
 float odds=frontOdds();
 AngularLight selected=panel(sample1(seq,baseDim+2u)<odds,odds);
 result+=directCap(selected,h,m,p,v,sample2(seq,baseDim+3u),b,false,false,ctr,L,vis,energy);
 result+=meshLuminaire(h,m,p,v,b,sample1(seq,baseDim+5u),sample2(seq,baseDim+6u),ctr);
 result+=localLamps(h,m,p,v,sample2(seq,baseDim+8u),b,ctr);
 return result;
}
