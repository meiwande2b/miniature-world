RaytracingAccelerationStructure world:register(t0);
struct Vertex {float3 p,n;float2 uv;uint mat;};
StructuredBuffer<Vertex> verts:register(t1);
ByteAddressBuffer atlas:register(t2);
RWStructuredBuffer<uint> pixels:register(u0);
RWStructuredBuffer<float4> filmSum:register(u1);
cbuffer Frame:register(b0){uint width,height,frame,spp;float seconds,span,targetX,targetY;uint shutterPhase,shutterCount,cacheMode,sweepCount;};
RaytracingAccelerationStructure sweptWorld:register(t3);
RWStructuredBuffer<uint> movable:register(u2);
#ifdef DISCOVER
static bool touched;
void observe(float3 origin,float3 direction,float limit){
 if(touched || sweepCount==0)return;
 RayDesc ray={origin,0,direction,limit+.001};
 RayQuery<RAY_FLAG_SKIP_TRIANGLES> query;
 query.TraceRayInline(sweptWorld,0,255,ray);
 // Any candidate is conservatively retained, even if the RT bounds are rounded out.
 if(query.Proceed()){touched=true;query.Abort();}
}
#endif
static const float PI=3.14159265;
uint hash(uint a){a^=a>>16;a*=0x7feb352du;a^=a>>15;a*=0x846ca68bu;return a^(a>>16);}
float noise(float2 p){float2 i=floor(p),f=frac(p);f=f*f*(3-2*f);float4 k=float4(0,1,97,98)+dot(i,float2(1,97));float4 n=frac(sin(k*1.273+4.16)*4375.8);return lerp(lerp(n.x,n.y,f.x),lerp(n.z,n.w,f.x),f.y);}
float3 sky(float3 d){
 float3 s=lerp(float3(.18,.145,.107),float3(.22,.39,.47),smoothstep(-.35,.65,d.y));
 float2 window=float2(dot(d,normalize(float3(.9,0,.48))),d.y);
 s+=float3(2.55,2.14,1.62)*smoothstep(.25,.39,d.y)*(1-smoothstep(.78,.9,d.y))*(1-smoothstep(.16,.38,abs(window.x+.21)))*smoothstep(.2,.75,d.z);
 float c=dot(d,normalize(float3(.8,.32,-.6)));s+=float3(.68,.81,1.05)*smoothstep(.82,.97,c);
 return s;
}
float3 unpack(uint c){return float3(c&255,(c>>8)&255,(c>>16)&255)/255.;}
float3 tex(float2 uv){
 float2 v=clamp(uv*2048-.5,.0,2046.99);uint2 ij=(uint2)v;float2 f=frac(v);uint idx=(ij.y*2048+ij.x)*4;
 return lerp(lerp(unpack(atlas.Load(idx)),unpack(atlas.Load(idx+4)),f.x),lerp(unpack(atlas.Load(idx+8192)),unpack(atlas.Load(idx+8196)),f.x),f.y);
}
struct Hit{float3 p,n,object;float2 uv;uint mat;float t;};
Hit hit(float3 p,float3 d){
 Hit h=(Hit)0;RayDesc ray={p,.0005,d,250};RayQuery<RAY_FLAG_SKIP_PROCEDURAL_PRIMITIVES|RAY_FLAG_FORCE_OPAQUE> q;q.TraceRayInline(world,0,255,ray);q.Proceed();
 #ifdef DISCOVER
 observe(p,d,q.CommittedStatus()==COMMITTED_TRIANGLE_HIT?q.CommittedRayT():250);
 #endif
 if(q.CommittedStatus()!=COMMITTED_TRIANGLE_HIT)return h;
 uint i=3*(q.CommittedInstanceID()+q.CommittedPrimitiveIndex());Vertex a=verts[i],b=verts[i+1],c=verts[i+2];float2 uv=q.CommittedTriangleBarycentrics();float3 w=float3(1-uv.x-uv.y,uv);
 h.t=q.CommittedRayT();h.p=p+h.t*d;h.mat=a.mat;h.uv=a.uv*w.x+b.uv*w.y+c.uv*w.z;
 float3 n=a.n*w.x+b.n*w.y+c.n*w.z;h.n=normalize(mul((float3x3)q.CommittedObjectToWorld3x4(),n));if(dot(h.n,d)>0)h.n=-h.n;
 h.object=a.p*w.x+b.p*w.y+c.p*w.z;return h;
}
bool blocked(float3 p,float3 d,float dist){RayDesc r={p,.0008,d,dist};RayQuery<RAY_FLAG_SKIP_PROCEDURAL_PRIMITIVES|RAY_FLAG_FORCE_OPAQUE|RAY_FLAG_ACCEPT_FIRST_HIT_AND_END_SEARCH> q;q.TraceRayInline(world,0,255,r);q.Proceed();
 #ifdef DISCOVER
 observe(p,d,q.CommittedStatus()==COMMITTED_TRIANGLE_HIT?q.CommittedRayT():dist);
 #endif
 return q.CommittedStatus()==COMMITTED_TRIANGLE_HIT;}
