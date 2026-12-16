'use strict';
// Optional WebGL2 lighting and optical finishing for Micro World 3.
// xyz in metres, Z up, light azimuth from +X towards +Y, exposure in stops.
// The legacy programs remain valid and are restored by apply(world,null).
const Cinema3=(()=>{
 const {unit,sub,add,scale,clamp,Owner}=Dynamics,sh=DynamicsShaders;
 const cross=([a,b,c],[x,y,z])=>[b*z-c*y,c*x-a*z,a*y-b*x];
 const dot=(v,w)=>v[0]*w[0]+v[1]*w[1]+v[2]*w[2];
 const rad=Math.PI/180;
 const bind=(g,i,loc,tex)=>{g.activeTexture(g.TEXTURE0+i);g.bindTexture(g.TEXTURE_2D,tex);g.uniform1i(loc,i)};
 const finite=(x,min,max,d)=>Number.isFinite(x)?clamp(x,min,max):d;
 const linear=c=>Array.isArray(c)?c.map(n=>finite(n,0,1,0)**2.2):[16,8,0].map(i=>(((c>>i)&255)/255)**2.2);
 const groundIds=['concrete','grid','dark','wet'];
 const styles={
  studio:{
   params:{azimuth:-43,elevation:39,ground:'concrete',fog:.0045,bloom:.105,grain:0,softness:1.18},
   key:[1.157,1.021,.896],fill:[.45,.581,.754],bounce:[.357,.297,.263],rim:[.865,1.096,1.357],
   lower:[.077,.121,.176],upper:[.005,.014,.032],ground:[.078,.098,.121],
   tone:[1.016,.997,.981],haze:[.119,.172,.231],shape:0
  },
  sunset:{
   params:{azimuth:47,elevation:23,ground:'concrete',fog:.013,bloom:.264,grain:0,softness:.88,exposure:.1},
   key:[1.954,1.095,.561],fill:[.39,.585,.822],bounce:[.437,.292,.218],rim:[.961,.608,.394],
   lower:[1.31,.617,.324],upper:[.196,.407,.655],ground:[.119,.114,.109],
   tone:[1.039,1.012,.964],haze:[.51,.333,.254],shape:1
  },
  blue:{
   params:{azimuth:-65,elevation:31,ground:'wet',fog:.018,bloom:.343,grain:0,softness:.846,exposure:-.22},
   key:[.29,.677,1.154],fill:[.145,.222,.38],bounce:[.141,.106,.116],rim:[1.83,.661,.181],
   lower:[.16,.246,.393],upper:[.009,.021,.072],ground:[.073,.086,.118],
   tone:[.951,1.027,1.071],haze:[.069,.122,.198],shape:2
  },
  cloud:{
   params:{azimuth:5,elevation:55,ground:'concrete',fog:.014,bloom:.124,grain:0,softness:1.72},
   key:[.68,.672,.664],fill:[.678,.74,.86],bounce:[.449,.377,.323],rim:[.631,.699,.738],
   lower:[.807,.869,.933],upper:[.361,.531,.697],ground:[.142,.145,.146],
   tone:[.994,1.014,1.029],haze:[.49,.567,.64],shape:3
  }
 };
 function defaults(look='studio'){
  if(!Object.hasOwn(styles,look))look='studio';
  return {look,exposure:0,key:1,fill:1,rim:1,contrast:1.055,saturation:1.041,vignette:.291,...styles[look].params}
 }
 const limits={exposure:[-3,3],key:[0,3],fill:[0,3],rim:[0,3],azimuth:[-360,360],elevation:[3,89],
   fog:[0,.18],bloom:[0,1],grain:[0,1],softness:[.05,2.5],contrast:[.5,1.6],saturation:[0,2],vignette:[0,1]};
 function resolve(source={}){
  const s=typeof source==='string'?{look:source}:source||{},result=defaults(s.look);
  if(groundIds.includes(s.ground))result.ground=s.ground;
  for(let k in limits)result[k]=finite(s[k],...limits[k],result[k]);
  return result
 }
 function focus(world,cam){
  const aim=cam.aim,eye=cam.eye;
  if(cam.focus>0&&Number.isFinite(cam.focus))return cam.focus;
  const dir=sub(aim,eye),distance=Math.max(.074,Math.hypot(...dir));
  if(!world?.shouldDrawBody||distance>4.2)return distance;
  const ramp=(a,b,x)=>{let t=clamp((x-a)/(b-a),0,1);return t*t*(3.-2.*t)};
  const forward=scale(dir,1/distance);
  let depth=distance,best=0;
  for(const actor of [world.actor,...(world.cast||[]).map(a=>a.body)]){
   if(!actor?.root||actor.ids.eye_l==null||actor.ids.eye_r==null)continue;
   const mid=scale(add(actor.point('eye_l'),actor.point('eye_r')),.5);
   const weight=(1.-ramp(.174,.307,Math.hypot(...sub(mid,aim))))*(1.-ramp(2.51,4.2,distance));
   if(weight>best){
    const eyeDepth=dot(sub(mid,eye),forward)-.011;
    depth=distance+weight*(eyeDepth-distance);
    best=weight
   }
  }
  return Math.max(.074,depth)
 }
 const triangle=sh.header+`
 out vec2 uv;
 void main(){
  vec2 p=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2));
  uv=p;gl_Position=vec4(p*2.-1.,0.,1.);
 }`;
 const filmic=`
 // Continuous photographic toe and shoulder. Above diffuse white, chroma follows
 // the available display luminance so one channel cannot clip to a primary colour.
 vec3 roll(vec3 x){
  x=max(vec3(0.),x);
  float l=dot(x,vec3(.2126,.7152,.0722));
  vec3 y=x*(1.619*x+.128)/(x*(1.609*x+.736)+.207);
  float h=smoothstep(.82,5.23,l);
  y=mix(y,vec3(dot(y,vec3(.2126,.7152,.0722))),.248*h);
  return max(vec3(0.),y);
 }
 vec3 srgb(vec3 x){
  x=max(vec3(0.),x);
  return mix(x*12.92,1.055*pow(x,vec3(.41666667))-.055,step(vec3(.0031308),x));
 }
 vec3 toLinear(vec3 x){
  return mix(x/12.92,pow((x+.055)/1.055,vec3(2.4)),step(vec3(.04045),x));
 }
 `;
 const source=`
 uniform vec3 keyColor,fillColor,bounceColor,rimColor,rimDir,skyLow,skyHigh,hazeColor,deckColor;
 uniform float shapeId,softness,span,fog;
 uniform int groundId;
 uniform vec4 soleContacts[24];
 uniform int soleCount;
 uniform bool linearOutput;
 uniform sampler2D rawDepth;
 uniform mat4 wideView;
 uniform sampler2DShadow wideShadow;
 uniform float widePixel;
 uniform int lampCount;
 uniform vec4 lamps[8],radiance[8];
 uniform vec2 resolution3;
 uniform sampler2D floorMirror;
 uniform bool mirrorPass;
 vec3 display(vec3 x){return linearOutput?clamp(x,0.,64.):srgb(roll(x*exposure));}
 // Noise is defined on a lattice. Above the pixel bandwidth use its analytic
 // mean, retaining the low octaves without flashing fine detail in motion.
 float detailWeight(vec2 dx,vec2 dy){
  float span2=max(dot(dx,dx),dot(dy,dy));
  // Approximate the footprint integral with a smooth fourth-order rolloff.
  // Detail is attenuated continuously as the projected size changes.
  return 1./(1.+1.42*span2*span2);
 }
 float surfaceNoise(vec2 uv,vec2 dx,vec2 dy,vec2 rate){
  return .5+(noise(uv*rate)-.5)*detailWeight(dx*rate,dy*rate);
 }
 // A broad horizon at grazing angles keeps polished facets readable.
 vec3 skyColor(vec3 dir){
  float u=clamp(dir.z,0.,1.);
  vec3 c=mix(skyLow,skyHigh,1.-exp(-3.27*u));
  float n=sat(dot(dir,sun));
  if(shapeId<.5){
    c+=.023*fillColor*pow(n,7.);
  }else{
    c+=keyColor*(.247*pow(n,8.)+.48*pow(n,192.)+2.2*pow(n,2420.));
  }
  return c;
 }
 vec3 environmentSky(vec3 direction,vec2 screen){
  vec3 sky=skyColor(direction);
  if(shapeId<.5){
   float glow=exp(-4.77*dot(screen-vec2(.6,.25),screen-vec2(.6,.25)));
   sky=mix(skyHigh,skyLow,.016+glow*.866);
  }
  if(shapeId>2.5){
   vec2 q=direction.xy/max(direction.z+.12,.095);
   float cloud=noise(q*2.7)+.7*noise(q*5.21)+.22*noise(q*13.8);
   sky*=.85+.193*cloud;
  }
  return mix(sky,hazeColor,(1.-smoothstep(-.13,.32,direction.z))*(1.-exp(-fog*33.)));
 }
 vec3 lightRay(vec3 delta,int i){
  float d=dot(delta,delta),range=radiance[i].w;
  float edge=1.-smoothstep(.32,1.,d/(range*range));
  return radiance[i].rgb*edge/(d+lamps[i].w*lamps[i].w);
 }
 float distantShadow(vec3 p,vec3 N){
  if(widePixel==0.)return 1.;
  float tilt=1.-abs(dot(N,sun));
  vec3 q=(wideView*vec4(p+N*(.72+1.1*tilt)*42.*widePixel,1.)).xyz*.5+.5;
  float r=max(abs(q.x-.5),abs(q.y-.5));
  if(r>.495||q.z>=1.||q.z<=0.)return 1.;
  float z=q.z-(.261+.193*tilt)*widePixel;
  vec2 a=vec2(1.03,.787)*widePixel,b=vec2(a.y,-a.x);
  float v=.27*texture(wideShadow,vec3(q.xy,z));
  v+=.1825*(texture(wideShadow,vec3(q.xy+a,z))+texture(wideShadow,vec3(q.xy-a,z))+
            texture(wideShadow,vec3(q.xy+b,z))+texture(wideShadow,vec3(q.xy-b,z)));
  return mix(.238+.762*v,1.,smoothstep(.419,.495,r));
 }
 // PCSS on a texel-snapped directional map. Estimate the occluder distance at
 // the receiver and widen the disk in proportion to separation.
 float visibility(vec3 p,vec3 N){
  float backdrop=distantShadow(p,N);
  float facing=abs(dot(sun,N));
  float pixelSpan=texel*span;
  float bias=(.37+1.58*(1.-facing))*pixelSpan;
  vec3 offset=N*smoothstep(-.12,.18,dot(N,sun))*bias+sun*(.081*pixelSpan);
  vec3 q=(light*vec4(p+offset,1.)).xyz*.5+.5;
  float boundary=max(abs(q.x-.5),abs(q.y-.5));
  if(boundary>.497||q.z<=0.||q.z>=1.)return backdrop;
  float z=q.z-texel*.196;
  float slope=max(.0,1.-facing);
  vec2 scan=vec2(texel*1.44,0.);
  float comp=texture(shadow,vec3(q.xy,z));
  const mat2 twist=mat2(-.737368879,.675490294,-.675490294,-.737368879);
  float blocked=0.,distanceToBlocker=0.;
  for(int j=0;j<8;j++){
   float d=float(j)*.722+.26;
   vec2 delta=scan*d;
   float h=textureLod(rawDepth,q.xy+delta,0.).x;
   float t=(z-h)*span*4.;
   float hit=step(pixelSpan*(.613+d*slope*1.38),t);
   distanceToBlocker+=max(t,0.)*hit;blocked+=hit;
   scan=twist*scan;
  }
  if(blocked==0.&&comp>.999)return backdrop;
  float penumbra=clamp(.895+softness*.048*distanceToBlocker/(max(blocked,1.)*pixelSpan),.894,16.);
  float avg=.57*comp;
  vec2 d=vec2(.25,.9682458);
  float rBias=slope*texel*.213;
  for(int j=0;j<16;j++){
   float dist=penumbra*sqrt((float(j)+.43)*.0625);
   avg+=textureLod(shadow,vec3(q.xy+d*dist*texel,z-rBias*dist),0.);
   d=twist*d;
  }
  return min(backdrop,mix(avg/16.57,1.,smoothstep(.432,.497,boundary)));
 }
 // Height-integrated extinction with a shadowed forward-scattering lobe.
 vec3 atmosphere(vec3 color,vec3 p,vec3 view){
  if(fog<=.00001)return color;
  float d=min(length(eye-p),75.);
  float h=clamp(.204*(p.z-eye.z),-7.,7.);
  float fall=(abs(h)<.001)?1.-h*.5:(1.-exp(-h))/h;
  float pathDistance=d*d/(d+max(2.,distance(eye,aim)*1.23));
  float amount=1.-exp(-fog*pathDistance*max(.07,exp(-.204*max(0.,eye.z-floorZ))*fall));
  vec3 haze=hazeColor;
  float forward=pow(sat(dot(-view,sun)),4.);
  if(forward>.025){
    vec3 a=(light*vec4(p,1.)).xyz*.5+.5;
    vec3 b=(light*vec4(eye,1.)).xyz*.5+.5;
    float integrated=0.;
    for(int j=0;j<8;j++){
     vec3 q=mix(a,b,(.5+float(j))*.125);
     integrated+=max(abs(q.x-.5),abs(q.y-.5))<.49?textureLod(shadow,q,0.):1.;
    }
    haze+=keyColor*.041*forward*integrated;
  }
  for(int i=0;i<lampCount;i++){
   vec3 connection=lamps[i].xyz-eye;
   float along=clamp(-dot(connection,view),0.,d);
   vec3 delta=connection+along*view;
   float soft=max(.18,lamps[i].w);
   float sq=dot(delta,delta);
   haze+=radiance[i].rgb*(.22/(1.+d*.15))*exp(-sq/(soft*soft*7.))/(.27+sq);
  }
  return mix(color,haze,amount);
 }
 `;

 const common=sh.header+sh.sceneUniforms+filmic+source;
 const skyFragment=common+`
 in vec2 uv;
 uniform mat3 rays;
 void main(){
  vec3 direction=normalize(rays*vec3(uv*2.-1.,1.));
  if(mirrorPass)direction.z=-direction.z;
  pixel=vec4(display(environmentSky(direction,uv)),1.);
 }
 `;
 // Supply UV derivatives before the material branches. The shared legacy
 // fragment source also feeds the independent, unfiltered 2.0 renderer.
 const filteredMaterial=sh.material
  .replace('noise(uv*136.)','surfaceNoise(uv,du,dv,vec2(136.))')
  .replace('noise(uv*9.91)','surfaceNoise(uv,du,dv,vec2(9.91))')
  .replace('noise(uv*vec2(3.24,137.))','timber(uv,du,dv,paint)');
 const surfaceShader=common+sh.inputs+`
 float timber(vec2 p,vec2 dx,vec2 dy,vec3 tint){
  // Long fibres follow the boards. Keeping multiple physical scales means
  // distant planks still read as wood when individual fibres are subpixel.
  p+=tint.rb*vec2(7.31,1.76);
  p.x+=.012*(noise(p*vec2(6.2,4.17))-.5);
  float band=surfaceNoise(p,dx,dy,vec2(36.,3.71));
  float line=surfaceNoise(p,dx,dy,vec2(86.,7.43));
  float pore=surfaceNoise(p,dx,dy,vec2(4.14,127.));
  return .5+.568*(band-.5)+.523*(line-.5)+.316*(pore-.5);
 }
 uniform vec4 iris;
 uniform vec3 surface[32];
 uniform bool coverageAA,hasIce;
 uniform vec3 iceExtent;
 uniform vec4 touchCenters[24];
 uniform int touchCount;
 float ramp(float x){float a=1.-sat(x);return a*a*a*a*a;}
 vec3 fresnel(vec3 f0,float x){return mix(f0,vec3(1.),ramp(x));}
 vec3 ggx(vec3 L,vec3 V,vec3 N,vec3 albedo,float rough,float metal,float wrap,vec3 f0){
  vec3 H=normalize(V+L);
  float nv=max(dot(N,V),.004),nl=sat(dot(N,L)),nh=sat(dot(N,H)),hv=sat(dot(H,V));
  float a=max(.0196,rough*rough),a2=a*a;
  float aD=1.+(a2-1.)*nh*nh;
  float D=a2/max(.00001,aD*aD);
  vec3 F=fresnel(f0,hv);
  float k=(rough+1.)*(rough+1.)*.125;
  float masking=1./max(.01,4.*mix(k,1.,nv)*mix(k,1.,nl));
  float diff=sat((dot(N,L)+wrap)/(1.+wrap));
  vec3 diffuseTerm=albedo*(1.-metal)*diff*(vec3(1.)-F);
  return diffuseTerm+F*min(19.,nl*D*masking);
 }
 // Glossy distant rectangular studio panels, with roughness integrated into the lobe.
 vec3 environment(vec3 r,float rough){
  vec3 c=mix(.282*bounceColor,skyColor(r),smoothstep(-.6,.17,r.z));
  float n=pow(sat(dot(r,rimDir)),6.+49.*(1.-rough));
  float softbox=smoothstep(.933-.365*rough,.992,abs(dot(r.xy,vec2(.55,.835))));
  c+=rimColor*(n*.64+softbox*.142);
  return c;
 }
 float grid(vec2 p,float width){
  vec2 f=abs(fract(p-.5)-.5)/max(fwidth(p),vec2(.0001));
  return 1.-smoothstep(width-.4,width+.56,min(f.x,f.y));
 }
 float limbContact(vec3 p,vec3 n){
  float blocked=0.;
  for(int i=0;i<touchCount;i++){
   vec3 delta=touchCenters[i].xyz-p;
   float radius=touchCenters[i].w;
   float d2=dot(delta,delta);
   if(d2<radius*radius*9.){
    float f=smoothstep(-.14,.61,dot(n,delta)/radius);
    float closeness=1.-smoothstep(.37,2.64,sqrt(d2)/radius);
    blocked=max(blocked,f*closeness);
   }
  }
  return 1.-.543*blocked;
 }
 float soles(vec3 p){
  float g=1.;
  for(int i=0;i<soleCount;i+=2){
   vec3 a=soleContacts[i].xyz,b=soleContacts[i+1].xyz;
   vec2 segment=b.xy-a.xy;
   float parameter=sat(dot(p.xy-a.xy,segment)/max(.00001,dot(segment,segment)));
   vec3 offset=p-mix(a,b,parameter);
   float radius=soleContacts[i].w;
   float fall=max(.0,-offset.z);
   float direct=exp(-dot(offset.xy,offset.xy)/(radius*radius)-fall*24.);
   float soft=exp(-dot(offset.xy,offset.xy)/(radius*radius*3.19)-fall*9.4);
   g*=1.-(.7*direct+.179*soft)*(1.-smoothstep(.014,.059,offset.z));
  }
  return g;
 }
 float contact(vec3 p){
  float g=soles(p)*limbContact(p,vec3(0.,0.,1.));
  for(int i=0;i<4;i++){
   float r=spots[i].z;
   vec2 d=p.xy-spots[i].xy;
   if(r>.0001)g*=1.-.48*exp(-dot(d,d)/(r*r));
  }
  return g;
 }
 vec3 ground(vec3 p,vec3 V,float occ){
  vec2 xy=p.xy,rel=xy-aim.xy;
  float r=length(rel),distanceToEye=length(p-eye);
  float spot=exp(-.065*dot(rel,rel));
  float edge=1.-smoothstep(2.1,9.1,r);
  vec2 dx=dFdx(xy),dy=dFdy(xy);
  float low=noise(xy*.72),mid=noise(xy*3.675),silt=surfaceNoise(xy,dx,dy,vec2(19.33));
  float high=noise(xy*174.32);
  float detail=detailWeight(dx*174.32,dy*174.32);
  float wear=.767+.137*low+.133*mid+.153*silt+(high-.5)*.198*detail;
  vec3 base=deckColor;
  if(groundId==1){
   float g=grid(xy,.498)+.244*grid(xy*4.,.27);
   base=mix(base,base*1.67,g*edge);
   wear=mix(1.,wear,.321);
  }else if(groundId==2){
   base*=.216;
   wear=1.;
  }else{
   vec2 st=xy*.444+vec2(.115,.539);
   vec2 rail=abs(fract(st+.5)-.5);
   vec2 delta=max(fwidth(st)*1.396,vec2(.0001));
   vec2 grout=1.-smoothstep(.0014-delta,.0015+delta,rail);
   wear*=.935+.136*hash(floor(st))-.193*max(grout.x,grout.y)*edge;
   wear*=1.-.27*detail*smoothstep(.787,.988,high);
  }
  float wet=groundId==3?smoothstep(.225,.487,low*.44+mid*.44+silt*.12):0.;
  vec2 grain=vec2(silt-.5,mid-.5)+detail*vec2(high-.5,noise(xy*111.3)-.5)*.503;
  vec3 N=normalize(vec3(grain*mix(.052,.022,wet),1.));
  float rough=mix(.813,.275,wet);
  vec3 f0=vec3(.04);
  vec3 lit=ggx(sun,V,N,base,rough,0.,.023,f0)*keyColor*occ+
           base*(.69*fillColor+.151*rimColor);
  for(int i=0;i<lampCount;i++){
   vec3 delta=lamps[i].xyz-p;
   lit+=ggx(normalize(delta),V,N,base,max(.214,rough),0.,.044,f0)*lightRay(delta,i);
  }
  lit*=wear*mix(shapeId<.5?.261:.528,1.153,spot)*contact(p);
  if(wet>0.&&groundId==3&&!mirrorPass){
    vec2 screen=gl_FragCoord.xy/resolution3;
    vec2 bend=grain*vec2(.014,.061)*min(1.,7./max(distanceToEye,.02));
    vec2 st=clamp(screen+bend,vec2(.001),vec2(.999));
    vec3 reflected=toLinear(texture(floorMirror,st).rgb);
    float f=.046+.744*pow(1.-sat(dot(V,N)),3.);
    float a=min(.897,.123+f*.919);
    lit=mix(lit*(1.-.177*wet),reflected*1.116,wet*a);
  }
  vec3 mist=atmosphere(lit,p,V);
  float blend=shapeId<.5?smoothstep(1.863,7.6,r):smoothstep(29.,69.,r);
  if(blend>0.)mist=mix(mist,environmentSky(-V,gl_FragCoord.xy/resolution3),blend);
  return mist;
 }
 // Ice shares the reflection plane with a thin water film. Smooth areas
 // resolve ambient reflections, frost and skate marks break them locally.
 vec3 frozen(vec3 tint,vec3 V,vec3 N,float occ,float detail){
  vec2 p=world.xy;
  float low=noise(p*1.84+vec2(46.,-11.)),mid=noise(p*7.2);
  float frost=smoothstep(.194,.865,.436*low+.367*mid+.197*noise(p*24.));
  vec2 dir=mat2(.928,-.373,.373,.928)*p;
  float line=surfaceNoise(dir,dFdx(dir),dFdy(dir),vec2(2.3,169.));
  float cut=smoothstep(.801,.958,line)*(.32+.68*detail)*smoothstep(.315,.633,mid);
  float river=abs(noise(p*.94+vec2(mid*.161,0.))-.447);
  float seam=1.-smoothstep(.0006,.0038+fwidth(river),river);
  float dust=(.087*seam+.151*cut)*(.27+.73*frost);
  vec2 distort=vec2(mid-.5,low-.5)+.16*detail*(vec2(line,surfaceNoise(p,dFdx(p),dFdy(p),vec2(284.)))-.5);
  vec3 n=normalize(N+vec3(distort*(.021+.043*frost),0.));
  float r=.146+.236*frost;
  float edge=1.-sat(abs(N.z));
  float fres=pow(1.-sat(dot(V,n)),3.71);
  vec3 base=mix(vec3(.054,.153,.199),tint,.421)*(.743+frost*.352);
  vec3 c=base*(fillColor*.61+rimColor*.067+keyColor*.224*occ);
  c+=keyColor*ggx(sun,V,n,base,r,.0,.025,vec3(.026))*occ*.673;
  for(int i=0;i<lampCount;i++){
   vec3 delta=lamps[i].xyz-world;
   c+=lightRay(delta,i)*ggx(normalize(delta),V,n,base,r,.0,.014,vec3(.032));
  }
  vec3 reflected=environment(reflect(-V,n),r);
  if(hasIce&&N.z>.173){
   vec2 q=clamp(gl_FragCoord.xy/resolution3+vec2(.008,.013)*distort,vec2(.001),vec2(.999));
   vec2 width=vec2(1.82,2.97)/resolution3*(.43+2.83*frost);
   vec3 shade=texture(floorMirror,q).rgb*.39;
   shade+=.1525*(texture(floorMirror,q+width).rgb+texture(floorMirror,q-width).rgb+
      texture(floorMirror,q+vec2(width.x,-width.y)).rgb+texture(floorMirror,q+vec2(-width.x,width.y)).rgb);
   reflected=toLinear(shade)*vec3(.934,1.036,1.112);
  }
  c=mix(c,reflected,mix(.304+.617*fres,.159+.357*fres,frost));
  c+=(.17*edge+dust)*(.17+fillColor+occ*.357*keyColor);
  vec3 ice=atmosphere(c*contact(world),world,V);
  if(hasIce&&iceExtent.z<.04){
   vec2 gap=iceExtent.xy-abs(original.xy);
   float reach=min(gap.x,gap.y);
   if(reach<.3){
    float grain=noise(world.xy*43.7);
    float d=reach-.052+.249*(mid-.5)+.086*(grain-.5);
    float coverage=smoothstep(-.047,.108,d)*smoothstep(-.003,.03,reach);
    float frostLine=1.-smoothstep(.007,.072,abs(d-.067));
    ice+=(.34+.51*grain)*frostLine*(.044+.142*fillColor+.058*occ*keyColor);
    ice=mix(ground(world,V,occ),ice,coverage);
   }
  }
  return ice;
 }
 void main(){
  if(world.z<discardBelow)discard;
  vec3 V=normalize(eye-world);
  vec3 N=normalize(nrm);if(dot(N,V)<-.035)N*=-1.;
  vec3 dpdx=dFdx(world),dpdy=dFdy(world);
  vec2 du=dFdx(uv),dv=dFdy(uv);
  vec3 nx0=dFdx(nrm),ny0=dFdy(nrm);
  float angularVariance=dot(nx0,nx0)+dot(ny0,ny0);
  float density=1.-smoothstep(.001,.009,max(length(dpdx),length(dpdy)));
  float occ=visibility(world,N);
  #ifndef ONLY_ACTOR
  if(kind==1){pixel=vec4(display(ground(world,V,occ)),1.);return;}
  if(kind==13){pixel=vec4(display(frozen(toLinear(paint),V,N,occ,density)),1.);return;}
  #endif
 `+filteredMaterial+`
  #ifdef ONLY_SET
  const bool hair=false;
  bool cloth=kind==9||kind==12;
  #else
  bool hair=(kind==19||kind==20||kind==21);
  bool cloth=(kind==16||kind==9||kind==12);
  if(kind>=32){
    int tag=int(surface[kind-32].z);
    hair=tag==4;cloth=tag==5;
  }
  #endif
  if(kind==11){rough=.757;wrap=.09;sheen=.053;}
  float nx=dot(N,V);
  albedo=toLinear(max(albedo,vec3(0.)));
  float emission=shine;
  if(kind==5)emission=2.4;
  if(kind==10)emission=9.;
  if(kind==3){metal=.71;rough=.334;}
  if(kind==4){rough=.362;metal=.147;}
  if(kind==6){rough=.779;sheen=.054;}
  vec3 tangent=dpdy*du.x-dpdx*dv.x;
  tangent-=N*dot(tangent,N);
  if(dot(tangent,tangent)<1.e-17)tangent=abs(N.z)<.91?cross(N,vec3(0,0,1)):cross(N,vec3(1,0,0));
  vec3 T=normalize(tangent),B=cross(N,T);
  if(cloth){
   float f=1.-smoothstep(.145,.753,max(length(du),length(dv))*310.);
   vec2 p=uv*((kind==9||kind==12)?193.:252.);
   vec2 weave=vec2(sin(6.283185*p.x),sin(6.283185*p.y));
   vec2 rate=vec2((kind==9||kind==12)?579.:756.);
   albedo*=1.+f*(.041*weave.x*weave.y+.107*(surfaceNoise(uv,du,dv,rate)-.5));
   N=normalize(N+.033*f*(T*weave.x+B*weave.y));sheen=.195;
  }
  if(skin){
    // Oily and diffuse lobes are distinct. Suppress frequencies above Nyquist.
    float pore=.836*(surfaceNoise(uv,du,dv,vec2(1917.7))-.5)+
               .448*(surfaceNoise(uv,du,dv,vec2(526.7))-.5);
    float broad=surfaceNoise(uv,du,dv,vec2(137.51))-.5;
    N=normalize(N+density*(T*pore*.049+B*broad*.027));
    rough=clamp(rough-.039+.09*broad+.058*pore*density,.396,.716);
    albedo*=vec3(.855,.889,.917)*(.996+.067*broad+.065*pore*density);
    // Broad subsurface transition around grazing angles. Wrapping the
    // diffuse lobe must not reveal the hard terminator of a shadow lookup.
    wrap=.317;
    occ=mix(.641,.371+.629*occ,smoothstep(-.072,.44,dot(N,sun)));
  }else if(eyes){
    occ=mix(.48,1.,occ);
  }else if(kind==0||kind==7||kind==8){
    vec2 s=uv*191.;
    vec2 grain=vec2(noise(s),noise(s+1.41))-.5;
    N=normalize(N+.128*density*detailWeight(du*191.,dv*191.)*(T*grain.x+B*grain.y));
  }
  // Fold sub-pixel normal variation into the microfacet width. Straight
  // polished panels keep their original gloss, curved edges avoid hot pixels.
  float a2=rough*rough;
  rough=sqrt(sqrt(a2*a2+min(.037,angularVariance*(eyes?.004:.062))));
  vec3 f0=mix(vec3(skin?.029:.04),albedo,metal);
  float nl=dot(N,sun),nv=sat(dot(N,V));
  float grazing=pow(1.-nv,3.);
  vec3 front=ggx(sun,V,N,albedo,rough,metal,wrap,f0);
  if(skin){
    float scatter=sat(1.-abs(nl))*(.69+.31*grazing);
    vec3 diffuseTint=vec3(.114,.042,.027)*smoothstep(.0,.55,scatter);
    float translucency=pow(sat(dot(-sun,V)),3.)*sat(-nl+.29)*grazing;
    front+=albedo*diffuseTint+vec3(.49,.123,.055)*translucency;
  }
  vec3 hemi=mix(bounceColor,fillColor,sat(.47+N.z*.524));
  vec3 lit=albedo*hemi*(1.-metal*.927)+front*keyColor*occ;
  vec3 halfSide=normalize(rimDir+V);
  float side=sat(dot(N,rimDir));
  lit+=rimColor*(.522*ggx(rimDir,V,N,albedo,rough,metal,wrap,f0)+.146*grazing*side);
  vec3 refl=reflect(-V,N);
  lit+=environment(refl,rough)*fresnel(f0,nv)*mix(.761,.108,rough);
  vec3 clothEdge=sheen*pow(1.-nv,2.31)*(albedo+.056);
  lit+=clothEdge*(fillColor+rimColor*side+keyColor*sat(nl)*occ);
  if(hair){
    vec3 H=normalize(sun+V);
    float shaft=dot(T,normalize(H-.082*N));
    float silk=dot(T,normalize(halfSide+.18*N));
    float glint=pow(sat(1.-shaft*shaft),21.);
    float secondary=pow(sat(1.-silk*silk),11.);
    float strands=.65+.576*surfaceNoise(uv,du,dv,vec2(931.,13.));
    lit=lit*.847+strands*(keyColor*(.066*glint*sat(nl)*occ)+rimColor*(.129*secondary*side)+
        .137*rimColor*grazing*sat(.41+side))*(.297+sqrt(albedo));
  }
  if(kind==20||kind==21){lit*=vec3(.528,.425,.361);coverage=min(1.,coverage*1.21);}
  if(eyes){
    vec3 eyeA=normalize(V+vec3(.157,-.371,.263));
    vec3 eyeB=normalize(V+vec3(.026,.169,.135));
    lit+=(.302+keyColor)*pow(sat(dot(N,eyeA)),277.)+.413*rimColor*pow(sat(dot(N,eyeB)),461.);
  }
  for(int i=0;i<lampCount;i++){
   vec3 delta=lamps[i].xyz-world;
   float size=lamps[i].w/max(.017,length(delta));
   lit+=ggx(normalize(delta),V,N,albedo,min(.969,rough+.223*size),metal,wrap,f0)*lightRay(delta,i);
  }
  if(kind==2)lit+=skyColor(refl)*(.222+grazing*.635);
  lit*=mix(.671,1.,smoothstep(-.012,.305,world.z-floorZ));
  #ifndef ONLY_ACTOR
  if(kind<13&&!mirrorPass&&touchCount>0){
    lit*=limbContact(world,N);
    if(N.z>.738)lit*=mix(1.,soles(world),.717*smoothstep(.738,.994,N.z));
  }
  #endif
  lit+=albedo*emission;
  if(kind==2)coverage=.272+.363*grazing;
  pixel=vec4(display(atmosphere(lit,world,V)),coverage);
 }
 `;
 const waterShader=common+sh.waterInputs+`
 void main(){
 `+sh.ripple+`
  vec3 dry=texture(refracted,clamp(uv-offset,vec2(.001),vec2(.999))).rgb;
  vec3 through=linearOutput?dry:toLinear(dry);
  vec3 transmission=exp(-vec3(4.149,1.924,1.838)*distanceInWater);
  float visibilityHere=visibility(world,N);
  vec3 absorb=water*(.643*fillColor+.492*keyColor*visibilityHere+.189*rimColor);
  vec3 volume=mix(absorb,through,transmission);
  if(crest){volume=mix(through,vec3(.192,.438,.561),.171);fres+=.12;}
  vec3 wind=reflect(-V,N);
  vec3 mirror=mix(toLinear(reflected),skyColor(wind),.128+.191*pow(1.-cosAngle,3.));
  vec3 c=mix(volume,mirror,mix(.094,.025,isPuddle)+fres*.914);
  c*=mix(.74,1.,visibilityHere);
  c+=keyColor*visibilityHere*2.82*pow(sat(dot(normalize(V+sun),N)),224.);
  c+=rimColor*1.37*pow(sat(dot(wind,rimDir)),88.);
  for(int i=0;i<lampCount;i++){
   vec3 delta=lamps[i].xyz-world;
   c+=lightRay(delta,i)*pow(sat(dot(wind,normalize(delta))),64.);
  }
  float foamNoise=surfaceNoise(p,dFdx(p),dFdy(p),vec2(121.,163.));
  c+=vec3(.218,.619,.658)*sat(length(N.xy)*1.12)*.252;
  c=mix(c,(.29*keyColor*visibilityHere+.74*fillColor+.214)*vec3(.803,.965,.977),sat(foam*(1.1+foamNoise)*1.421));
  pixel=vec4(display(c),crest?wetEdge*.731:smoothstep(.03,.493,wetEdge)*.963);
 }
 `;


 const lensShader=sh.header+filmic+`
 in vec2 uv;
 uniform sampler2D colorMap,depthMap;
 uniform vec2 pixelSize,planes;
 uniform float focus,focal,radius,limit,ao,weight;
 uniform vec3 aperture[40];
 uniform bool linearInput;
 uniform int taps;
 out vec4 frag;
 float zAt(vec2 p){
  float z=texture(depthMap,p).r;
  return (planes.x*planes.y)/(planes.y-z*(planes.y-planes.x));
 }
 vec3 readColor(vec2 p){
  vec3 c=texture(colorMap,p).rgb;
  // Contain invalid output from custom material passes to one texel instead
  // of feeding it through the full glow pyramid.
  if(any(isnan(c))||any(isinf(c)))return vec3(0.);
  return linearInput?c:toLinear(c);
 }
 float blur(float z){return clamp(radius*(1.-focus/z),-limit,limit);}
 float sampleAO(float here,vec2 d,float reach){
  float a=zAt(uv+d),b=zAt(uv-d);
  vec2 delta=here-vec2(a,b);
  float bias=.0005*here+.00048;
  vec2 occ=smoothstep(vec2(bias),vec2(.003*here+.006),delta)*
           (1.-smoothstep(vec2(reach*.27),vec2(reach),abs(delta)));
  float edge=smoothstep(-bias,4.813*bias,delta.x+delta.y);
  return max(occ.x,occ.y)*mix(.112,1.,edge);
 }
 void main(){
  float z=zAt(uv);
  vec3 rgb=readColor(uv);
  float coc=blur(z);
  if(ao>.001&&z<43.&&abs(coc)<5.7){
   float worldRadius=clamp(.039*z,.023,.18);
   vec2 d=pixelSize*clamp(.058*focal/z,1.54,.0187/pixelSize.x);
   float sum=sampleAO(z,d*vec2(.931,.111),worldRadius)+sampleAO(z,d*vec2(.111,-.931),worldRadius);
   sum+=sampleAO(z,d*vec2(.37,-.388),worldRadius)+sampleAO(z,d*vec2(.388,.37),worldRadius);
   sum+=sampleAO(z,d*vec2(.098,.145),worldRadius)+sampleAO(z,d*vec2(.145,-.098),worldRadius);
   rgb*=1.-min(.424,ao*.132*sum)*(1.-smoothstep(1.9,5.7,abs(coc)));
  }
  // Depth-gated gather. Background highlights have their own radius and
  // a nearer in-focus contour never bleeds onto the distant side.
  if(abs(coc)>.48){
   float radiusPx=abs(coc);
   float count=mix(1.,.067,smoothstep(1.78,4.7,radiusPx));
   vec3 sum=rgb*count;
   for(int i=0;i<40;i++){
    if(i>=taps)break;
    float r=radiusPx*aperture[i].z;
    vec2 point=uv+pixelSize*radiusPx*aperture[i].xy;
    float layer=zAt(point),dc=abs(blur(layer));
    float farther=smoothstep(.002*z,.046*z,layer-z);
    float nearer=smoothstep(.002*z,.046*z,z-layer);
    // Only match discrete colour/depth footprints across silhouettes.
    // Within one layer use continuous filtering as the focal plane moves.
    vec2 discrete=(floor(point/pixelSize)+.5)*pixelSize;
    point=mix(point,discrete,(nearer+farther)*smoothstep(1.47,3.1,radiusPx));
    float w=(1.-nearer*(1.-smoothstep(r-.14,r+.91,dc)))*(1.-farther*.53);
    sum+=readColor(point)*w;count+=w;
   }
   rgb=mix(rgb,sum/count,smoothstep(.48,1.486,radiusPx));
  }
  frag=vec4(rgb*weight,weight);
 }
 `;
 const blurShader=sh.header+`
 in vec2 uv;
 uniform sampler2D source;
 uniform vec2 stepUV;
 uniform bool bright;
 uniform float bias;
 out vec4 frag;
 vec3 sampleSrc(vec2 d){
  vec3 x=texture(source,uv+stepUV*d).rgb;
  if(!bright)return x;
  float m=max(max(x.r,x.g),x.b);
  float energy=max(0.,m-.64*bias);
  return x*energy/max(m+.11*bias,.0001);
 }
 void main(){
  vec3 a=sampleSrc(vec2(-1.,-1.))+sampleSrc(vec2(-1.,1.))+
         sampleSrc(vec2(1.,-1.))+sampleSrc(vec2(1.,1.));
  vec3 b=sampleSrc(vec2(1.624,0.))+sampleSrc(vec2(-1.624,0.))+
         sampleSrc(vec2(0.,1.624))+sampleSrc(vec2(0.,-1.624));
  frag=vec4(.288*sampleSrc(vec2(0.))+.124*a+.054*b,1.);
 }`;
 const gradeShader=sh.header+filmic+`
 in vec2 uv;
 uniform sampler2D source,glowA,glowB,glowC,glowD;
 uniform vec2 dims;
 uniform float exposure,contrast,saturation,grain,bloom,vignette,seed;
 uniform vec3 white;
 uniform bool preMapped;
 out vec4 frag;
 float rand(vec2 x){
  vec3 p=fract(vec3(x.xyx)*vec3(.1031,.1031,.0973));
  p+=dot(p,p.yzx+32.42);
  return fract((p.x+p.y)*p.z);
 }
 vec3 tap(sampler2D image,vec2 offset){
  return (texture(image,uv+offset).rgb+texture(image,uv-offset).rgb+
       texture(image,uv+vec2(offset.x,-offset.y)).rgb+texture(image,uv+vec2(-offset.x,offset.y)).rgb)*.25;
 }
 void main(){
  vec3 col=texture(source,uv).rgb;
  if(bloom>.0001){
   vec2 d=1.17/dims;
   vec3 highlights=.367*tap(glowA,d*1.83)+.302*tap(glowB,d*3.81)+.209*tap(glowC,d*7.63)+.122*tap(glowD,d*14.72);
   col+=bloom*highlights*vec3(1.025,.994,.971);
  }
  vec2 uv0=(uv-.5)*vec2(1.,.923);
  float r=dot(uv0,uv0);
  vec3 c=col*exposure*white*(1.-vignette*r*1.31);
  if(!preMapped)c=roll(c);
  float l=dot(c,vec3(.2126,.7152,.0722));
  c=mix(vec3(l),c,saturation);
  vec3 code=srgb(max(vec3(.0),c));
  code=(code-.423)*contrast+.423;
  // Static sub-LSB dither breaks smooth sky banding without introducing
  // temporal noise. Film grain is opt-in with a gentle low-end response.
  float threshold=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
  code+=(threshold-.5)*(.72/255.);
  if(grain>.0001){
   float grit=rand(gl_FragCoord.xy+seed*vec2(173.,71.))+rand(gl_FragCoord.yx-seed*vec2(92.,412.))-1.;
   code+=grit*grain*grain*(.013+.035*max(0.,1.-abs(2.*l-1.)));
  }
  frag=vec4(clamp(code,0.,1.),1.);
 }`;
 // Reuse one sample framebuffer, one radiance plate and four low-resolution
 // bloom textures. Each optical sample is accumulated in linear light.
 class Plate extends Owner{
  constructor(g,w,h,floatFormat){
   super(g);
   this.w=w;this.h=h;this.float=floatFormat;
   try{
    const fmt=this.fmt=floatFormat?g.RGBA16F:g.RGBA8;
    const levels=type=>Array.from(g.getInternalformatParameter(g.RENDERBUFFER,type,g.SAMPLES));
    const depth=levels(g.DEPTH_COMPONENT24);
    this.samples=Math.max(1,...levels(fmt).filter(n=>n<=4&&depth.includes(n)));
    this.scene=this.layer(w,h,true);
    if(this.samples>1){
     const f=this.msaa=this.own('Framebuffer',g.createFramebuffer());g.bindFramebuffer(g.FRAMEBUFFER,f);
     for(let [format,slot] of [[g.DEPTH_COMPONENT24,g.DEPTH_ATTACHMENT],[fmt,g.COLOR_ATTACHMENT0]]){
      const item=this.own('Renderbuffer',g.createRenderbuffer());
      g.bindRenderbuffer(g.RENDERBUFFER,item);g.renderbufferStorageMultisample(g.RENDERBUFFER,this.samples,format,w,h);
      g.framebufferRenderbuffer(g.FRAMEBUFFER,slot,g.RENDERBUFFER,item)
     }
     if(g.checkFramebufferStatus(g.FRAMEBUFFER)!==g.FRAMEBUFFER_COMPLETE){
      this.msaa=null;this.samples=1
     }
    }
    this.source=this.msaa||this.scene.fb;
    this.mean=this.layer(w,h);
    this.glow=[]
   }catch(e){this.close();throw e}finally{g.bindFramebuffer(g.FRAMEBUFFER,null)}
  }
  layer(w,h,depth=false){
   const g=this.g,fb=this.own('Framebuffer',g.createFramebuffer());
   const color=this.texture(w,h,this.fmt,g.LINEAR);
   g.bindFramebuffer(g.FRAMEBUFFER,fb);
   g.framebufferTexture2D(g.FRAMEBUFFER,g.COLOR_ATTACHMENT0,g.TEXTURE_2D,color,0);
   const z=depth?this.texture(w,h,g.DEPTH_COMPONENT24,g.NEAREST):null;
   if(z)g.framebufferTexture2D(g.FRAMEBUFFER,g.DEPTH_ATTACHMENT,g.TEXTURE_2D,z,0);
   if(g.checkFramebufferStatus(g.FRAMEBUFFER)!==g.FRAMEBUFFER_COMPLETE)throw Error('显卡未提供所需的电影缓冲区');
   return {w,h,color,z,fb}
  }
  resolve(){
   if(this.msaa){
    const {g,w,h}=this;
    g.bindFramebuffer(g.READ_FRAMEBUFFER,this.msaa);g.bindFramebuffer(g.DRAW_FRAMEBUFFER,this.scene.fb);
    g.blitFramebuffer(0,0,w,h,0,0,w,h,g.COLOR_BUFFER_BIT|g.DEPTH_BUFFER_BIT,g.NEAREST);
    g.invalidateFramebuffer(g.READ_FRAMEBUFFER,[g.COLOR_ATTACHMENT0,g.DEPTH_ATTACHMENT])
   }
  }
  buildBloom(){
   if(this.glow.length===4)return;
   for(let power=2;power<=5;power++){
    this.glow.push(this.layer(Math.max(1,this.w>>power),Math.max(1,this.h>>power)))
   }
  }
 }
 // A single Vogel disk spans the full shutter. Permuting the order inside
 // each annulus gives each motion sample a share of the aperture.
 // Tables are independent of frame number, frame rate and render order.
 const exposures=new Map();
 function exposurePattern(n){
  if(exposures.has(n))return exposures.get(n);
  const taps=n===1?40:Math.max(10,Math.ceil(48/n)+1);
  const sequence=Array.from({length:n},()=>new Float32Array(3*taps));
  const phase=Math.PI*(3.-Math.sqrt(5));
  for(let j=0;j<taps;j++){
   const base=Math.round(j*.618033989*n);
   for(let i=0;i<n;i++){
    const k=j*n+(base+i)%n,angle=(k+1)*phase;
    const x=Math.cos(angle),y=Math.sin(angle);
    const facet=Math.max(Math.abs(x),Math.abs(y),(Math.abs(x)+Math.abs(y))*Math.SQRT1_2);
    const r=Math.sqrt((k+.5)/(n*taps))*(.416+.584*.9238795325/facet);
    sequence[i].set([x*r,y*r,r],j*3)
   }
  }
  // Small counts use a balanced two-dimensional footprint. Larger counts
  // use a centred low-discrepancy set. Both retain the optical axis.
  const points={
   1:[[0,0]],2:[[-.196,.194],[.196,-.194]],
   3:[[-.318,-.109],[.065,.331],[.253,-.222]],
   4:[[-.375,-.125],[.375,.125],[.125,-.375],[-.125,.375]],
   8:[[1,-3],[-1,3],[5,1],[-7,-1],[3,7],[-3,-5],[7,-7],[-5,5]].map(p=>p.map(x=>x/16))
  }[n]||Array.from({length:n},(_,i)=>[(.5+.754877666*(i+1))%1,(.5+.569840291*(i+1))%1]);
  const dx=points.reduce((s,q)=>s+q[0],0)/n,dy=points.reduce((s,q)=>s+q[1],0)/n;
  const profile={taps,sequence,points:points.map(q=>[q[0]-dx,q[1]-dy])};
  exposures.set(n,profile);
  return profile
 }

 // Independent index ranges for large, immobile sets. A range is rejected only
 // when its complete padded bound lies beyond a clip plane, including in the
 // shadow and planar-reflection cameras. Retain source order and merge runs.
 class SetRanges{
  constructor(g,geo){
   const step=this.stride=3*256,n=this.n=Math.ceil(geo.ids.length/step);
   const ids=geo.ids,v=geo.verts;
   const data=this.bounds=new Float32Array(n*6);
   this.counts=new Int32Array(n);this.offsets=new Int32Array(n);
   this.multi=g.getExtension('WEBGL_multi_draw');
   for(let i=0;i<n;i++){
    let x=Infinity,y=Infinity,z=Infinity,X=-Infinity,Y=-Infinity,Z=-Infinity;
    const end=Math.min(ids.length,(i+1)*step);
    for(let j=i*step;j<end;j++){
     const k=ids[j]*13,a=v[k],b=v[k+1],c=v[k+2];
     if(a<x)x=a;if(a>X)X=a;if(b<y)y=b;if(b>Y)Y=b;if(c<z)z=c;if(c>Z)Z=c;
    }
    data.set([.5*(x+X),.5*(y+Y),.5*(z+Z),.5*(X-x)+.008,.5*(Y-y)+.008,.5*(Z-z)+.008],i*6)
   }
  }
  draw(mesh,opt){
   const {g,rows:r,count}=mesh;
   // Direct GPU deformations and moved base transforms need their own bounds.
   if(r[0]||r[1]||r[2]||r[3]!==1||r[4]||r[5]||r[6])return false;
   const f=opt.frustum,counts=this.counts,offsets=this.offsets,step=this.stride,b=this.bounds;
   let runs=0,removed=0,start=-1;
   for(let i=0;i<this.n;i++){
    let o=i*6,x=b[o],y=b[o+1],z=b[o+2],rx=b[o+3],ry=b[o+4],rz=b[o+5];
    let live=z+rz>=opt.below;
    for(let j=0;live&&j<42;j+=7){
     live=f[j]*x+f[j+1]*y+f[j+2]*z+f[j+3]+f[j+4]*rx+f[j+5]*ry+f[j+6]*rz>=0.
    }
    if(live){if(start<0)start=i*step}
    else if(start>=0){
     counts[runs]=i*step-start;offsets[runs++]=start*4;start=-1
    }
    if(!live)removed+=Math.min(step,count-i*step)
   }
   if(start>=0){counts[runs]=count-start;offsets[runs++]=start*4}
   const stats=opt.stats;
   stats.candidates+=count;
   if(!removed||(!this.multi&&runs>18&&removed<count*.335))return false;
   stats.culled+=removed;
   if(this.multi&&runs>1)this.multi.multiDrawElementsWEBGL(g.TRIANGLES,counts,0,g.UNSIGNED_INT,offsets,0,runs);
   else for(let i=0;i<runs;i++)g.drawElements(g.TRIANGLES,counts[i],g.UNSIGNED_INT,offsets[i]);
   return true
  }
 }
 Dynamics.Rigid.prepareSet=(g,geo)=>geo.poses.length===1&&geo.ids.length>=9216?new SetRanges(g,geo):null;
 function frustum(view,f){
  let k=0;
  for(let i=0;i<3;i++)for(let s of [-1,1]){
   let a=view[3]+s*view[i],b=view[7]+s*view[i+4],c=view[11]+s*view[i+8];
   f[k++]=a;f[k++]=b;f[k++]=c;f[k++]=view[15]+s*view[i+12];
   f[k++]=Math.abs(a);f[k++]=Math.abs(b);f[k++]=Math.abs(c)
  }
 }


 // A second, camera-independent sun map catches the contribution of distant
 // architecture. Only immobile set meshes enter it. Cache across camera or actor
 // edits, invalidating on a new set, light vector or 8 m coverage cell.
 class Backlot extends Owner{
  constructor(g,max){
   super(g);this.size=Math.min(max,2048);
   const n=this.size;
   try{
    const t=this.tex=this.texture(n,n,g.DEPTH_COMPONENT24,g.LINEAR);
    g.texParameteri(g.TEXTURE_2D,g.TEXTURE_COMPARE_MODE,g.COMPARE_REF_TO_TEXTURE);
    g.texParameteri(g.TEXTURE_2D,g.TEXTURE_COMPARE_FUNC,g.LEQUAL);
    this.fb=this.own('Framebuffer',g.createFramebuffer());
    g.bindFramebuffer(g.FRAMEBUFFER,this.fb);
    g.framebufferTexture2D(g.FRAMEBUFFER,g.DEPTH_ATTACHMENT,g.TEXTURE_2D,t,0);
    g.drawBuffers([g.NONE]);g.readBuffer(g.NONE);
    if(g.checkFramebufferStatus(g.FRAMEBUFFER)!==g.FRAMEBUFFER_COMPLETE)throw Error('远景阴影缓冲不可用')
   }catch(e){this.close();throw e}finally{g.bindFramebuffer(g.FRAMEBUFFER,null)}
   this.draws=0;this.previous=[]
  }
  update(renderer,cam,meshes){
   const {g,size}=this,w=renderer.world;
   const sun=w.sun,r=unit(cross([0,0,1],sun)),up=cross(sun,r),span=42;
   const center=(cam.shadow||cam.aim).map(v=>Math.round(v/8)*8);
   center[2]+=2;
   const row=(axis,s)=>[...scale(axis,s/span),-s*Math.round(dot(axis,center)*size/span)/size];
   const a=row(r,2),b=row(up,2),d=row(sun,-.5);
   const matrix=[a[0],b[0],d[0],0,a[1],b[1],d[1],0,a[2],b[2],d[2],0,a[3],b[3],d[3],1];
   const stamps=meshes.flatMap(m=>[m,m.revision]);
   if(this.matrix&&!this.matrix.some((x,i)=>x!==matrix[i])&&stamps.length===this.previous.length&&
       stamps.every((v,i)=>this.previous[i]===v))return;
   this.draws++;
   g.bindFramebuffer(g.FRAMEBUFFER,this.fb);
   g.enable(g.DEPTH_TEST);g.depthMask(true);g.disable(g.BLEND);g.disable(g.CULL_FACE);
   g.enable(g.POLYGON_OFFSET_FILL);g.polygonOffset(1.12,1.41);
   g.viewport(0,0,size,size);g.clear(g.DEPTH_BUFFER_BIT);
   const pass=renderer.pass(matrix,-500);
   w.activate(w.preRigid,matrix,cam.eye,-500);
   for(let mesh of meshes)mesh.draw(w.preRigid,pass);
   g.disable(g.POLYGON_OFFSET_FILL);g.bindFramebuffer(g.FRAMEBUFFER,null);
   this.matrix=matrix;this.previous=stamps
  }
 }


 // Evaluate sparse morphs, hand contacts and dual-quaternion skinning once per
 // pose. Reuse the exact world-space vertices for depth, the camera and mirrors.
 const cachedVertex=sh.header+`
 layout(location=0)in vec3 cachedPosition;
 layout(location=1)in vec3 cachedNormal;
 layout(location=2)in vec2 tex;
 layout(location=6)in uint mat;
 layout(location=7)in vec3 vertexPaint;
 uniform int externalMode;
 uniform mat4 vp;
 out vec3 world;
 out vec3 nrm;
 out vec2 uv;
 flat out int kind;
 out vec3 paint;
 out vec3 original;
 void main(){
  world=cachedPosition;nrm=cachedNormal;
  paint=externalMode>0?vertexPaint:vec3(1.);
  uv=vec2(tex.x,1.-tex.y);kind=int(mat)+(externalMode>0?32:16);original=cachedPosition;
  gl_Position=vp*vec4(world,1.);
 }`;
 function captureProgram(gl,owner){
  let program=owner.own('Program',gl.createProgram());
  for(let [type,s] of [[gl.VERTEX_SHADER,sh.actor],[gl.FRAGMENT_SHADER,sh.shadow]]){
   const shader=gl.createShader(type);gl.shaderSource(shader,s);gl.compileShader(shader);
   if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS)){
    const msg=gl.getShaderInfoLog(shader);gl.deleteShader(shader);throw Error(msg)
   }
   gl.attachShader(program,shader);gl.deleteShader(shader)
  }
  gl.transformFeedbackVaryings(program,['world','nrm'],gl.INTERLEAVED_ATTRIBS);
  gl.linkProgram(program);
  if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program));
  const u={};
  for(let id of ['externalMode','bones','morph','deltaN','keys','location','railL','railR','railAxis'])
   u[id]=gl.getUniformLocation(program,id);
  return {program,u}
 }
 class ActorBuffer{
  constructor(body){
   const g=body.g;
   this.packed=body.buffer(24*body.info.vertices,g.ARRAY_BUFFER,g.DYNAMIC_COPY);
   this.array=body.vao();
   body.attr(0,3,g.FLOAT,24,0);body.attr(1,3,g.FLOAT,24,12);
   g.bindBuffer(g.ARRAY_BUFFER,body.sources[2]);body.attr(2,2,g.FLOAT);
   g.bindBuffer(g.ARRAY_BUFFER,body.sources[6]);body.attr(6,1,g.UNSIGNED_BYTE,0,0,false,true);
   if(body.externalMode){
    g.bindBuffer(g.ARRAY_BUFFER,body.sources[7]);body.attr(7,3,g.UNSIGNED_BYTE,0,0,true)
   }
   g.bindBuffer(g.ELEMENT_ARRAY_BUFFER,body.elements);g.bindVertexArray(null);
   g.bindBuffer(g.ARRAY_BUFFER,null);
   this.tf=body.own('TransformFeedback',g.createTransformFeedback());
   this.uploads=0
  }
  capture(body,program){
   if(this.stamp===body.last&&this.uploads)return;
   const g=body.g;
   g.useProgram(program.program);
   body.poseUniforms(program);
   g.uniform1i(program.u.externalMode,body.externalMode);
   g.bindVertexArray(body.array);
   g.bindTransformFeedback(g.TRANSFORM_FEEDBACK,this.tf);
   g.bindBufferBase(g.TRANSFORM_FEEDBACK_BUFFER,0,this.packed);
   g.enable(g.RASTERIZER_DISCARD);
   g.beginTransformFeedback(g.POINTS);g.drawArrays(g.POINTS,0,body.info.vertices);g.endTransformFeedback();
   g.disable(g.RASTERIZER_DISCARD);
   g.bindBufferBase(g.TRANSFORM_FEEDBACK_BUFFER,0,null);
   g.bindTransformFeedback(g.TRANSFORM_FEEDBACK,null);
   g.bindVertexArray(null);
   this.stamp=body.last;this.uploads++
  }
 }


 class Pipeline extends Owner{
  constructor(world){
   super(world.g);
   const g=this.g;
   this.world=world;this.hdr=false;
   this.floating=!!g.getExtension('EXT_color_buffer_float');
   this.was={sun:world.sun,exposure:world.exposure};
   this.frustum=new Float64Array(42);
   this.stats={candidates:0,culled:0};this.visibility=true;
   this.lamps=new Float32Array(8*4);this.radiance=new Float32Array(8*4);
   this.lightCount=0;
   this.contactData=new Float32Array(96);
   this.handData=new Float32Array(96);
   this.contactOffsets=new WeakMap();
   const program=(vert,frag)=>{
    const p=ActorStream.link(g,vert,frag);
    this.own('Program',p.program);return p
   };
   try{
    const fieldVertex=sh.waterVertex.replace('#version 300 es','#version 300 es\n#define INTERPOLATE_FIELD');
    // Specialize rigid and actor materials before linking. A skinned face never
    // invokes the ground/ice shader and a rigid mesh never samples hair textures.
    const variant=kind=>surfaceShader.replace('#version 300 es','#version 300 es\n#define ONLY_'+kind);
    const shaders={
     rigidShader:program(sh.rigid,variant('SET')),
     actorShader:program(sh.actor,variant('ACTOR')),
     waterShader:program(fieldVertex,waterShader),
     crestShader:program(sh.crestVertex,waterShader)
    };
    this.cachePose=g.getParameter(g.MAX_TRANSFORM_FEEDBACK_INTERLEAVED_COMPONENTS)>=6;
    this.dynamicActor=shaders.actorShader;
    this.depthActor=world.preBody;
    this.prepareSkin=()=>{
     try{
      this.skin=captureProgram(g,this);
      this.posedActor={...program(cachedVertex,variant('ACTOR')),cached:true};
      this.prePose={...program(cachedVertex,sh.shadowActor),cached:true}
     }catch(error){
      this.cachePose=false;this.skin=null;
      console.warn('已切换回逐通道蒙皮。',error.message)
     }
    };
    this.was.preBody=world.preBody;
    this.backdrop=program(triangle,skyFragment);
    this.lens=program(triangle,lensShader);
    this.down=program(triangle,blurShader);
    this.finish=program(triangle,gradeShader);
    this.screen=this.vao();g.bindVertexArray(null);
    const sampler=this.raw=this.own('Sampler',g.createSampler());
    g.samplerParameteri(sampler,g.TEXTURE_COMPARE_MODE,g.NONE);
    for(let p of [g.TEXTURE_MIN_FILTER,g.TEXTURE_MAG_FILTER])g.samplerParameteri(sampler,p,g.NEAREST);
    for(let p of [g.TEXTURE_WRAP_S,g.TEXTURE_WRAP_T])g.samplerParameteri(sampler,p,g.CLAMP_TO_EDGE);
    this.placeholder=this.texture(1,1,g.RGBA8,g.NEAREST);
    for(let k in shaders){this.was[k]=world[k];world[k]=shaders[k]}
   }catch(e){super.close();throw e}
   world.invalid=true
  }
  close(){
   this.plate?.close();this.mirror?.close();this.backlot?.close();
   this.g.bindSampler(10,null);
   Object.assign(this.world,this.was);this.world.invalid=true;
   super.close()
  }
  update(s){
   const v=this.params=resolve(s),t=this.style=styles[v.look];
   let a=v.azimuth*rad,e=v.elevation*rad;
   this.world.sun=[Math.cos(e)*Math.cos(a),Math.cos(e)*Math.sin(a),Math.sin(e)];
   this.world.exposure=2**v.exposure;
   this.key=scale(t.key,v.key);this.rim=scale(t.rim,v.rim);
   this.fill=scale(t.fill,v.fill);this.bounce=scale(t.bounce,v.fill);
   this.ground=groundIds.indexOf(v.ground);
   const back=v.look==='blue'?2.05:2.19;
   this.rimDir=unit([Math.cos(a+back),Math.sin(a+back),.431]);
   return v
  }
  lights(items=[]){
   this.lightCount=Math.min(items.length,8);
   for(let i=0;i<this.lightCount;i++){
    const p=items[i],x=p.position||[];
    if(![x[0],x[1],x[2]].every(Number.isFinite))throw Error('补光需要三维位置');
    this.lamps.set([x[0],x[1],x[2],finite(p.radius,.02,10,.18)],i*4);
    const c=linear(p.color??0xffe4ce),k=finite(p.power,0,500,1);
    this.radiance.set([c[0]*k,c[1]*k,c[2]*k,finite(p.range,.05,160,5)],i*4)
   }
  }
  pass(view,below){
   if(!this.visibility)return null;
   frustum(view,this.frustum);this.below=below;return this
  }
  contact(){
   const {world,contactData:data}=this;
   let count=0;
   this.touchCount=0;
   if(!world.shouldDrawBody)return count;
   for(const actor of [world.actor,...world.cast.slice(0,5).map(a=>a.body)]){
    if(!actor?.rig?.soles)continue;
    let points=this.contactOffsets.get(actor.rig);
    if(!points){
     points=[];
     for(let side of ['l','r']){
      let shoe=actor.rig.soles[side];
      if(!shoe?.length)continue;
      let start=Infinity,end=-Infinity;
      for(let p of shoe){start=Math.min(start,p[0]);end=Math.max(end,p[0])}
      let size=Math.max(.059,end-start),heel='foot_'+side,toe='ball_'+side;
      for(let [part,u]of [[heel,.167],[toe,.789]]){
       let x=start+size*u,best=Infinity,spot;
       for(let p of shoe){
        let merit=Math.abs(p[0]-x)+.472*Math.abs(p[1])+p[2];
        if(merit<best){best=merit;spot=p}
       }
       let at=add(actor.rig.head[heel],[x,0,spot[2]]);
       let k=actor.ids[part]!=null?part:heel;
       points.push({k,offset:sub(at,actor.rig.head[k]),radius:.279*size})
      }
     }
     this.contactOffsets.set(actor.rig,points)
    }
    for(let p of points){
     const pos=actor.point(p.k,p.offset);
     data.set(pos,4*count);data[4*count+3]=p.radius;count++
    }
    // Compact contact receivers for free hands and bent knees. They do not
    // deform the pose and are evaluated only on nearby rigid surfaces.
    const h=actor.rig.height/1.812;
    for(let s of ['l','r']){
     const hand='hand_'+s,finger='middle_01_'+s,knee='calf_'+s;
     const mark=(position,size)=>{
      const i=this.touchCount++*4;
      this.handData.set(position,i);this.handData[i+3]=size*h
     };
     if(actor.ids[hand]!=null){
      const palm=actor.point(hand);
      if(actor.ids[finger]!=null)mark(add(scale(palm,.39),scale(actor.point(finger),.61)),.041);
      else mark(palm,.045)
     }
     if(actor.ids[knee]!=null)mark(actor.point(knee),.071)
    }
   }
   return count
  }
  light(center,extent,cam){
   this.stats.candidates=this.stats.culled=0;
   const w=this.world;
   const cast=w.shouldDrawBody?[w.actor,...w.cast.map(c=>c.body)]:[];
   if(cast.length&&this.cachePose&&!this.skin)this.prepareSkin();
   const use=this.cachePose&&this.skin&&cast.every(b=>b?.sources&&b.info.vertices>0&&b.info.vertices<2000000);
   if(use)for(const body of cast){
    body.cacheView??=new ActorBuffer(body);
    body.cacheView.capture(body,this.skin)
   }
   w.actorShader=use?this.posedActor:this.dynamicActor;
   w.preBody=use?this.prePose:this.depthActor;
   this.contactCount=this.contact();
   this.camera=cam;
   const sets=this.world.meshes.filter(m=>m.ranges&&!m.movingSet);
   if(sets.length){
    this.backlot??=new Backlot(this.g,this.world.shadowSize);
    this.backlot.update(this,cam,sets)
   }else if(this.backlot){
    this.backlot.close();this.backlot=null
   }
   const sun=this.world.sun,r=unit(cross([0,0,1],sun)),up=cross(sun,r);
   const span=this.span=Math.max(.102,extent*1.143),step=span/this.world.shadowSize;
   const row=(axis,s)=>[...scale(axis,s/span),-s*Math.round(dot(center,axis)/step)*step/span];
   const a=row(r,2),b=row(up,2),d=row(sun,-.5);
   return [a[0],b[0],d[0],0,a[1],b[1],d[1],0,a[2],b[2],d[2],0,a[3],b[3],d[3],1]
  }
  activate(program,eye,below){
   const {g,params,style,world}=this,u=program.u,mirror=below!==-500;
   const v=(name,x)=>{if(u[name])g.uniform3fv(u[name],x)};
   v('keyColor',this.key);v('fillColor',this.fill);v('rimColor',this.rim);
   v('bounceColor',this.bounce);v('rimDir',this.rimDir);
   v('skyLow',style.lower);v('skyHigh',style.upper);v('hazeColor',style.haze);v('deckColor',style.ground);
   if(u.shapeId)g.uniform1f(u.shapeId,style.shape);
   if(u.span)g.uniform1f(u.span,this.span);
   if(u.groundId)g.uniform1i(u.groundId,this.ground);
   if(u.fog)g.uniform1f(u.fog,params.fog);
   if(u.softness)g.uniform1f(u.softness,params.softness);
   if(u.linearOutput)g.uniform1i(u.linearOutput,this.hdr&&!mirror?1:0);
   if(u.exposure)g.uniform1f(u.exposure,(!this.hdr&&!mirror)?world.exposure:1);
   if(u.mirrorPass)g.uniform1i(u.mirrorPass,mirror?1:0);
   if(u.hasIce)g.uniform1i(u.hasIce,this.ice&&!mirror?1:0);
   if(u.iceExtent){
    const dims=this.sheet?.size||[0,0];
    const z=this.sheet?this.sheet.position[2]+.5*dims[2]:world.floorZ;
    g.uniform3f(u.iceExtent,dims[0]*.5,dims[1]*.5,Math.abs(z-world.floorZ))
   }
   if(u.resolution3)g.uniform2f(u.resolution3,world.canvas.width,world.canvas.height);
   if(u.lampCount)g.uniform1i(u.lampCount,this.lightCount);
   if(u.touchCount){
    g.uniform1i(u.touchCount,this.touchCount);
    if(this.touchCount)g.uniform4fv(u.touchCenters,this.handData)
   }
   if(u.soleCount){
    g.uniform1i(u.soleCount,this.contactCount);
    if(this.contactCount)g.uniform4fv(u.soleContacts,this.contactData)
   }
   if(this.lightCount){
    if(u.lamps)g.uniform4fv(u.lamps,this.lamps);
    if(u.radiance)g.uniform4fv(u.radiance,this.radiance)
   }
   if(u.floorMirror)bind(g,9,u.floorMirror,mirror||!this.mirror?this.placeholder:this.mirror.tex);
   if(u.wideShadow){
    const wide=this.backlot;
    bind(g,12,u.wideShadow,wide?.tex||world.depth);
    g.uniform1f(u.widePixel,wide?1/wide.size:0);
    if(wide)g.uniformMatrix4fv(u.wideView,false,wide.matrix)
   }
   if(u.rawDepth){
    bind(g,10,u.rawDepth,world.depth);g.bindSampler(10,this.raw)
   }
  }
  sky(cam,mirror=false){
   const {g,world,backdrop:p}=this,u=p.u;
   const forward=unit(sub(cam.aim,cam.eye)),side=unit(cross(forward,[0,0,1])),up=cross(side,forward);
   const w=world.canvas.width,h=world.canvas.height,t=18/cam.mm;
   g.disable(g.DEPTH_TEST);g.depthMask(false);g.useProgram(p.program);
   this.activate(p,cam.eye,mirror?0:-500);
   g.uniform3fv(u.sun,world.sun);g.uniformMatrix3fv(u.rays,false,[...scale(side,t),...scale(up,t*h/w),...forward]);
   g.bindVertexArray(this.screen);g.drawArrays(g.TRIANGLES,0,3);
   g.depthMask(true);g.enable(g.DEPTH_TEST)
  }
  reflect(cam,view){
   const sheet=this.world.structure?.statics?.find(o=>o.appearance==='ice'&&o.size);
   this.ice=!!sheet;this.sheet=sheet;
   if(this.ground!==3&&!sheet)return;
   const {g,world}=this,w=Math.max(1,world.canvas.width>>1),h=Math.max(1,world.canvas.height>>1);
   if(!this.mirror||this.mirror.w!==w||this.mirror.h!==h){
    this.mirror?.close();
    const map=this.mirror=new Owner(g);map.w=w;map.h=h;
    map.tex=map.texture(w,h,g.RGBA8,g.LINEAR);
    map.fb=map.own('Framebuffer',g.createFramebuffer());g.bindFramebuffer(g.FRAMEBUFFER,map.fb);
    g.framebufferTexture2D(g.FRAMEBUFFER,g.COLOR_ATTACHMENT0,g.TEXTURE_2D,map.tex,0);
    const rb=map.own('Renderbuffer',g.createRenderbuffer());g.bindRenderbuffer(g.RENDERBUFFER,rb);
    g.renderbufferStorage(g.RENDERBUFFER,g.DEPTH_COMPONENT24,w,h);
    g.framebufferRenderbuffer(g.FRAMEBUFFER,g.DEPTH_ATTACHMENT,g.RENDERBUFFER,rb);
    if(g.checkFramebufferStatus(g.FRAMEBUFFER)!==g.FRAMEBUFFER_COMPLETE)throw Error('湿地反射缓冲区不可用');
   }
   g.bindFramebuffer(g.FRAMEBUFFER,this.mirror.fb);g.viewport(0,0,w,h);
   g.clearColor(.104,.142,.178,1);g.clear(g.COLOR_BUFFER_BIT|g.DEPTH_BUFFER_BIT);
   this.sky(cam,true);
   const surface=sheet?sheet.position[2]+.5*sheet.size[2]:world.floorZ;
   const z=sheet&&(this.ground!==3||Math.abs(surface-world.floorZ)<.04)?surface:world.floorZ;
   const flipped=E.transform([0,0,z*2],[0,0,0],[1,1,-1]);
   world.pass(E.mul(view,flipped),[cam.eye[0],cam.eye[1],z*2-cam.eye[2]],z+.0015)
  }
  integrate(cam,sample,count,opt){
   const {g,plate:p,lens:l}=this,u=l.u;
   g.bindFramebuffer(g.FRAMEBUFFER,p.mean.fb);
   if(!sample)g.disable(g.BLEND);
   else{g.enable(g.BLEND);g.blendFunc(g.ONE,g.ONE)}
   g.disable(g.DEPTH_TEST);g.disable(g.CULL_FACE);g.viewport(0,0,p.w,p.h);
   g.useProgram(l.program);g.bindVertexArray(this.screen);
   bind(g,0,u.colorMap,p.scene.color);bind(g,1,u.depthMap,p.scene.z);
   const lensDistance=focus(this.world,cam),n=cam.fstop??5.6;
   let radius=n>0?.5*p.w/36*cam.mm**2*(cam.scale||1)/n/Math.max(65,lensDistance*1000-cam.mm):0;
   g.uniform1f(u.radius,radius*(opt.dof??1));
   g.uniform1f(u.focus,lensDistance);g.uniform1f(u.focal,cam.mm*p.w/36);
   g.uniform2f(u.pixelSize,1/p.w,1/p.h);g.uniform2f(u.planes,cam.near??.074,cam.far??190);
   g.uniform1f(u.ao,opt.ao??1);
   g.uniform1f(u.limit,Math.min(.014*p.w,24.));
   const pattern=exposurePattern(count);
   g.uniform1f(u.weight,1/count);g.uniform3fv(u.aperture,pattern.sequence[sample]);
   g.uniform1i(u.taps,pattern.taps);
   g.uniform1i(u.linearInput,p.float?1:0);g.drawArrays(g.TRIANGLES,0,3);
   g.disable(g.BLEND)
  }
  grade(time,opt){
   const {g,plate:p,params,style}=this,{w,h}=p,ev=this.world.exposure;
   const bloom=params.bloom*(opt.grade??1);
   if(bloom>.0001){
    p.buildBloom();const u=this.down.u;g.useProgram(this.down.program);
    let last=p.mean;
    for(let item of p.glow){
     g.bindFramebuffer(g.FRAMEBUFFER,item.fb);g.viewport(0,0,item.w,item.h);
     bind(g,0,u.source,last.color);
     g.uniform1f(u.bias,1/ev);g.uniform2f(u.stepUV,(last===p.mean?1.35:.91)/last.w,(last===p.mean?1.35:.91)/last.h);
     g.uniform1i(u.bright,last===p.mean?1:0);
     g.drawArrays(g.TRIANGLES,0,3);last=item
    }
   }
   const u=this.finish.u;g.useProgram(this.finish.program);
   g.bindFramebuffer(g.FRAMEBUFFER,null);g.viewport(0,0,w,h);
   bind(g,0,u.source,p.mean.color);
   for(let i=0;i<4;i++)bind(g,i+1,u['glow'+'ABCD'[i]],p.glow[i]?.color||p.mean.color);
   g.uniform2f(u.dims,w,h);g.uniform1f(u.exposure,p.float?ev:1);
   g.uniform1i(u.preMapped,p.float?0:1);
   g.uniform1f(u.contrast,params.contrast);g.uniform1f(u.saturation,params.saturation);
   g.uniform1f(u.vignette,params.vignette*(opt.grade??1));
   g.uniform1f(u.grain,params.grain*(opt.grade??1));g.uniform1f(u.bloom,bloom);
   g.uniform3fv(u.white,style.tone);g.uniform1f(u.seed,(Math.round(time*72)%257)/257);
   g.drawArrays(g.TRIANGLES,0,3)
  }
  render(sample,opt){
   const {world,g}=this,w=world.canvas.width,h=world.canvas.height;
   let n=opt.samples??1,shutter=opt.shutter??.32;
   if(!Number.isInteger(n)||n<1||n>16||!(shutter>=0&&shutter<=2))throw Error('电影镜头采样参数错误');
   if(!this.plate||w!==this.plate.w||h!==this.plate.h){
    this.plate?.close();this.plate=null;
    try{this.plate=new Plate(g,w,h,this.floating)}catch(e){
     if(!this.floating)throw e;
     this.floating=false;this.plate=new Plate(g,w,h,false)
    }
   }
   const p=this.plate,coverage=world.useCoverage;
   this.lastHDR=this.hdr=p.float;world.useCoverage=p.samples>1;
   let averageTime=0;
   const {points}=exposurePattern(n);
   try{
    for(let i=0;i<n;i++){
     let cam=sample(((i+.5)/n-.5)*shutter);
     // Miniature.vp uses full sensor width for both projection offsets.
     if(n>1)cam={...cam,shift:[(cam.shift?.[0]??0)+points[i][0]/w,(cam.shift?.[1]??0)+points[i][1]/w]};
     world.draw(cam,{framebuffer:p.source,effects:opt.effects!==false});
     averageTime+=world.time/n;
     p.resolve();
     this.integrate(cam,i,n,opt)
    }
    this.grade(averageTime,opt);
    return world.canvas
   }finally{
    this.hdr=false;world.useCoverage=coverage;g.disable(g.BLEND);
    g.bindFramebuffer(g.FRAMEBUFFER,null);g.bindVertexArray(null)
   }
  }
 }
 function apply(world,options={}){
  if(!options){
   world.cinema?.close();world.cinema=null;return null
  }
  if(!world.cinema)world.cinema=new Pipeline(world);
  return world.cinema.update(options)
 }
 // Non-raster exporters still need exactly the same lights and lens. Do not
 // link a full fragment pipeline in a headless pose-only or DXR session.
 function evaluate(world,source){
  world.cinema??={world,lamps:new Float32Array(32),radiance:new Float32Array(32),lightCount:0,
    update:Pipeline.prototype.update,lights:Pipeline.prototype.lights,close(){}};
  return world.cinema.update(source)
 }
 function lights(world,items=[]){world.cinema?.lights(items)}
 return {defaults,resolve,apply,lights,focus,evaluate}
})();

