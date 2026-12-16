#pragma once
#include <algorithm>
#include <array>
#include <chrono>
#include <cmath>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <limits>
#include <future>
#include <immintrin.h>
#include "device.h"
#include "water.h"
#include "spray.h"
#include "courier-pose.h"
namespace fs=std::filesystem;
using Clock=std::chrono::steady_clock;
static constexpr unsigned waterID=0xffffff;
struct Material {float value[8];};
template<class T> void read(std::ifstream& stream,T* dest,size_t count){
    if(!stream.read(reinterpret_cast<char*>(dest),count*sizeof(T)))throw std::runtime_error("Incomplete scene file");
}
struct SceneLight {
    float x,y,z,radius,red,green,blue;unsigned parent;
    float gainCurve[4],paperStyle,pad[3];
};
static_assert(sizeof(SceneLight)==64);
struct Scene {
    std::vector<unsigned> counts;
    std::vector<Material> materials;
    std::vector<SceneLight> lights;
    std::vector<WaterVertex> vertices;
    explicit Scene(const fs::path& file){
        std::ifstream input(file,std::ios::binary);unsigned header[4];read(input,header,4);
        if(header[0]!=0x31525845||header[1]>25000000||header[2]>65536||header[3]<5||header[3]>22)throw std::runtime_error("Invalid ray scene header");
        counts.resize(header[3]);materials.resize(header[2]);vertices.resize(header[1]);
        read(input,counts.data(),counts.size());read(input,materials.data(),materials.size());read(input,vertices.data(),vertices.size());
        if(input.peek()!=std::char_traits<char>::eof()){
            unsigned section[2];read(input,section,2);
            if(section[0]!=0x3154474c||section[1]>64)throw std::runtime_error("Invalid spherical light section");
            lights.resize(section[1]);read(input,lights.data(),lights.size());
            for(const auto& l:lights){
                if((l.parent!=UINT_MAX && l.parent>=header[3]) || !std::isfinite(l.x+l.y+l.z+l.radius+l.red+l.green+l.blue) ||
                    l.radius<=0 || std::min({l.red,l.green,l.blue})<0)throw std::runtime_error("Invalid spherical emitter");
            }
        }
        uint64_t total=0;for(auto count:counts){if(!count||count%3)throw std::runtime_error("Invalid triangle range");total+=count;}
        if(total!=vertices.size())throw std::runtime_error("Mismatched geometry ranges");
        for(auto& v:vertices)if(v.material>=materials.size()||!std::isfinite(v.x+v.y+v.z+v.nx+v.ny+v.nz))throw std::runtime_error("Invalid scene vertex");
    }
};
struct Frame{
    unsigned width,height,firstSample,batch,totalSamples,maxDepth,mode,phase;
    float seconds,bikeX,exposure,wind;
    unsigned pass,passCount,seed,waterCols;
    unsigned camera,rangeWidth,rangeHeight,reserved;
    float bikeZ,yaw,groundY,wheelSpin;
    float orbitYaw,orbitPitch,orbitRadius,live;
    float stand;unsigned lightCount;float dampLine[2];
};
static_assert(sizeof(Frame)==128&&sizeof(WaterVertex)==28);
static float travel(float t,bool river=true){
    if(!river)return -4.36f+1.12f*t+.68f*(1-std::cos(.76f*t));
    float q=std::min(t,8.5f);
    float x=-5.6f+1.20f*q+.55f*(1-std::cos(.76f*q));
    if(t<=8.5f)return x;
    float u=std::min(t-8.5f,3.5f)/3.5f;
    return x+3.5f*(1.20f+.418f*std::sin(.76f*8.5f))*(u-u*u*u+.5f*u*u*u*u);}
