#pragma once
#include <windows.h>
#include <d3d12.h>
#include <dxgi1_6.h>
#include <wrl/client.h>
#include <cstdio>
#include <stdexcept>
#include <vector>
#include <string>
#include <cstdint>
#include <filesystem>
#include <fstream>
using Microsoft::WRL::ComPtr;
using Buffer=ComPtr<ID3D12Resource>;
inline void check(HRESULT result,const char* context){
    if(FAILED(result)){char code[24];sprintf_s(code," (0x%08x)",unsigned(result));throw std::runtime_error(std::string(context)+code);}
}
class DXRDevice {
public:
    ComPtr<ID3D12Device5> device;
    ComPtr<ID3D12GraphicsCommandList4> list;
    ComPtr<ID3D12CommandQueue> queue;
    ComPtr<ID3D12CommandAllocator> allocator;
    ComPtr<ID3D12Fence> fence;
    HANDLE eventHandle=nullptr;
    UINT64 serial=0;
    DXRDevice(){
        ComPtr<IDXGIFactory6> factory;
        check(CreateDXGIFactory2(0,IID_PPV_ARGS(&factory)),"CreateDXGIFactory2");
        for(UINT i=0;;i++){
            ComPtr<IDXGIAdapter1> adapter;
            if(factory->EnumAdapterByGpuPreference(i,DXGI_GPU_PREFERENCE_HIGH_PERFORMANCE,IID_PPV_ARGS(&adapter))==DXGI_ERROR_NOT_FOUND)break;
            DXGI_ADAPTER_DESC1 desc{};adapter->GetDesc1(&desc);
            if(desc.Flags&DXGI_ADAPTER_FLAG_SOFTWARE)continue;
            if(FAILED(D3D12CreateDevice(adapter.Get(),D3D_FEATURE_LEVEL_12_0,IID_PPV_ARGS(&device))))continue;
            D3D12_FEATURE_DATA_D3D12_OPTIONS5 caps{};
            D3D12_FEATURE_DATA_SHADER_MODEL model{D3D_SHADER_MODEL_6_5};
            if(SUCCEEDED(device->CheckFeatureSupport(D3D12_FEATURE_D3D12_OPTIONS5,&caps,sizeof(caps)))&&
               SUCCEEDED(device->CheckFeatureSupport(D3D12_FEATURE_SHADER_MODEL,&model,sizeof(model)))&&
               caps.RaytracingTier>=D3D12_RAYTRACING_TIER_1_1&&model.HighestShaderModel>=D3D_SHADER_MODEL_6_5){
                fprintf(stderr,"adapter=%ls vendor=%04x DXR1.1-supported tierEnum=%u SM>=6.5 VRAM=%llu MiB\n",desc.Description,desc.VendorId,unsigned(caps.RaytracingTier),desc.DedicatedVideoMemory>>20);
                break;
            }
            device.Reset();
        }
        if(!device)throw std::runtime_error("Hardware DXR 1.1 and shader model 6.5 are required");
        D3D12_COMMAND_QUEUE_DESC queueDesc{};queueDesc.Type=D3D12_COMMAND_LIST_TYPE_DIRECT;
        check(device->CreateCommandQueue(&queueDesc,IID_PPV_ARGS(&queue)),"CreateCommandQueue");
        check(device->CreateCommandAllocator(queueDesc.Type,IID_PPV_ARGS(&allocator)),"CreateCommandAllocator");
        check(device->CreateCommandList(0,queueDesc.Type,allocator.Get(),nullptr,IID_PPV_ARGS(&list)),"CreateCommandList");
        check(device->CreateFence(0,D3D12_FENCE_FLAG_NONE,IID_PPV_ARGS(&fence)),"CreateFence");
        eventHandle=CreateEventW(nullptr,FALSE,FALSE,nullptr);
        if(!eventHandle)throw std::runtime_error("CreateEvent failed");
    }
    ~DXRDevice(){if(eventHandle)CloseHandle(eventHandle);}
    bool pending=false;
    UINT64 submit(){
        if(pending)throw std::logic_error("GPU submission has not been retired");
        check(list->Close(),"Close command list");ID3D12CommandList* cmd[]={list.Get()};queue->ExecuteCommandLists(1,cmd);
        check(queue->Signal(fence.Get(),++serial),"Signal fence");
        pending=true;return serial;
    }
    void resume(){
        if(!pending)return;
        if(fence->GetCompletedValue()<serial){
            check(fence->SetEventOnCompletion(serial,eventHandle),"Fence event");
            if(WaitForSingleObject(eventHandle,120000)!=WAIT_OBJECT_0)throw std::runtime_error("GPU fence timed out");
        }
        check(device->GetDeviceRemovedReason(),"D3D12 device");check(allocator->Reset(),"Reset allocator");
        check(list->Reset(allocator.Get(),nullptr),"Reset command list");pending=false;
    }
    // Driver-native binaries only. D3D12 validates the cached PSO against the
    // actual shader, adapter and root signature and can reject an old driver blob.
    void createComputePass(D3D12_COMPUTE_PIPELINE_STATE_DESC ps,const std::filesystem::path& name,
                           ComPtr<ID3D12PipelineState>& pass){
        namespace fs=std::filesystem;
        wchar_t base[MAX_PATH];DWORD n=GetEnvironmentVariableW(L"LOCALAPPDATA",base,MAX_PATH);
        fs::path cache;std::error_code ec;
        if(n&&n<MAX_PATH){
            auto dir=fs::path(base)/L"翠羽引擎"/L"DXR";
            fs::create_directories(dir,ec);
            auto luid=device->GetAdapterLuid();
            if(!ec)cache=dir/(name.wstring()+L"-"+std::to_wstring(luid.HighPart)+L"-"+std::to_wstring(luid.LowPart)+L".pso");
        }
        uint64_t key=14695981039346656037ull;
        const auto* code=static_cast<const uint8_t*>(ps.CS.pShaderBytecode);
        for(size_t i=0;i<ps.CS.BytecodeLength;i++)key=(key^code[i])*1099511628211ull;
        if(!cache.empty()){
            std::ifstream in(cache,std::ios::binary|std::ios::ate);
            auto size=in.tellg();uint64_t saved=0;
            if(size>8&&size<=128*1024*1024){
                in.seekg(0);in.read(reinterpret_cast<char*>(&saved),sizeof(saved));
                if(saved==key){
                    std::vector<char> bytes(size_t(size)-sizeof(saved));
                    if(in.read(bytes.data(),bytes.size())){
                        ps.CachedPSO={bytes.data(),bytes.size()};
                        if(SUCCEEDED(device->CreateComputePipelineState(&ps,IID_PPV_ARGS(&pass))))return;
                        ps.CachedPSO={};
                    }
                }
            }
        }
        check(device->CreateComputePipelineState(&ps,IID_PPV_ARGS(&pass)),"Create compute pass");
        ComPtr<ID3DBlob> native;
        if(cache.empty()||FAILED(pass->GetCachedBlob(&native))||!native||!native->GetBufferSize())return;
        auto tmp=cache;tmp+=L"."+std::to_wstring(GetCurrentProcessId())+L"."+std::to_wstring(GetCurrentThreadId())+L".part";
        std::ofstream out(tmp,std::ios::binary);
        out.write(reinterpret_cast<const char*>(&key),sizeof(key));
        out.write(static_cast<const char*>(native->GetBufferPointer()),native->GetBufferSize());out.close();
        if(!out||!MoveFileExW(tmp.c_str(),cache.c_str(),MOVEFILE_REPLACE_EXISTING))fs::remove(tmp,ec);
    }
    void finish(){
        resume();submit();resume();
    }
    Buffer buffer(UINT64 bytes,D3D12_HEAP_TYPE heap,D3D12_RESOURCE_STATES state,D3D12_RESOURCE_FLAGS flags=D3D12_RESOURCE_FLAG_NONE,D3D12_HEAP_FLAGS usage=D3D12_HEAP_FLAG_NONE){
        D3D12_HEAP_PROPERTIES hp{};hp.Type=heap;hp.CreationNodeMask=hp.VisibleNodeMask=1;
        D3D12_RESOURCE_DESC d{};d.Dimension=D3D12_RESOURCE_DIMENSION_BUFFER;d.Width=bytes;d.Height=1;d.DepthOrArraySize=1;d.MipLevels=1;d.SampleDesc.Count=1;d.Layout=D3D12_TEXTURE_LAYOUT_ROW_MAJOR;d.Flags=flags;
        Buffer b;check(device->CreateCommittedResource(&hp,usage,&d,state,nullptr,IID_PPV_ARGS(&b)),"Allocate D3D12 buffer");return b;
    }
    static void write(const Buffer& b,const void* data,size_t bytes){
        void* p=nullptr;D3D12_RANGE empty{};check(b->Map(0,&empty,&p),"Map upload");memcpy(p,data,bytes);D3D12_RANGE written{0,bytes};b->Unmap(0,&written);
    }
    void transition(const Buffer& b,D3D12_RESOURCE_STATES from,D3D12_RESOURCE_STATES to){
        D3D12_RESOURCE_BARRIER bar{};bar.Type=D3D12_RESOURCE_BARRIER_TYPE_TRANSITION;bar.Transition={b.Get(),D3D12_RESOURCE_BARRIER_ALL_SUBRESOURCES,from,to};list->ResourceBarrier(1,&bar);
    }
    void orderUAV(const Buffer& b={}){
        D3D12_RESOURCE_BARRIER bar{};bar.Type=D3D12_RESOURCE_BARRIER_TYPE_UAV;bar.UAV.pResource=b.Get();list->ResourceBarrier(1,&bar);
    }
    Buffer upload(const void* data,size_t bytes){
        auto staging=buffer(bytes,D3D12_HEAP_TYPE_UPLOAD,D3D12_RESOURCE_STATE_GENERIC_READ);
        auto gpu=buffer(bytes,D3D12_HEAP_TYPE_DEFAULT,D3D12_RESOURCE_STATE_COPY_DEST);
        write(staging,data,bytes);list->CopyBufferRegion(gpu.Get(),0,staging.Get(),0,bytes);
        transition(gpu,D3D12_RESOURCE_STATE_COPY_DEST,D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE);finish();return gpu;
    }
    Buffer storage(UINT64 bytes,D3D12_RESOURCE_STATES state=D3D12_RESOURCE_STATE_UNORDERED_ACCESS){
        return buffer(bytes,D3D12_HEAP_TYPE_DEFAULT,state,D3D12_RESOURCE_FLAG_ALLOW_UNORDERED_ACCESS);
    }
};
struct Acceleration {
    Buffer data,scratch;
    void build(DXRDevice& gpu,D3D12_BUILD_RAYTRACING_ACCELERATION_STRUCTURE_INPUTS inputs,bool update=false,unsigned reserveInstances=0){
        if(!data){
            auto reserve=inputs;if(reserveInstances)reserve.NumDescs=std::max(reserve.NumDescs,reserveInstances);
            D3D12_RAYTRACING_ACCELERATION_STRUCTURE_PREBUILD_INFO size{};gpu.device->GetRaytracingAccelerationStructurePrebuildInfo(&reserve,&size);
            if(!size.ResultDataMaxSizeInBytes)throw std::runtime_error("Acceleration structure size is zero");
            data=gpu.storage(size.ResultDataMaxSizeInBytes,D3D12_RESOURCE_STATE_RAYTRACING_ACCELERATION_STRUCTURE);
            scratch=gpu.storage(std::max(size.ScratchDataSizeInBytes,size.UpdateScratchDataSizeInBytes));
        }
        D3D12_BUILD_RAYTRACING_ACCELERATION_STRUCTURE_DESC desc{};desc.Inputs=inputs;
        desc.DestAccelerationStructureData=data->GetGPUVirtualAddress();desc.ScratchAccelerationStructureData=scratch->GetGPUVirtualAddress();
        if(update){desc.Inputs.Flags|=D3D12_RAYTRACING_ACCELERATION_STRUCTURE_BUILD_FLAG_PERFORM_UPDATE;desc.SourceAccelerationStructureData=desc.DestAccelerationStructureData;}
        gpu.list->BuildRaytracingAccelerationStructure(&desc,0,nullptr);gpu.orderUAV(data);
    }
};
