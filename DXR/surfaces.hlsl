// Project surface coordinates are stored in metres, measured before instancing.
// Type 15 adds two 12 bit coordinates and the original four bit material ID.
// The 24-byte vertex stride and legacy material records remain valid.
float2 actorUV(uint v){return (float2(v&8191,(v>>13)&8191)-1024.)/6144.;}
float3 texRGB(uint c){return float3(c&255,(c>>8)&255,(c>>16)&255)/255.;}
float3 texColor(Vertex a,Vertex b,Vertex c,float3 bary,uint kind){
 uint table=((a.rgb>>26)&31u)*4;
 uint base=maps[table],n=maps[table+1u];
 float2 st=actorUV(a.rgb)*bary.x+actorUV(b.rgb)*bary.y+actorUV(c.rgb)*bary.z;
 float2 grid=frac(st)*n-.5,fracUV=frac(grid);
 uint2 lo=uint2(int2(floor(grid))+int(n))%n,hi=(lo+1u)%n;
 float3 X=lerp(texRGB(maps[base+lo.y*n+lo.x]),texRGB(maps[base+lo.y*n+hi.x]),fracUV.x);
 float3 Y=lerp(texRGB(maps[base+hi.y*n+lo.x]),texRGB(maps[base+hi.y*n+hi.x]),fracUV.x);
 float3 srgb=saturate(lerp(X,Y,fracUV.y)*texRGB(maps[table+2u]));
 float3 pigment=lerp(srgb/12.92,pow((srgb+.055)/1.055,2.4),step(.04045,srgb));
 return kind==12?pigment*float3(.855,.889,.917):pigment;
}
float2 materialUV(uint v){
 return (float2(v&4095,(v>>12)&4095)-2048.)/240.;
}
float smoothGrain(float2 st){
 float2 a=floor(st),b=frac(st);
 b=b*b*(3.-2.*b);
 float x=lerp(noise2(a),noise2(a+float2(1,0)),b.x);
 float y=lerp(noise2(a+float2(0,1)),noise2(a+1.),b.x);
 return lerp(x,y,b.y);
}
void finishMaterial(inout Hit h,Vertex a,Vertex b,Vertex c,float3 bary,bool first){
 uint id=(a.surface>>24)&15;
 h.kind=0;h.emission=0.;
 h.rough=.73;h.metal=0.;
 if(id==0){h.rough=.79;}
 if(id==3){h.rough=.343;h.metal=.67;}
 if(id==4){h.rough=.367;h.metal=.174;}
 if(id==6){h.rough=.68;h.metal=.052;}
 if(id==7){h.kind=7;h.rough=.672;h.c*=float3(.94,.822,.728);}
 if(id==8){h.rough=.423;h.metal=.094;}
 if(id==9){h.kind=8;h.rough=.795;}
 if(id==11){h.rough=.75;}
 if(!first)return;
 float2 ta=materialUV(a.surface),tb=materialUV(b.surface),tc=materialUV(c.surface);
 float2 st=ta*bary.x+tb*bary.y+tc*bary.z;
 float footprint=36.*h.t/(width*eyeMm.w);
 float keep=1.-smoothstep(.0025,.017,footprint);
 float patch=smoothGrain(st*3.77+float2(6.62,19.9))-.5;
 float grain=0;
 if(id==7){
  // Birch veneer. Long fibres, end grain and darker bands are evaluated in UV,
  // so the pattern follows the fragment after a panel has broken free.
  float bend=.053*patch+.0082*sin(8.77*st.x+st.y*6.71);
  float2 coord=float2(st.x,st.y+bend);
  float stripe=smoothGrain(coord*float2(3.16,66.4))-.5;
  float fine=smoothGrain(coord*float2(24.5,151.8)+.916)-.5;
  grain=.146*patch+keep*(.282*stripe+.119*fine);
  h.c*=1.+float3(.83,1.16,1.29)*grain;
  h.rough+=.115*grain;
 }else{
  float freq=id==3?144.:96.;
  grain=keep*(noise2(st*float2(id==3?14.:freq,freq))-.5);
  h.c*=1.+(id==0?.17:.043)*grain+(id==0?.162:.067)*patch;
  h.rough+=patch*(id==3?.177:.124)+grain*(id==3?.129:.054);
 }
 // Detect only rectangular faces without geometry bevels. Absolute corner
 // UVs must agree, so the diagonal of a quad is never treated as a seam.
 float2 box=abs(ta);
 if((id==3||id==4||id==7||id==0)&&all(box>.004)&&all(abs(tb)==box)&&all(abs(tc)==box)){
  float2 dv=box-abs(st);
  float radius=(id==0||id==7)?.00155:.00108;
  float wear=(1.-smoothstep(0.,max(radius,footprint*.72),min(dv.x,dv.y)))*min(1.,radius/max(.00005,footprint*.46));
  float2 axis=dv.x<dv.y?float2(sign(st.x),0):float2(0,sign(st.y));
  float2 p=tb-ta,q=tc-ta;
  float det=p.x*q.y-p.y*q.x;
  if(abs(det)>1.e-7&&wear>0.){
   float3 V=((b.p-a.p)*(axis.x*q.y-axis.y*q.x)+(c.p-a.p)*(axis.y*p.x-axis.x*p.y))/det;
   if(dot(V,V)>.0001){
    float3 N=normalize(h.n+.401*wear*normalize(V));
    if(dot(N,h.ng)>.1)h.n=N;
   }
   if(id==3||id==4)h.c=lerp(h.c,float3(.635,.673,.675),.058*wear);
  }
 }
}

