// Variance-aware reconstruction for Micro World. Stage-space reprojection
// uses the same triangle and barycentric location on the previous deformed mesh.
// No motion is estimated from the brightness of the video.
uint packXY(float2 pair){return (f32tof16(pair.x)&65535u)|(f32tof16(pair.y)<<16);}
float2 pairXY(uint value){return float2(f16tof32(value&65535u),f16tof32(value>>16));}
float2 octahedron(float3 n){
 float3 v=n/max(.000001,abs(n.x)+abs(n.y)+abs(n.z));
 return v.z<0.?(1.-abs(v.yx))*lerp(-1.,1.,step(0.,v.xy)):v.xy;
}
uint slot3(uint age,uint pos){return (((uint(ordinal.x)+4u-age)&3u)*width*height+pos);}
float coc3(float dist){return width*eyeMm.w*fillAperture.w/36.*abs(1./aimFocus.w-1./max(.12,dist));}
float2 screen3(float3 P,float3 eye,float3 forward,float mm){
 float3 side=normalize(cross(forward,float3(0.,0.,1.))),up=cross(side,forward);
 float3 p=P-eye;float z=dot(p,forward);
 return .5*float2(width,height)-.5+float2(dot(p,side),-dot(p,up))*(width*mm/(36.*max(.001,z)));
}
void guides(uint2 xy,uint idx){
 float3 front=normalize(aimFocus.xyz-eyeMm.xyz);
 float3 origin,d;camera(xy,float2(.5,.5),float2(0.,0.),origin,d);
 Hit h=intersect(origin,d);
 float4 m=albedo[idx],g=guide[idx];float3 n=h.n;
 float forward=dot(d,front);
 float z=h.t>=farAway?farAway:h.t*forward;
 g.xy=octahedron(n);g.w=z;
 // An edge pixel sees more than one colour through the lens. Preserve
 // its measured coverage, including subpixel lamps, hair and water spray.
 float coverage=smoothstep(.016,.187,sqrt(max(0.,m.w-dot(m.rgb,m.rgb))));
 m.w=(h.t<farAway?float(h.kind):15.)+.5*coverage;
 guide[idx]=g;albedo[idx]=m;
 if(flags==0)return;
 Observation data=(Observation)0;
 data.depth=z;
 data.normal=packXY(g.xy);
 uint kind=uint(m.w);
 data.match=kind<<16;
 // Do not reuse transparent, changing or unidentifiable coverage.
 if(reserved>0&&coverage<.75&&kind!=2&&kind!=3&&kind!=6&&kind!=9&&kind!=15&&h.rough>.137){
  uint3 ix=uint3(ids[h.first],ids[h.first+1],ids[h.first+2]);
  uint curr=ordinal.z>0.?uint(ordinal.z):format.z-uint(ordinal.y);
  uint prev=oldOrdinal.z>0.?uint(oldOrdinal.z):oldFormat.z-uint(oldOrdinal.y);
  if(all(ix<min(curr,prev))){
   Vertex a=previous[ix.x],b=previous[ix.y],c=previous[ix.z];
   float3 pt=a.p*(1.-h.bary.x-h.bary.y)+b.p*h.bary.x+c.p*h.bary.y;
   float3 f=normalize(oldTarget.xyz-oldEye.xyz);
   float pz=dot(pt-oldEye.xyz,f);
   float2 motion=screen3(pt,oldEye.xyz,f,oldEye.w)-float2(xy);
   if((a.surface>>28)==kind&&pz>.03&&pz<farAway&&dot(motion,motion)<62500.){
    data.motion=packXY(motion);data.match|=f32tof16(pz)&65535u;
   }
  }
 }
 history[slot3(0,idx)]=data;
}
// The per-sample variance is independent of the reconstruction. Preserve it
// across all spatial passes. An actual edge must survive the coarser passes.
float3 spatial3(uint2 xy,uint idx){
 float4 g=guide[idx],a=albedo[idx];
 bool odd=(pass&1u)!=0;
 float3 center=odd?alternate[idx].rgb:beauty[idx].rgb;
 float3 unitN=unitNormal(g.xy);
 float y=lum(center);
 float mean=log2(y+.048);
 float noise=rsqrt(max(1.,beauty[idx].w));
 float signal=noise*sqrt(max(0.,g.z-y*y))/(y+.055);
 float radius=coc3(g.w);
 float focus=smoothstep(.7,4.,radius);
 float3 total=0.;float sum=0.;
 float mat=floor(a.w);
 float edge=2.*frac(a.w);
 float cloth=float(mat>=11.&&mat<=14.);
 float water=float(mat==2.||mat==3.||mat==6.||mat==9.);
 float crisp=1.-focus;
 float isSurface=g.w<farAway?1.:0.;
 // Never divide out the colour of glass, a moving specular reflection or a lamp.
 float demod=lerp(.48,.83,cloth)*crisp*(1.-water)*isSurface;
 int stepSize=int(pass)+1;
 float kernel=.432+.156*float(pass);
 float level=lerp(.232,.158,cloth)+1.34*noise+min(.513,signal)*.68+.11*focus;
 float coverageGuard=edge*(1.-.67*focus);
 level*=1.-.48*coverageGuard;
 level*=pass==0u?1.:pass==1u?.467:.242;
 float3 modulate=.069+a.rgb;
 float dofSmooth=smoothstep(.5,2.8,radius);
 [loop]for(int j=-2;j<=2;j++)[loop]for(int i=-2;i<=2;i++){
  int2 q=clamp(int2(xy)+stepSize*int2(i,j),0,int2(width-1,height-1));
  uint k=q.y*width+q.x;
  float4 v=guide[k],b=albedo[k];
  float relax=min(dofSmooth,smoothstep(.45,2.72,coc3(v.w)));
  float kind=mat==floor(b.w)?1.:.012+relax*.83;
  if(kind<.03&&pass>0u)continue;
  float3 raw=odd?alternate[k].rgb:beauty[k].rgb;
  float3 projected=raw*lerp(1.,clamp(modulate/(.069+b.rgb),.335,3.0),demod);
  float3 color=lerp(projected,raw,relax);
  float normal=dot(unitN,unitNormal(v.xy));
  float offset=abs(g.w-v.w)/(.0016+min(v.w,g.w)*(.0009+stepSize*3.81/float(width)));
  float dc=length(sqrt(a.xyz)-sqrt(b.xyz));
  float geo=exp(-max(0.,1.-normal)*(20.+9.*pass)-min(13.,offset)*.614-dc*(5.7+1.21*pass));
  float delta=abs(mean-log2(.048+lum(color)));
  float threshold=level*(1.+.165*min(4.,noise*sqrt(max(v.z,.0))/(.06+lum(raw))));
  float t=delta/threshold;
  float intensity=1./(1.+t*t*(1.17+pass*.6)+t*t*t*t*.177);
  float w=exp(-kernel*float(i*i+j*j))*intensity*lerp(geo,1.,relax)*kind;
  total+=w*color;sum+=w;
 }
 float3 filtered=total/max(.0001,sum);
 float amount=pass==0u?.977:pass==1u?.811:.446;
 amount*=1.-coverageGuard*(pass==0u?.736:.988);
 amount*=1.-.199*focus*pass;
 if(mat==6.)amount*=.44;
 amount*=1.-.47*cloth*crisp*saturate(pass*.535);
 amount*=1.-.36*water*pass*.441;
 amount*=1.-.48*(1.-smoothstep(.057,.245,signal+noise*.59))*step(1.,float(pass));
 return sum>0?lerp(center,filtered,amount):center;
}
void commit3(uint idx){
 uint at=slot3(0,idx);
 Observation ob=history[at];
 float3 c=pixel(idx);
 float y=lum(c);
 ob.radiance=float4(c,sqrt(max(0.,guide[idx].z-y*y)/max(4.,beauty[idx].w)));
 history[at]=ob;
}
float3 resolve3(uint2 xy,uint idx){
 float3 current=pixel(idx);
 if(!flags||!reserved)return current;
 Observation marker=history[slot3(0,idx)];
 if((marker.match&65535u)==0u)return current;
 uint kind=marker.match>>16;
 float2 at=xy;
 float3 a=sqrt(current);
 float3 low=a,high=a,mean=0.,second=0.;
 [unroll]for(int y=-1;y<=1;y++)[unroll]for(int x=-1;x<=1;x++){
  int2 j=clamp(int2(xy)+int2(x,y),0,int2(width-1,height-1));
  float3 c=sqrt(pixel(j.x+width*j.y));
  low=min(low,c);high=max(high,c);mean+=c;second+=c*c;
 }
 mean/=9.;
 float3 sigma=sqrt(max(.0,second/9.-mean*mean));
 float3 guard=.004+clamp(.14*marker.radiance.a/(a+.11),.004,.035);
 float3 bound=.0033+clamp(.117*marker.radiance.a/(a+.146),.0038,.031);
 float3 lo=max(a-bound,max(0.,max(low-guard,mean-1.41*sigma-guard)));
 float3 hi=min(a+bound,min(high+guard,mean+1.41*sigma+guard));
 lo=min(lo,a);hi=max(hi,a);
 float3 sum=a;float norm=1.;
 float confidence=(1.-.91*smoothstep(.027,.15,length(sigma)))*(1.-1.26*frac(albedo[idx].w));
 [loop]for(uint age=1u;age<=min(3u,reserved);age++){
  float expectZ=f16tof32(marker.match&65535u);
  if(expectZ<=.0)break;
  float2 vel=pairXY(marker.motion);
  at+=vel;
  if(any(at<0.)||any(at>=float2(width,height)-1.))break;
  int2 st=int2(floor(at));float2 t=at-st;
  float3 N=unitNormal(pairXY(marker.normal));
  float mass=0,selected=0;float3 value=0.;
  Observation winner=(Observation)0;
  [unroll]for(int j=0;j<=1;j++)[unroll]for(int i=0;i<=1;i++){
   Observation prev=history[slot3(age,(st.y+j)*width+st.x+i)];
   if((prev.match>>16)!=kind)continue;
   float z=abs(prev.depth-expectZ)/(.0024+expectZ*.003);
   float align=dot(N,unitNormal(pairXY(prev.normal)));
   float w=(i==0?1.-t.x:t.x)*(j==0?1.-t.y:t.y);
   w*=smoothstep(.731,.98,align)*(1.-smoothstep(.39,1.33,z));
   value+=w*prev.radiance.rgb;mass+=w;
   if(w>selected){winner=prev;selected=w;}
  }
  if(mass<.33)break;
  float3 rgb=sqrt(max(0.,value/mass));
  float3 clamped=clamp(rgb,lo,hi);
  float3 delta=(rgb-clamped)/(.021+.24*guard+.16*sigma);
  confidence*=smoothstep(.24,.86,mass)*exp(-.249*dot(delta,delta));
  float motion=length(vel);
  float w=confidence/(1.+.117*age);
  if(kind>=11)w*=.84-.455*smoothstep(2.,23.,motion);
  if(w<.04)break;
  sum+=w*clamped;norm+=w;
  marker=winner;
 }
 float3 finalColor=sum/norm;
 return finalColor*finalColor;
}

