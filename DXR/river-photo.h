#pragma once
#include <wincodec.h>
inline void saveGamePhoto(const fs::path& file,const Frame& frame,Tracer& tracer){
    auto rgb=tracer.readRGB(frame);
    ComPtr<IWICImagingFactory> factory;
    check(CoCreateInstance(CLSID_WICImagingFactory,nullptr,CLSCTX_INPROC_SERVER,IID_PPV_ARGS(&factory)),"Open PNG encoder");
    ComPtr<IWICStream> stream;check(factory->CreateStream(&stream),"Photo stream");
    check(stream->InitializeFromFilename(file.c_str(),GENERIC_WRITE),"Open photo");
    ComPtr<IWICBitmapEncoder> encoder;check(factory->CreateEncoder(GUID_ContainerFormatPng,nullptr,&encoder),"PNG encoder");
    check(encoder->Initialize(stream.Get(),WICBitmapEncoderNoCache),"Initialize PNG");
    ComPtr<IWICBitmapFrameEncode> out;ComPtr<IPropertyBag2> options;
    check(encoder->CreateNewFrame(&out,&options),"New PNG frame");check(out->Initialize(options.Get()),"Initialize PNG frame");
    check(out->SetSize(frame.width,frame.height),"PNG dimensions");
    WICPixelFormatGUID format=GUID_WICPixelFormat24bppRGB;check(out->SetPixelFormat(&format),"PNG RGB");
    if(IsEqualGUID(format,GUID_WICPixelFormat24bppBGR)){
        for(size_t i=0;i<rgb.size();i+=3)std::swap(rgb[i],rgb[i+2]);
    }else if(!IsEqualGUID(format,GUID_WICPixelFormat24bppRGB))throw std::runtime_error("Unrecognised PNG pixel layout");
    check(out->WritePixels(frame.height,frame.width*3,UINT(rgb.size()),reinterpret_cast<BYTE*>(rgb.data())),"Write PNG pixels");
    check(out->Commit(),"Finish PNG frame");check(encoder->Commit(),"Finish PNG");
}
