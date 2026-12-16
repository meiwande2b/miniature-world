#pragma once
#include <cmath>
#include <algorithm>
struct Pose {
    float m[3][4]={{1,0,0,0},{0,1,0,0},{0,0,1,0}};
    static Pose move(float x,float y,float z){Pose a;a.m[0][3]=x;a.m[1][3]=y;a.m[2][3]=z;return a;}
    static Pose side(float a){Pose p;float c=std::cos(a),s=std::sin(a);p.m[0][0]=p.m[1][1]=c;p.m[0][1]=-s;p.m[1][0]=s;return p;}
    static Pose heading(float a){Pose p;float c=std::cos(a),s=std::sin(a);p.m[0][0]=p.m[2][2]=c;p.m[0][2]=-s;p.m[2][0]=s;return p;}
    static Pose scale(float s){Pose p;p.m[0][0]=p.m[1][1]=p.m[2][2]=s;return p;}
    Pose operator*(const Pose& b)const{Pose r;for(int i=0;i<3;i++)for(int j=0;j<4;j++){
        r.m[i][j]=j==3?m[i][3]:0;for(int k=0;k<3;k++)r.m[i][j]+=m[i][k]*b.m[k][j];}return r;}
};
inline Pose riderPose(unsigned group,float wheelSpin,float t,float stand=0){
    const float crank=wheelSpin*1.82f;
    float bob=.012f*std::cos(2*crank)-.165f*stand,breath=.004f*std::sin(2.8f*t);
    if(group==5)return Pose::move(0,bob+breath,0);
    if(group==12)return Pose::move(-.11f,.515f,0)*Pose::side(crank);
    if(group==13)return Pose::move(-.399f,2.552f+bob+breath,.105f)*Pose::side(.075f*std::sin(7.2f*t)+.036f*std::sin(13.1f*t))*Pose::move(.399f,-2.552f,-.105f);
    if(group==14)return Pose::move(-.24f,2.56f+bob+breath,0)*Pose::heading(.105f*std::sin(t*1.38f))*Pose::side(.032f*std::sin(crank))*Pose::scale(1.13f)*Pose::move(.24f,-2.56f,0);
    int side=group<9?-1:1,part=group<9?group-6:group-9;
    float hx=-.48f,hy=1.84f+bob,z=side*.177f;
    float ax=-.11f+side*.180f*std::cos(crank)-.053f,ay=.515f+side*.180f*std::sin(crank)+.106f;
    if(side>0){ax+=(-.40f-ax)*stand;ay+=(.111f-ay)*stand;z+=.032f*stand;}
    float dx=ax-hx,dy=ay-hy,d=std::hypot(dx,dy),u=dx/d,v=dy/d,L=.807f,S=.765f;
    float proj=(L*L-S*S+d*d)/(2*d),perp=std::sqrt(std::max(.00001f,L*L-proj*proj));
    float kx=hx+proj*u-perp*v,ky=hy+proj*v+perp*u;
    if(part==0)return Pose::move(hx,hy,z)*Pose::side(std::atan2(kx-hx,hy-ky));
    if(part==1)return Pose::move(kx,ky,z)*Pose::side(std::atan2(ax-kx,ky-ay));
    return Pose::move(ax,ay,z);
}