#include "temporal.h"
#include "viewport.h"
#include "skylight.h"
class Tracer {
    TemporalResolve temporal;
    ViewportFilter viewport;
    unsigned displayFrame=0;
    float frozenWorld=-1;unsigned frozenMode=0;
    bool geometryBed=false;
    DXRDevice& gpu;
    ShallowWater water;
    FloatMotion buoy;FloatMotion lotus[2]{};
    float throwStart=-100,targetThrowX=0,targetThrowZ=0;bool inHand=false;
    WheelSpray spray;
    std::array<float,256> treadFilm{};
    Buffer treadData;
    void wetTread(const std::vector<WheelContact>& contacts,float spin,float ground,float dt){
        // Store film on the rotating rubber, so a just-emerged patch stays wet.
        for(size_t wheel=0;wheel<contacts.size()&&wheel<2;wheel++){
            const auto& c=contacts[wheel];
            float waterY=water.level+water.readHeight(c.x,c.z),axleY=ground+.722f;
            for(int k=0;k<128;k++){
                float a=spin+k*(6.2831853f/128);
                float height=axleY+.72f*std::sin(a);
                float immersion=std::clamp((waterY+.014f-height)/.026f,0.f,1.f);
                float& film=treadFilm[128*wheel+k];
                film+=immersion*(1-film)*(1-std::exp(-dt*44.f));
                film*=std::exp(-dt*(.78f+.16f*c.speed)*(1-immersion));
            }
        }
    }
    struct BootState {float x=0,y=0,z=0,dip=0;bool ready=false,wet=false;float absorbed=0,drain=0;int beads=0;};
    BootState boot[2]{};
    unsigned bootEntries=0,bootLifts=0;
    float priorSpin=0,priorStand=1,priorGround=0;
    void touchBoots(float x,float z,float yaw,float ground,float spin,float stand,float t,float wind){
        float fx=std::cos(yaw),fz=std::sin(yaw);
        for(int i=0;i<2;i++){
            Pose local=riderPose(i?11:8,spin,t,stand);
            float ax=local.m[0][3],az=local.m[2][3];
            float px=x+fx*ax-fz*az,pz=z+fz*ax+fx*az,sole=ground+local.m[1][3]-.098f;
            auto& b=boot[i];float surface=water.elevation(px,pz,t,wind);
            float dip=std::clamp(water.level-sole,0.f,.16f);
            float travel=b.ready?std::hypot(px-b.x,pz-b.z):0;
            float dy=b.ready?sole-b.y:0,press=b.ready?dip-b.dip:0;
            water.bootContact(i,px,pz,fx,fz,dip,press,travel);
            bool wet=b.wet?sole<surface+.009f:sole<surface-.004f;
            if(b.ready&&wet!=b.wet&&std::abs(dy)>.0001f){
                float rate=std::min(1.7f,std::abs(dy)/water.dt);
                float direction=wet?1.f:-1.f;
                water.shoeBreaksSurface(px,pz,fx,fz,rate,wet,(px-b.x)/water.dt,(pz-b.z)/water.dt);
                if(!wet){b.drain=.07f;b.beads=std::clamp(int(3+4*b.absorbed/.16f),3,7);}
                water.impact(px+.065f*fx,pz+.065f*fz,.122f,direction*(.20f+.65f*rate));
                if(wet)bootEntries++;else bootLifts++;
                // A few edge droplets inherit the shoe velocity; the planted foot is quiet.
                int n=std::clamp(int(4+12*rate),4,22);
                for(int k=0;k<n&&spray.drops.size()<480;k++){
                    float a=6.2831853f*(k+.36f*std::sin(3.7f*k))/n;
                    float u=std::cos(a),v=std::sin(a),ox=fx*u-fz*v,oz=fz*u+fx*v;
                    float tSpeed=(wet?.64f:.28f)*rate*(.76f+.23f*std::cos(k*5.3f));
                    spray.drops.push_back({px+.13f*fx*u-.081f*fz*v,surface+.009f,pz+.13f*fz*u+.081f*fx*v,
                        tSpeed*ox+.22f*(px-b.x)/water.dt,.24f+rate*(.56f+.23f*std::sin(k*1.8f)),tSpeed*oz+.22f*(pz-b.z)/water.dt,
                        .0032f+.0018f*(1+std::cos(k*1.7f)),k%4==0});
                }
            }
            // Water clings to the leather, then drains from the lowest edge of the sole.
            b.absorbed=std::max(std::max(0.f,b.absorbed-.025f*water.dt),std::clamp(surface-sole,0.f,.22f));
            if(wet)b.beads=0;
            if(!wet&&b.beads>0){
                b.drain-=water.dt;
                if(b.drain<=0&&spray.drops.size()<480){
                    float t=float(b.beads),along=.044f+.11f*std::sin(t*2.72f);
                    float side=.053f*std::sin(t*4.1f);
                    spray.drops.push_back({px+along*fx-side*fz,sole-.005f,pz+along*fz+side*fx,
                        .60f*(px-b.x)/water.dt,std::min(.10f,dy/water.dt)-.12f,.60f*(pz-b.z)/water.dt,
                        .0038f+.00055f*t,false});
                    b.beads--;b.drain=.052f+.016f*(7-b.beads);
                }
            }
            b.x=px;b.y=sole;b.z=pz;b.dip=dip;b.ready=true;b.wet=wet;
        }
    }

