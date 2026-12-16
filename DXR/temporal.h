#pragma once
#include <DirectXMath.h>

class TemporalResolve {
    struct View {DirectX::XMFLOAT4 eye,forward,right,up;};
    struct Settings {
        View current,previous;
        unsigned width,height,valid,samples;
        float exposure,travel,bikeX,bikeZ;
        float oldX,oldZ,oldYaw,oldSpin,yaw,spin,groundDelta,ground;
    };
    static View camera(const Frame& f){
        using namespace DirectX;
        float ax=f.bikeX-.15f,ay=.67f+f.groundY,az=f.bikeZ;
        float ex=ax+f.orbitRadius*std::cos(f.orbitPitch)*std::sin(f.orbitYaw);
        float ey=ay+f.orbitRadius*std::sin(f.orbitPitch);
        float ez=az+f.orbitRadius*std::cos(f.orbitPitch)*std::cos(f.orbitYaw),fov=43;
        if(f.camera==1){ex=f.bikeX+1.70f;ey=1.34f;ez=2.52f+f.bikeZ;ax=f.bikeX+.53f;ay=.10f;az=-.13f+f.bikeZ;fov=45;}
        if(f.camera==2){ex=1.55f;ey=.84f;ez=5.8f;ax=.2f;ay=.34f;az=-.55f;fov=46;}
        if(f.camera==5){ex=f.bikeX+1.19f;ey=-.27f;ez=2.61f+f.bikeZ;ax=f.bikeX+.49f;ay=4.51f;az=-.3f+f.bikeZ;fov=72;}
        if(f.camera==8){
            float c=std::cos(f.yaw),s=std::sin(f.yaw);
            ex=f.bikeX-3.48f*c-2.16f*s;ez=f.bikeZ-3.48f*s+2.16f*c;ey=f.groundY+1.46f;
            ax=f.bikeX-.61f*c-.12f*s;az=f.bikeZ-.61f*s+.12f*c;ay=f.groundY+.30f;fov=52;
        }
        auto forward=XMVector3Normalize(XMVectorSet(ax-ex,ay-ey,az-ez,0));
        auto right=XMVector3Normalize(XMVector3Cross(forward,XMVectorSet(0,1,0,0)));
        View v{};v.eye={ex,ey,ez,0};XMStoreFloat4(&v.forward,forward);XMStoreFloat4(&v.right,right);
        XMStoreFloat4(&v.up,XMVector3Cross(right,forward));v.up.w=std::tan(fov*.00872664626f);
        v.right.w=v.up.w*float(f.width)/f.height;return v;
    }
    ComPtr<ID3D12RootSignature> root;
    ComPtr<ID3D12PipelineState> pipeline;
    Buffer colors[2],surfaces[2];Frame previous{};int index=0;bool initialized=false;
public:
    void reset(){initialized=false;}
    void init(DXRDevice& gpu,const fs::path& file,unsigned w,unsigned h){
        std::ifstream in(file,std::ios::binary);std::vector<char> bytes((std::istreambuf_iterator<char>(in)),{});
        if(bytes.empty())throw std::runtime_error("Missing temporal.dxil");
        D3D12_ROOT_PARAMETER params[9]{};
        for(unsigned i=0;i<8;i++){params[i].ParameterType=D3D12_ROOT_PARAMETER_TYPE_UAV;params[i].Descriptor.ShaderRegister=i;}
        params[8].ParameterType=D3D12_ROOT_PARAMETER_TYPE_32BIT_CONSTANTS;params[8].Constants={0,0,sizeof(Settings)/4};
        D3D12_ROOT_SIGNATURE_DESC desc{};desc.NumParameters=9;desc.pParameters=params;
        ComPtr<ID3DBlob> data,err;check(D3D12SerializeRootSignature(&desc,D3D_ROOT_SIGNATURE_VERSION_1,&data,&err),"Temporal root layout");
        check(gpu.device->CreateRootSignature(0,data->GetBufferPointer(),data->GetBufferSize(),IID_PPV_ARGS(&root)),"Temporal root signature");
        D3D12_COMPUTE_PIPELINE_STATE_DESC ps{};ps.pRootSignature=root.Get();ps.CS={bytes.data(),bytes.size()};
        check(gpu.device->CreateComputePipelineState(&ps,IID_PPV_ARGS(&pipeline)),"Temporal resolve pipeline");
        resize(gpu,w,h);
    }
    void resize(DXRDevice& gpu,unsigned w,unsigned h){
        Buffer c[2],s[2];
        for(int i=0;i<2;i++){c[i]=gpu.storage(size_t(w)*h*16);s[i]=gpu.storage(size_t(w)*h*16);}
        for(int i=0;i<2;i++){colors[i]=std::move(c[i]);surfaces[i]=std::move(s[i]);}
        reset();index=0;
    }
    void apply(DXRDevice& gpu,const Frame& f,const Buffer& light,const Buffer& guide,const Buffer& material,const Buffer& dest){
        bool valid=initialized && f.camera==previous.camera && f.mode==previous.mode && f.live==previous.live && f.totalSamples==previous.totalSamples && f.seconds>=previous.seconds && f.seconds-previous.seconds<.20f;
        float travel=std::hypot(f.bikeX-previous.bikeX,f.bikeZ-previous.bikeZ)+std::abs(f.yaw-previous.yaw);
        Settings s{camera(f),camera(initialized?previous:f),f.width,f.height,valid?1u:0u,f.totalSamples,f.exposure,travel,f.bikeX,f.bikeZ,
            previous.bikeX,previous.bikeZ,previous.yaw,previous.wheelSpin,f.yaw,f.wheelSpin,previous.groundY-f.groundY,f.groundY};
        if(f.live==2)s.valid=2+unsigned(valid&&f.seconds==previous.seconds&&!memcmp(&s.current,&s.previous,sizeof(View)));
        auto cmd=gpu.list.Get();cmd->SetPipelineState(pipeline.Get());cmd->SetComputeRootSignature(root.Get());
        ID3D12Resource* targets[]={light.Get(),guide.Get(),material.Get(),colors[index].Get(),surfaces[index].Get(),colors[1-index].Get(),surfaces[1-index].Get(),dest.Get()};
        for(unsigned i=0;i<8;i++)cmd->SetComputeRootUnorderedAccessView(i,targets[i]->GetGPUVirtualAddress());
        cmd->SetComputeRoot32BitConstants(8,sizeof(s)/4,&s,0);cmd->Dispatch((f.width+7)/8,(f.height+7)/8,1);gpu.orderUAV();
        index=1-index;previous=f;initialized=true;
    }
};
