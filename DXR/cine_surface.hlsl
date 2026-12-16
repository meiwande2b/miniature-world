// Layered rough reflectors. Inputs are linear reflectance and a perceptual
// roughness. Sampling and evaluation both use the FULL mixture PDF (sr^-1).
struct CineSurface {
 float3 pigment,F0;
 float alpha,glossProbability,coat,coatProbability,sheen;
};
CineSurface makeSurface(Hit h,float nv){
 CineSurface m;
 float3 tint=min(.994,max(0.,h.c));
 float dielectric=h.kind==12u?.029:h.kind==11u?.027:h.kind==9u?.018:.04;
 m.F0=lerp(dielectric.xxx,tint,h.metal);
 m.pigment=tint*(1.-h.metal);
 m.alpha=clamp(h.rough*h.rough,.0045,1.);
 m.coat=h.kind==11u?.82:h.kind==9u?.81:h.coat;
 m.sheen=h.kind==13u?.267:h.kind==14u||h.kind==8u?.139:0.;
 float edge=fifth(1.-saturate(nv));
 float spec=lerp(lum(m.F0),1.,edge);
 float base=lum(m.pigment)*(1.-spec)+.016;
 float top=m.coat*lerp(.042,1.,edge);
 float inv=rcp(max(.0001,spec+base+top));
 m.coatProbability=min(.57,top*inv);
 m.glossProbability=(1.-m.coatProbability)*clamp(spec/(spec+base),.078,.962);
 return m;
}
float smithG1(float nd,float a2){
 return 2.*nd/(nd+sqrt(a2+(1.-a2)*nd*nd));
}
float visibleGGX(float nh,float nv,float alpha){
 float a2=alpha*alpha,g=(1.-nh*nh)+nh*nh*a2;
 return a2*smithG1(nv,a2)/(4.*pi*nv*g*g);
}
float3 evalSurface(CineSurface m,float3 n,float3 v,float3 wo,out float pdf){
 float nl=saturate(dot(n,wo)),nv=clamp(dot(n,v),.0001,1.);
 pdf=0.;
 if(nl<=.00001)return 0.;
 float3 halfway=safeNorm(v+wo,n);
 float nh=saturate(dot(n,halfway)),vh=saturate(dot(v,halfway));
 float fr=fifth(1.-vh),D=visibleGGX(nh,nv,m.alpha),dc=0.;
 float3 F=lerp(m.F0,1.,fr);
 // Schlick Fresnel, separable Smith masking-shadowing, plus a retro-
 // reflective fabric lobe which shares the diffuse sampling distribution.
 float3 body=m.pigment*(1.-F);
 if(m.sheen>0.)body=body*(1.-.21*m.sheen)+m.sheen*sqrt(m.pigment)*fr*3.2;
 float3 result=body*nl/pi+F*(D*smithG1(nl,m.alpha*m.alpha));
 if(m.coat>.0){
  const float widthCoat=.0484;
  dc=visibleGGX(nh,nv,widthCoat);
  float fc=m.coat*(.04+.96*fr);
  result=result*(1.-fc)+dc*fc*smithG1(nl,widthCoat*widthCoat);
 }
 pdf=nl/pi*(1.-m.glossProbability-m.coatProbability)+D*m.glossProbability+dc*m.coatProbability;
 return result;
}
float3 ggxDirection(float3 n,float3 v,float a,float2 u){
 // Disk projected onto the visible hemisphere of the stretched normal.
 float3 X=baseX(n),Y=cross(n,X);
 float3 view=normalize(float3(a*dot(v,X),a*dot(v,Y),max(.0001,dot(n,v))));
 float3 U=safeNorm(float3(-view.y,view.x,0),float3(1,0,0));
 float3 V=cross(view,U);
 float2 t=unitDisk(u);
 t.y=lerp(sqrt(saturate(1.-t.x*t.x)),t.y,.5+.5*view.z);
 float3 h=U*t.x+V*t.y+view*sqrt(saturate(1.-dot(t,t)));
 float3 wm=normalize(a*h.x*X+a*h.y*Y+max(.0001,h.z)*n);
 return reflect(-v,wm);
}
float3 sampleSurface(CineSurface m,float3 n,float3 v,float selectLobe,float2 u){
 if(selectLobe<m.coatProbability+m.glossProbability)
  return ggxDirection(n,v,selectLobe<m.coatProbability?.0484:m.alpha,u);
 return cosineSample(n,u);
}
// One short diffusion query on visible skin. Look up illumination at an
// actual point on the neighbouring surface, reject crossings into hair,
// eyelids and clothing. The specular lobe remains at the point of entry.
float3 skinDiffuse(Hit h,float3 p,float3 L,float3 directVis,float3 light,float2 xi,float pick,inout CineCounters ctr){
 float r=-log(max(1.e-6,1.-xi.x))*(pick<.67?.00108:.00372);
 float angle=2.*pi*xi.y;
 float3 start=p+fromLocal(h.n,float3(cos(angle)*r,sin(angle)*r,.006));
 RayDesc q;q.Origin=start;q.Direction=-h.n;q.TMin=.000025;q.TMax=.012;
 RayQuery<RAY_FLAG_FORCE_OPAQUE> r0;
 r0.TraceRayInline(world,RAY_FLAG_NONE,1,q);while(r0.Proceed()){}
 ctr.rays.w++;
 if(r0.CommittedStatus()!=COMMITTED_TRIANGLE_HIT)return 0.;
 uint i=packetID(r0.CommittedGeometryIndex(),r0.CommittedPrimitiveIndex())*3;
 Vertex a=vertices[ids[i]];
 if(a.surface>>28!=12u)return 0.;
 Vertex b=vertices[ids[i+1]],c=vertices[ids[i+2]];
 float2 uv=r0.CommittedTriangleBarycentrics();
 float3 n=safeNorm(unpackN(a.normal)*(1.-uv.x-uv.y)+unpackN(b.normal)*uv.x+unpackN(c.normal)*uv.y,h.n);
 if(dot(n,h.originalN)<.65)return 0.;
 if(dot(n,h.n)<0.)n=-n;
 float3 hit=start-h.n*r0.CommittedRayT();
 float3 local=saturate(dot(h.n,L))*directVis;
 float3 incident=0.;
 if(dot(n,L)>.0)incident=saturate(dot(n,L))*shadowRay(offsetOrigin(hit,n),L,farAway,0u,ctr);
 // Channel-dependent radius in metres. Subtraction replaces the diffuse
 // fraction already evaluated on the local normal and conserves uniform light.
 float3 share=pick<.67?float3(.31,.28,.23):float3(.46,.118,.048);
 return (incident-local)*share*light*.915*saturate(h.c)/pi;
}
