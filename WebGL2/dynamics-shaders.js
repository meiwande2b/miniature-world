'use strict';
// Programs for the v2 dynamics layer. Stage coordinates are Z-up, PBR calculations in linear RGB.
const DynamicsShaders=(()=>{
const header=`#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
precision highp sampler2DArray;
precision highp sampler2DShadow;
`;
const view=`uniform mat4 vp;
out vec3 world;
out vec3 nrm;
out vec2 uv;
flat out int kind;
out vec3 paint;
out vec3 original;
vec3 turn(vec4 q,vec3 x){return x+2.*cross(q.xyz,cross(q.xyz,x)+q.w*x);}
`;
const actor=header+view+`
layout(location=0)in vec3 p;
layout(location=1)in vec3 n;
layout(location=2)in vec2 tex;
layout(location=3)in vec4 w;
layout(location=4)in uvec4 joints;
layout(location=5)in uint address;
layout(location=6)in uint mat;
layout(location=7)in vec3 vertexPaint;
uniform int externalMode;
uniform sampler2D bones;
uniform sampler2D morph;
uniform sampler2D deltaN;
uniform float keys[32];
uniform vec3 location;
uniform vec4 railL;
uniform vec4 railR;
uniform vec4 railAxis;
${typeof Wardrobe4==='undefined'?'':Wardrobe4.source}
vec3 gripLimit(vec3 x,vec4 rail){
 vec3 d=x-rail.xyz;
 d-=railAxis.xyz*clamp(dot(d,railAxis.xyz),-railAxis.w,railAxis.w);
 float r=length(d);
 return x+d*max(0.,rail.w-r)/max(1.e-6,r);
}
void main(){
 vec3 raw=p,N=n;
 int k=int(address>>5u);
 for(int i=0;i<int(address&31u);i++){
  int j=k+i;ivec2 q=ivec2(j&1023,j>>10);
  vec4 d=texelFetch(morph,q,0);float amount=keys[int(d.w)];
  if(amount>.0001){raw+=d.xyz*amount;N+=texelFetch(deltaN,q,0).xyz*amount;}
 }
 vec4 R=vec4(0),D=vec4(0);
 vec3 linearPosition=vec3(0.),linearNormal=vec3(0.);
 for(int i=0;i<4;i++){
  if(w[i]<=.00001)break;
  int j=int(joints[i]);vec4 r=texelFetch(bones,ivec2(0,j),0);
  vec4 d=texelFetch(bones,ivec2(1,j),0);
  if(externalMode==2){
   linearPosition+=w[i]*(turn(r,raw)+2.*(r.w*d.xyz-d.w*r.xyz+cross(r.xyz,d.xyz)));
   linearNormal+=w[i]*turn(r,N);
  }else{
   float a=dot(R,r)<0.?-w[i]:w[i];R+=a*r;D+=a*d;
  }
 }
 if(externalMode==2){
  world=location+linearPosition;nrm=linearNormal;
 }else{
  float inv=inversesqrt(max(dot(R,R),1.e-8));R*=inv;D*=inv;
  world=location+turn(R,raw)+2.*(R.w*D.xyz-D.w*R.xyz+cross(R.xyz,D.xyz));
  nrm=turn(R,N);
 }
 ${typeof Wardrobe4==='undefined'?'':'world=fitGarment(world);'}
 if(railL.w>0.)world=gripLimit(gripLimit(world,railL),railR);
 paint=externalMode>0?vertexPaint:vec3(1);
 uv=vec2(tex.x,1.-tex.y);kind=int(mat)+(externalMode>0?32:16);original=raw;
 gl_Position=vp*vec4(world,1);
}
`;
const rigid=header+view+`
layout(location=0)in vec3 p;
layout(location=1)in vec3 n;
layout(location=2)in vec3 color;
layout(location=3)in float category;
layout(location=4)in float id;
layout(location=5)in vec2 tex;
uniform sampler2D poses;
void main(){
 vec4 R=texelFetch(poses,ivec2(0,int(id)),0);
 vec4 T=texelFetch(poses,ivec2(1,int(id)),0);
 world=turn(R,p)+T.xyz;nrm=turn(R,n);paint=color;uv=tex;kind=int(category);original=p;
 gl_Position=vp*vec4(world,1.);
}
`;
const inputs=`
in vec3 world;
in vec3 nrm;
in vec2 uv;
in vec3 paint;
in vec3 original;
flat in int kind;
uniform sampler2DArray diffuse;
uniform vec3 garment;
`;
const shadowActor=header+inputs+`
void main(){
 if(kind>=32&&texture(diffuse,vec3(uv,float(kind-32))).a<.421)discard;
 if(kind>=18&&kind<=21&&texture(diffuse,vec3(uv,float(kind-16))).a<.421)discard;
}
`;
const shadow=header+`void main(){}`;
const sceneUniforms=`uniform vec3 eye;
uniform vec3 aim;
uniform mat4 light;
uniform sampler2DShadow shadow;
uniform vec3 sun;
uniform float texel;
uniform int mode;
uniform float floorZ;
uniform vec3 spots[4];
uniform vec3 feet[2];
uniform vec3 origin;
uniform float discardBelow;
uniform float exposure;
out vec4 pixel;
float sat(float v){return clamp(v,0.,1.);}
float hash(vec2 p){
 vec3 v=fract(p.xyx*vec3(.1031,.103,.0973));
 v+=dot(v,v.yzx+33.33);
 return fract((v.x+v.y)*v.z);
}
float noise(vec2 p){
 vec2 a=floor(p);vec2 f=fract(p);vec2 u=f*f*(3.-2.*f);
 return mix(mix(hash(a),hash(a+vec2(1,0)),u.x),mix(hash(a+vec2(0,1)),hash(a+1.),u.x),u.y);
}
`;
const lighting=sceneUniforms+`float visibility(vec3 p,vec3 N){
 float align=max(0.,dot(N,sun));
 vec4 a=light*vec4(p+N*(.001263+.00116*(1.-align)),1.);
 vec3 q=a.xyz/a.w*.5+.5;
 if(any(greaterThan(abs(q.xy-.5),vec2(.494))))return 1.;
 float depth=q.z-.000082;
 vec2 o=vec2(texel*1.124,0.);
 float c=texture(shadow,vec3(q.xy,depth))*.20;
 c+=.125*(texture(shadow,vec3(q.xy-o,depth))+texture(shadow,vec3(q.xy+o,depth))+
          texture(shadow,vec3(q.xy-o.yx,depth))+texture(shadow,vec3(q.xy+o.yx,depth)));
 vec2 d=texel*vec2(.94,1.241);
 c+=.075*(texture(shadow,vec3(q.xy+d,depth))+texture(shadow,vec3(q.xy-d,depth))+
           texture(shadow,vec3(q.xy+d*vec2(-1,1),depth))+texture(shadow,vec3(q.xy+d*vec2(1,-1),depth)));
 if(p.z<floorZ+.015){
   // A larger diffuse shadow kernel only on the receiving plane.
   float w=0.;
   for(int k=0;k<13;k++){
     float a=float(k)*2.3999632;
     vec2 d0=vec2(cos(a),sin(a))*texel*(2.1+float(k)*.636);
     w+=texture(shadow,vec3(q.xy+d0,depth-.000215*length(d0)/texel));
   }
   c=mix(c,w/13.,.758);
 }
 return c;
}
vec3 display(vec3 x){
 x=max(vec3(0),x*exposure);
 vec3 c=min(x,vec3(.61))+max(vec3(0),x-.61)/(1.+max(vec3(0),x-.61)*2.59);
 return pow(max(vec3(.00012),c),vec3(1./2.2));
}
float grid(vec2 p,float width){
 vec2 f=abs(fract(p-.5)-.5)/max(fwidth(p),vec2(.0001));
 return 1.-smoothstep(width-.4,width+.56,min(f.x,f.y));
}
vec3 floorColor(vec3 P,vec3 V,float occ){
 vec2 ground=P.xy;
 vec2 local=ground-aim.xy;
 float r=length(local);
 float lightFall=exp(-.061*r*r);
 float v=noise(ground*21.)*.6+noise(ground*3.6)*.4;
 float spec=pow(sat(dot(vec3(0.,0.,1.),normalize(sun+V))),22.);
 vec3 floorTint=mix(vec3(.045,.064,.086),vec3(.116,.155,.193),.36+.642*lightFall);
 float g=grid(ground,.474);
 float minor=grid(2.*ground,.383);
 float base=1.+.062*(v-.5);
 float masking=1.-smoothstep(2.35,7.3,r);
 float line=1.-smoothstep(.003,.009,abs(P.y-.87));
 float tick=(1.-smoothstep(.002,.008,abs(fract(ground.x*5.+.5)-.5)*.2));
 float m=step(.938,fract(ground.x+.028));
 float ruler=step(0.,P.y-.866)*step(P.y-.866,.042+.042*m);
 if(mode==0){
   floorTint+=vec3(.035,.055,.061)*(tick*ruler+.494*line)*masking;
   floorTint+=vec3(.041,.059,.055)*(1.-smoothstep(.0015,.007,abs(P.y+.87)))*masking*.73;
 }
 floorTint+=(g*.018+minor*.005)*masking+spec*.15;
 float contact=1.;
 for(int i=0;i<2;i++){
   vec3 d=P-feet[i];
   float factor=dot(d.xy,d.xy)/.026+max(0.,-d.z-.066)*9.2;
   contact*=1.-.52*exp(-factor);
 }
 for(int i=0;i<4;i++){
   vec2 d=P.xy-spots[i].xy;
   float width=spots[i].z;
   if(width>.0001)contact*=1.-.58*exp(-dot(d,d)/(width*width));
 }
 float fade=1.-smoothstep(1.2,8.3,r);
 vec3 c=floorTint*base*mix(.442,1.,occ)*mix(.344,1.,lightFall)*contact;
 vec3 sky=vec3(.033,.045,.062);
 return mix(sky,c,fade);
}
`;
const material=` vec3 albedo=paint;
 float rough=.69,metal=.0,wrap=.097,sheen=.03,shine=0.;
 float coverage=1.;
 #ifdef ONLY_SET
 const bool skin=false,eyes=false;
 #else
 bool skin=kind==23;
 bool eyes=kind==18;
 if(kind>=32){
   int id=kind-32;
   vec4 texel=texture(diffuse,vec3(uv,float(id)));
   if(texel.a<(coverageAA?.073:.366))discard;
   coverage=coverageAA?smoothstep(.058,.95,texel.a):1.;
   rough=surface[id].x;metal=surface[id].y;albedo=texel.rgb*paint;
   int tag=int(surface[id].z);
   eyes=tag==1;skin=tag==2;
   if(eyes){rough=.167;shine=.094;albedo=max(albedo,vec3(.039));}
   if(skin){wrap=.307;rough=max(rough,.49);}
   if(tag==3){rough=.321;shine=.168;}
 }else if(kind>=16){
   vec4 texel=texture(diffuse,vec3(uv,float(kind-16)));
   if(kind==19||kind==20||kind==21){
    if(texel.a<(coverageAA?.073:.366))discard;
    coverage=coverageAA?smoothstep(.058,.95,texel.a):1.;
    albedo=texel.rgb;rough=.512;sheen=.1;
    if(kind==20){
     albedo=mix(vec3(.294,.191,.128),albedo,.447);
     if(coverageAA)coverage*=.721;
    }
    if(kind==21&&coverageAA)coverage*=.834;
   }else{
    albedo=texel.rgb;
    if(kind==16){albedo*=garment;sheen=.12;rough=.746;}
    if(kind==17){rough=.457;sheen=.1;}
    if(eyes){
     if(texel.a<.45)discard;
     float rad=min(length(uv-vec2(.292,.711)),length(uv-vec2(.707,.298)));
     float mask=smoothstep(.035,.042,rad)*(1.-smoothstep(.098,.119,rad));
     vec3 tint=iris.rgb*sqrt(.178+pow(texel.r,2.2)*7.41);
     albedo=mix(albedo,tint,mask);
     rough=.163;shine=.02+mask*iris.w;
    }
    if(kind==22){rough=.334;shine=.085;}
    if(skin){rough=.569;albedo*=vec3(.998,.944,.916);wrap=.307;}
   }
 }else
 #endif
 {
   if(kind==0||kind==7||kind==8){
    float grains=noise(uv*136.);float wash=noise(uv*9.91);
    albedo*=.841+.121*wash+.135*grains;
    if(kind==7){
     albedo*=.827+.246*noise(uv*vec2(3.24,137.));
    }
    if(kind==8){rough=.533;sheen=.043;}
   }
   if(kind==2){albedo=mix(albedo,vec3(.384,.718,.789),.522);rough=.15;metal=.462;shine=.037;}
   if(kind==3){rough=.34;metal=.626;}
   if(kind==4){rough=.32;metal=.21;}
   if(kind==5){shine=1.2;}
   if(kind==6){rough=.583;sheen=.056;}
   if(kind==9||kind==12){rough=.757;wrap=.263;sheen=.21;}
   if(kind==12){
    // In material UV coordinates the strip is continuous across deforming triangles.
    float signedBand=.5-uv.x+.323*(uv.y-.5);
    float d=abs(signedBand),aa=max(.000001,.581*fwidth(signedBand));
    vec2 du=max(vec2(.000001),.581*fwidth(uv));
    vec2 edge=min(uv,1.-uv),width=vec2(.03,.05);
    vec2 inside=smoothstep(width-du,width+du,edge);
    float border=1.-min(inside.x,inside.y);
    float stripe=max(1.-smoothstep(.11-aa,.11+aa,d),1.-smoothstep(.025-aa,.025+aa,abs(d-.301)));
    float orange=max(border,1.-smoothstep(.08-aa,.08+aa,d));
    albedo=mix(albedo,vec3(241.,232.,201.)/255.,stripe);
    albedo=mix(albedo,vec3(237.,151.,52.)/255.,orange);
   }
 }
`;
const fragment=header+inputs+lighting+`
uniform vec4 iris;
uniform vec3 surface[32];
uniform bool coverageAA;
void main(){
 if(world.z<discardBelow)discard;
 vec3 V=normalize(eye-world);
 vec3 N=normalize(nrm);if(dot(N,V)<-.035)N*=-1.;
 float occ=visibility(world,N);
 if(kind==1){pixel=vec4(display(floorColor(world,V,occ)),1.);return;}
`+material+` albedo=pow(max(albedo,vec3(.0001)),vec3(2.2));
 float nl=dot(N,sun),nv=sat(dot(N,V)),nh=sat(dot(N,normalize(sun+V)));
 float rim=pow(1.-nv,3.49);
 float hemi=sat(N.z*.5+.5);
 if(skin||eyes)occ=mix(occ,1.,.417);
 vec3 key=vec3(1.063,.899,.713)*sat((nl+wrap)/(1.+wrap))*occ;
 vec3 fill=mix(vec3(.194,.19,.195),vec3(.547,.662,.798),hemi)*.822;
 float side=max(.0,dot(N,normalize(vec3(-.52,.739,.512))));
 vec3 outline=vec3(.411,.715,.947)*pow(side,2.12);
 vec3 F0=mix(vec3(.042),albedo,metal);
 float a=max(.023,rough*rough);float d=1.+nh*nh*(a*a-1.);
 float D=min(47.,a*a/max(3.14159*d*d,.0001));
 vec3 spec=F0*D*occ*max(0.,nl)*.522;
 vec3 lit=albedo*(fill+key+outline*.54)*(1.-metal*.57)+spec;
 lit+=rim*(.011+outline*(.142+sheen)+albedo*sheen)+outline*metal*.31;
 if(skin)lit+=vec3(.147,.046,.022)*sat(1.-abs(nl*2.12))*(.35+occ*.65)*albedo;
 if(eyes){
  lit+=vec3(.73,.882,1.)*pow(sat(dot(N,normalize(V+vec3(.13,-.34,.19)))),161.);
  lit+=vec3(.39,.335,.275)*pow(sat(dot(N,normalize(V+vec3(.15,.234,.128)))),355.);
 }
 if(kind==2)lit+=mix(vec3(.037,.068,.1),vec3(.46,.75,.831),sat(reflect(-V,N).z))*(.17+rim*.715);
 lit*=mix(.635,1.,smoothstep(-.02,.413,world.z-floorZ));
 lit+=albedo*shine;
 if(kind==2){
  vec3 sky=reflect(-V,N);
  float panel=pow(sat(dot(sky,normalize(vec3(-.38,.55,.85)))),33.);
  lit+=vec3(.217,.32,.42)*panel+vec3(.124,.271,.351)*rim;
  pixel=vec4(display(lit),.3+.316*rim+.157*panel);
 }else pixel=vec4(display(lit),coverage);
}
`;


const waterVertex=header+`
layout(location=0)in vec2 xy;
layout(location=1)in vec2 id;
layout(location=2)in float cover;
uniform float layerDepth;
out float wetEdge;
uniform mat4 vp;
#ifdef INTERPOLATE_FIELD
uniform sampler2D fieldNext;
uniform float fieldPhase;
#endif
uniform sampler2D field;
uniform float level;
uniform vec2 cell;
uniform float time;
out vec3 world;
out vec3 normalWave;
out float foam;
vec2 wave(ivec2 p){
 vec2 a=texelFetch(field,p,0).rg;
 #ifdef INTERPOLATE_FIELD
 if(fieldPhase>0.)a=mix(a,texelFetch(fieldNext,p,0).rg,fieldPhase);
 #endif
 return a;
}
float height(ivec2 p){
 return wave(clamp(p,ivec2(0),textureSize(field,0)-1)).r;
}
void main(){
 ivec2 k=ivec2(id);
 vec2 q=wave(k);
 vec2 h=vec2(height(k+ivec2(1,0))-height(k-ivec2(1,0)),
             height(k+ivec2(0,1))-height(k-ivec2(0,1)))/(2.*cell);
 float wind=.0028*sin(5.1*xy.x+2.52*xy.y-time*2.864)+.00194*sin(-3.427*xy.x+8.41*xy.y+time*4.86);
 wetEdge=cover;
 world=vec3(xy,level+(q.r+wind)*cover-(1.-cover)*layerDepth);
 normalWave=normalize(vec3(-1.24*h,1.));foam=q.g;
 gl_Position=vp*vec4(world,1.);
}`;
const crestVertex=header+`
layout(location=0)in vec3 position;
layout(location=1)in vec3 sheetNormal;
layout(location=2)in vec2 film;
uniform mat4 vp;
out vec3 world;
out float wetEdge;
out vec3 normalWave;
out float foam;
void main(){
 world=position;
 normalWave=sheetNormal;
 foam=film.x;
 wetEdge=film.y;
 gl_Position=vp*vec4(world,1.);
}`;

const waterInputs=`in vec3 world;in vec3 normalWave;in float foam;
uniform sampler2D reflection,refracted;
uniform float layerDepth,isPuddle;
uniform bool crest;
in float wetEdge;
uniform float time;
uniform vec2 resolution;
`;
const ripple=` if(wetEdge<.03)discard;
 vec2 p=world.xy;float n=noise(p*vec2(13.,18.)+time*vec2(.766,-.581));
 float q=noise(p*vec2(6.34,17.)-time*vec2(.703,-.449));
 vec3 N=normalize(normalWave+vec3((n-.5)*.077,(q-.5)*.14,0.));
 vec3 V=normalize(eye-world);
 vec2 uv=gl_FragCoord.xy/resolution;
 vec2 bend=(N.xy*vec2(.083,.211)+vec2(q-.5,n-.5)*.018);
 vec3 reflected=texture(reflection,clamp(uv+bend,vec2(.001),vec2(.999))).rgb;
 float cosAngle=sat(abs(dot(N,V)));float fres=.096+.761*pow(1.-cosAngle,3.6);
 vec3 water=mix(vec3(.017,.123,.143),vec3(.027,.225,.244),n*.47+q*.237);
 float distanceInWater=layerDepth*wetEdge/max(.33,cosAngle);
 vec2 offset=clamp(bend*distanceInWater*1.22+vec2(.0028,.009)*distanceInWater,vec2(-.037),vec2(.037));
`;
const waterFragment=header+lighting+waterInputs+`void main(){
`+ripple+` vec3 through=pow(texture(refracted,clamp(uv-offset,vec2(.001),vec2(.999))).rgb,vec3(2.2));
 vec3 transmission=exp(-vec3(3.821,1.913,1.716)*distanceInWater);
 vec3 volume=mix(water,through,transmission);
 if(crest){volume=mix(through,vec3(.133,.519,.612),.144);fres+=.083;}
 vec3 c=mix(volume,pow(max(vec3(0),reflected),vec3(2.2)),mix(.07,.025,isPuddle)+fres*.942);
 c*=mix(.57,1.,visibility(world,N));
 c+=vec3(.921,1.,.988)*.875*pow(sat(dot(normalize(V+sun),N)),164.);
 vec2 sunline=reflect(-V,N).xy;
 float glint=pow(sat(1.-abs(sunline.x+.47)*1.47),21.);
 c+=vec3(.35,.65,.91)*glint*.064;
 c+=vec3(.245,.886,.904)*sat(length(N.xy)*1.06)*.376;
 c=mix(c,vec3(.787,.955,.956),sat(foam*(1.1+hash(p*391.))*1.421));
 pixel=vec4(display(c),crest?wetEdge*.687:smoothstep(.03,.493,wetEdge)*.963);
}`;
const grains=header+`
layout(location=0)in vec3 p;
layout(location=1)in vec4 rgba;
layout(location=2)in float radius;
layout(location=3)in float style;
layout(location=4)in float spin;
uniform mat4 vp;
uniform float focal;
out vec4 paint;flat out int mode;out vec2 angle;
void main(){
 gl_Position=vp*vec4(p,1.);
 gl_PointSize=clamp(focal*radius/max(.01,gl_Position.w),1.,216.);
 paint=rgba;mode=int(style);angle=vec2(cos(spin),sin(spin));
}`;
const grainColor=header+`
in vec4 paint;flat in int mode;in vec2 angle;out vec4 pixel;
uniform bool linearOutput;
float hash(vec2 p){vec3 t=fract(p.xyx*vec3(.106,.111,.103));t+=dot(t,t.yzx+23.32);return fract((t.x+t.z)*t.y);}
void main(){
 vec2 q=gl_PointCoord*2.-1.;q=mat2(angle,-angle.y,angle.x)*q;float r=length(q);
 if(mode==0){
   if(max(abs(q.x+.2*q.y),abs(q.y)*1.34)>.753)discard;
   pixel=vec4(paint.rgb*(1.12+.28*q.x),paint.a);
 }else if(mode==1){
   // At the exact outline a fused multiply-subtract can be negative even
   // after a rounded r passed the discard test. Keep fractional powers finite.
   float edge=1.-dot(q,q);
   if(edge<.00001)discard;
   float a=paint.a*pow(max(edge,.00001),2.352)*(.92+hash(q*.42)*.12);
   pixel=vec4(paint.rgb,a);
 }else if(mode==2){
   if(r>1.)discard;
   float rim=smoothstep(.432,.922,r);
   float sun=pow(max(0.,1.-1.4*length(q+vec2(.31,.32))),3.);
   pixel=vec4(mix(vec3(.346,.501,.61),paint.rgb,.157+.743*rim)+vec3(1.26*sun),paint.a*(.462+.49*rim));
 }else{
   float f=1.-smoothstep(.72,1.,r);
   pixel=vec4(paint.rgb,paint.a*f);
 }
 if(linearOutput)pixel.rgb=pow(max(vec3(0.),pixel.rgb),vec3(2.2));
}`;
// Depth tested view slices through 3D powder. Local density is reconstructed in
// the volume's coordinate frame so it stays attached when orbiting the particles.
const cloudVertex=header+` 
layout(location=0)in vec4 sphere;
layout(location=1)in vec4 tint;
layout(location=2)in vec4 param;
uniform mat4 vp;
uniform mat3 axes;
out vec3 uvw;
flat out vec4 light;
flat out vec3 phase;
void main(){
 vec2 xy=vec2((gl_VertexID&1)==0?-1.:1.,gl_VertexID<2?-1.:1.);
 xy*=sqrt(max(.0,1.-param.x*param.x));
 vec3 delta=axes*vec3(xy,param.x);
 uvw=delta*vec3(1.,1.127,1.403);
 phase=param.yzw;
 light=tint;
 gl_Position=vp*vec4(sphere.xyz+sphere.w*delta,1.);
}
`;
const cloudColor=header+`
precision highp sampler3D;
uniform sampler3D turbulence;
uniform bool linearOutput;
uniform vec3 keyDirection;
in vec3 uvw;
flat in vec4 light;
flat in vec3 phase;
out vec4 pixel;
float noise(vec3 x){return textureLod(turbulence,x,.0).r;}
void main(){
 float r=dot(uvw,uvw);if(r>=1.)discard;
 vec3 p=uvw*.052+phase;
 float base=noise(p)*.629+noise(p*2.31)*.268+noise(p*4.76)*.103;
 float air=smoothstep(.247,.748,base);
 float density=light.w*(.064+air*1.85)*pow(max(0.,1.-sqrt(r)),1.43);
 float alpha=1.-exp(-density);
 vec3 sun=linearOutput?keyDirection:normalize(vec3(.62,-.4,1.));
 vec3 col=light.rgb*(.932+.142*dot(sun,uvw)+.145*(air-.417));
 pixel=vec4(linearOutput?pow(max(vec3(0.),col),vec3(2.2)):col,alpha);
}
`;
return {header,inputs,sceneUniforms,material,waterInputs,ripple,actor,rigid,fragment,shadowActor,shadow,waterVertex,crestVertex,waterFragment,grains,grainColor,cloudVertex,cloudColor};
})();
