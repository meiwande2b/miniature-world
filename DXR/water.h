#pragma once
#include <algorithm>
#include <cmath>
#include <array>
#include <execution>
#include <numeric>
#include <vector>
#include "wheel-wake.h"

// Height and vertical velocity for linearised shallow water on a regular grid.
// A travelling pressure footprint represents the part of a wheel below the
// waterline. Removing that footprint leaves the propagated wave in the field.
struct WaterVertex { float x,y,z,nx,ny,nz; unsigned material; };
struct WheelContact { float x,z,radius,width,immersion,heading=0,speed=0,slip=0; };
struct Wave {float kx,kz,amplitude,phase,omega;};
// Small-amplitude wind waves use the finite-depth gravity/capillary dispersion
// relation in metres and seconds. Heights and normals come from the same sum.
inline const std::vector<Wave>& windWaves(){
    static const auto waves=[](){
        const float modes[][4]={
            #define WAVE(l,d,a,p) {float(l),float(d),float(a),float(p)},
            #include "water-spectrum.inc"
            #undef WAVE
        };
        std::vector<Wave> result;
        for(const auto& m:modes){
            float k=6.2831853f/m[0];
            result.push_back({k*std::cos(m[1]),k*std::sin(m[1]),m[2],m[3],
                std::sqrt((9.81f*k+.000072f*k*k*k)*std::tanh(k*.28f))});
        }return result;
    }();return waves;
}
class ShallowWater {
public:
    static constexpr int cols=513, rows=257;
    static constexpr float dx=.046875f, level=.060f, dt=1.f/120;
    static constexpr float x0=-12.f,z0=-6.f;
    std::vector<WaterVertex> vertices;
    std::vector<unsigned> indices;
    std::vector<float> h,previous,pressure,foam;
    bool river=false;
    explicit ShallowWater(bool riverScene=false): vertices(cols*rows),h(cols*rows),previous(cols*rows),pressure(cols*rows),foam(cols*rows),river(riverScene),next(cols*rows),c2(cols*rows),drag(cols*rows) {
        for(int z=0;z<rows;z++)for(int x=0;x<cols;x++){
            const int i=z*cols+x;
            c2[i]=9.81f*depth(z0+z*dx);
            const int edge=std::min({x,z,cols-1-x,rows-1-z});
            const float sponge=std::max(0.f,1-edge/25.f);
            drag[i]=std::exp(-dt*((riverScene?1.05f:.48f)+12.f*sponge*sponge));
            if(x+1<cols&&z+1<rows){
                const unsigned a=i,b=i+1,c=i+cols,d=c+1;
                indices.insert(indices.end(),{a,c,b,b,c,d});
            }
        }
        surface(0);
    }
    float depth(float z)const{
        const float u=std::clamp((std::abs(z)-.32f)/1.65f,0.f,1.f);
        auto smooth=[](float x){x=std::clamp(x,0.f,1.f);return x*x*(3-2*x);};
        return river?level+.095f+.73f*smooth((z-.60f)/2.25f)+.15f*smooth(u)+.72f*smooth((-z-.8f)/3.4f)+1.25f*smooth((-z-6)/12):level+.32f*smooth(u);
    }
    // Tiles never share an output row. Every point keeps the original summation order.
    template<class Fn> static void rowTiles(int begin,int end,const Fn& work){
        static constexpr int tiles=16;
        static const std::array<int,tiles> indices=[](){
            std::array<int,tiles> a{};std::iota(a.begin(),a.end(),0);return a;
        }();
        std::for_each(std::execution::par,indices.begin(),indices.end(),[&](int tile){
            work(begin+(end-begin)*tile/tiles,begin+(end-begin)*(tile+1)/tiles);
        });
    }
    void step(const std::vector<WheelContact>& wheels){
        if(river){
            for(auto& w:footWaves)w.age+=dt;
            footWaves.erase(std::remove_if(footWaves.begin(),footWaves.end(),[](const auto& w){return w.age>=1.65f;}),footWaves.end());
            for(auto& p:track)p.advance(dt);
            track.erase(std::remove_if(track.begin(),track.end(),[](const auto& p){return p.age>=3.8f;}),track.end());
            trackTick=(trackTick+1)%8;
        }
        std::fill(pressure.begin(),pressure.end(),0.f);
        for(const auto& wheel:wheels){
            if(wheel.immersion<=0||wheel.radius<=0||wheel.width<=0)continue;
            const float dip=std::min(wheel.immersion,wheel.radius);
            // A parked narrow tyre displaces volume but does not depress the free surface.
            float fast=std::clamp((wheel.speed-1.65f)/2.65f,0.f,1.f);
            fast*=fast*(3-2*fast);
            const float head=river?std::min(dip*.30f,.125f*wheel.speed*wheel.speed/9.81f)+fast*dip*.24f:dip*.78f;
            if(head<.00001f)continue;
            const float length=std::max(dx,std::sqrt(2*wheel.radius*dip-dip*dip)*(river?.48f:.67f));
            const float width=std::max(dx*.85f,wheel.width*.65f);
            int cx=int((wheel.x-x0)/dx),cz=int((wheel.z-z0)/dx);
            float cosA=std::cos(wheel.heading),sinA=std::sin(wheel.heading);
            if(river){
                float blend=std::clamp((4.25f-wheel.speed)/1.85f,0.f,1.f);
                blend*=blend*(3-2*blend);
                if(trackTick==0){
                    float skew=.20f*std::clamp(wheel.slip,-1.f,1.f)+.11f*std::sin(2.3f*wheel.x+wheel.z)+.07f*std::sin(4.1f*wheel.z-wheel.x);
                    float shoulder=.24f+.76f*blend;
                    float strength=.043f*wheel.speed/(.45f+wheel.speed)*shoulder*std::sqrt(dip/.15f);
                    float shear=std::clamp(wheel.slip+.25f*(readHeight(wheel.x-.13f*sinA,wheel.z+.13f*cosA)-
                        readHeight(wheel.x+.13f*sinA,wheel.z-.13f*cosA))/.13f,-1.2f,1.2f);
                    track.push_back({wheel.x-.29f*cosA,wheel.z-.29f*sinA,cosA,sinA,wheel.speed,
                        strength*wheel.speed*8*dt,skew,shear});
                }
                displaceAtTyre(wheel,dip,std::sqrt(2*wheel.radius*dip-dip*dip),cosA,sinA,blend);
            }
            int rx=int(3*(std::abs(cosA)*length+std::abs(sinA)*width)/dx)+1,rz=int(3*(std::abs(sinA)*length+std::abs(cosA)*width)/dx)+1;
            for(int z=std::max(1,cz-rz);z<=std::min(rows-2,cz+rz);z++)
                for(int x=std::max(1,cx-rx);x<=std::min(cols-2,cx+rx);x++){
                    float X=x0+x*dx-wheel.x,Z=z0+z*dx-wheel.z;
                    float u=(X*cosA+Z*sinA)/length,v=(-X*sinA+Z*cosA)/width;
                    int i=z*cols+x;
                    pressure[i]+=head*std::exp(-.5f*(u*u+v*v));
                    if(river&&fast>0){
                        // Aerated shoulders peel away on the two sides of a fast
                        // tyre. The wave solver then carries them away from it.
                        float side=std::abs(v)-1.35f+.36f*u;
                        float shoulder=std::exp(-1.2f*(u+.46f)*(u+.46f)-1.7f*side*side);
                        pressure[i]+=.24f*head*fast*shoulder;
                        foam[i]+=dt*1.9f*wheel.speed*fast*shoulder;
                    }
                }
        }
        const float scale=dt*dt/(dx*dx);
        rowTiles(1,rows-1,[&](int first,int last){
            for(int z=first;z<last;z++)for(int x=1;x<cols-1;x++){
                int i=z*cols+x;
                float center=h[i]+pressure[i];
                auto flux=[&](int j){return .5f*(c2[i]+c2[j])*(h[j]+pressure[j]-center);};
                next[i]=h[i]+(h[i]-previous[i])*drag[i]+scale*(flux(i-1)+flux(i+1)+flux(i-cols)+flux(i+cols));
                const float rise=(next[i]-h[i])/dt;
                foam[i]=std::clamp(foam[i]*.982f+dt*std::max(0.f,rise-.035f)*(pressure[i]>.001f?18.f:3.7f),0.f,.74f);
            }
        });
        if(river){
            // Carry both time levels downstream together so advection doesn't
            // create vertical momentum. The quieter ford has a slower current.
            rowTiles(1,rows-1,[&](int first,int last){
                for(int z=first;z<last;z++){
                    float flow=(.10f+.12f*std::min(1.f,depth(z0+z*dx)))*dt/dx;
                    for(int x=cols-2;x>0;x--){
                        int i=z*cols+x;
                        next[i]+=flow*(next[i-1]-next[i]);
                        h[i]+=flow*(h[i-1]-h[i]);
                        foam[i]+=flow*(foam[i-1]-foam[i]);
                    }
                }
            });
        }
        previous.swap(h);h.swap(next);
    }
    float readHeight(float x,float z)const{
        float u=std::clamp((x-x0)/dx,0.f,cols-1.001f),v=std::clamp((z-z0)/dx,0.f,rows-1.001f);
        int i=int(u),j=int(v);float fx=u-i,fz=v-j;
        return (1-fz)*((1-fx)*h[j*cols+i]+fx*h[j*cols+i+1])+fz*((1-fx)*h[(j+1)*cols+i]+fx*h[(j+1)*cols+i+1]);
    }
    void impact(float x,float z,float radius,float velocity){
        // A local zero-sum vertical-velocity kick. Returning displaced liquid
        // to its neighbours avoids adding a permanent sheet of water.
        int cx=int(std::lround((x-x0)/dx)),cz=int(std::lround((z-z0)/dx));
        int span=std::max(2,int(std::ceil(2.7f*radius/dx)));
        if(cx-span<1||cz-span<1||cx+span>=cols-1||cz+span>=rows-1)return;
        float total=0;int count=0;
        for(int j=-span;j<=span;j++)for(int i=-span;i<=span;i++){
            float rr=(i*i+j*j)*dx*dx/(radius*radius);total+=(1-.5f*rr)*std::exp(-.5f*rr);count++;
        }
        for(int j=-span;j<=span;j++)for(int i=-span;i<=span;i++){
            float rr=(i*i+j*j)*dx*dx/(radius*radius);
            previous[(cz+j)*cols+cx+i]+=dt*velocity*((1-.5f*rr)*std::exp(-.5f*rr)-total/count);
        }
    }
    void entrain(float x,float z,float quantity){
        float gx=(x-x0)/dx,gz=(z-z0)/dx;int ix=int(std::floor(gx)),iz=int(std::floor(gz));
        if(ix<1||iz<1||ix>=cols-2||iz>=rows-2)return;
        float u=gx-ix,v=gz-iz;
        for(int j=0;j<2;j++)for(int k=0;k<2;k++){
            auto& air=foam[(iz+j)*cols+ix+k];
            air=std::min(.74f,air+quantity*(k?u:1-u)*(j?v:1-v));
        }
    }
    struct BootLine {float x=0,z=0,fx=1,fz=0,length=.10f,width=.075f,wet=0;};
    BootLine boots[2]{};
    void shoeBreaksSurface(float x,float z,float fx,float fz,float verticalSpeed,bool entering,float slipX,float slipZ){
        // The finite sole produces a single broad, asymmetric wave on crossing.
        // The outgoing front on entry and the depression on release have opposite sign.
        float strength=(entering?.041f:-.025f)*std::clamp(verticalSpeed/.60f,.15f,1.45f);
        float speed=std::min(1.45f,std::sqrt(9.81f*depth(z)));
        float sx=std::clamp(slipX,-1.3f,1.3f),sz=std::clamp(slipZ,-1.3f,1.3f);
        float slope=(readHeight(x-.14f*fz,z+.14f*fx)-readHeight(x+.14f*fz,z-.14f*fx))/.28f;
        footWaves.push_back({x,z,fx,fz,strength,speed,sx,sz,std::clamp(slope,-.22f,.22f)});
    }
    // Transfer the sole's swept volume into the adjacent free surface.
    void bootContact(int index,float x,float z,float fx,float fz,float dip,float deeper,float slide){
        float ankle=std::clamp((dip-.055f)/.065f,0.f,1.f);
        auto& b=boots[index];
        b={x+(.050f-.057f*ankle)*fx,z+(.050f-.057f*ankle)*fz,fx,fz,
           .159f-.078f*ankle,.076f,std::clamp(dip/.035f,0.f,1.f)};
        if(std::abs(deeper)+slide<.000002f)return;
        float swept=slide*std::min(dip,.085f)*.13f;
        float volume=deeper*.034f+swept;
        if(swept>0)transfer((b.x-x0)/dx,(b.z-z0)/dx,-swept/(dx*dx));
        for(int i=0;i<18;i++){
            float a=6.2831853f*(i+.5f)/18,ax=std::cos(a)*b.length,az=std::sin(a)*b.width;
            float u=(b.x+fx*ax-fz*az-x0)/dx,v=(b.z+fz*ax+fx*az-z0)/dx;
            transfer(u,v,volume/(18*dx*dx));
        }
    }
    float elevation(float x,float z,float time,float wind)const{
        float value=level+readHeight(x,z);
        for(const auto& p:track)value+=p.sample(x,z);
        for(const auto& w:footWaves)value+=w.sample(x,z);
        for(const auto& w:windWaves())value+=wind*w.amplitude*std::sin(w.kx*x+w.kz*z+w.phase-time*w.omega);
        return value;
    }
    void surface(unsigned waterMaterial,float time=0,float wind=0){
        if(river){
            trackHeight.assign(h.size(),0.f);
            rowTiles(0,rows,[&](int first,int last){
                for(const auto& p:track){
                    float along=3.3f*p.length,across=1.65f*p.offset+4*p.width+.28f*along*along/(.35f+p.offset);
                    float wx=std::abs(p.tx)*along+std::abs(p.tz)*across,wz=std::abs(p.tz)*along+std::abs(p.tx)*across;
                    int x1=std::max(0,int((p.x-wx-x0)/dx)),x2=std::min(cols-1,int((p.x+wx-x0)/dx)+1);
                    int z1=std::max(0,int((p.z-wz-z0)/dx)),z2=std::min(rows-1,int((p.z+wz-z0)/dx)+1);
                    for(int z=std::max(first,z1);z<std::min(last,z2+1);z++)for(int x=x1;x<=x2;x++)
                        trackHeight[z*cols+x]+=p.sample(x0+x*dx,z0+z*dx);
                }
                for(const auto& w:footWaves){
                    float radius=.41f+w.age*(w.velocity*1.13f+.18f);
                    int xl=std::max(0,int((w.x-radius-x0)/dx)),xr=std::min(cols-1,int((w.x+radius-x0)/dx)+1);
                    int zl=std::max(0,int((w.z-radius-z0)/dx)),zr=std::min(rows-1,int((w.z+radius-z0)/dx)+1);
                    for(int z=std::max(first,zl);z<std::min(last,zr+1);z++)for(int x=xl;x<=xr;x++)
                        trackHeight[z*cols+x]+=w.sample(x0+x*dx,z0+z*dx);
                }
                for(const auto& b:boots){
                    if(b.wet<=0)continue;
                    float span=b.length+.15f;
                    int xl=std::max(0,int((b.x-span-x0)/dx)),xr=std::min(cols-1,int((b.x+span-x0)/dx)+1);
                    int zl=std::max(0,int((b.z-span-z0)/dx)),zr=std::min(rows-1,int((b.z+span-z0)/dx)+1);
                    for(int iz=std::max(first,zl);iz<std::min(last,zr+1);iz++)for(int ix=xl;ix<=xr;ix++){
                        float X=x0+ix*dx-b.x,Z=z0+iz*dx-b.z;
                        float u=(X*b.fx+Z*b.fz)/b.length,v=(Z*b.fx-X*b.fz)/b.width;
                        float edge=(std::sqrt(u*u+v*v)-1)*b.width;
                        trackHeight[iz*cols+ix]+=.009f*b.wet*std::exp(-std::abs(edge)/.023f);
                    }
                }
            });
            for(size_t i=0;i<h.size();i++)trackHeight[i]+=h[i];
        }
        const auto& height=river?trackHeight:h;
        // Reuse sin/cos by column and row instead of evaluating five
        // transcendental functions per vertex every animation frame.
        using Pair=std::pair<float,float>;
        std::vector<std::vector<Pair>> cx,cz;
        for(const auto& w:windWaves()){
            cx.emplace_back(cols);cz.emplace_back(rows);
            for(int x=0;x<cols;x++){float a=w.kx*(x0+x*dx)+w.phase-time*w.omega;cx.back()[x]={std::sin(a),std::cos(a)};}
            for(int z=0;z<rows;z++){float a=w.kz*(z0+z*dx);cz.back()[z]={std::sin(a),std::cos(a)};}
        }
        const auto& spectrum=windWaves();
        rowTiles(0,rows,[&](int first,int last){
            for(int z=first;z<last;z++)for(int x=0;x<cols;x++){
                int i=z*cols+x;
                float sx=(height[z*cols+std::min(x+1,cols-1)]-height[z*cols+std::max(x-1,0)])/(2*dx);
                float sz=(height[std::min(z+1,rows-1)*cols+x]-height[std::max(z-1,0)*cols+x])/(2*dx);
                float value=level+height[i];
                for(size_t j=0;j<cx.size();j++){
                    const auto& w=spectrum[j];const auto& X=cx[j][x];const auto& Z=cz[j][z];
                    float a=wind*w.amplitude,cs=a*(X.second*Z.second-X.first*Z.first);
                    value+=a*(X.first*Z.second+X.second*Z.first);
                    sx+=w.kx*cs;sz+=w.kz*cs;
                }
                float inv=1/std::sqrt(1+sx*sx+sz*sz);
                vertices[i]={x0+x*dx,value,z0+z*dx,-sx*inv,inv,-sz*inv,unsigned(foam[i]*65535.f)};
            }
        });

    }
private:
    struct FootWave {
        float x,z,fx,fz,amp,velocity,slipX,slipZ,slope,age=0;
        float sample(float px,float pz)const{
            float entrained=.15f*age/(1+2*age);
            float dx=px-x-.10f*age-slipX*entrained,dz=pz-z-slipZ*entrained;
            float along=dx*fx+dz*fz,across=dz*fx-dx*fz;
            // Distance from the sole's long axis approximates its capsule outline.
            float gap=along-std::clamp(along,-.072f,.092f);
            float radius=std::hypot(gap,across),width=.056f+.038f*age;
            float alignment=(along*(slipX*fx+slipZ*fz)+across*(slipZ*fx-slipX*fz))/std::max(.12f,radius);
            float travel=velocity*age*(1+.09f*std::clamp(alignment,-1.f,1.f)+.23f*slope*across/std::max(radius,.12f));
            float q=(radius-.062f-travel)/width,qq=q*q;
            if(qq>9)return 0;
            float a=std::min(1.f,age/.095f),b=std::min(1.f,(1.65f-age)/.54f);
            float side=.80f+.19f*along/std::max(.15f,std::hypot(along,across));
            return amp*side*(1-2*qq)*std::exp(-qq)*a*a*(3-2*a)*b*b*(3-2*b)/std::sqrt(1+8*age);
        }
    };
    std::vector<FootWave> footWaves;
    int trackTick=0;
    std::vector<TyreTrackPatch> track;
    std::vector<float> trackHeight;
    // A rolling contact divides its swept water volume between the tyre shoulders.
    // Deposit on both time levels so a volume flux does not add a spurious vertical kick.
    void transfer(float gridX,float gridZ,float amount){
        int x=int(std::floor(gridX)),z=int(std::floor(gridZ));
        if(x<1||z<1||x>=cols-2||z>=rows-2)return;
        float fx=gridX-x,fz=gridZ-z;
        for(int j=0;j<2;j++)for(int k=0;k<2;k++){
            int i=(z+j)*cols+x+k;float share=amount*(k?fx:1-fx)*(j?fz:1-fz);
            h[i]+=share;previous[i]+=share;
        }
    }
    void displaceAtTyre(const WheelContact& w,float dip,float heel,float fx,float fz,float blend){
        if(blend<=0)return;
        // The rear tyre can be partway inside the front tyre's preceding ridge or trough.
        float wet=std::clamp(dip+readHeight(w.x,w.z),.02f,1.35f*dip+.02f);
        float flow=w.speed*wet*w.width*dt/(dx*dx)*blend;
        float side=.72f*w.width+.24f*wet;
        // Distribute over the immersed tread. The forward half parts the water,
        // the departing tread entrains a smaller return flow along the centreline.
        for(int k=0;k<5;k++){
            float t=(float(k)-2)*.43f;
            float x=(w.x+t*heel*fx-x0)/dx,z=(w.z+t*heel*fz-z0)/dx;
            float width=side*(1-.32f*t*t)/dx;
            float amount=flow*(1-t*t)*(.17f+.24f*t);
            float back=.18f*heel/dx;
            transfer(x,z,-amount);
            transfer(x-back*fx-width*fz,z-back*fz+width*fx,.5f*amount);
            transfer(x-back*fx+width*fz,z-back*fz-width*fx,.5f*amount);
        }
    }
    std::vector<float> next,c2,drag;
};

// A moored float. Linearised buoyancy and damping integrate its heave;
// the waterline across its diameter provides the equilibrium roll and pitch.
struct FloatMotion {
    float x=-.54f,z=.89f,height=ShallowWater::level,v=0,roll=0,pitch=0,vr=0,vp=0;
    void step(const ShallowWater& water,float time,float wind){
        const float r=.12f,dt=water.dt,stiffness=1000.f*9.81f*.045f/6.4f;
        const float damping=2*.42f*std::sqrt(stiffness);
        float target=water.elevation(x,z,time,wind);
        auto integrate=[&](float eq,float k,float d,float& value,float& velocity){
            velocity+=dt*(k*(eq-value)-d*velocity);value+=velocity*dt;
        };
        integrate(target,stiffness,damping,height,v);
        const float rx=(water.elevation(x+r,z,time,wind)-water.elevation(x-r,z,time,wind))/(2*r);
        const float rz=(water.elevation(x,z+r,time,wind)-water.elevation(x,z-r,time,wind))/(2*r);
        integrate(std::atan(rx),45,5.8f,roll,vr);integrate(-std::atan(rz),45,5.8f,pitch,vp);
    }
};