    struct Stone {float x,y,z,vx,vy,vz,r;};
    std::vector<Stone> stones;
    unsigned impactCount=0;
    struct Mail {float start=-100,ox=0,oy=0,oz=0,x=0,z=0;} mail;
    float lastX=0,lastZ=0,lastYaw=0;
    std::vector<SceneLight> lightDefinitions,worldLights;Buffer lightData;unsigned activeLightCount=0;
    Buffer vertices,materials,waterData,waterStaging,indices,instanceData,environment,caustic;
    std::vector<unsigned> counts;
    unsigned offsets[22]{};
    std::array<Acceleration,23> blas;
    Acceleration top,dropBLAS;std::array<Acceleration,4> crestBLAS;
    unsigned crestVertexStart=0;
    Buffer dropMesh;
    ComPtr<ID3D12RootSignature> root;
    ComPtr<ID3D12PipelineState> pipeline;
    ComPtr<ID3D12PipelineState> gameBeauty,coverage;
    void loadPass(const fs::path& path,ComPtr<ID3D12PipelineState>& dest){
        std::ifstream in(path,std::ios::binary);std::vector<char> bytes((std::istreambuf_iterator<char>(in)),{});
        if(bytes.empty())throw std::runtime_error("Missing render pass: "+path.filename().string());
        D3D12_COMPUTE_PIPELINE_STATE_DESC ps{};ps.pRootSignature=root.Get();ps.CS={bytes.data(),bytes.size()};
        gpu.createComputePass(ps,path.filename(),dest);
    }
    Buffer accum,guide,ping,output,albedo,readback;
    int lastTick=-121;
    static constexpr unsigned maxInstances=22+1+480+16+16;
    bool wetBuilt=false,studioTop=false;
    D3D12_BUILD_RAYTRACING_ACCELERATION_STRUCTURE_INPUTS bottomInput(D3D12_RAYTRACING_GEOMETRY_DESC& geom,bool dynamic){
        D3D12_BUILD_RAYTRACING_ACCELERATION_STRUCTURE_INPUTS input{};input.Type=D3D12_RAYTRACING_ACCELERATION_STRUCTURE_TYPE_BOTTOM_LEVEL;
        input.DescsLayout=D3D12_ELEMENTS_LAYOUT_ARRAY;input.NumDescs=1;input.pGeometryDescs=&geom;
        input.Flags=D3D12_RAYTRACING_ACCELERATION_STRUCTURE_BUILD_FLAG_PREFER_FAST_TRACE;
        if(dynamic)input.Flags|=D3D12_RAYTRACING_ACCELERATION_STRUCTURE_BUILD_FLAG_ALLOW_UPDATE;
        return input;
    }
    D3D12_RAYTRACING_GEOMETRY_DESC triangles(const Buffer& verts,unsigned start,unsigned count){
        D3D12_RAYTRACING_GEOMETRY_DESC geom{};geom.Type=D3D12_RAYTRACING_GEOMETRY_TYPE_TRIANGLES;
        geom.Flags=D3D12_RAYTRACING_GEOMETRY_FLAG_OPAQUE;
        geom.Triangles.VertexFormat=DXGI_FORMAT_R32G32B32_FLOAT;geom.Triangles.VertexCount=count;
        geom.Triangles.VertexBuffer={verts->GetGPUVirtualAddress()+size_t(start)*sizeof(WaterVertex),sizeof(WaterVertex)};return geom;
    }
    void signature(const fs::path& shader){
        D3D12_ROOT_PARAMETER args[14]{};
        for(int i=0;i<12;i++){
            args[i].ParameterType=i<6?D3D12_ROOT_PARAMETER_TYPE_SRV:D3D12_ROOT_PARAMETER_TYPE_UAV;
            args[i].Descriptor.ShaderRegister=i<6?i:i-6;
        }
        args[12].ParameterType=D3D12_ROOT_PARAMETER_TYPE_32BIT_CONSTANTS;args[12].Constants={0,0,sizeof(Frame)/4};
        args[13].ParameterType=D3D12_ROOT_PARAMETER_TYPE_SRV;args[13].Descriptor.ShaderRegister=6;
        D3D12_ROOT_SIGNATURE_DESC d{};d.NumParameters=14;d.pParameters=args;
        ComPtr<ID3DBlob> blob,err;
        HRESULT hr=D3D12SerializeRootSignature(&d,D3D_ROOT_SIGNATURE_VERSION_1,&blob,&err);
        if(FAILED(hr)&&err)std::cerr<<(const char*)err->GetBufferPointer()<<std::endl;
        check(hr,"Serialize root signature");check(gpu.device->CreateRootSignature(0,blob->GetBufferPointer(),blob->GetBufferSize(),IID_PPV_ARGS(&root)),"Root signature");
        loadPass(shader,pipeline);
    }
    void updateWorld(const Frame& frame){
        bool studio=frame.mode==0||frame.mode==3;
        if(studio&&studioTop){gpu.resume();return;}
        studioTop=studio;
        if(!studio){
            int tick=int(std::lround(frame.seconds*120));
            if(tick<lastTick)throw std::runtime_error("Water simulation requires chronological frames");
            if(frame.live&&lastTick<0){lastTick=std::max(0,tick-1);lastX=frame.bikeX;lastZ=frame.bikeZ;lastYaw=frame.yaw;}
            float deltaYaw=frame.live?std::remainder(frame.yaw-lastYaw,6.2831853f):0;
            float yawRate=deltaYaw/(std::max(1,tick-lastTick)*water.dt);
            for(int k=lastTick+1;k<=tick;k++){
                float progress=float(k-lastTick)/std::max(1,tick-lastTick);
                float x=frame.live?lastX+(frame.bikeX-lastX)*progress:travel(k*water.dt,frame.mode>=4);
                float z=frame.live?lastZ+(frame.bikeZ-lastZ)*progress:0,yaw=frame.live?lastYaw+deltaYaw*progress:0;
                float vx=frame.live?(frame.bikeX-lastX)/(std::max(1,tick-lastTick)*water.dt):(travel((k+1)*water.dt,frame.mode>=4)-x)/water.dt;
                float vz=frame.live?(frame.bikeZ-lastZ)/(std::max(1,tick-lastTick)*water.dt):0;
                std::vector<WheelContact> contacts;
                if(frame.mode!=2&&frame.mode!=5){
                    for(float offset:{1.20f,-1.17f}){
                        float cx=x+std::cos(yaw)*offset,cz=z+std::sin(yaw)*offset;
                        float wx=vx-offset*std::sin(yaw)*yawRate,wz=vz+offset*std::cos(yaw)*yawRate;
                        float wheelSpeed=std::hypot(wx,wz);
                        float heading=wheelSpeed>.0001f?std::atan2(wz,wx):yaw;
                        contacts.push_back({cx,cz,.72f,.099f,std::min(.17f,water.depth(cz))-.002f,heading,wheelSpeed,-wx*std::sin(yaw)+wz*std::cos(yaw)});
                    }
                }
                if(!frame.live && (frame.camera==4||frame.camera==5||frame.camera==7) && counts.size()>=17){
                    if(k==140||k==628||k==1320){
                        const int station=k==140?0:k==628?1:2;
                        const float xs[]={-4.1f,1.45f,7.05f},zs[]={-.96f,.81f,-.96f};
                        postLetter(k*water.dt,x+.415f,2.095f,.31f,xs[station],zs[station]);
                    }
                    if(k==1588&&frame.mode==6)queueThrow(k*water.dt,5.94f,1.54f);
                    if(k==927&&frame.mode!=5)toss(x,0,x+.92f,1.00f);
                }
                if(inHand&&k*water.dt>=throwStart+.23f){
                    float ca=std::cos(yaw),sa=std::sin(yaw);
                    toss(x+.49f*ca-.33f*sa,z+.49f*sa+.33f*ca,targetThrowX,targetThrowZ,2.48f+frame.groundY-.165f*frame.stand);
                    inHand=false;
                }
                water.step(contacts);
                if(frame.mode>=4&&counts.size()>=15){
                    float s=frame.wheelSpin,r=frame.stand,g=frame.groundY;
                    if(!frame.live){s=-(x-travel(0,true))/.72f;r=frame.mode==6?std::clamp((k*water.dt-11.6f)/.95f,0.f,1.f):0.f;}
                    else if(boot[0].ready){s=priorSpin+(s-priorSpin)*progress;r=priorStand+(r-priorStand)*progress;g=priorGround+(g-priorGround)*progress;}
                    wetTread(contacts,s,g,water.dt);
                    touchBoots(x,z,yaw,g,s,r,k*water.dt,frame.wind);
                }
                buoy.step(water,k*water.dt,frame.wind);
                if(frame.mode==6)for(auto& fl:lotus)fl.step(water,k*water.dt,frame.wind);
                spray.step(water,contacts,vx,vz,k*water.dt,frame.wind);
                for(auto it=stones.begin();it!=stones.end();){
                    it->vy-=9.81f*water.dt;it->x+=it->vx*water.dt;it->y+=it->vy*water.dt;it->z+=it->vz*water.dt;
                    float surface=water.elevation(it->x,it->z,k*water.dt,frame.wind);
                    if(it->y-it->r<surface&&it->vy<0){
                        water.impact(it->x,it->z,it->r*2.3f,std::min(1.9f,-it->vy*.56f));
                        spray.stoneSplash(it->x,it->z,surface,std::min(1.6f,-it->vy*.38f),.71f);
                        it=stones.erase(it);impactCount++;
                    }else ++it;
                }
            }

            priorSpin=frame.wheelSpin;priorStand=frame.stand;priorGround=frame.groundY;
            lastX=frame.bikeX;lastZ=frame.bikeZ;lastYaw=frame.yaw;
            lastTick=tick;water.surface(0,frame.seconds,frame.wind);size_t bytes=water.vertices.size()*sizeof(WaterVertex);
            // The prior frame may still be tracing while this frame simulates.
            gpu.resume();
            DXRDevice::write(treadData,treadFilm.data(),sizeof(treadFilm));
            DXRDevice::write(waterStaging,water.vertices.data(),bytes);
            gpu.transition(waterData,D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE,D3D12_RESOURCE_STATE_COPY_DEST);
            gpu.list->CopyBufferRegion(waterData.Get(),0,waterStaging.Get(),0,bytes);
            gpu.transition(waterData,D3D12_RESOURCE_STATE_COPY_DEST,D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE);
            auto geom=triangles(waterData,0,unsigned(water.vertices.size()));geom.Triangles.IndexBuffer=indices->GetGPUVirtualAddress();
            geom.Triangles.IndexFormat=DXGI_FORMAT_R32_UINT;geom.Triangles.IndexCount=unsigned(water.indices.size());
            blas[counts.size()].build(gpu,bottomInput(geom,true),wetBuilt);wetBuilt=true;
        }
        if(studio)gpu.resume();
        std::vector<D3D12_RAYTRACING_INSTANCE_DESC> instances;
        bool enabled[22]{};Pose groupPose[22]{};
        unsigned waterGroup=unsigned(counts.size());
        for(unsigned i=0;i<(studio?4:waterGroup+1);i++){
            if(studio&&i==0)continue;
            D3D12_RAYTRACING_INSTANCE_DESC inst{};inst.InstanceID=i==waterGroup?waterID:offsets[i]/3;
            inst.InstanceMask=i==0||i==4?2:i==waterGroup?4:1;inst.AccelerationStructure=blas[i].data->GetGPUVirtualAddress();
            inst.Transform[0][0]=inst.Transform[1][1]=inst.Transform[2][2]=1;
            if(!studio&&i>0&&i<4){
                float tx=0,ty=0,c=1,s=0;
                if(i==2||i==3){
                    const float cx=i==2?1.20f:-1.17f,cy=.722f,a=frame.wheelSpin;
                    c=std::cos(a);s=std::sin(a);
                    tx+=cx-(c*cx-s*cy);ty=cy-(s*cx+c*cy);
                }
                float a=std::cos(frame.yaw),b=std::sin(frame.yaw);
                inst.Transform[0][0]=a*c;inst.Transform[0][1]=-a*s;inst.Transform[0][2]=-b;
                inst.Transform[1][0]=s;inst.Transform[1][1]=c;
                inst.Transform[2][0]=b*c;inst.Transform[2][1]=-b*s;inst.Transform[2][2]=a;
                inst.Transform[0][3]=a*tx+frame.bikeX;inst.Transform[1][3]=ty+frame.groundY;inst.Transform[2][3]=b*tx+frame.bikeZ;
            }
            if(i==4){
                float a=std::cos(buoy.roll),b=std::sin(buoy.roll),c=std::cos(buoy.pitch),d=std::sin(buoy.pitch);
                inst.Transform[0][0]=a;inst.Transform[0][1]=-b*c;inst.Transform[0][2]=b*d;inst.Transform[0][3]=buoy.x;
                inst.Transform[1][0]=b;inst.Transform[1][1]=a*c;inst.Transform[1][2]=-a*d;inst.Transform[1][3]=buoy.height;
                inst.Transform[2][1]=d;inst.Transform[2][2]=c;inst.Transform[2][3]=buoy.z;
            }
            if(i>=5&&i<15&&i<waterGroup){
                Pose local=counts.size()>=15?riderPose(i,frame.wheelSpin,frame.seconds,frame.stand):Pose{};
                auto transform=Pose::move(frame.bikeX,frame.groundY,frame.bikeZ)*Pose::heading(frame.yaw)*local;
                memcpy(inst.Transform,transform.m,sizeof(inst.Transform));
            }
            float mailTime=frame.seconds-mail.start;
            float armAngle=0;
            if(mailTime>=0&&mailTime<.68f){
                float u=mailTime/.68f;
                armAngle=.48f*std::pow(std::max(0.f,std::sin(3.141593f*std::pow(u,.76f))),1.5f);
            }
            float throwAge=frame.seconds-throwStart;
            if(throwAge>=0&&throwAge<.71f)armAngle+=.54f*std::sin(3.14159f*std::pow(throwAge/.71f,.72f));
            if(i==17&&i<waterGroup){
                auto local=Pose::move(-.31f,2.465f,0)*Pose::side(armAngle)*Pose::move(.31f,-2.465f,0);
                auto pose=Pose::move(frame.bikeX,frame.groundY-.165f*frame.stand+.012f*std::cos(2*frame.wheelSpin*1.82f),frame.bikeZ)*Pose::heading(frame.yaw)*local;
                memcpy(inst.Transform,pose.m,sizeof(inst.Transform));
            }
            if(i==15&&i<waterGroup){
                float u=(mailTime-.25f)/.76f;
                if(mailTime<0||u>=1)continue;
                u=std::max(0.f,u);
                float ease=u*u*(3-2*u);
                float x=mail.ox+(mail.x-mail.ox)*u,z=mail.oz+(mail.z+.124f-mail.oz)*ease;
                float y=mail.oy+(.768f-mail.oy)*u+.34f*std::sin(u*3.14159f);
                if(mailTime<.25f){
                    auto palm=Pose::move(frame.bikeX,frame.groundY,frame.bikeZ)*Pose::heading(frame.yaw)*Pose::move(-.31f,2.465f,0)*Pose::side(armAngle)*Pose::move(.76f,-.27f,.35f);
                    x=palm.m[0][3];y=palm.m[1][3];z=palm.m[2][3];
                }
                auto transform=Pose::move(x,y,z)*Pose::heading(.36f*std::sin(u*6.283f))*Pose::side(-.23f*std::sin(3.14159f*u));
                memcpy(inst.Transform,transform.m,sizeof(inst.Transform));
            }
            if(i==16&&i<waterGroup){
                float t=frame.seconds,h=water.elevation(5.25f,-7.5f,t,frame.wind)-water.level;
                float a=(water.elevation(6.75f,-7.5f,t,frame.wind)-water.elevation(3.75f,-7.5f,t,frame.wind))/3.f;
                auto transform=Pose::move(5.25f,h-.023f,-7.5f)*Pose::side(a)*Pose::move(-5.25f,0,7.5f);
                memcpy(inst.Transform,transform.m,sizeof(inst.Transform));inst.InstanceMask=2;
            }
            if(i>=18&&i<waterGroup){
                if(frame.mode!=6)continue;inst.InstanceMask=16;
                if(i==20||i==21)inst.Transform[1][3]=lotus[i-20].height-water.level;
                if(i==19){auto pose=Pose::move(frame.bikeX,frame.groundY,frame.bikeZ)*Pose::heading(frame.yaw);memcpy(inst.Transform,pose.m,sizeof(inst.Transform));}
            }
            if(i<waterGroup){enabled[i]=true;memcpy(groupPose[i].m,inst.Transform,sizeof(inst.Transform));}
            instances.push_back(inst);
        }
        activeLightCount=0;
        if(!lightDefinitions.empty()){
            worldLights=lightDefinitions;
            for(auto& l:worldLights){
                if(l.parent!=UINT_MAX){
                    if(!enabled[l.parent]){l.red=l.green=l.blue=0;continue;}
                    const auto& m=groupPose[l.parent].m;
                    const float x=l.x,y=l.y,z=l.z;
                    l.x=m[0][0]*x+m[0][1]*y+m[0][2]*z+m[0][3];
                    l.y=m[1][0]*x+m[1][1]*y+m[1][2]*z+m[1][3];
                    l.z=m[2][0]*x+m[2][1]*y+m[2][2]*z+m[2][3];
                    l.radius*=std::sqrt(m[0][0]*m[0][0]+m[1][0]*m[1][0]+m[2][0]*m[2][0]);
                }
                activeLightCount=unsigned(worldLights.size());
            }
            DXRDevice::write(lightData,worldLights.data(),worldLights.size()*sizeof(SceneLight));
        }
        if(!studio)for(const auto& crest:spray.crests){
            float radius=crest.radius(),cs=std::cos(crest.angle),sn=std::sin(crest.angle);
            float x=crest.x+.10f*crest.speed*crest.age*cs,z=crest.z+.10f*crest.speed*crest.age*sn;
            D3D12_RAYTRACING_INSTANCE_DESC inst{};unsigned age=unsigned(255*std::clamp(crest.age*4.905f/crest.lift,0.f,1.f));
            unsigned variation=unsigned(std::abs(crest.x*9517.f+crest.z*1733.f))&255;
            inst.InstanceID=0x800000u|(crest.profile<<16)|(variation<<8)|age;inst.InstanceMask=8;
            inst.AccelerationStructure=crestBLAS[crest.profile].data->GetGPUVirtualAddress();
            inst.Transform[0][0]=cs*radius*1.18f;inst.Transform[0][2]=-sn*radius;
            inst.Transform[1][1]=crest.height();inst.Transform[2][0]=sn*radius*1.18f;inst.Transform[2][2]=cs*radius;
            inst.Transform[0][3]=x;inst.Transform[1][3]=water.elevation(x,z,frame.seconds,frame.wind)-.008f;inst.Transform[2][3]=z;
            instances.push_back(inst);
        }
        if(!studio)for(const auto& drop:spray.drops){
            D3D12_RAYTRACING_INSTANCE_DESC inst{};inst.InstanceID=drop.aerated?waterID-3:waterID-1;inst.InstanceMask=8;inst.AccelerationStructure=dropBLAS.data->GetGPUVirtualAddress();
            inst.Transform[0][0]=inst.Transform[2][2]=drop.radius;inst.Transform[1][1]=drop.radius*(1.05f+.68f*std::abs(drop.vy));
            inst.Transform[0][3]=drop.x;inst.Transform[1][3]=drop.y;inst.Transform[2][3]=drop.z;instances.push_back(inst);
        }
        for(const auto& stone:stones){
            D3D12_RAYTRACING_INSTANCE_DESC inst{};inst.InstanceID=waterID-2;inst.InstanceMask=8;inst.AccelerationStructure=dropBLAS.data->GetGPUVirtualAddress();
            inst.Transform[0][0]=stone.r;inst.Transform[1][1]=stone.r*.76f;inst.Transform[2][2]=stone.r*.92f;
            inst.Transform[0][3]=stone.x;inst.Transform[1][3]=stone.y;inst.Transform[2][3]=stone.z;instances.push_back(inst);
        }
        if(instances.size()>maxInstances)throw std::runtime_error("Instance capacity exceeded");
        DXRDevice::write(instanceData,instances.data(),instances.size()*sizeof(instances[0]));
        D3D12_BUILD_RAYTRACING_ACCELERATION_STRUCTURE_INPUTS input{};
        input.Type=D3D12_RAYTRACING_ACCELERATION_STRUCTURE_TYPE_TOP_LEVEL;input.DescsLayout=D3D12_ELEMENTS_LAYOUT_ARRAY;
        input.NumDescs=UINT(instances.size());input.InstanceDescs=instanceData->GetGPUVirtualAddress();
        input.Flags=D3D12_RAYTRACING_ACCELERATION_STRUCTURE_BUILD_FLAG_PREFER_FAST_TRACE;top.build(gpu,input,false,maxInstances);
    }
    void dispatch(const Frame& frame){
        auto cmd=gpu.list.Get();
        auto ps=frame.phase==6?coverage.Get():frame.phase==0&&frame.live==1&&frame.totalSamples<=3?gameBeauty.Get():pipeline.Get();
        cmd->SetPipelineState(ps);cmd->SetComputeRootSignature(root.Get());
        ID3D12Resource* bindings[]={top.data.Get(),vertices.Get(),materials.Get(),waterData.Get(),environment.Get(),lightData.Get(),accum.Get(),guide.Get(),ping.Get(),output.Get(),albedo.Get(),caustic.Get()};
        for(int i=0;i<12;i++){
            const auto addr=bindings[i]->GetGPUVirtualAddress();
            if(i<6)cmd->SetComputeRootShaderResourceView(i,addr);else cmd->SetComputeRootUnorderedAccessView(i,addr);
        }
        cmd->SetComputeRootShaderResourceView(13,treadData->GetGPUVirtualAddress());
        cmd->SetComputeRoot32BitConstants(12,sizeof(Frame)/4,&frame,0);
        bool photons=frame.phase==3||frame.phase==4;
        unsigned dw=photons?frame.rangeWidth:frame.width,dh=photons?frame.rangeHeight:frame.height;
        cmd->Dispatch((dw+7)/8,(dh+7)/8,1);gpu.orderUAV();
    }
public:
    Tracer(DXRDevice& g,const Scene& scene,const fs::path& shader,const fs::path& env,const Frame& f):gpu(g),water(f.mode>=4),counts(scene.counts){
        placeLotus();signature(shader);lightDefinitions=scene.lights;
        lightData=gpu.buffer(std::max(size_t(1),scene.lights.size())*sizeof(SceneLight),D3D12_HEAP_TYPE_UPLOAD,D3D12_RESOURCE_STATE_GENERIC_READ);
        if(f.live){
            loadPass(shader.parent_path()/L"game.dxil",gameBeauty);
            loadPass(shader.parent_path()/L"coverage.dxil",coverage);
            temporal.init(gpu,shader.parent_path()/L"temporal.dxil",f.width,f.height);
            viewport.init(gpu,shader.parent_path()/L"viewport.dxil");
        }
        unsigned w=f.width,h=f.height;
        std::vector<char> bytes(64);
        if(f.mode>=4){std::ifstream stream(env,std::ios::binary|std::ios::ate);
            auto length=stream.tellg();
            if(length<64||length>UINT32_MAX)throw std::runtime_error("Invalid environment byte count");
            bytes.resize(size_t(length));stream.seekg(0);read(stream,bytes.data(),bytes.size());
            if(bytes.size()<64)throw std::runtime_error("Missing daylight.bin beside scene. Run pack-environment.py.");}
        if(f.mode>=4){
            addDiffuseSky(bytes);
            geometryBed=std::any_of(scene.vertices.begin(),scene.vertices.begin()+scene.counts[0],[&](const auto& vertex){return scene.materials[vertex.material].value[6]==7;});
        }
        environment=gpu.upload(bytes.data(),bytes.size());
        caustic=gpu.storage(size_t(f.rangeWidth)*f.rangeHeight*4);
        crestVertexStart=unsigned(scene.vertices.size());
        unsigned starts[4],sizes[4];
        {
            std::vector<WaterVertex> mesh;
            mesh.reserve(scene.vertices.size()+4*(148*11*6+1));
            mesh.assign(scene.vertices.begin(),scene.vertices.end());
            mesh.resize(mesh.size()+crestBLAS.size());
            for(unsigned i=0;i<crestBLAS.size();i++){
                auto crest=splashSurface(i);
                starts[i]=unsigned(mesh.size());sizes[i]=unsigned(crest.size());
                mesh[crestVertexStart+i].material=starts[i];
                mesh.insert(mesh.end(),crest.begin(),crest.end());
            }
            vertices=gpu.upload(mesh.data(),mesh.size()*sizeof(WaterVertex));
        }
        for(unsigned i=0;i<crestBLAS.size();i++){
            auto geom=triangles(vertices,starts[i],sizes[i]);
            crestBLAS[i].build(gpu,bottomInput(geom,false));
        }
        gpu.finish();
        materials=gpu.upload(scene.materials.data(),scene.materials.size()*sizeof(Material));
        unsigned pos=0;
        for(unsigned i=0;i<counts.size();i++){
            offsets[i]=pos;auto geom=triangles(vertices,pos,counts[i]);blas[i].build(gpu,bottomInput(geom,false));pos+=counts[i];
        }
        gpu.finish();
        size_t waterBytes=water.vertices.size()*sizeof(WaterVertex);
        waterStaging=gpu.buffer(waterBytes,D3D12_HEAP_TYPE_UPLOAD,D3D12_RESOURCE_STATE_GENERIC_READ);
        waterData=gpu.buffer(waterBytes,D3D12_HEAP_TYPE_DEFAULT,D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE);
        indices=gpu.upload(water.indices.data(),water.indices.size()*sizeof(unsigned));
        std::vector<WaterVertex> sphere;
        auto point=[](int lat,int lon){float a=lat*3.14159265f/6-1.5707963f,b=lon*6.2831853f/10;
            return WaterVertex{std::cos(a)*std::cos(b),std::sin(a),std::cos(a)*std::sin(b),0,0,0,0};};
        for(int i=0;i<6;i++)for(int j=0;j<10;j++)for(auto v:{point(i,j),point(i+1,j),point(i,j+1),point(i,j+1),point(i+1,j),point(i+1,j+1)})sphere.push_back(v);
        dropMesh=gpu.upload(sphere.data(),sphere.size()*sizeof(WaterVertex));auto dropGeom=triangles(dropMesh,0,unsigned(sphere.size()));dropBLAS.build(gpu,bottomInput(dropGeom,false));gpu.finish();
        treadData=gpu.buffer(sizeof(treadFilm),D3D12_HEAP_TYPE_UPLOAD,D3D12_RESOURCE_STATE_GENERIC_READ);
        DXRDevice::write(treadData,treadFilm.data(),sizeof(treadFilm));
        instanceData=gpu.buffer(maxInstances*sizeof(D3D12_RAYTRACING_INSTANCE_DESC),D3D12_HEAP_TYPE_UPLOAD,D3D12_RESOURCE_STATE_GENERIC_READ);
        resizeTargets(w,h,false);
    }
    void resizeTargets(unsigned w,unsigned h,bool changeHistory){
        if(changeHistory)finishWrites();
        const size_t n=size_t(w)*h;
        auto color=gpu.storage(n*16),guideTex=gpu.storage(n*16),filter=gpu.storage(n*16),mat=gpu.storage(n*16),pixel=gpu.storage(n*4);
        auto cpu=gpu.buffer(n*4,D3D12_HEAP_TYPE_READBACK,D3D12_RESOURCE_STATE_COPY_DEST);
        if(changeHistory)temporal.resize(gpu,w,h);
        accum=std::move(color);guide=std::move(guideTex);ping=std::move(filter);albedo=std::move(mat);output=std::move(pixel);readback=std::move(cpu);
    }
    void postLetter(float t,float x,float y,float z,float px,float pz){mail={t,x+.15f,y+.33f,z,px,pz};}
    void placeLotus(){lotus[0].x=5.79f;lotus[0].z=1.67f;lotus[1].x=7.84f;lotus[1].z=1.17f;}
    void queueThrow(float t,float destX,float destZ){throwStart=t;targetThrowX=destX;targetThrowZ=destZ;inHand=true;}
    void restart(){
        studioTop=false;treadFilm.fill(0);
        boot[0]=boot[1]={};bootEntries=bootLifts=0;priorSpin=priorGround=0;priorStand=1;
        water=ShallowWater(water.river);buoy=FloatMotion{};spray=WheelSpray{};stones.clear();mail=Mail{};
        lotus[0]=lotus[1]=FloatMotion{};placeLotus();inHand=false;throwStart=-100;temporal.reset();displayFrame=0;frozenWorld=-1;impactCount=0;lastTick=-121;lastX=lastZ=lastYaw=0;
    }
    void toss(float x,float z,float targetX,float targetZ,float y=.87f){
        if(stones.size()>=16)return;float flight=y>1.f?.80f:.62f;
        targetX=std::clamp(targetX,-11.f,11.f);targetZ=std::clamp(targetZ,-5.f,5.f);
        stones.push_back({x,y,z,(targetX-x)/flight,(water.level-y)/flight+.5f*9.81f*flight,(targetZ-z)/flight,.032f});
    }
    unsigned footEntries()const{return bootEntries;}
    unsigned footLifts()const{return bootLifts;}
    unsigned impacts()const{return impactCount;}
    void shade(Frame f,unsigned batchLimit){
        f.reserved=(crestVertexStart<<1)|(geometryBed?1u:0u);
        bool refresh=f.live!=2||f.seconds!=frozenWorld||f.mode!=frozenMode;
        if(refresh)updateWorld(f);else gpu.resume();
        for(int i=0;i<2;i++)f.dampLine[i]=boot[i].absorbed>.002f?boot[i].y+boot[i].absorbed:-10.f;
        frozenMode=f.mode;frozenWorld=f.live==2?f.seconds:-1;f.lightCount=activeLightCount;
        if(f.mode>=4&&refresh){f.phase=3;dispatch(f);f.phase=4;dispatch(f);f.phase=0;}
        for(unsigned start=0;start<f.totalSamples;start+=batchLimit){
            f.firstSample=start;f.batch=std::min(batchLimit,f.totalSamples-start);dispatch(f);
            // Bound queue residency and report device loss before submitting another sweep.
            if(start+f.batch<f.totalSamples)gpu.finish();
        }
        if(f.live==1&&f.totalSamples<=3){f.phase=6;dispatch(f);}
        f.phase=1;for(f.pass=0;f.pass<f.passCount;f.pass++)dispatch(f);
        if(f.mode==6){f.phase=5;dispatch(f);f.passCount++;}
        if(!f.live){f.phase=2;dispatch(f);} // Interactive resolve already applies the display transform.
    }
    void present(Frame f,const Buffer& target,const fs::path& capture={}){
        f.seed+=displayFrame++*2503;
        // Keep long photo and full-transport sweeps preemptible at desktop resolutions.
        unsigned sweep=f.width>=1920?2u:4u;
        shade(f,std::min(sweep,f.totalSamples));
        temporal.apply(gpu,f,((f.passCount+(f.mode==6))&1)?ping:accum,guide,albedo,output);
        if(!capture.empty()){queueFrame(f,capture);return;}
        D3D12_TEXTURE_COPY_LOCATION src{},dst{};
        auto desc=target->GetDesc();unsigned w=unsigned(desc.Width),h=desc.Height;
        unsigned pitch=(w*4+255)&~255u;
        const Buffer& display=(w==f.width&&h==f.height&&pitch==w*4)?output:viewport.resolve(gpu,output,f.width,f.height,w,h,pitch);
        src.pResource=display.Get();src.Type=D3D12_TEXTURE_COPY_TYPE_PLACED_FOOTPRINT;
        src.PlacedFootprint.Footprint={DXGI_FORMAT_R8G8B8A8_UNORM,w,h,1,pitch};
        dst.pResource=target.Get();dst.Type=D3D12_TEXTURE_COPY_TYPE_SUBRESOURCE_INDEX;
        gpu.transition(display,D3D12_RESOURCE_STATE_UNORDERED_ACCESS,D3D12_RESOURCE_STATE_COPY_SOURCE);
        gpu.transition(target,D3D12_RESOURCE_STATE_PRESENT,D3D12_RESOURCE_STATE_COPY_DEST);
        gpu.list->CopyTextureRegion(&dst,0,0,0,&src,nullptr);
        gpu.transition(target,D3D12_RESOURCE_STATE_COPY_DEST,D3D12_RESOURCE_STATE_PRESENT);
        gpu.transition(display,D3D12_RESOURCE_STATE_COPY_SOURCE,D3D12_RESOURCE_STATE_UNORDERED_ACCESS);gpu.submit();
    }
    void renderQueued(Frame f,const fs::path& file,unsigned batchLimit){
        shade(f,batchLimit);queueFrame(f,file);
    }
    void render(Frame f,const fs::path& file,unsigned batchLimit){
        renderQueued(f,file,batchLimit);finishWrites();
    }
private:
    struct CaptureSlot {Buffer pixels;std::future<void> write;};
    std::array<CaptureSlot,2> slots;
    unsigned nextSlot=0;
    void copyOutput(const Frame& f,const Buffer& dest){
        gpu.transition(output,D3D12_RESOURCE_STATE_UNORDERED_ACCESS,D3D12_RESOURCE_STATE_COPY_SOURCE);
        gpu.list->CopyBufferRegion(dest.Get(),0,output.Get(),0,size_t(f.width)*f.height*4);
        gpu.transition(output,D3D12_RESOURCE_STATE_COPY_SOURCE,D3D12_RESOURCE_STATE_UNORDERED_ACCESS);
    }
    static std::vector<char> unpack(const Frame& f,const Buffer& pixels){
        size_t count=size_t(f.width)*f.height;
        std::vector<char> rgb(count*3);
        void* data=nullptr;D3D12_RANGE available{0,count*4};check(pixels->Map(0,&available,&data),"Map image");
        const char* src=static_cast<const char*>(data);size_t i=0;
        // Four pixels per shuffle, sixteen per iteration, with no overrun on the final RGB triplet.
        if(IsProcessorFeaturePresent(PF_SSSE3_INSTRUCTIONS_AVAILABLE)){
            auto mask=_mm_setr_epi8(0,1,2,4,5,6,8,9,10,12,13,14,-1,-1,-1,-1);
            for(;i+16<=count;i+=16){
                auto* v=reinterpret_cast<const __m128i*>(src+i*4);
                __m128i a=_mm_shuffle_epi8(_mm_loadu_si128(v),mask),b=_mm_shuffle_epi8(_mm_loadu_si128(v+1),mask);
                __m128i c=_mm_shuffle_epi8(_mm_loadu_si128(v+2),mask),d=_mm_shuffle_epi8(_mm_loadu_si128(v+3),mask);
                auto* out=reinterpret_cast<__m128i*>(rgb.data()+i*3);
                _mm_storeu_si128(out,_mm_or_si128(a,_mm_slli_si128(b,12)));
                _mm_storeu_si128(out+1,_mm_or_si128(_mm_srli_si128(b,4),_mm_slli_si128(c,8)));
                _mm_storeu_si128(out+2,_mm_or_si128(_mm_srli_si128(c,8),_mm_slli_si128(d,4)));
            }
        }
        for(;i<count;i++)memcpy(rgb.data()+i*3,src+i*4,3);
        D3D12_RANGE empty{};pixels->Unmap(0,&empty);return rgb;
    }
    static void storePPM(const Frame& f,const fs::path& file,const std::vector<char>& rgb){
        fs::path temp=file;temp+=L".part";
        std::ofstream out(temp,std::ios::binary);out<<"P6\n"<<f.width<<" "<<f.height<<"\n255\n";
        out.write(rgb.data(),rgb.size());out.close();
        if(!out)throw std::runtime_error("Failed to write render");
        fs::rename(temp,file);
    }
    void queueFrame(const Frame& f,const fs::path& file){
        auto& slot=slots[nextSlot++%slots.size()];
        if(slot.write.valid())slot.write.get();
        size_t bytes=size_t(f.width)*f.height*4;
        if(!slot.pixels||slot.pixels->GetDesc().Width!=bytes)
            slot.pixels=gpu.buffer(bytes,D3D12_HEAP_TYPE_READBACK,D3D12_RESOURCE_STATE_COPY_DEST);
        copyOutput(f,slot.pixels);
        auto ticket=gpu.submit();
        slot.write=std::async(std::launch::async,[f,file,ticket,fence=gpu.fence,pixels=slot.pixels](){
            if(fence->GetCompletedValue()<ticket)check(fence->SetEventOnCompletion(ticket,nullptr),"Wait for captured pixels");
            if(fence->GetCompletedValue()==UINT64_MAX)throw std::runtime_error("GPU lost during capture");
            storePPM(f,file,unpack(f,pixels));
        });
    }
public:
    void finishWrites(){
        gpu.resume();
        for(auto& slot:slots)if(slot.write.valid())slot.write.get();
    }
    ~Tracer(){
        try{finishWrites();}catch(...){/* Explicit completion reports export errors to the caller. */}
    }
    std::vector<char> readRGB(const Frame& f){
        gpu.resume();copyOutput(f,readback);gpu.finish();return unpack(f,readback);
    }
    void saveOutput(const Frame& f,const fs::path& file){storePPM(f,file,readRGB(f));}
};
