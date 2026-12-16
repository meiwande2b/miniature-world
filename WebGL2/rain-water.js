'use strict';
// World units are metres. mir is a planar reflection, hit=(x,z,age,amplitude).
// Sample in the main camera's projected UV, before RGB grading.
const RainWater = {
glsl:`
uniform sampler2D mir;
uniform vec4 hit[5];
uniform vec3 vessel;
float whash(vec2 p){vec3 q=fract(p.xyx*vec3(.1031,.103,.0973));q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
float wn(vec2 p){
 vec2 a=floor(p),u=fract(p);u=u*u*(3.-2.*u);
 return mix(mix(whash(a),whash(a+vec2(1,0)),u.x),mix(whash(a+vec2(0,1)),whash(a+1.),u.x),u.y);
}
vec2 rainRing(vec2 p,float time){
 vec2 a=floor(p);float seed=whash(a);vec2 d=fract(p)-.34-.32*vec2(seed,whash(a+2.1));
 float age=fract(time*1.47+seed*18.),r=length(d),h=r-.32*age;
 return d/(r+.025)*sin(h*86.)*(1.-age)*exp(-abs(h)*38.);
}
vec3 wetSurface(vec3 P,vec3 V,vec2 uv,float t,float dist,bool river,vec3 base) {
 vec2 x=P.xz;
 vec2 ripple=rainRing(x*1.6,t)+.58*rainRing(x*2.9,t*.87);
 float fade=1.-smoothstep(10.,61.,dist);
 float broad=wn(x*vec2(.6,1.9)+vec2(-t*.49,.21*t));
 float mid=wn(x*vec2(2.4,6.8)+broad*2.5+vec2(t*.71,-t*.61));
 float fine=wn(x*vec2(8.,24.)-t*1.33+mid)*fade;
 vec2 n=vec2(mid-.49,broad-.5)*.72+vec2(fine-.5*fade,mid-.5)*.42+ripple*fade*.8;
 float foam=0.;
 if(river){
   vec2 a=vec2(vessel.x+13.4,vessel.y)-x;
   float beam=abs(a.y),power=vessel.z;
   float u=beam-(min(2.15,.88+a.x*.49)+a.x*.14);
   float f=exp(-abs(u+mid*.44)*1.72)*smoothstep(-.1,1.3,a.x)*(1.-smoothstep(6.,32.,a.x));
   float trail=(1.-smoothstep(1.,3.6,beam))*(1.-smoothstep(14.,36.,a.x))*smoothstep(12.,14.,a.x);
   foam+=power*(f*1.2+trail*.76)*(.3+mid+fine*.42);
   n.y+=power*sin(6.*u+2.*mid-t*3.)*(f+trail)*1.3;
   for(int i=0;i<5;i++){
     vec4 h=hit[i];vec2 d=x-h.xy;float r=length(d);float age=h.z;
     float k=(r-age*1.89);float m=h.w*step(0.,age)*exp(-age*1.33-abs(k)*3.7);
     n+=m*d/max(r,.04)*cos(15.*k);foam+=m*(.38+mid);
   }
 }else n=n*.17+ripple*fade*.34;
 vec2 bend=n*vec2(.047,.114)*clamp(10./(dist+4.),.21,1.25);
 vec2 q=clamp(uv+bend,vec2(.002),vec2(.998));
 vec3 refl=texture(mir,q).rgb;
 refl=(refl*2.+texture(mir,q+vec2(.0007,.004)).rgb+texture(mir,q-vec2(.0007,.004)).rgb)*.25;
 float grazing=pow(1.-clamp(V.y,0.,1.),2.);
 float shine=pow(max(0.,1.-abs(n.y-.17)-abs(n.x+.02)*.5),16.);
 if(!river){
   float puddle=smoothstep(.32,.64,wn(x*vec2(.46,.82))*.75+mid*.25);
   return base*(.73+.23*mid)+refl*(.14+.34*grazing+.27*puddle)+vec3(.04,.08,.09)*shine;
 }
 vec3 water=mix(vec3(.014,.074,.102),vec3(.044,.22,.244),broad*.6+mid*.3);
 return mix(water,refl*(.8+.20*mid),.53+.41*grazing)+vec3(.14,.18,.16)*shine*fade+vec3(.52,.75,.71)*min(foam,1.);
}
`};
