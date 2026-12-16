// DirectX Raytracing 1.1. All geometry queries, including off-screen reflective
// and secondary diffuse paths, traverse the same hardware acceleration structures.
RaytracingAccelerationStructure world : register(t0);
struct Vertex { float3 p; float3 n; uint material; };
struct Material { float3 base; float rough; float metal; float emission; float kind; float spare; };
StructuredBuffer<Vertex> vertices : register(t1);
StructuredBuffer<Material> materials : register(t2);
StructuredBuffer<Vertex> wetVertices : register(t3);
StructuredBuffer<float> treadFilm : register(t6);
RWStructuredBuffer<float4> beauty : register(u0);
RWStructuredBuffer<float4> guide : register(u1);
RWStructuredBuffer<float4> alternate : register(u2);
RWStructuredBuffer<uint> outputPixels : register(u3);
RWStructuredBuffer<float4> albedoGuide : register(u4);
RWStructuredBuffer<uint> photonFlux : register(u5);
cbuffer Frame : register(b0) {
    uint width,height,firstSample,batch;
    uint totalSamples,maxDepth,mode,phase;
    float seconds,bikeX,exposure,wind;
    uint pass,passCount,seed,waterCols;
    uint cameraMode,rangeWidth,rangeHeight,reserved;
    float bikeZ,bikeYaw,groundY,wheelSpin;
    float orbitYaw,orbitPitch,orbitRadius,live;
    float stand;uint lightCount;float2 dampLine;
};
static const float pi=3.141592654, farAway=2500., epsilon=.00012;
static const uint waterID=0xffffff;
bool studio(){return mode==0||mode==3;}
uint mask(){return studio()?1:mode==6?31:15;}
uint hash(uint n){n^=n>>16;n*=0x7feb352d;n^=n>>15;n*=0x846ca68b;return n^(n>>16);}
float rand1(inout uint rng){rng=hash(rng+0x9e3779b9);return (float(rng>>8)+.5)/16777216.;}
float2 rand2(inout uint rng){float a=rand1(rng);return float2(a,rand1(rng));}
#include "environment.hlsl"
float3 basisX(float3 n){return normalize(cross(abs(n.y)<.92?float3(0,1,0):float3(0,0,1),n));}
float3 local(float3 n,float3 v){float3 x=basisX(n);return x*v.x+cross(n,x)*v.y+n*v.z;}
float3 cosineDir(float3 n,float2 u){float a=2*pi*u.x;return local(n,float3(sqrt(u.y)*float2(cos(a),sin(a)),sqrt(1-u.y)));}
float3 sunDir(){return mode>=4?normalize(asfloat(dome.Load3(32))):normalize(float3(-.44,.22,-.86));}
float3 keyEnergy(){return asfloat(dome.Load3(48))*float3(1.12,.99,.85)*(mode==6?.15:1.10);}
float hash21(float2 p){return frac(sin(dot(p,float2(74.17,231.77)))*43758.5453);}
float noise2(float2 p){
    float2 q=floor(p),s=frac(p);s=s*s*(3-2*s);
    return lerp(lerp(hash21(q),hash21(q+float2(1,0)),s.x),lerp(hash21(q+float2(0,1)),hash21(q+1),s.x),s.y);
}
float cloudNoise(float2 p){return .55*noise2(p)+.26*noise2(p*2.07+3)+.13*noise2(p*4.22+7)+.06*noise2(p*8.53+17);}
float stoneNoise(float3 p){return .5*noise2(p.xz+p.y*float2(.34,.81))+.5*noise2(p.xy+float2(.72,.39)*p.z);}
float strata(float3 p){return .57*stoneNoise(p)+.27*stoneNoise(2.11*p+4.2)+.12*stoneNoise(4.47*p-1.7)+.04*stoneNoise(9.6*p);}
void landscapeMaterial(inout Material m,float3 p,float3 n){
    if(m.kind==10||m.kind==11){
        float faces=strata(p*float3(.22,.072,.24)),vein=strata(p*float3(.69,.18,.88));
        float exposed=smoothstep(.53,.67,faces+.16*(.5-abs(n.y))+.06*sin(p.x*.17+p.y*.36));
        float foliage=strata(p*1.35),cracks=smoothstep(.12,.42,abs(frac(p.y*.26+.68*vein)-.52)*2.);
        float3 green=lerp(float3(.033,.068,.053),float3(.12,.205,.104),smoothstep(.24,.78,foliage));
        float3 rock=lerp(float3(.17,.185,.16),float3(.51,.49,.38),vein*.88+.12*cracks);
        m.base=lerp(green*.82,rock*.87,exposed);m.rough=.9;
    }else if(m.kind==12){
        float clusters=strata(p*1.55),leaves=stoneNoise(p*13.);
        m.base*=.62+.77*clusters+.28*leaves;
    }else if(m.kind==7){
        float bars=noise2(p.xz*float2(1.7,4.1))*.55+noise2(p.xz*9.)*.45;
        float grain=.66+.31*noise2(p.xz*47)+.36*noise2(p.xz*216);
        m.base=lerp(float3(.12,.095,.068),float3(.30,.25,.17),bars)*grain;
    }else if(m.kind==8){
        float veins=strata(p*float3(24,35,18)),grain=stoneNoise(p*235.);
        float seam=1-smoothstep(.006,.027,abs(veins-.53));
        m.base=m.base*(.46+.34*veins+.15*grain)+seam*.013;
        m.rough=p.y>.055?.60:.33;
    }
}
float3 duskGrade(float3 sky){
    if(mode!=6)return sky;
    float y=dot(sky,float3(.2126,.7152,.0722));
    float warm=smoothstep(.12,.8,sky.r-sky.b)*smoothstep(.32,1.2,y);
    return sky*float3(.235,.29,.48)+sqrt(max(0.,y))*float3(.018,.019,.044)+float3(.19,.046,.016)*warm;
}
bool atWaterline(){return cameraMode==5||(cameraMode==4&&seconds>=7.25&&seconds<9.5);}
float3 environment(float3 d) {
    if(mode>=4)return duskGrade(daylight(d,0));
    if(studio()){
        float3 wall=lerp(float3(.68,.63,.57),float3(.68,.72,.78),smoothstep(-.25,.72,d.y));
        float flag=exp(-pow((d.y-.02)/.24,2))*smoothstep(-.78,.20,d.x);
        return wall*(.91-.73*flag);
    }
    float h=saturate(d.y),s=dot(d,sunDir());
    float3 c=lerp(float3(1.28,.85,.69),float3(.37,.48,.86),smoothstep(0,.58,h));
    c+=float3(1.55,.79,.38)*exp(-12*(1-s));
    // Continuous cloud layer sampled by camera, secondary rays and water alike.
    float2 uv=d.xz/(max(d.y,-.10)+.19)*.51+float2(.020,.004)*seconds;
    float clouds=smoothstep(.49,.70,cloudNoise(uv+float2(6.1,-3.2)));
    c=lerp(c,lerp(float3(.66,.51,.67),float3(1.78,1.24,.94),smoothstep(.10,.65,h)+.12*s),clouds*smoothstep(-.02,.16,d.y)*.78);
    return c;
}
struct Lamp {float3 c,ax,ay,n,le;float2 size;};
Lamp keyLamp(){
    Lamp l;float t=saturate((seconds-.38)/7.24);float a=radians(-68+136*t*t*(3-2*t));
    float3 aim=float3(.86,1.68,0);
    l.c=aim+float3(2.24*sin(a),1.47,2.24*cos(a));l.n=normalize(aim-l.c);
    l.ax=normalize(cross(l.n,float3(0,1,0)));l.ay=cross(l.ax,l.n);
    l.size=float2(1.38,2.12);l.le=float3(9.2,8.75,8.1);return l;
}
float lampHit(Lamp l,float3 p,float3 d){
    float v=dot(d,l.n);if(v>=-.0001)return farAway;
    float t=dot(l.c-p,l.n)/v;float3 q=p+t*d-l.c;
    return t>epsilon&&all(abs(float2(dot(q,l.ax),dot(q,l.ay)))<l.size*.5)?t:farAway;
}
float depthAt(float z){
    float u=saturate((abs(z)-.32)/1.65);if(mode<4)return .060+.32*u*u*(3-2*u);
    return .155+.73*smoothstep(.60,2.85,z)+.15*u*u*(3-2*u)+.72*smoothstep(.8,4.2,-z)+1.25*smoothstep(6.,18.,-z);
}
float3 windSurface(float2 xz) {
    static const float4 components[]={
        #define WAVE(l,d,a,p) float4(l,d,a,p),
        #include "water-spectrum.inc"
        #undef WAVE
    };
    float3 value=float3(.06,0,0);
    [unroll]for(int i=0;i<5;i++){
        float4 w=components[i];float k=2*pi/w.x;float2 wave=k*float2(cos(w.y),sin(w.y));
        float omega=sqrt((9.81*k+.000072*k*k*k)*tanh(k*.28));
        float t=dot(wave,xz)+w.w-seconds*omega;
        value+=wind*w.z*float3(sin(t),cos(t)*wave);
    }return value;
}
float bedT(float3 p,float3 d){
    // Newton intersections with the submerged gently sloping causeway.
    if(d.y>=-.00003)return farAway;
    float t=(studio()?-p.y:(.06-depthAt(p.z)-p.y))/d.y;
    if(!studio()){
        [unroll]for(uint i=0;i<5;i++){
            float3 q=p+d*t;float slope=(depthAt(q.z+.002)-depthAt(q.z-.002))/.004;
            float den=d.y+slope*d.z;if(abs(den)<.0001)break;
            t-=(q.y-.06+depthAt(q.z))/den;
        }
        if(abs((p+d*t).y-.06+depthAt((p+d*t).z))>.025)return farAway;
    }
    return t>epsilon?t:farAway;
}
// Short ripples travel in patches. Filter the slope waves by the projected ray
// footprint before they become subpixel in the distance or at grazing angles.
float3 riverNormal(float3 p,float3 n,float footprint){
    float2 q=p.xz;float t=seconds;
    float patch=smoothstep(-.58,.72,.62*sin(dot(q,float2(.77,1.34))-.43*t)+.44*sin(dot(q,float2(1.31,-.67))-.21*t+1.2));
    float bend=1.65*sin(dot(q,float2(.81,.57))-.38*t)+.71*sin(dot(q,float2(.32,1.83))+.22*t);
    float3 phase=float3(dot(q,float2(34,10))-18.7*t+bend,dot(q,float2(48,24))-23.5*t-bend*.76,dot(q,float2(65,-26))-26.9*t+bend*1.4);
    float3 band=saturate(1-footprint*float3(7.1,10.6,14.0));
    float3 modes=cos(phase)*band*float3(.014,.010,.007)*(.11+.89*patch)*saturate(wind*3.8);
    float2 slope=modes.x*float2(.96,.28)+modes.y*float2(.89,.45)+modes.z*float2(.93,-.37);
    return normalize(n-float3(slope.x,0,slope.y));
}
static const float3 riverExtinction=float3(.55,.265,.20),riverHaze=float3(.057,.105,.097);
float riverBubbleCoverage(float aeration,float2 pos,float footprint){
    if(aeration<.008)return 0;
    // The solver tracks entrained air. Clear gaps remain between the tiny
    // streaks of bubbles, even where several wheel impulses have overlapped.
    float2 advected=pos-float2(.16*seconds,0);
    float warp=noise2(advected*4.1);
    float streak=noise2(advected*float2(19,108)+float2(2,8)*warp);
    float beads=noise2(advected*float2(119,157)+warp);
    float mask=smoothstep(.58,.81,.69*streak+.31*beads);
    float averaged=lerp(.12,mask,saturate(1-55*footprint));
    return min(.42,aeration*.75*averaged);
}
struct Hit {float t;float3 p,n,gn;Material m;uint type,motion;};
Material matte(float3 color,float rough){Material m=(Material)0;m.base=color;m.rough=rough;return m;}
float interfaceHeight(float2 p);
Hit intersect(float3 p,float3 d){
    Hit h=(Hit)0;h.t=farAway;h.type=0;
    float plane=mode>=4&&(reserved&1)!=0?farAway:bedT(p,d);
    if(plane<h.t){
        h.t=plane;h.type=1;h.p=p+d*plane;h.n=float3(0,1,0);
        if(studio())h.m=matte(float3(.55,.535,.51),.79);
        else{
            float slope=(depthAt(h.p.z+.002)-depthAt(h.p.z-.002))/.004;
            h.n=normalize(float3(0,1,slope));
            float grit=.70+.32*noise2(h.p.xz*13)+.08*noise2(h.p.xz*140);
            h.m=matte((mode>=4?float3(.185,.141,.104):float3(.115,.134,.150))*grit,.69);
            h.m.kind=7;
        }
        h.gn=h.n;
    }
    if(!studio()&&abs(d.y)>.00001){
        float t=(.06-p.y)/d.y;float2 xz=(p+t*d).xz;
        if(t>epsilon&&t<h.t&&(abs(xz.x)>11.88||abs(xz.y)>5.88)){
            float3 field;
            [unroll]for(int j=0;j<3;j++){
                float3 q=p+d*t;field=windSurface(q.xz);
                float den=d.y-dot(field.yz,d.xz);if(abs(den)<.0001)break;
                t-=clamp((q.y-field.x)/den,-.45,.45);
            }
            float3 q=p+d*t;
            if(t>epsilon&&t<h.t&&(abs(q.x)>=12||abs(q.z)>=6)){
                h.t=t;h.type=2;h.p=q;h.n=h.gn=normalize(float3(-field.y,1,-field.z));
            }
        }
    }
    RayDesc ray={p,epsilon,d,min(h.t+epsilon,farAway)};
    RayQuery<RAY_FLAG_FORCE_OPAQUE> rq;rq.TraceRayInline(world,RAY_FLAG_NONE,mask(),ray);
    while(rq.Proceed()){}
    if(rq.CommittedStatus()==COMMITTED_TRIANGLE_HIT&&rq.CommittedRayT()<h.t){
        uint id=rq.CommittedInstanceID(),i=rq.CommittedPrimitiveIndex();
        if((id&0x800000)!=0&&id<waterID-3){
            uint k=vertices[(reserved>>1)+((id>>16)&3)].material+3*i;
            Vertex a=vertices[k],b=vertices[k+1],c=vertices[k+2];
            float2 uv=rq.CommittedTriangleBarycentrics();float3 w=float3(1-uv.x-uv.y,uv);
            float3x3 inv=(float3x3)rq.CommittedWorldToObject3x4();
            h.type=4;h.t=rq.CommittedRayT();h.p=p+d*h.t;
            h.gn=normalize(mul(cross(b.p-a.p,c.p-a.p),inv));
            h.n=normalize(mul(w.x*a.n+w.y*b.n+w.z*c.n,inv));
            h.m=matte(float3(.73,.86,.86),.04);
            float v=dot(w,float3(a.material,b.material,c.material))/65535.;
            float3 pos=w.x*a.p+w.y*b.p+w.z*c.p;
            float angle=atan2(pos.z,pos.x),age=(id&255)/255.,seed=((id>>8)&255)*.13;
            float tongue=.5+.5*sin(8*angle+seed+2.8*v+1.3*sin(3*angle-seed));
            float rupture=smoothstep(.34,.94,age)*(.45+.55*smoothstep(.1,.85,tongue));
            h.m.kind=(1-smoothstep(.83,1.,age))*(1-rupture*smoothstep(.04,.48,1-v));
            float fray=smoothstep(.48,.87,age)*smoothstep(.72,.95,v)*smoothstep(.46,.9,tongue);
            h.m.kind*=1-.94*fray;
            h.m.spare=smoothstep(.88,.995,v)*(.60+.4*tongue);
            return h;
        }
        if(id>=waterID-3&&id<waterID){
            h.type=id==waterID-2?1:3;h.t=rq.CommittedRayT();h.p=p+d*h.t;
            float3 pos=rq.CommittedObjectRayOrigin()+rq.CommittedObjectRayDirection()*h.t;
            h.n=h.gn=normalize(mul(pos,(float3x3)rq.CommittedWorldToObject3x4()));
            if(h.type==3){h.m=matte(float3(.75,.85,.89),.015);h.m.spare=id==waterID-3?.48:0;}
            else h.m=matte(float3(.26,.21,.13),.46);return h;
        }
        Vertex a,b,c;
        if(id==waterID){
            uint cell=i>>1,k=cell/(waterCols-1)*waterCols+cell%(waterCols-1);
            if((i&1)==0){a=wetVertices[k];b=wetVertices[k+waterCols];c=wetVertices[k+1];}
            else {a=wetVertices[k+1];b=wetVertices[k+waterCols];c=wetVertices[k+waterCols+1];}
            h.type=2;
        }else{
            uint k=3*(id+i);a=vertices[k];b=vertices[k+1];c=vertices[k+2];h.type=1;h.m=materials[a.material];
            uint group=rq.CommittedInstanceIndex();
            if(live==1&&mode>=4&&group>=1&&group<=3)h.motion=group;
        }
        float2 uv=rq.CommittedTriangleBarycentrics();float3 weights=float3(1-uv.x-uv.y,uv);
        if(id==waterID)h.m.spare=dot(float3(a.material,b.material,c.material),weights)/65535.;
        float3 n=a.n*weights.x+b.n*weights.y+c.n*weights.z,gn=cross(b.p-a.p,c.p-a.p);
        float3x3 rot=(float3x3)rq.CommittedObjectToWorld3x4();h.n=normalize(mul(rot,n));
        h.gn=dot(gn,gn)>1e-18?normalize(mul(rot,gn)):h.n;
        if(dot(h.gn,h.n)<0)h.gn=-h.gn;
        h.t=rq.CommittedRayT();h.p=p+d*h.t;
        if(mode>=4&&h.type==1){
            landscapeMaterial(h.m,h.p,h.n);
            uint group=rq.CommittedInstanceIndex();
            if((group==2||group==3)&&abs(h.m.rough-.52)<.005&&h.m.metal<.1){
                float3 objectPos=a.p*weights.x+b.p*weights.y+c.p*weights.z;
                float2 offset=objectPos.xy-float2(group==2?1.20:-1.17,.722);
                float cell=frac(atan2(offset.y,offset.x)/(2*pi)+1)*128;
                uint first=(uint)cell,base=(group-2)*128;
                float wet=lerp(treadFilm[base+(first&127)],treadFilm[base+((first+1)&127)],frac(cell));
                h.m.base*=1-.34*wet;h.m.rough=lerp(h.m.rough,.16,wet);
            }
            if((group==7||group==8||group==10||group==11)&&h.p.y<.85){
                float waterline=h.p.y<.18?interfaceHeight(h.p.xz):-.5;
                float soaked=1-smoothstep(-.013,.028,h.p.y-dampLine[group>=10?1:0]);
                float wet=max(.72*soaked,1-smoothstep(0,.025,h.p.y-waterline));
                h.m.base*=1-.26*wet;h.m.rough=lerp(h.m.rough,.19,wet);
            }
        }
    }
    if(h.type==2){
        if(mode>=4){
            float footprint=h.t/(height*max(.045,abs(dot(h.n,d))));
            h.n=riverNormal(h.p,h.n,footprint);
            h.m.spare=riverBubbleCoverage(h.m.spare,h.p.xz,footprint);
        }
        float foam=h.m.spare;h.m=matte(float3(.18,.31,.40),.025);h.m.spare=foam;
    }
    return h;
}
bool blocked(float3 p,float3 d,float dist){
    RayDesc r={p,epsilon,d,max(dist-epsilon,epsilon*2)};
    RayQuery<RAY_FLAG_ACCEPT_FIRST_HIT_AND_END_SEARCH|RAY_FLAG_FORCE_OPAQUE> q;
    // A transmissive water interface is handled by the path rather than an opaque shadow caster.
    q.TraceRayInline(world,RAY_FLAG_NONE,studio()?1:mode==6?19:3,r);while(q.Proceed()){}return q.CommittedStatus()==COMMITTED_TRIANGLE_HIT;
}
float3 fres(float3 f0,float c){return f0+(1-f0)*pow(1-saturate(c),5);}
float ggxD(float nh,float a2){float q=nh*nh*(a2-1)+1;return a2/(pi*q*q);}
float G1(float nv,float a2){return 2*nv/(nv+sqrt(a2+(1-a2)*nv*nv));}
float specProbability(Material m){return lerp(.20,.93,m.metal);}
float3 brdf(Material m,float3 n,float3 v,float3 l,out float pdf){
    float nv=max(.0001,dot(n,v)),nl=dot(n,l);pdf=0;if(nl<=0)return 0;
    float3 h=normalize(v+l);float nh=saturate(dot(n,h)),vh=max(.0001,dot(v,h));
    float a=max(.004,m.rough*m.rough),a2=a*a,D=ggxD(nh,a2),G=G1(nv,a2)*G1(nl,a2);
    float3 f=fres(lerp(.04.xxx,m.base,m.metal),vh);
    pdf=lerp(nl/pi,D*G1(nv,a2)/(4*nv),specProbability(m));
    return (1-f)*m.base*(1-m.metal)/pi+D*G*f/(4*nv*nl);
}
float3 glossyDirection(float3 n,float3 v,float rough,float2 u){
    // Heitz visible-normal sampling of an isotropic GGX microfacet surface.
    float3 ax=basisX(n),ay=cross(n,ax);float a=max(.004,rough*rough);
    float3 vh=normalize(float3(a*dot(v,ax),a*dot(v,ay),max(.00001,dot(v,n))));
    float3 t1=vh.z<.99999?normalize(cross(float3(0,0,1),vh)):float3(1,0,0),t2=cross(vh,t1);
    float2 disk=sqrt(u.x)*float2(cos(2*pi*u.y),sin(2*pi*u.y));
    disk.y=lerp(sqrt(saturate(1-disk.x*disk.x)),disk.y,.5*(1+vh.z));
    float3 nh=disk.x*t1+disk.y*t2+sqrt(saturate(1-dot(disk,disk)))*vh;
    float3 localH=normalize(float3(a*nh.xy,max(.0001,nh.z)));
    return reflect(-v,ax*localH.x+ay*localH.y+n*localH.z);
}
float powerWeight(float a,float b){return a*a/max(.0000001,a*a+b*b);}
float3 offsetRay(Hit h,float3 d){return h.p+h.gn*(dot(h.gn,d)>0?epsilon:-epsilon);}
// Flux from the measured solar disc across the displaced dielectric interface.
// Photon landing points come from Snell refraction, not a projected pattern.
void depositPhotons(uint2 id){
    uint idx=id.y*rangeWidth+id.x;
    if(phase==3){photonFlux[idx]=0;return;}
    float2 size=float2(24,12);uint rng=hash(idx+92053);
    [unroll]for(uint j=0;j<4;j++){
        float2 sub=(float2(j&1,j>>1)+.5)*.5;
        float2 uv=(id+sub)/float2(rangeWidth,rangeHeight);
        float2 grid=uv*float2(waterCols-1,256),fr=frac(grid);
        uint k=uint(grid.y)*waterCols+uint(grid.x);
        Vertex a=wetVertices[k],b=wetVertices[k+1],c=wetVertices[k+waterCols],e=wetVertices[k+waterCols+1];
        float3 p=lerp(lerp(a.p,b.p,fr.x),lerp(c.p,e.p,fr.x),fr.y);
        float3 n=normalize(lerp(lerp(a.n,b.n,fr.x),lerp(c.n,e.n,fr.x),fr.y));
        if(mode>=4)n=riverNormal(p,n,24./rangeWidth);
        float3 l=sunDir();if(blocked(p+n*epsilon,l,farAway))continue;
        float3 d=refract(-l,n,1./1.333);float t=bedT(p,d);
        if(t>=farAway)continue;
        RayDesc photon={p-n*epsilon,epsilon,d,t};RayQuery<RAY_FLAG_FORCE_OPAQUE> receiver;
        receiver.TraceRayInline(world,RAY_FLAG_NONE,3,photon);while(receiver.Proceed()){}
        if(receiver.CommittedStatus()==COMMITTED_TRIANGLE_HIT){
            uint prim=3*(receiver.CommittedInstanceID()+receiver.CommittedPrimitiveIndex());
            float kind=materials[vertices[prim].material].kind;if(kind!=7&&kind!=8)continue;
            t=receiver.CommittedRayT();
        }
        float2 land=((p+d*t).xz/size+.5)*float2(rangeWidth,rangeHeight)-.5;
        float2 f=frac(land);int2 start=int2(floor(land));
        float ci=saturate(dot(l,n)),ct=max(.001,-dot(d,n)),eta=1./1.333;
        float rs=(eta*ci-ct)/(eta*ci+ct),rp=(ci-eta*ct)/(ci+eta*ct);
        float transmission=1-.5*(rs*rs+rp*rp);
        float flux=.25*transmission*ci/max(n.y,.1);
        [unroll]for(int y=0;y<2;y++)[unroll]for(int x=0;x<2;x++){
            int2 cell=start+int2(x,y);if(any(cell<0)||any(cell>=int2(rangeWidth,rangeHeight)))continue;
            uint bits=uint(65536*flux*(x?f.x:1-f.x)*(y?f.y:1-f.y)+.5);
            InterlockedAdd(photonFlux[cell.y*rangeWidth+cell.x],bits);
        }
    }
}
float irradianceAtBed(float3 p){
    float2 cell=(p.xz/float2(24,12)+.5)*float2(rangeWidth,rangeHeight)-.5;
    if(any(cell<1)||any(cell>=float2(rangeWidth-2,rangeHeight-2)))return sunDir().y*.96;
    uint2 ij=uint2(cell);float2 f=frac(cell);uint i=ij.y*rangeWidth+ij.x;
    return lerp(lerp(photonFlux[i],photonFlux[i+1],f.x),lerp(photonFlux[i+rangeWidth],photonFlux[i+rangeWidth+1],f.x),f.y)/65536.;
}
float sunRadiusCos(){return mode>=4?asfloat(dome.Load(44)):.99955;}
float3 sunEmission(){return mode>=4?keyEnergy()/(2*pi*(1-sunRadiusCos())):float3(690,435,248);}
#include "sphere-lights.hlsl"
float3 directSample(Hit h,float3 v,float3 n,Lamp lamp,inout uint rng){
    float2 u=rand2(rng);float3 dir,le;float lightPdf,dist;
    if(studio()){
        float3 sample=lamp.c+(u.x-.5)*lamp.size.x*lamp.ax+(u.y-.5)*lamp.size.y*lamp.ay;
        float3 delta=sample-h.p;dist=length(delta);dir=delta/dist;
        float cosLight=-dot(dir,lamp.n);if(cosLight<=0)return 0;
        lightPdf=dist*dist/(cosLight*lamp.size.x*lamp.size.y);le=lamp.le;
    }else if(mode>=4&&rand1(rng)>.58){
        dir=sampleDome(rng,lightPdf);lightPdf*=.42;dist=farAway;le=environment(dir);
    }else{
        if(mode>=4&&(h.m.kind==7||h.m.kind==8)&&h.p.y<.055){
            float3 flux=keyEnergy()*irradianceAtBed(h.p)/.58;
            float path=max(0,.06-h.p.y)/max(.25,sunDir().y);
            float3 inWater=-refract(-sunDir(),float3(0,1,0),1./1.333);
            return h.m.base*flux*(max(0,dot(n,inWater))/max(.15,inWater.y))*exp(-path*riverExtinction)/pi;
        }
        float sunCos=sunRadiusCos(),cosTheta=lerp(sunCos,1,u.x);float a=2*pi*u.y;
        dir=local(sunDir(),float3(sqrt(saturate(1-cosTheta*cosTheta))*float2(cos(a),sin(a)),cosTheta));
        dist=farAway;le=sunEmission();lightPdf=(mode>=4?.58:1)/(2*pi*(1-sunCos));
    }
    if(dot(n,dir)<=0||blocked(offsetRay(h,dir),dir,dist))return 0;
    float pdf;float3 f=brdf(h.m,n,v,dir,pdf);
    return le*f*max(0,dot(n,dir))*powerWeight(lightPdf,pdf)/lightPdf;
}
void cameraRay(uint2 pixel,float2 jitter,out float3 p,out float3 d){
    float aspect=float(width)/height;
    float2 xy=((float2(pixel)+jitter)/float2(width,height)*2-1)*float2(aspect,-1);
    float3 eye,at;
    if(studio()){
        at=float3(.92,1.83,0);
        float a=radians(23),b=radians(15.5);
        eye=at+12*float3(sin(a)*cos(b),sin(b),cos(a)*cos(b));
        d=normalize(at-eye);float3 right=normalize(cross(d,float3(0,1,0)));
        p=eye+.61*(right*xy.x+cross(right,d)*xy.y);return;
    }
    float t=saturate(seconds/8);float ang=lerp(.31,-.22,t*t*(3-2*t));
    eye=float3(bikeX+7.55*sin(ang),1.11+.22*sin(t*pi),7.55*cos(ang));
    at=float3(bikeX-.20,.36,0);d=normalize(at-eye);
    if(mode>=4){
        float3 track=float3(bikeX,0,0);float fov=42.;
        if(cameraMode==6){
            eye=track+float3(1.91,.48,8.57);
            at=track+float3(-.44,.20,-.4);fov=41.;
        }else if(cameraMode==7){
            float u=smoothstep(13.,16.,seconds);
            eye=track+float3(-1.42+.18*u,.48+.03*u,8.15-.28*u);at=track+float3(-.12,.15,0);fov=41.;
        }else if(cameraMode==4&&!atWaterline()){
            if(seconds<3.0){
                float u=smoothstep(0.,3.,seconds);
                eye=float3(-.48-.45*u,.51-.035*u,8.85-.3*u);at=float3(-3.02+.54*u,.20,-.33);fov=41.;
            }else if(seconds<7.25){
                float u=smoothstep(3.,7.25,seconds);
                eye=track+float3(1.55-2.2*u,1.10+.21*u,6.40-.45*u);at=track+float3(-.08,1.22,0);fov=38.;
            }else if(seconds<9.5){
                float u=smoothstep(7.25,9.5,seconds);
                eye=track+float3(1.46-.31*u,.57+.06*u,2.62);at=track+float3(.40,.38,-.2);fov=44.;
            }else{
                float u=smoothstep(9.5,13.,seconds);
                eye=float3(8.48-.44*u,.71+.09*u,6.98);at=float3(6.69+.20*u,1.03,-.34);fov=42.;
            }
        }else if(atWaterline()){
            float u=smoothstep(7.25,8.85,seconds)*(1.-smoothstep(8.96,9.50,seconds));
            float y=live>0?-.27:lerp(.44,-.27,u);
            eye=track+float3(1.19,y,2.61);float submerged=live>0?1:smoothstep(.19,.80,u);
            at=track+float3(.49,.38+4.13*submerged,-.3);fov=51.+21.*submerged;
            if(live>0){eye.z+=bikeZ;at.z+=bikeZ;}
        }else if(live>0&&cameraMode==8){
            float3 along=float3(cos(bikeYaw),0,sin(bikeYaw)),across=float3(-along.z,0,along.x);
            float3 origin=float3(bikeX,groundY,bikeZ);
            eye=origin-3.48*along+2.16*across+float3(0,1.46,0);
            at=origin-.61*along+.12*across+float3(0,.30,0);fov=52.;
        }else if(live>0&&cameraMode==0){
            at=track+float3(-.15,.67+groundY,bikeZ);
            eye=at+orbitRadius*float3(cos(orbitPitch)*sin(orbitYaw),sin(orbitPitch),cos(orbitPitch)*cos(orbitYaw));fov=43.;
        }else if(cameraMode==1){
            eye=track+float3(1.70,1.34,2.52);at=track+float3(.53,.10,-.13);fov=45.;
            if(live>0){eye.z+=bikeZ;at.z+=bikeZ;}
        }else if(cameraMode==2){
            eye=float3(1.55,.84,5.8);at=float3(.2,.34,-.55);fov=46.;
        }else if(cameraMode==3){
            eye=float3(.35,1.08,3.36);at=float3(.34,.76,-7.6);fov=53.;
        }else{
            eye=track+float3(7.8*sin(ang),1.09+.28*sin(t*pi),7.8*cos(ang));at=track+float3(-.22,.62,0);
        }
        d=normalize(at-eye);float3 right=normalize(cross(d,float3(0,1,0)));p=eye;
        if(atWaterline() && abs(eye.y-.06)<.05)p.y+=(jitter.y-.5)*.032;
        d=normalize(d+tan(radians(fov)*.5)*(right*xy.x+cross(right,d)*xy.y));return;
    }
    float3 right=normalize(cross(d,float3(0,1,0)));p=eye;
    d=normalize(d+tan(radians(36.)*.5)*(right*xy.x+cross(right,d)*xy.y));
}
float interfaceHeight(float2 p){
    if(any(abs(p)>float2(12,6)))return windSurface(p).x;
    float2 q=clamp((p/float2(24,12)+.5)*float2(waterCols-1,256),0,float2(waterCols-1.001,255.999));
    uint k=uint(q.y)*waterCols+uint(q.x);float2 f=frac(q);
    return lerp(lerp(wetVertices[k].p.y,wetVertices[k+1].p.y,f.x),lerp(wetVertices[k+waterCols].p.y,wetVertices[k+waterCols+1].p.y,f.x),f.y);
}
float3 trace(float3 p,float3 d,inout uint rng){
    float3 result=0,throughput=1;bool inside=mode>=4 && p.y<.24 && p.y<interfaceHeight(p.xz);float lastPdf=0;bool delta=true;
    Lamp lamp=keyLamp();
    for(uint depth=0;depth<maxDepth;depth++){
        Hit h=intersect(p,d);
        float3 distant=d;
        if(mode>=4&&!inside){
            // The painted opposite bank occupies a finite cylinder. Camera and
            // reflected paths sample it from their individual hit positions.
            float a=dot(d.xz,d.xz),b=dot(p.xz,d.xz);
            float distance=(-b+sqrt(max(0.,b*b+a*(165.*165.-dot(p.xz,p.xz)))))/max(.000001,a);
            if(distance>0. && h.t>distance){
                float3 q=p+distance*d-float3(0,.06,0);
                distant=normalize(lerp(normalize(q),d,smoothstep(.35,.65,d.y)));
                h.type=0;h.t=farAway;
            }
        }
        float tLamp=studio()?lampHit(lamp,p,d):farAway;
        if(tLamp<h.t){
            float pdf=tLamp*tLamp/(lamp.size.x*lamp.size.y*max(.00001,-dot(lamp.n,d)));
            result+=throughput*lamp.le*(delta?1:powerWeight(lastPdf,pdf));break;
        }
        if(h.type==0){
            if(inside&&mode>=4){
                // A horizontal underwater ray can leave the finite riverbed.
                // At this optical depth the distant bank contributes no light.
                result+=throughput*riverHaze;break;
            }
            float weight=mode>=4&&!delta?powerWeight(lastPdf,.42*domePdf(d)):1;
            result+=throughput*environment(distant)*weight;
            if(!studio()&&dot(d,sunDir())>sunRadiusCos())result+=throughput*sunEmission()*(delta?1:powerWeight(lastPdf,(mode>=4?.58:1)/(2*pi*(1-sunRadiusCos()))));
            break;
        }
        if(mode>=4&&!inside){
            float air=exp(-.0027*h.t);result+=throughput*(1-air)*(mode==6?float3(.082,.11,.19):float3(.31,.45,.54));throughput*=air;
        }
        if(inside){
            float3 trans=exp(-h.t*(mode>=4?riverExtinction:float3(1.55,.77,.50)));
            if(mode>=4){
                float3 fill=riverHaze;
                if(atWaterline() && h.t>.10){
                    // Next-event single scattering by sunlit suspended matter.
                    float3 q=p+d*h.t*rand1(rng),sun=-refract(-sunDir(),float3(0,1,0),1./1.333);
                    float cosine=dot(d,sun),g=.56;
                    float phaseHG=(1-g*g)/(4*pi*pow(max(.001,1+g*g-2*g*cosine),1.5));
                    if(!blocked(q,sun,farAway))fill+=keyEnergy()*phaseHG*float3(.16,.29,.25)*exp(-max(0,.06-q.y)*riverExtinction/sun.y);
                }
                result+=throughput*(1-trans)*fill;
            }
            throughput*=trans;
        }
        float3 n=dot(h.n,d)<0?h.n:-h.n;
        if(h.type==4){
            float F=.026+.974*pow(1-saturate(dot(-d,n)),5);
            float bubbles=h.m.kind*(.008+.67*h.m.spare);
            if(rand1(rng)<bubbles){h.type=1;h.m=matte(float3(.77,.85,.84),.30);}
            else{
                if(rand1(rng)<h.m.kind*2*F/(1+F))d=reflect(d,n);
                p=offsetRay(h,d);delta=true;continue;
            }
        }
        if((h.type==2||h.type==3)&&h.m.spare>.001&&rand1(rng)<h.m.spare){h.type=1;h.m=matte(float3(.67,.76,.74),.36);}
        if(h.type==2||h.type==3){
            float eta=inside?1.333:1./1.333,ci=saturate(dot(n,-d)),st2=eta*eta*(1-ci*ci);
            float ct=sqrt(saturate(1-st2));float rs=(eta*ci-ct)/max(.00001,eta*ci+ct),rp=(ci-eta*ct)/max(.00001,ci+eta*ct);
            float F=st2>=1?1:saturate(.5*(rs*rs+rp*rp));
            float pr=F>=1?1:clamp(F,.12,.95);
            if(rand1(rng)<pr){d=reflect(d,n);throughput*=F/pr;}
            else {d=refract(d,n,eta);throughput*=(1-F)/(1-pr);inside=!inside;}
            d=normalize(d);p=offsetRay(h,d);delta=true;continue;
        }
        float3 emitted=(h.m.kind==13&&(uint)h.m.spare<lightCount&&!delta)?0:emittedLight(h);
        result+=throughput*(emitted+directSample(h,-d,n,lamp,rng));
        if(lightCount>0&&h.m.kind!=13)result+=throughput*sampleLocalEmitter(h,-d,n,rng);
        if(depth+1>=maxDepth)break;
        if(mode==3)break;
        float3 l;float2 u=rand2(rng);
        if(rand1(rng)<specProbability(h.m))l=glossyDirection(n,-d,h.m.rough,u);
        else l=cosineDir(n,u);
        float nl=dot(n,l);if(nl<=.000001)break;
        float pdf;float3 f=brdf(h.m,n,-d,l,pdf);if(pdf<=.0000001)break;
        throughput*=f*nl/pdf;
        if(depth>=3){float keep=clamp(max(throughput.x,max(throughput.y,throughput.z)),.12,.95);if(rand1(rng)>keep)break;throughput/=keep;}
        lastPdf=pdf;delta=false;p=offsetRay(h,l);d=l;
    }
    return result;
}
#include "game-light.hlsl"
float lum(float3 rgb){return dot(rgb,float3(.2126,.7152,.0722));}
float2 coveragePoint(uint sample,uint2 pixel){
    static const float2 rotatedGrid[8]={float2(9,5),float2(7,11),float2(13,9),float2(5,3),
        float2(3,13),float2(1,7),float2(11,15),float2(15,1)};
    float2 tap=rotatedGrid[sample&7]/16.;
    // Deterministic spatial pattern for moving hairlines. Centre of all eight is (.5,.5).
    if(pixel.x&1)tap.x=1-tap.x;
    if(pixel.y&1)tap.y=1-tap.y;
    return tap;
}
uint surfaceTag(Hit h){return 4*h.motion+(h.type==2?2:h.type==0?3:h.m.metal>.65?1:0);}
bool coverageEdge(uint i,uint j){
    float4 a=guide[i],b=guide[j],ma=albedoGuide[i],mb=albedoGuide[j];
    return ma.w!=mb.w || abs(a.w-b.w)>.008+.006*min(a.w,b.w) ||
        dot(abs(ma.rgb-mb.rgb),float3(.3,.6,.1))>.09 || (a.w<100&&dot(a.xyz,b.xyz)<.83);
}
float3 displayRGB(float3 x){
    x=max(x*exposure,0);float l=lum(x);
    // A luminance shoulder preserves hue across sky, bright metals and softbox reflections.
    float mapped=l*(1+l/16.)/(1+l);x*=mapped/max(l,.00001);
    x=lerp(x,min(mapped,1).xxx,saturate((max(x.x,max(x.y,x.z))-1)*.53));
    return saturate(lerp(12.92*x,1.055*pow(max(0,x),1./2.4)-.055,step(.0031308,x)));
}
groupshared uint edgePixels[64],edgeCount;
groupshared float3 edgeRays[64*7];
void resolveCoverage(uint2 pixel,uint lane){
    if(!lane)edgeCount=0;
    GroupMemoryBarrierWithGroupSync();
    if(all(pixel<uint2(width,height))){
        uint i=pixel.y*width+pixel.x;
        bool edge=beauty[i].w>0;
        if(pixel.x>0)edge=edge||coverageEdge(i,i-1);
        if(pixel.x+1<width)edge=edge||coverageEdge(i,i+1);
        if(pixel.y>0)edge=edge||coverageEdge(i,i-width);
        if(pixel.y+1<height)edge=edge||coverageEdge(i,i+width);
        if(edge){uint slot;InterlockedAdd(edgeCount,1,slot);edgePixels[slot]=i;}
    }
    GroupMemoryBarrierWithGroupSync();
    uint extra=8-totalSamples;
    // Share sparse silhouettes across the entire wave instead of tracing six
    // paths serially while most adjacent lanes have nothing to do.
    for(uint task=lane;task<edgeCount*extra;task+=64){
        uint i=edgePixels[task/extra],s=totalSamples+task%extra;
        uint2 xy=uint2(i%width,i/width);uint rng=hash(i+seed)^hash(s+12345);
        float3 eye,ray;cameraRay(xy,coveragePoint(s,xy),eye,ray);
        Hit h=intersect(eye,ray);float4 g=guide[i],mat=albedoGuide[i];
        // Same primitive material, normal and depth within one pixel can share
        // its shading sample. Still trace all coverage rays across silhouettes.
        bool reuse=h.type==1&&surfaceTag(h)==uint(mat.w)&&
            abs(h.t-g.w)<.0015+.001*h.t&&dot(h.n,g.xyz)>.99&&all(abs(h.m.base-mat.rgb)<.012);
        if(reuse)edgeRays[task]=alternate[i].rgb;
        else edgeRays[task]=min(shadeGameHit(eye,ray,h,rng),48.);
    }
    GroupMemoryBarrierWithGroupSync();
    if(lane<edgeCount){
        uint i=edgePixels[lane];float3 sum=beauty[i].rgb*totalSamples;
        for(uint j=0;j<extra;j++)sum+=edgeRays[lane*extra+j];
        beauty[i]=float4(sum*.125,1);
    }
}
[numthreads(8,8,1)]
void coverageMain(uint3 id:SV_DispatchThreadID,uint lane:SV_GroupIndex){resolveCoverage(id.xy,lane);}
#if defined(LEARNED_RAYS)
#include "adaptive/tile.hlsl"
#endif
[numthreads(8,8,1)]
void main(uint3 id:SV_DispatchThreadID,uint lane:SV_GroupIndex){
    if(phase==3||phase==4){if(id.x<rangeWidth&&id.y<rangeHeight)depositPhotons(id.xy);return;}
    if(id.x>=width||id.y>=height)return;uint idx=id.y*width+id.x;
    if(phase==0){
        float3 sum=0;float low=1e10,high=0;bool interactive=live==1&&totalSamples<=3;
#ifdef LEARNED_RAYS
        // Partial edge groups, interactive sweeps and other batch sizes keep
        // the conventional uniform sampler. All group barriers are uniform.
        bool fullGroup=all((id.xy|7u)<uint2(width,height));
        bool allocate=live==0 && fullGroup && totalSamples>=12;
        uint cap=allocate && firstSample ? uint(beauty[idx].w) : totalSamples;
        if(allocate&&firstSample>=cap)return;
        float4 firstG=0.,firstM=0.;
#endif
#ifdef INTERACTIVE_BEAUTY
        float3 firstColor=0;Hit firstHit=(Hit)0;
#endif
        if(firstSample==0&&!interactive){
            float3 p,d;cameraRay(id.xy,.5.xx,p,d);Hit h=intersect(p,d);
            guide[idx]=float4(h.n,h.t);albedoGuide[idx]=float4(h.m.base,surfaceTag(h));
#ifdef LEARNED_RAYS
            firstG=float4(h.n,h.t);firstM=float4(h.m.base,surfaceTag(h));
#endif
        }
        for(uint i=0;i<batch;i++){
            uint sample=firstSample+i,rng=hash(idx+seed)^hash(sample+12345);
            float2 jitter=frac(float2(.754877666,.569840296)*(sample+.5)+float2(hash(idx+(live>0?seed:0))>>8,hash(idx+19+(live>0?seed:0))>>8)/16777216.);
            if(interactive)jitter=coveragePoint(sample,id.xy);
            float3 p,d;cameraRay(id.xy,jitter,p,d);
#ifdef INTERACTIVE_BEAUTY
            Hit h=intersect(p,d);
            bool share=i>0&&h.type==1&&h.m.rough>.32&&surfaceTag(firstHit)==surfaceTag(h)&&
                abs(firstHit.t-h.t)<.001+.0008*h.t&&dot(firstHit.n,h.n)>.995&&all(abs(firstHit.m.base-h.m.base)<.008);
            float3 c;
            if(share)c=firstColor;else c=shadeGameHit(p,d,h,rng);
            if(i==0){firstHit=h;firstColor=c;}
            if(sample==0){guide[idx]=float4(h.n,h.t);albedoGuide[idx]=float4(h.m.base,surfaceTag(h));alternate[idx]=float4(min(c,48.),1);}
#else
            float3 c=live==1&&totalSamples<=8?traceGame(p,d,rng):trace(p,d,rng);
#endif
            // Limit pathological caustic samples but retain reflected emissive elements.
            c=min(c,48.);sum+=c;low=min(low,lum(c));high=max(high,lum(c));
        }
#ifdef LEARNED_RAYS
        if(allocate){
            if(firstSample==0 && batch==4)cap=allocateSamples(lane,idx,sum*.25,low,high,firstG,firstM);
            beauty[idx]=float4((firstSample?beauty[idx].rgb:0)+sum/cap,cap);return;
        }
#endif
        beauty[idx]=float4((firstSample?beauty[idx].rgb:0)+sum/totalSamples,interactive&&high-low>.085+.35*low?1:0);return;
    }
#ifdef TILE_FEATURES
    return;
#endif
    if(phase==1){
        bool odd=(pass&1)!=0;float3 center=odd?alternate[idx].rgb:beauty[idx].rgb;
        float4 g=guide[idx],mat=albedoGuide[idx];int stride=int(1u<<pass);
        float3 color=0;float weight=0;static const float kernel[5]={1,4,6,4,1};
        int radius=live==1&&totalSamples<=3?1:2;
        float centreLog=log2(.06+lum(center));
        for(int y=-radius;y<=radius;y++)for(int x=-radius;x<=radius;x++){
            int2 px=clamp(int2(id.xy)+int2(x,y)*stride,0,int2(width-1,height-1));uint j=px.y*width+px.x;
            float4 gj=guide[j],mj=albedoGuide[j];if(mat.a!=mj.a)continue;
            float3 cj=odd?alternate[j].rgb:beauty[j].rgb;
            float wn=g.a>2000?1:pow(saturate(dot(g.xyz,gj.xyz)),mat.a==2?100:36);
            float wz=exp(-abs(g.a-gj.a)/(.003+.009*stride*max(1,g.a)));
            float wc=exp(-abs(log2(.06+lum(cj))-centreLog)/(.40+1.65/sqrt(float(totalSamples))));
            float wa=exp(-9*length(mat.rgb-mj.rgb));
            float w=kernel[x+2]*kernel[y+2]*wn*wz*wc*wa;
            color+=cj*w;weight+=w;
        }
        float4 outColor=float4(lerp(center,color/max(.00001,weight),weight>0?.83:0),1);
        if(odd)beauty[idx]=outColor;else alternate[idx]=outColor;return;
    }
    if(phase==5){
        // Redistribute a small fraction of bright radiance before the display
        // transform. The physical emitter, shadows and reflection already exist.
        bool odd=(passCount&1)!=0;float3 c=odd?alternate[idx].rgb:beauty[idx].rgb;
        float3 source=c*saturate(1-1.05/max(.0001,lum(c)));
        float3 spill=0;static const float radii[4]={.0025,.006,.013,.024};
        static const float mixWeights[4]={.33,.33,.23,.11};
        [unroll]for(uint ring=0;ring<4;ring++)[unroll]for(uint j=0;j<12;j++){
            float a=2*pi*(j+.31*ring)/12.;
            int2 pos=clamp(int2(id.xy)+int2(round(float(height)*radii[ring]*float2(cos(a),sin(a)))),0,int2(width-1,height-1));
            uint k=pos.y*width+pos.x;float3 cc=odd?alternate[k].rgb:beauty[k].rgb;
            spill+=cc*saturate(1-1.05/max(.0001,lum(cc)))*(mixWeights[ring]/12.);
        }
        float4 lens=float4(max(0,c+.085*(spill-source)),1);
        if(odd)beauty[idx]=lens;else alternate[idx]=lens;return;
    }
    float3 rgb=displayRGB((passCount&1)?alternate[idx].rgb:beauty[idx].rgb);
    uint3 c=uint3(saturate(rgb)*255+.5);outputPixels[idx]=c.x|(c.y<<8)|(c.z<<16)|0xff000000;
}
