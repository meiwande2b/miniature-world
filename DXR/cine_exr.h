#pragma once
// Single-part OpenEXR v2, uncompressed RGBZ FLOAT scanlines. All 4 channels
// are scene data, independent of display exposure, bloom and vignette.
// https://openexr.com/en/latest/OpenEXRFileLayout.html
#include <fstream>
#include <string>
#include <vector>
#include <cstring>
namespace FilmData {
using Bytes=std::vector<unsigned char>;
template<typename T> void append(Bytes& b,T x){
    auto at=b.size();b.resize(at+sizeof(x));memcpy(b.data()+at,&x,sizeof(x));
}
inline void string0(Bytes& b,const char* str){
    auto n=std::strlen(str)+1;b.insert(b.end(),str,str+n);
}
inline void attribute(Bytes& head,const char* name,const char* type,const void* value,size_t bytes){
    string0(head,name);string0(head,type);append(head,u32(bytes));
    auto data=static_cast<const unsigned char*>(value);head.insert(head.end(),data,data+bytes);
}
inline void write(const fs::path& file,const Packet& p,const std::vector<float>& rgba,u32 depth){
    const auto w=p.width,h=p.height;
    expect(rgba.size()==size_t(w)*h*4,"Bad linear image layout");
    auto dest=file;dest.replace_extension(L".exr");
    auto tmp=dest;tmp+=L"."+std::to_wstring(GetCurrentProcessId())+L".partial";
    Bytes head,channels;
    append(head,u32(20000630));append(head,u32(2));
    for(auto tag:{"B","G","R","Z"}){
        string0(channels,tag);
        append(channels,u32(2)); // FLOAT
        append(channels,u32(0)); // perceptual flag and padding
        append(channels,u32(1));append(channels,u32(1));
    }
    channels.push_back(0);
    attribute(head,"channels","chlist",channels.data(),channels.size());
    const unsigned char zero=0;
    attribute(head,"compression","compression",&zero,1);
    const u32 window[4]={0,0,w-1,h-1};
    for(auto s:{"dataWindow","displayWindow"})attribute(head,s,"box2i",window,sizeof(window));
    attribute(head,"lineOrder","lineOrder",&zero,1);
    const float one=1.f,center[2]{},chroma[8]={.640f,.330f,.300f,.600f,.150f,.060f,.3127f,.3290f};
    attribute(head,"pixelAspectRatio","float",&one,4);
    attribute(head,"screenWindowCenter","v2f",center,8);
    attribute(head,"screenWindowWidth","float",&one,4);
    attribute(head,"chromaticities","chromaticities",chroma,sizeof(chroma));
    attribute(head,"mwDisplayExposure","float",&p.p[3][3],4);
    attribute(head,"mwSampleLimit","int",&p.spp,4);
    attribute(head,"mwDepthLimit","int",&depth,4);
    const u32 frame=u32(std::max(0.f,p.p[13][0]));
    attribute(head,"mwFrame","int",&frame,4);
    constexpr char info[]="StudioRay cinema | linear RGB, Rec.709 primaries | Z: centre shutter pinhole, axial metres, 1500 for sky";
    attribute(head,"comments","string",info,sizeof(info)-1);
    head.push_back(0);
    const uint64_t first=head.size()+8ull*h;
    const u32 bytes=w*16u;
    for(u32 y=0;y<h;y++)append(head,first+uint64_t(y)*(bytes+8));
    {
        std::ofstream f(tmp,std::ios::binary|std::ios::trunc);
        expect(bool(f),"Cannot create linear EXR");
        f.write(reinterpret_cast<const char*>(head.data()),head.size());
        std::vector<float> row(w*4);
        for(u32 y=0;y<h;y++){
            for(u32 x=0;x<w;x++){
                const float* v=&rgba[4ull*(y*w+x)];
                row[x]=v[2];row[w+x]=v[1];row[2*w+x]=v[0];row[3*w+x]=v[3];
            }
            const u32 data[2]={y,bytes};
            f.write(reinterpret_cast<const char*>(data),8);
            f.write(reinterpret_cast<const char*>(row.data()),bytes);
        }
        f.close();expect(bool(f),"Linear EXR write failed");
    }
    expect(MoveFileExW(tmp.c_str(),dest.c_str(),MOVEFILE_REPLACE_EXISTING|MOVEFILE_WRITE_THROUGH)!=FALSE,"Cannot commit linear EXR");
}
struct Capture {
    Buffer plane;
    Store copy;
    UINT64 length=0;
    void setup(DXRDevice& gpu,UINT64 pixels){
        if(length>=pixels)return;
        length=pixels;
        plane=gpu.storage(16*length);
        copy.reserve(gpu,16*length,D3D12_HEAP_TYPE_READBACK);
    }
    void finish(DXRDevice& gpu,UINT64 count){
        auto s=D3D12_RESOURCE_STATE_UNORDERED_ACCESS,t=D3D12_RESOURCE_STATE_COPY_SOURCE;
        gpu.transition(plane,s,t);
        gpu.list->CopyBufferRegion(copy.value.Get(),0,plane.Get(),0,count*16);
        gpu.transition(plane,t,s);
    }
    std::vector<float> read(UINT64 count){
        std::vector<float> result(4*count);
        void* p=nullptr;D3D12_RANGE r{0,SIZE_T(16*count)},none{};
        check(copy.value->Map(0,&r,&p),"Read linear RGBZ");
        memcpy(result.data(),p,r.End);copy.value->Unmap(0,&none);return result;
    }
};
}