struct Mat{float3 base;float metal,rough;};
Mat material(Hit h){
 static const float3 colors[]={float3(.38,.195,.095),float3(.058,.262,.26),float3(.86,.69,.46),float3(.83,.82,.72),float3(.215,.32,.32),float3(.70,.49,.30),float3(.72,.17,.095),float3(.255,.28,.287),float3(.87,.817,.715),float3(.13,.33,.53),float3(.11,.39,.42),float3(.82,.73,.57),float3(.105,.11,.11),float3(.97,.57,.21),float3(1,1,1),float3(.13,.14,.143),float3(1,1,1),float3(.355,.325,.282),float3(.78,.80,.78)};
 static const float metallic[]={0,.22,.88,.02,0,.83,.13,.76,.03,0,.52,0,0,.2,.10,.26,0,0,.94};
 static const float roughness[]={.33,.25,.23,.48,.53,.32,.23,.29,.42,.28,.36,.8,.9,.22,.29,.23,.66,.65,.19};
 uint id=h.mat,mi=min(id,18);Mat m;m.base=colors[mi];m.rough=roughness[mi];m.metal=metallic[mi];
 if(id==19){m.base=tex(float2((1666+379*h.uv.x)/2048.,(322+698*h.uv.y)/2048.));m.metal=0;m.rough=.77;}
 if(id==14)m.base=tex(float2(frac(h.uv.x)*.999+.0004,.5005+.498*h.uv.y));
 if(id==16)m.base=tex(h.uv);
 if(id==0||id==17){
  float2 wood=id==17?float2(h.p.x*.51+h.p.z*.17,h.p.z*2.5):float2(h.object.x*.8,(h.object.z+h.object.y*.75)*11);
  float l=noise(wood*float2(.48,.75)),grain=noise(float2(wood.x,wood.y*8+l*6));
  m.base*=.89+.15*l+.049*grain+.012*cos(wood.y*82+l*14);
  if(id==17){float seam=abs(frac((h.p.z+.17*h.p.x)*.52+.12)-.5);m.base*=.86+.14*smoothstep(.002,.005,seam);}
 }
 if(id==15){
  float2 q=h.object.xz-float2(-.52,0);float r=length(q),grooves=.5+.5*cos(r*930);
  m.base*=.90+.21*grooves;m.rough+=.043*grooves;
 }
 if(id==4)m.base*=.87+.15*noise(h.p.xz*34);
 m.base=pow(saturate(m.base),2.2);return m;
}
float3 lighting(Hit h,Mat m,float3 v,float2 j,bool secondary){
 float3 n=h.n;float3 light=float3(-3.6,6.4,4.3)+float3((j.x-.5)*2.3,0,(j.y-.5)*1.7);
 float3 l=normalize(light-h.p),H=normalize(l+v);float nl=saturate(dot(n,l)),nv=saturate(dot(n,v));
 float shade=nl>0&&!blocked(h.p+n*.0013,l,length(light-h.p))?1:0;
 float3 F=lerp(.040.xxx,m.base,m.metal);
 float3 spec=F*(.26+.95*pow(saturate(dot(n,H)),exp2(8-6*m.rough)))*nl;
 float3 amb=lerp(float3(.34,.33,.34),float3(.70,.82,.95),.5+.5*n.y);
 float ao=1;
 if(!secondary){
  float3 tangent=normalize(cross(n,abs(n.y)>.9?float3(1,0,0):float3(0,1,0)));float a=6.283*j.x,b=.40+.54*j.y;
  float3 probe=normalize(n*b+(tangent*cos(a)+cross(n,tangent)*sin(a))*sqrt(1-b*b));
  if(blocked(h.p+n*.0015,probe,.43))ao=.55;
 }
 float3 diffuse=m.base*(1-m.metal*.8)*(amb*ao+nl*shade*float3(1.35,1.16,.90));
 if(h.mat==17){
  float u=h.p.x+.47*h.p.z;float slat=.57+.43*smoothstep(-.13,.18,sin(1.15*u+.13));
  diffuse*=lerp(.77,1.22,slat);
 }
 float3 r=reflect(-v,n);float3 room=sky(r);
 float3 c=diffuse+spec*shade*float3(1.28,1.14,.98)+room*F*(.72-.27*m.rough);
 if(h.mat==15){
  float2 radial=normalize(h.object.xz-float2(-.52,0)+.00001);
  float2 groove=float2(-radial.y,radial.x);float stripe=exp(-16*pow(dot(groove,normalize((l+v).xz)),2));
  float rDisc=length(h.object.xz-float2(-.52,0));c+=float3(.105,.118,.126)*stripe*(.60+.40*cos(rDisc*610));
 }
 if(h.mat==13)c+=float3(.88,.39,.095);
 return c;
}
float3 trace(float3 eye,float3 d,float2 j){
 Hit h=hit(eye,d);if(!h.t)return sky(d);Mat m=material(h);float3 c=lighting(h,m,-d,j,false);
 if(m.metal>.16||h.mat==14||h.mat==0){
  float3 r=reflect(d,h.n);
  float3 tangent=normalize(cross(r,abs(r.y)>.94?float3(1,0,0):float3(0,1,0)));
  r=normalize(r+m.rough*m.rough*.58*((j.x-.5)*tangent+(j.y-.5)*cross(r,tangent)));
  Hit other=hit(h.p+h.n*.0016,r);
  if(other.t){float3 scene=lighting(other,material(other),-r,j.yx,true);
   float3 f0=lerp(.04.xxx,m.base,m.metal);
   c+=(scene-sky(reflect(d,h.n)))*f0*(.70-.27*m.rough);
  }
 }
 return max(c,0);
}
[numthreads(8,8,1)]
void main(uint3 ix:SV_DispatchThreadID){
 if(ix.x>=width||ix.y>=height)return;
 uint loc=ix.y*width+ix.x;
 #ifdef DISCOVER
 touched=shutterPhase>0 && movable[loc]!=0;
 #else
 if(cacheMode==2 && movable[loc]==0)return;
 #endif
 float3 target=float3(targetX,targetY,0),fwd=normalize(float3(-.37,-.481,-1)),right=normalize(cross(fwd,float3(0,1,0))),up=cross(right,fwd);
 float3 total=0;uint seed=hash(ix.x+ix.y*width);
 for(uint tap=0;tap<spp;tap++){
  uint k=tap+shutterPhase*spp;
  float2 jitter=spp==1?.5.xx:frac(float2(.5,.5)+float2(.754877666,.56984029)*(k+.5)+float2(seed&255,(seed>>8)&255)/256.);
  float2 uv=((float2(ix.xy)+jitter)/float2(width,height)-.5)*float2(float(width)/height,-1)*span;
  float3 eye=target-fwd*17;float3 d=normalize(fwd*17+uv.x*right+uv.y*up);
  float2 lamp=frac(float2(.173,.371)+float2(.618034,.414214)*(k+1)+float2(seed>>16,seed&65535)/65536.);
  total+=trace(eye,d,lamp);
 }
 #ifdef DISCOVER
 movable[loc]=touched?1:0;
 return;
 #endif
 if(shutterPhase)total+=filmSum[loc].xyz;
 if(shutterPhase+1<shutterCount){filmSum[loc]=float4(total,0);return;}
 float3 c=total/(spp*shutterCount)*1.02;c=(c*(2.51*c+.03))/(c*(2.43*c+.59)+.14);
 c=saturate(lerp(12.92*c,1.055*pow(max(c,0),1./2.4)-.055,step(.0031308,c)));
 uint3 rgb=(uint3)(255*c+.5);pixels[ix.y*width+ix.x]=rgb.x|(rgb.y<<8)|(rgb.z<<16)|0xff000000;
}
