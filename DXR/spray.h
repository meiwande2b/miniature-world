#pragma once
#include "water.h"
#include <cstdint>

struct Droplet {float x,y,z,vx,vy,vz,radius;bool aerated=false;};
// A short-lived sheet of water, left at the point where the tyre struck.
// The open end faces the direction of travel. Each crest breaks up once.
struct SplashCrest {
    float x,z,angle,speed,lift,spread,age=0;
    bool broken=false;
    unsigned profile=0;
    float radius()const{return .10f+spread*age/(1+.85f*age);}
    float height()const{return std::max(.0001f,age*(lift-4.905f*age));}
};
inline WaterVertex splashPoint(float a,float v,unsigned profile){
    const float phase=1.61f*profile;
    float scallop=.5f+.5f*std::sin((8+int(profile))*a+1.15f*std::sin(3*a+phase)+phase);
    float lip=.32f+.42f*scallop+.14f*std::sin(4*a+.6f+phase)+.061f*std::cos(17*a-phase);
    float end=std::clamp((2.70f-std::abs(a))/.57f,0.f,1.f);
    float r=.59f+.25f*v+.18f*v*v*v+(.040f*std::sin(6*a+phase)+.034f*std::sin(11*a+3*v-phase))*v;
    return {-r*std::cos(a),lip*v*(.10f+.90f*end),r*std::sin(a),0,0,0,unsigned(std::lround(65535*v))};
}
inline std::vector<WaterVertex> splashSurface(unsigned profile){
    constexpr int slices=148,rows=11;
    auto point=[profile](float a,float v){return splashPoint(a,v,profile);};
    auto vertex=[&](int col,int row){
        float a=-2.70f+5.4f*col/slices,v=float(row)/rows;
        auto p=point(a,v),u=point(a+.001f,v),s=point(a,v+.001f);
        float ax=u.x-p.x,ay=u.y-p.y,az=u.z-p.z,bx=s.x-p.x,by=s.y-p.y,bz=s.z-p.z;
        p.nx=ay*bz-az*by;p.ny=az*bx-ax*bz;p.nz=ax*by-ay*bx;
        float len=std::sqrt(p.nx*p.nx+p.ny*p.ny+p.nz*p.nz);
        p.nx/=len;p.ny/=len;p.nz/=len;return p;
    };
    std::vector<WaterVertex> out;
    for(int i=0;i<slices;i++)for(int j=0;j<rows;j++){
        if(j>=rows-4&&j<=rows-2&&(i==18||i==57||i==102||i==126))continue;
        auto a=vertex(i,j),b=vertex(i+1,j),c=vertex(i,j+1),d=vertex(i+1,j+1);
        out.insert(out.end(),{a,b,c,c,b,d});
    }
    return out;
}
class WheelSpray {
    uint32_t state=0x15b10a4u;
    float carry[2]{},treadCarry[2]{};
    float crestDistance[2]{.53f,.09f},spacing[2]{1.12f,1.01f};
    float uniform(){state=1664525u*state+1013904223u;return (state>>8)/16777216.f;}
public:
    std::vector<Droplet> drops;
    std::vector<SplashCrest> crests;
    unsigned long emitted=0,landed=0;
    void stoneSplash(float x,float z,float level,float verticalSpeed,float radialSpeed){
        const int n=32;
        for(int i=0;i<n&&drops.size()<480;i++){
            float a=6.2831853f*(i+uniform()*.65f)/n,r=.026f+.032f*uniform(),v=radialSpeed*(.53f+.70f*uniform());
            drops.push_back({x+r*std::cos(a),level+.010f,z+r*std::sin(a),v*std::cos(a),
                verticalSpeed*(.55f+.58f*uniform()),v*std::sin(a),.002f+.0043f*uniform()});emitted++;
        }
    }
    void step(ShallowWater& water,const std::vector<WheelContact>& wheels,float vx,float vz,float time,float wind){
        float dt=water.dt,speed=std::hypot(vx,vz);
        for(auto it=crests.begin();it!=crests.end();){
            auto& c=*it;c.age+=dt;
            // The tips separate on the ascent, carrying the velocity of the rim.
            if(!c.broken&&c.age>.70f*c.lift/9.81f){
                c.broken=true;
                for(int k=0;k<18&&drops.size()<480;k++){
                    // Sample the same crest lip used by the renderer. The rim's
                    // tangential drift and outward expansion survive detachment.
                    float a=(k+uniform())*5.10f/18-2.55f;
                    auto tip=splashPoint(a,1,c.profile);
                    float cs=std::cos(c.angle),sn=std::sin(c.angle);
                    float dx=1.18f*tip.x*cs-tip.z*sn,dz=1.18f*tip.x*sn+tip.z*cs;
                    float drift=.10f*c.speed,r=c.radius();
                    float cx=c.x+drift*c.age*cs,cz=c.z+drift*c.age*sn;
                    float base=water.elevation(cx,cz,time,wind)-.008f;
                    float outward=c.spread/std::pow(1+.85f*c.age,2.f);
                    drops.push_back({cx+dx*r,base+c.height()*tip.y,cz+dz*r,
                        dx*outward+drift*cs,(c.lift-9.81f*c.age)*tip.y+.24f*uniform(),dz*outward+drift*sn,
                        .0035f+.0065f*uniform(),k%3==0});emitted++;
                }
            }
            if(c.age>=2*c.lift/9.81f){
                for(int k=0;k<13;k++){
                    float a=(k+.5f)*5.f/13-2.5f;
                    auto tip=splashPoint(a,1,c.profile);
                    float cs=std::cos(c.angle),sn=std::sin(c.angle),slip=.10f*c.speed*c.age;
                    float x=c.x+slip*cs+c.radius()*(1.18f*tip.x*cs-tip.z*sn);
                    float z=c.z+slip*sn+c.radius()*(1.18f*tip.x*sn+tip.z*cs);
                    water.impact(x,z,.095f,c.lift*(.15f+.22f*tip.y));
                    water.entrain(x,z,std::min(.31f,.13f*c.lift*tip.y));
                }
                it=crests.erase(it);
            }else ++it;
        }
        for(auto it=drops.begin();it!=drops.end();){
            it->vy-=9.81f*dt;
            float drag=std::exp(-dt*(.40f+.0018f/it->radius));
            it->vx*=drag;it->vz*=drag;it->vy*=drag;
            it->x+=it->vx*dt;it->y+=it->vy*dt;it->z+=it->vz*dt;
            if(it->vy<0&&it->y<=water.elevation(it->x,it->z,time,wind)){
                water.impact(it->x,it->z,.046f,std::min(.05f,-it->vy)*std::min(1.f,it->radius/.006f));landed++;
                if(it->aerated)water.entrain(it->x,it->z,.028f*std::min(2.f,-it->vy));
                it=drops.erase(it);
            }else ++it;
        }
        const float centreSpeed=speed;
        for(size_t i=0;i<std::min<size_t>(2,wheels.size());i++){
            const auto& w=wheels[i];float dip=std::clamp(w.immersion,0.f,w.radius);
            float speed=w.speed>0?w.speed:centreSpeed;
            if(dip<=0||speed<.22f)continue;
            float fx=w.speed>0?std::cos(w.heading):vx/speed,fz=w.speed>0?std::sin(w.heading):vz/speed;
            float wetHalf=std::sqrt(2*w.radius*dip-dip*dip);
            if(water.river){
                // A film rides the tread past its exit from the ford before detaching.
                float wetAngle=std::acos(std::clamp(1-dip/w.radius,0.f,1.f));
                treadCarry[i]+=dt*speed*std::min(1.f,speed/2)*24*std::min(1.f,dip/.15f);
                while(treadCarry[i]>=1&&drops.size()<480){
                    treadCarry[i]-=1;
                    float a=wetAngle+.025f+std::min(.54f,.095f*speed)*uniform();
                    float sn=std::sin(a),cs=std::cos(a),side=(2*uniform()-1)*w.width*.42f;
                    float x=w.x-fx*w.radius*sn-fz*side,z=w.z-fz*w.radius*sn+fx*side;
                    float y=water.level-dip+w.radius*(1-cs);
                    float out=side*(1+speed*.7f),along=speed*(1-cs);
                    drops.push_back({x,y,z,fx*along-fz*out,speed*sn*.80f,fz*along+fx*out,
                        .0033f+.0038f*uniform(),false});emitted++;
                }
                if(drops.size()>=480)treadCarry[i]=std::fmod(treadCarry[i],1.f);
            }
            if(water.river&&speed>1.15f&&crests.size()<16){
                crestDistance[i]+=speed*dt;
                if(crestDistance[i]>=spacing[i]){
                    crestDistance[i]-=spacing[i];spacing[i]=(.94f+.62f*uniform())*(i==0?1.56f:1.f);
                    float force=std::clamp((speed-1.15f)/3.65f,0.f,1.f)*std::sqrt(dip/.15f);
                    float lift=(.24f+2.65f*force)*(.85f+.32f*uniform())*(i==0?.75f:1.f);
                    crests.push_back({w.x-fx*wetHalf*.45f,w.z-fz*wetHalf*.45f,std::atan2(fz,fx)+.46f*(uniform()-.5f),
                        speed,lift,.38f+1.52f*force});
                    crests.back().profile=unsigned(std::abs(crestDistance[i]*317.f+w.x*51.f+w.z*137.f)+float(i))%4;
                    water.impact(w.x,w.z,.145f,.19f*lift);
                }
            }
            // Below the wave speed the tyre mostly parts the surface. Airborne
            // droplets build up as the tread begins to throw water clear of it.
            float lift=water.river?std::clamp((speed-.68f)/.63f,0.f,1.f):1.f;
            lift*=lift*(3-2*lift);
            carry[i]+=dt*std::max(0.f,speed-.22f)*dip*(water.river?1050:3500)*lift;
            while(carry[i]>=1&&drops.size()<480){
                carry[i]-=1;float side=uniform()<.5f?-1.f:1.f;
                bool front=uniform()<.54f;float along=(front?1.f:-1.f)*wetHalf*(.44f+.52f*uniform());
                float lateral=side*w.width*(.28f+.27f*uniform());
                float x=w.x+fx*along-fz*lateral,z=w.z+fz*along+fx*lateral;
                float radius=.0016f+.0043f*std::pow(uniform(),1.8f);
                float out=side*speed*(.29f+.53f*uniform()),alongV=speed*(front?.29f:-.12f);
                float launch=speed*(.32f+.76f*uniform())*std::sqrt(dip/.058f)*(water.river?.62f:1.f);
                bool aerated=false;
                if(water.river&&speed>1.65f){
                    float fast=std::clamp((speed-1.65f)/2.65f,0.f,1.f);
                    alongV-=speed*.27f*fast;out*=1+.26f*fast;
                    launch=std::min(launch,2.15f+.23f*speed);
                    aerated=fast>.12f&&radius<.0016f+.0011f*fast;
                    if(aerated)radius*=1+.45f*fast;
                }
                drops.push_back({x,water.elevation(x,z,time,wind)+.0055f,z,fx*alongV-fz*out,launch,fz*alongV+fx*out,radius,aerated});emitted++;
            }
            if(drops.size()>=480)carry[i]=std::fmod(carry[i],1.f);
        }
    }
};
