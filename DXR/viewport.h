#pragma once
class ViewportFilter {
    ComPtr<ID3D12RootSignature> root;
    ComPtr<ID3D12PipelineState> pipeline;
    Buffer pixels;
    size_t capacity=0;
public:
    void init(DXRDevice& gpu,const fs::path& file){
        std::ifstream in(file,std::ios::binary);std::vector<char> bytes((std::istreambuf_iterator<char>(in)),{});
        if(bytes.empty())throw std::runtime_error("Missing viewport.dxil");
        D3D12_ROOT_PARAMETER p[3]{};
        for(unsigned i=0;i<2;i++){p[i].ParameterType=D3D12_ROOT_PARAMETER_TYPE_UAV;p[i].Descriptor.ShaderRegister=i;}
        p[2].ParameterType=D3D12_ROOT_PARAMETER_TYPE_32BIT_CONSTANTS;p[2].Constants={0,0,5};
        D3D12_ROOT_SIGNATURE_DESC desc{};desc.NumParameters=3;desc.pParameters=p;
        ComPtr<ID3DBlob> data,err;check(D3D12SerializeRootSignature(&desc,D3D_ROOT_SIGNATURE_VERSION_1,&data,&err),"Viewport root layout");
        check(gpu.device->CreateRootSignature(0,data->GetBufferPointer(),data->GetBufferSize(),IID_PPV_ARGS(&root)),"Viewport root signature");
        D3D12_COMPUTE_PIPELINE_STATE_DESC ps{};ps.pRootSignature=root.Get();ps.CS={bytes.data(),bytes.size()};
        check(gpu.device->CreateComputePipelineState(&ps,IID_PPV_ARGS(&pipeline)),"Viewport filter");
    }
    const Buffer& resolve(DXRDevice& gpu,const Buffer& source,unsigned sw,unsigned sh,unsigned dw,unsigned dh,unsigned pitch){
        size_t needed=size_t(pitch)*dh;
        if(capacity<needed){pixels=gpu.storage(needed);capacity=needed;}
        auto cmd=gpu.list.Get();cmd->SetPipelineState(pipeline.Get());cmd->SetComputeRootSignature(root.Get());
        cmd->SetComputeRootUnorderedAccessView(0,source->GetGPUVirtualAddress());cmd->SetComputeRootUnorderedAccessView(1,pixels->GetGPUVirtualAddress());
        unsigned settings[]={sw,sh,dw,dh,pitch/4};cmd->SetComputeRoot32BitConstants(2,5,settings,0);
        cmd->Dispatch((dw+7)/8,(dh+7)/8,1);gpu.orderUAV();return pixels;
    }
};
