#include "tracer.h"
int wmain(int argc,wchar_t** argv){
    try{
        DXRDevice gpu;if(argc==2&&std::wstring(argv[1])==L"--probe")return 0;
        if(argc<12){std::cerr<<"render scene.bin transport.dxil outDirectory studio|water|calm|direct|river|river-calm|river-evening width height samples firstFrame frameCount fps depth [filterPasses=2] [wind=1] [exposure=1] [batch=4] [camera=0] [environment.bin]\n";return 1;}
        auto positive=[&](int i){int v=std::stoi(argv[i]);if(v<1)throw std::runtime_error("Expected a positive integer");return unsigned(v);};
        fs::path directory=argv[3];fs::create_directories(directory);std::wstring mode=argv[4];
        Frame f{};f.mode=mode==L"studio"?0:mode==L"water"?1:mode==L"calm"?2:mode==L"direct"?3:mode==L"river"?4:mode==L"river-calm"?5:mode==L"river-evening"?6:99;
        if(f.mode==99)throw std::runtime_error("Unknown scene mode");
        f.width=positive(5);f.height=positive(6);f.totalSamples=positive(7);int first=std::stoi(argv[8]);unsigned count=positive(9);
        float fps=std::stof(argv[10]);f.maxDepth=positive(11);
        if(first<0||fps<=0||f.width>8192||f.height>8192||f.maxDepth>32)throw std::runtime_error("Invalid image, time or path depth");
        f.passCount=argc>12?std::stoul(argv[12]):2;f.wind=argc>13?std::stof(argv[13]):1;f.exposure=argc>14?std::stof(argv[14]):1;
        if(f.passCount>5)throw std::runtime_error("Filter pass count out of bounds");
        unsigned batch=argc>15?positive(15):4;
        f.camera=argc>16?std::stoul(argv[16]):0;f.rangeWidth=1024;f.rangeHeight=512;
        f.waterCols=ShallowWater::cols;f.seed=424242;
        fs::path dome=argc>17?fs::path(argv[17]):fs::path(argv[1]).parent_path()/L"daylight.bin";
        Scene scene(argv[1]);Tracer tracer(gpu,scene,argv[2],dome,f);
        auto started=Clock::now();for(unsigned i=0;i<count;i++){
            f.seconds=(first+i)/fps;f.bikeX=travel(f.seconds,f.mode>=4);
            f.groundY=f.mode>=4?-.095f:0;
            f.stand=f.mode==6?std::clamp((f.seconds-11.6f)/.95f,0.f,1.f):0;
            f.wheelSpin=-(f.bikeX-travel(0,f.mode>=4))/.72f;
            wchar_t name[40];swprintf_s(name,L"frame-%05u.ppm",first+i);
            tracer.renderQueued(f,directory/name,batch);
            if(i+1==count)tracer.finishWrites();
            if(!i||(i+1)%10==0||i+1==count)
                fprintf(stderr,"frames %u/%u time %.2fs\n",i+1,count,std::chrono::duration<double>(Clock::now()-started).count());
        }
        return 0;
    }catch(const std::exception& e){std::cerr<<e.what()<<"\n";return 1;}
}
