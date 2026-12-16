#pragma once
#include <algorithm>
#include <cmath>
#include <vector>

// A short patch of water entrained along a moving tyre track. The Gaussian along
// the tangent overlaps its neighbours, integrating a line load along the actual path.
struct TyreTrackPatch {
    float x,z,tx,tz,speed,weight,skew,shear,age=0,offset=0,width=.095f,length=.20f,gain=0;
    void advance(float dt){
        age+=dt;float drift=.15f*shear/(1+2*age);x+=(.11f-tz*drift)*dt;z+=tx*drift*dt;
        float outward=.18f+.17f*std::min(1.f,speed/2.5f);
        offset=.084f+outward*age+.07f*age*age;
        width=.078f+.037f*age;length=.20f+.11f*age+.034f*speed;
        float tail=std::clamp((3.8f-age)/1.5f,0.f,1.f);
        float onset=std::min(1.f,age/.12f);
        gain=weight*onset*onset*(3-2*onset)*tail*tail*(3-2*tail)/((1+.82f*age)*2.5066f*length);
    }
    float sample(float px,float pz)const{
        float dx=px-x,dz=pz-z,u=dx*tx+dz*tz,v=dz*tx-dx*tz;
        if(std::abs(u)>3.3f*length)return 0;
        float side=v<0?-1.f:1.f;
        float fan=1+side*skew;
        float bend=offset*fan+.28f*u*u/(.35f+offset)+side*.18f*shear*u/(1+age);
        float q=(std::abs(v)-bend)/width;
        if(std::abs(q)>2.9f)return 0;
        // A crest and neighbouring trough keep the translucent track narrow.
        float q2=q*q;
        return gain*(1+side*skew)*(1-1.50f*q2)*std::exp(-q2-.5f*u*u/(length*length));
    }
};
