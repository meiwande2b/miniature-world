#include "device.h"
#include <filesystem>
#include <fstream>
#include <vector>
#include <iostream>
#include <fcntl.h>
#include <io.h>
#include <chrono>
#include <array>
#include "tight.h"
namespace fs=std::filesystem;
std::vector<char> bytes(const fs::path& path){
 std::ifstream in(path,std::ios::binary|std::ios::ate);auto n=in.tellg();if(n<=0)throw std::runtime_error("Missing scene input");
 std::vector<char> b(static_cast<size_t>(n));in.seekg(0);if(!in.read(b.data(),n))throw std::runtime_error("Short scene input");return b;
}
int wmain(int argc,wchar_t** argv){try{
 if(argc<8){std::cerr<<"film project width height first count step samples [span targetX targetY]\n";return 1;}
 const auto engine=fs::absolute(argv[0]).parent_path();
 fs::path path=argv[1];unsigned w=std::stoul(argv[2]),h=std::stoul(argv[3]),first=std::stoul(argv[4]),count=std::stoul(argv[5]),step=std::stoul(argv[6]),spp=std::stoul(argv[7]);
 if(!w||!h||w>8192||h>8192||!count||!spp||spp>256)throw std::runtime_error("Invalid export range");
 _setmode(_fileno(stdout),_O_BINARY);DXRDevice gpu;auto table=bytes(path/L"counts.bin"),anim=bytes(path/L"animation.bin"),model=bytes(path/L"model.bin"),atlas=bytes(path/L"atlas.rgba"),dxil=bytes(engine/L"light.dxil");
 if(table.size()<sizeof(unsigned))throw std::runtime_error("Missing geometry table");
 auto counts=reinterpret_cast<const unsigned*>(table.data());unsigned groups=counts[0];
 if(!groups||table.size()!=4*(groups+1)||atlas.size()!=2048*2048*4||uint64_t(first)+uint64_t(count-1)*step>=anim.size()/(48*groups))throw std::runtime_error("Invalid asset dimensions");
 size_t vertices=0;
 for(unsigned g=0;g<groups;g++){
  if(!counts[g+1] || counts[g+1]%3)throw std::runtime_error("Expected triangle groups");
  vertices+=counts[g+1];
 }
 if(vertices!=model.size()/36 || model.size()%36)throw std::runtime_error("Invalid scene mesh length");
 auto geom=gpu.upload(model.data(),model.size()),print=gpu.upload(atlas.data(),atlas.size());std::vector<Acceleration> blas(groups);unsigned offset=0;
 std::vector<D3D12_RAYTRACING_INSTANCE_DESC> instances(groups);
 for(unsigned i=0;i<groups;i++){
  auto n=counts[i+1];D3D12_RAYTRACING_GEOMETRY_DESC g{};g.Type=D3D12_RAYTRACING_GEOMETRY_TYPE_TRIANGLES;g.Flags=D3D12_RAYTRACING_GEOMETRY_FLAG_OPAQUE;
  g.Triangles.VertexFormat=DXGI_FORMAT_R32G32B32_FLOAT;g.Triangles.VertexCount=n;g.Triangles.VertexBuffer={geom->GetGPUVirtualAddress()+uint64_t(offset)*36,36};
  D3D12_BUILD_RAYTRACING_ACCELERATION_STRUCTURE_INPUTS bi{};bi.Type=D3D12_RAYTRACING_ACCELERATION_STRUCTURE_TYPE_BOTTOM_LEVEL;bi.NumDescs=1;bi.pGeometryDescs=&g;bi.Flags=D3D12_RAYTRACING_ACCELERATION_STRUCTURE_BUILD_FLAG_PREFER_FAST_TRACE;
  blas[i].build(gpu,bi);instances[i].InstanceID=offset/3;instances[i].InstanceMask=255;instances[i].AccelerationStructure=blas[i].data->GetGPUVirtualAddress();offset+=n;
 }
 if(size_t(offset)*36!=model.size())throw std::runtime_error("Invalid vertex count");gpu.finish();
 std::array<Buffer,3> inst;for(auto& b:inst)b=gpu.buffer(groups*sizeof(instances[0]),D3D12_HEAP_TYPE_UPLOAD,D3D12_RESOURCE_STATE_GENERIC_READ);
 D3D12_ROOT_PARAMETER args[8]{};for(int i=0;i<5;i++){args[i].ParameterType=i<3?D3D12_ROOT_PARAMETER_TYPE_SRV:D3D12_ROOT_PARAMETER_TYPE_UAV;args[i].Descriptor.ShaderRegister=i<3?i:i-3;}
 args[5].ParameterType=D3D12_ROOT_PARAMETER_TYPE_32BIT_CONSTANTS;args[5].Constants={0,0,12};args[6].ParameterType=D3D12_ROOT_PARAMETER_TYPE_SRV;args[6].Descriptor.ShaderRegister=3;args[7].ParameterType=D3D12_ROOT_PARAMETER_TYPE_UAV;args[7].Descriptor.ShaderRegister=2;D3D12_ROOT_SIGNATURE_DESC desc{};desc.NumParameters=8;desc.pParameters=args;
 ComPtr<ID3DBlob> code,error;check(D3D12SerializeRootSignature(&desc,D3D_ROOT_SIGNATURE_VERSION_1,&code,&error),"Root serialization");
 ComPtr<ID3D12RootSignature> root;check(gpu.device->CreateRootSignature(0,code->GetBufferPointer(),code->GetBufferSize(),IID_PPV_ARGS(&root)),"Film root");
 D3D12_COMPUTE_PIPELINE_STATE_DESC ps{};ps.pRootSignature=root.Get();ps.CS={dxil.data(),dxil.size()};ComPtr<ID3D12PipelineState> pipe;gpu.createComputePass(ps,L"astrarium-film",pipe);
 Acceleration top;size_t size=size_t(w)*h*4;auto out=gpu.storage(size);auto sum=gpu.storage(size*4);auto readback=gpu.buffer(size,D3D12_HEAP_TYPE_READBACK,D3D12_RESOURCE_STATE_COPY_DEST);

 // Fixed camera, sampling and lighting throughout one invocation. Controls appended
 // after the film have different shutter layouts and never share a cache with it.
 constexpr unsigned referenceFrame=6;
 const bool cache = count>=16 && uint64_t(first)+uint64_t(count-1)*step<6240 && !std::getenv("FILM_NO_CACHE");
 ComPtr<ID3D12PipelineState> discover;
 std::vector<SweepBox> boxes;
 if(cache){
  boxes=movingVolumes(model,counts,groups,anim,first,count,step,spp);
  auto shader=bytes(engine/L"discover.dxil");ps.CS={shader.data(),shader.size()};
  gpu.createComputePass(ps,L"astrarium-discover",discover);
 }
 unsigned boxCount=unsigned(boxes.size());
 if(boxes.empty()){SweepBox dummy;for(int a=0;a<3;a++){dummy.lo[a]=0;dummy.hi[a]=.0001f;}boxes.push_back(dummy);}
 auto bounds=gpu.upload(boxes.data(),boxes.size()*sizeof(SweepBox));
 Acceleration sweepBLAS,sweepTLAS;
 D3D12_RAYTRACING_GEOMETRY_DESC boxesDesc{};
 boxesDesc.Type=D3D12_RAYTRACING_GEOMETRY_TYPE_PROCEDURAL_PRIMITIVE_AABBS;
 boxesDesc.AABBs.AABBCount=boxes.size();
 boxesDesc.AABBs.AABBs={bounds->GetGPUVirtualAddress(),sizeof(SweepBox)};
 D3D12_BUILD_RAYTRACING_ACCELERATION_STRUCTURE_INPUTS boxInput{};
 boxInput.Type=D3D12_RAYTRACING_ACCELERATION_STRUCTURE_TYPE_BOTTOM_LEVEL;
 boxInput.NumDescs=1;boxInput.pGeometryDescs=&boxesDesc;
 boxInput.Flags=D3D12_RAYTRACING_ACCELERATION_STRUCTURE_BUILD_FLAG_PREFER_FAST_TRACE;
 sweepBLAS.build(gpu,boxInput);
 D3D12_RAYTRACING_INSTANCE_DESC sweptInstance{};
 sweptInstance.Transform[0][0]=sweptInstance.Transform[1][1]=sweptInstance.Transform[2][2]=1;
 sweptInstance.InstanceMask=255;sweptInstance.AccelerationStructure=sweepBLAS.data->GetGPUVirtualAddress();
 auto sweepInstance=gpu.buffer(sizeof(sweptInstance),D3D12_HEAP_TYPE_UPLOAD,D3D12_RESOURCE_STATE_GENERIC_READ);
 DXRDevice::write(sweepInstance,&sweptInstance,sizeof(sweptInstance));
 D3D12_BUILD_RAYTRACING_ACCELERATION_STRUCTURE_INPUTS sweepTop{};
 sweepTop.Type=D3D12_RAYTRACING_ACCELERATION_STRUCTURE_TYPE_TOP_LEVEL;sweepTop.NumDescs=1;
 sweepTop.InstanceDescs=sweepInstance->GetGPUVirtualAddress();
 sweepTLAS.build(gpu,sweepTop);gpu.finish();
 auto movable=gpu.storage(size);
 const bool profile = std::getenv("FILM_PROFILE") != nullptr;
 ComPtr<ID3D12QueryHeap> timestamps;
 Buffer times;
 UINT64 frequency=1;
 double buildMs=0, traceMs=0, copyMs=0, outputMs=0;
 if(profile){
  D3D12_QUERY_HEAP_DESC q{};q.Count=13;q.Type=D3D12_QUERY_HEAP_TYPE_TIMESTAMP;
  check(gpu.device->CreateQueryHeap(&q,IID_PPV_ARGS(&timestamps)),"Timestamp heap");
  times=gpu.buffer(13*sizeof(UINT64),D3D12_HEAP_TYPE_READBACK,D3D12_RESOURCE_STATE_COPY_DEST);
  check(gpu.queue->GetTimestampFrequency(&frequency),"Timestamp frequency");
 }
 const bool verifyFull=std::getenv("FILM_VERIFY_FULL")!=nullptr;
 auto mark=[&](unsigned n){if(profile)gpu.list->EndQuery(timestamps.Get(),D3D12_QUERY_TYPE_TIMESTAMP,n);};
 for(unsigned k=0;k<count;k++){
  unsigned frame=first+k*step;
  unsigned phases=shutterPhases(frame,spp);
  for(unsigned phase=0;phase<phases;phase++){
  size_t poseFrame=poseIndex(frame,phase);
  if((size_t(poseFrame)+1)*groups*48>anim.size())throw std::runtime_error("Missing shutter samples");
  for(unsigned g=0;g<groups;g++)memcpy(instances[g].Transform,anim.data()+(size_t(poseFrame)*groups+g)*48,48);
  DXRDevice::write(inst[phase],instances.data(),groups*sizeof(instances[0]));
  D3D12_BUILD_RAYTRACING_ACCELERATION_STRUCTURE_INPUTS ti{};ti.Type=D3D12_RAYTRACING_ACCELERATION_STRUCTURE_TYPE_TOP_LEVEL;ti.NumDescs=groups;ti.InstanceDescs=inst[phase]->GetGPUVirtualAddress();ti.Flags=D3D12_RAYTRACING_ACCELERATION_STRUCTURE_BUILD_FLAG_PREFER_FAST_TRACE;
  mark(phase*4);top.build(gpu,ti);mark(phase*4+1);
  gpu.list->SetComputeRootSignature(root.Get());gpu.list->SetPipelineState(cache&&k==referenceFrame?discover.Get():pipe.Get());
  gpu.list->SetComputeRootShaderResourceView(0,top.data->GetGPUVirtualAddress());gpu.list->SetComputeRootShaderResourceView(1,geom->GetGPUVirtualAddress());gpu.list->SetComputeRootShaderResourceView(2,print->GetGPUVirtualAddress());gpu.list->SetComputeRootUnorderedAccessView(3,out->GetGPUVirtualAddress());
  gpu.list->SetComputeRootUnorderedAccessView(4,sum->GetGPUVirtualAddress());
  gpu.list->SetComputeRootShaderResourceView(6,sweepTLAS.data->GetGPUVirtualAddress());
  gpu.list->SetComputeRootUnorderedAccessView(7,movable->GetGPUVirtualAddress());
  struct {unsigned w,h,f,s;float t,span,x,y;unsigned phase,phases,mode,boxes;} values{w,h,frame,spp/phases,frame/30.f,argc>8?float(std::stod(argv[8])):5.62f,argc>9?float(std::stod(argv[9])):-.40f,argc>10?float(std::stod(argv[10])):1.02f,phase,phases,cache?(k?2u:1u):0u,boxCount};
  // The classifier establishes dependencies, but the ordinary color pipeline
  // produces every reference frame, just as it does for later moving pixels.
  if(cache && k==referenceFrame){
   gpu.list->SetComputeRoot32BitConstants(5,12,&values,0);
   gpu.list->Dispatch((w+7)/8,(h+7)/8,1);
   gpu.orderUAV();
   gpu.list->SetPipelineState(pipe.Get());
  }
  values.mode=cache && !verifyFull && k>referenceFrame ? 2u : 0u;
  gpu.list->SetComputeRoot32BitConstants(5,12,&values,0);
  gpu.list->Dispatch((w+7)/8,(h+7)/8,1);
  gpu.orderUAV();mark(phase*4+2);
  }
  gpu.transition(out,D3D12_RESOURCE_STATE_UNORDERED_ACCESS,D3D12_RESOURCE_STATE_COPY_SOURCE);gpu.list->CopyBufferRegion(readback.Get(),0,out.Get(),0,size);
  gpu.transition(out,D3D12_RESOURCE_STATE_COPY_SOURCE,D3D12_RESOURCE_STATE_UNORDERED_ACCESS);mark(12);if(profile)gpu.list->ResolveQueryData(timestamps.Get(),D3D12_QUERY_TYPE_TIMESTAMP,12,1,times.Get(),12*sizeof(UINT64));
  if(profile)for(unsigned j=0;j<phases;j++)gpu.list->ResolveQueryData(timestamps.Get(),D3D12_QUERY_TYPE_TIMESTAMP,j*4,3,times.Get(),j*4*sizeof(UINT64));
  gpu.finish();
  if(profile){UINT64* ticks=nullptr;D3D12_RANGE r{0,13*sizeof(UINT64)};check(times->Map(0,&r,(void**)&ticks),"Map timestamps");double unit=1000./frequency;for(unsigned j=0;j<phases;j++){buildMs+=(ticks[j*4+1]-ticks[j*4])*unit;traceMs+=(ticks[j*4+2]-ticks[j*4+1])*unit;}copyMs+=(ticks[12]-ticks[(phases-1)*4+2])*unit;D3D12_RANGE none{};times->Unmap(0,&none);}
  auto ioStart=std::chrono::steady_clock::now();
  void* px=nullptr;D3D12_RANGE range{0,size};check(readback->Map(0,&range,&px),"Read pixels");if(fwrite(px,1,size,stdout)!=size)throw std::runtime_error("Output closed");D3D12_RANGE empty{};readback->Unmap(0,&empty);
  if(profile)outputMs+=std::chrono::duration<double,std::milli>(std::chrono::steady_clock::now()-ioStart).count();
  if(k%240==0)fprintf(stderr,"frame %u/%u\n",k+1,count);
 }
 if(profile)fprintf(stderr,"profile frames=%u tlas_ms=%.3f trace_ms=%.3f copy_ms=%.3f stdout_ms=%.3f\n",count,buildMs,traceMs,copyMs,outputMs);
 return 0;
}catch(const std::exception& e){std::cerr<<e.what()<<"\n";return 1;}}
