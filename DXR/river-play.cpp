#include "tracer.h"
#include <windowsx.h>
#include <shellapi.h>
#include <sstream>
#include <iomanip>
#include <memory>
#include "river-audio.h"
#include "river-photo.h"

struct Post {float x,z;const wchar_t* name;};
const Post route[]={{-4.1f,-.96f,L"竹湾"},{1.45f,.81f,L"白石汀"},{7.05f,-.96f,L"回水埠"}};
struct Game {
    Frame frame{};float speed=0,groundSpeed=0,sim=0,stepper=0,yaw=.17f,elevation=.14f,distance=7.4f;
    int delivered=0,mx=0,my=0,totalThrows=0;bool held[256]{},drag=false,paused=false,quit=false,smoke=false;
    unsigned photoSamples=0;bool photoRequest=false;fs::path photoFolder;
    RiverAudio audio;float chainPhase=0,lapPhase=0;unsigned soundedImpacts=0,soundedFoot=0,soundedLift=0;
    bool ready=false,resolutionRequest=false,showTiming=false;
    HWND window=nullptr,view=nullptr;int footer=70;
    std::wstring notice;double noticeUntil=0,framerate=0;
    std::unique_ptr<DXRDevice> gpu;std::unique_ptr<Tracer> tracer;
    ComPtr<IDXGISwapChain3> chain;Buffer back[2];HFONT titleFont=nullptr,helpFont=nullptr;
    fs::path folder;std::ofstream diagnostics;
    double now()const{return std::chrono::duration<double>(Clock::now().time_since_epoch()).count();}
    void say(const std::wstring& text){notice=text;noticeUntil=now()+3.;if(diagnostics)diagnostics<<"status "<<delivered<<" throws "<<totalThrows<<" impacts "<<(tracer?tracer->impacts():0)<<"\n";}
    void init(const fs::path& dir,bool test,bool hd,bool frameAudio){
        folder=dir;photoFolder=folder.parent_path()/L"截图";smoke=test;gpu=std::make_unique<DXRDevice>();
        frame.width=hd?1920:1152;frame.height=hd?1080:648;frame.totalSamples=hd?2:3;frame.maxDepth=6;frame.mode=4;
        frame.exposure=1.12f;frame.wind=.24f;frame.seed=424242;frame.waterCols=ShallowWater::cols;
        frame.passCount=2;frame.rangeWidth=512;frame.rangeHeight=256;frame.live=1;frame.bikeX=-7.7f;frame.stand=1;frame.orbitYaw=yaw;frame.orbitPitch=elevation;frame.orbitRadius=distance;
        Scene scene(dir/L"river.bin");tracer=std::make_unique<Tracer>(*gpu,scene,dir/L"transport.dxil",dir/L"daylight.bin",frame);
        ComPtr<IDXGIFactory4> factory;check(CreateDXGIFactory1(IID_PPV_ARGS(&factory)),"Window factory");
        RECT client{};GetClientRect(view,&client);
        DXGI_SWAP_CHAIN_DESC1 desc{};desc.Width=std::max(1L,client.right);desc.Height=std::max(1L,client.bottom);desc.Format=DXGI_FORMAT_R8G8B8A8_UNORM;
        desc.SampleDesc.Count=1;desc.BufferUsage=DXGI_USAGE_RENDER_TARGET_OUTPUT;desc.BufferCount=2;
        desc.SwapEffect=DXGI_SWAP_EFFECT_FLIP_DISCARD;desc.Scaling=DXGI_SCALING_STRETCH;
        ComPtr<IDXGISwapChain1> base;
        check(factory->CreateSwapChainForHwnd(gpu->queue.Get(),view,&desc,nullptr,nullptr,&base),"Create game swap chain");
        check(base.As(&chain),"Query swap chain");
        for(unsigned i=0;i<2;i++)check(chain->GetBuffer(i,IID_PPV_ARGS(&back[i])),"Swap-chain frame");
        audio.open(dir/L"声音",test,frameAudio);
        titleFont=CreateFontW(-18,0,0,0,FW_SEMIBOLD,0,0,0,DEFAULT_CHARSET,0,0,CLEARTYPE_QUALITY,0,L"Microsoft YaHei UI");
        helpFont=CreateFontW(-13,0,0,0,FW_NORMAL,0,0,0,DEFAULT_CHARSET,0,0,CLEARTYPE_QUALITY,0,L"Microsoft YaHei UI");
    }
    unsigned flowSamples()const{return frame.width==1920?2:3;}
    void resizeRenderTarget(){
        resolutionRequest=false;unsigned before=frame.width;
        unsigned width=before==1920?1152:1920,height=width*9/16;bool fast=frame.totalSamples<=3;
        gpu->finish(); // Present also queues work after the last renderer fence.
        try{
            tracer->resizeTargets(width,height,true);
        }catch(const std::exception&){say(L"显存不足，已保留当前画幅");return;}
        frame.width=width;frame.height=height;photoSamples=0;if(fast)frame.totalSamples=flowSamples();
        say(width==1920?L"原生 1920 × 1080":L"原生 1152 × 648");
    }
    void fitViewport(){
        RECT r{};GetClientRect(view,&r);if(r.right<1||r.bottom<1)return;
        auto size=back[0]->GetDesc();
        if(size.Width==UINT(r.right)&&size.Height==UINT(r.bottom))return;
        gpu->finish();for(auto& image:back)image.Reset();
        check(chain->ResizeBuffers(2,r.right,r.bottom,DXGI_FORMAT_R8G8B8A8_UNORM,0),"Resize viewport");
        for(unsigned i=0;i<2;i++)check(chain->GetBuffer(i,IID_PPV_ARGS(&back[i])),"Acquire resized viewport");
        photoSamples=0;
    }
    ~Game(){if(titleFont)DeleteObject(titleFont);if(helpFont)DeleteObject(helpFont);}
    void reset(){photoSamples=0;photoRequest=false;frame.stand=1;audio.clear();chainPhase=lapPhase=0;soundedImpacts=soundedFoot=soundedLift=0;tracer->restart();sim=stepper=0;frame.seconds=frame.groundY=0;totalThrows=0;delivered=0;speed=groundSpeed=0;frame.bikeX=-7.7f;frame.bikeZ=frame.yaw=frame.wheelSpin=0;
        frame.camera=0;frame.mode=4;yaw=.17f;elevation=.14f;distance=7.4f;paused=false;say(L"新一趟邮路开始了");}
    void deliver(){
        if(delivered>=3){say(L"三封信已送达，按 R 再走一趟");return;}
        const auto& p=route[delivered];float d=std::hypot(frame.bikeX-p.x,frame.bikeZ-p.z);
        if(d>1.75f){say(L"靠近有红色信槽的竹桩，再按 E 投递");return;}
        float c=std::cos(frame.yaw),s=std::sin(frame.yaw);
        tracer->postLetter(sim,frame.bikeX+.415f*c-.31f*s,2.19f+frame.groundY,frame.bikeZ+.415f*s+.31f*c,p.x,p.z);
        audio.play(RiverAudio::Paper,.85f,.08f);audio.play(RiverAudio::Bell,.63f,1.01f);
        delivered++;say(delivered==3?L"三封信全部送达。按 L 看归航灯。":std::wstring(p.name)+L"已签收");
    }
    void stone(float targetX,float targetZ){
        if(paused||!tracer)return;
        tracer->queueThrow(sim,targetX,targetZ);totalThrows++;say(L"石子已投出");
    }
    void aimStone(int x,int y){
        if(frame.camera!=0){stone(frame.bikeX+1.1f,frame.bikeZ+1.05f);return;}
        RECT r{};GetClientRect(view,&r);float w=float(r.right),h=float(r.bottom);
        float sx=(2*x/w-1)*w/h*std::tan(.3752458f),sy=(1-2*y/h)*std::tan(.3752458f);
        float a=yaw,b=elevation,ca=std::cos(a),sa=std::sin(a),cb=std::cos(b),sb=std::sin(b);
        float ex=frame.bikeX-.15f+distance*cb*sa,ey=.67f+frame.groundY+distance*sb,ez=frame.bikeZ+distance*cb*ca;
        float dx=-cb*sa+sx*ca-sy*sb*sa,dy=-sb+sy*cb,dz=-cb*ca-sx*sa-sy*sb*ca;
        if(dy>-.035f){say(L"把光标对准近处的水面");return;}
        float t=(.06f-ey)/dy;stone(ex+t*dx,ez+t*dz);
    }
    void key(int k,bool down,bool repeat){
        if(k<0||k>=256)return;held[k]=down;if(!down||repeat)return;
        if(k=='E'&&!paused)deliver();if(k=='R')reset();
        if(k==VK_SPACE)stone(frame.bikeX+1.10f*std::cos(frame.yaw),frame.bikeZ+.98f+std::sin(frame.yaw));
        if(k=='1'||k=='2'||k=='3')frame.camera=k-'1';
        if(k=='4')frame.camera=5;
        if(k=='5')frame.camera=8;
        if(k=='L'){frame.mode=frame.mode==6?4:6;photoSamples=0;say(frame.mode==6?L"归航灯已点亮":L"回到晨光");}
        if(k=='M')say(audio.toggle()?L"声音已关闭":L"河岸声音已开启");
        if(k=='P'){paused=!paused;photoSamples=0;}
        if(k=='F')photoRequest=true;
        if(k=='H')resolutionRequest=true;
        if(k==VK_F3)showTiming=!showTiming;
        if(k=='Q'){frame.totalSamples=frame.totalSamples<=3?24:flowSamples();say(frame.totalSamples==24?L"精细光追":L"流畅光追");}
        if(k==VK_ESCAPE)quit=true;
    }
    void advance(float dt){
        if(paused){frame.orbitYaw=yaw;frame.orbitPitch=elevation;frame.orbitRadius=distance;return;}
        stepper+=std::min(.15f,dt);
        while(stepper>=ShallowWater::dt){
            const float step=ShallowWater::dt;
            const int drive=int(held['W']||held[VK_UP])-int(held['S']||held[VK_DOWN]);
            const int turn=int(held['D']||held[VK_RIGHT])-int(held['A']||held[VK_LEFT]);
            const float forward=held[VK_CONTROL]?.75f:held[VK_SHIFT]?4.80f:2.85f;
            const float target=drive>0?forward:drive<0?-1.55f:0;
            speed+=(target-speed)*(1-std::exp(-step*(drive?1.85f:2.15f)));
            frame.stand+=(std::clamp((.44f-std::abs(speed))/.38f,0.f,1.f)-frame.stand)*(1-std::exp(-5*step));
            frame.yaw+=turn*step*(.65f+.54f*std::abs(speed))*(speed<-.15f?-1:1);
            float dx=step*speed*std::cos(frame.yaw),dz=step*speed*std::sin(frame.yaw);
            float px=std::clamp(frame.bikeX+dx,-9.55f,9.55f),pz=std::clamp(frame.bikeZ+dz,-.91f,.93f);
            for(const Post& post:route){
                float fx=std::cos(frame.yaw),fz=std::sin(frame.yaw);
                float along=std::clamp((post.x-px)*fx+(post.z-pz)*fz,-1.17f,1.2f);
                float x=px+along*fx-post.x,z=pz+along*fz-post.z,r=std::hypot(x,z);
                if(r<.35f&&r>.0001f){px+=x*(.35f/r-1);pz+=z*(.35f/r-1);}
                px=std::clamp(px,-9.55f,9.55f);pz=std::clamp(pz,-.91f,.93f);
            }
            float dist=std::hypot(px-frame.bikeX,pz-frame.bikeZ);
            groundSpeed=dist/step;
            chainPhase+=dist*1.82f/.72f*8/6.28318f;lapPhase+=dist*3.75f;
            if(chainPhase>=1){chainPhase-=1;audio.play(RiverAudio::Chain,.29f);}
            if(lapPhase>=1){lapPhase-=1;audio.play(RiverAudio::Wake,.16f+.10f*std::abs(speed));}
            frame.wheelSpin-=std::copysign(dist/.72f,speed);frame.bikeX=px;frame.bikeZ=pz;
            float u=std::clamp((std::abs(pz)-.32f)/1.65f,0.f,1.f);float v=std::clamp((pz-.60f)/2.25f,0.f,1.f),w=std::clamp((-pz-.8f)/3.4f,0.f,1.f);frame.groundY=-.095f-.15f*u*u*(3-2*u)-.73f*v*v*(3-2*v)-.72f*w*w*(3-2*w);
            stepper-=step;sim+=step;
        }
        frame.seconds=sim;frame.orbitYaw=yaw;frame.orbitPitch=elevation;frame.orbitRadius=distance;
    }
    void paint(){
        PAINTSTRUCT ps{};HDC dc=BeginPaint(window,&ps);RECT r{};GetClientRect(window,&r);
        RECT picture={0,0,r.right,std::max(0,int(r.bottom)-footer)};
        HBRUSH surround=CreateSolidBrush(RGB(13,27,28));FillRect(dc,&picture,surround);DeleteObject(surround);
        if(!ready){SetTextColor(dc,RGB(238,227,195));SetBkMode(dc,TRANSPARENT);DrawTextW(dc,L"正在装入漓江浅滩…",-1,&picture,DT_CENTER|DT_VCENTER|DT_SINGLELINE);}
        RECT strip={0,r.bottom-footer,r.right,r.bottom};HBRUSH bg=CreateSolidBrush(RGB(23,42,42));FillRect(dc,&strip,bg);DeleteObject(bg);
        SetBkMode(dc,TRANSPARENT);SetTextColor(dc,RGB(240,231,203));SelectObject(dc,titleFont);
        std::wostringstream topText;topText<<L"翠羽邮路   ";
        if(delivered<3){topText<<L"投信 "<<delivered<<L"/3     "<<route[delivered].name<<L"   "<<std::fixed<<std::setprecision(1)<<std::hypot(frame.bikeX-route[delivered].x,frame.bikeZ-route[delivered].z)<<L" m";}
        else topText<<L"三站已送达";
        topText<<L"    "<<std::fixed<<std::setprecision(1)<<groundSpeed*3.6f<<L" km/h";
        if(paused)topText<<L"     定格  "<<photoSamples<<L" 采样/像素";if(now()<noticeUntil)topText<<L"     "<<notice;
        if(r.right>850){
            int left=r.right-286,cy=strip.top+19;
            for(int i=0;i<3;i++){
                int x=left+i*91;if(i<2){HPEN pen=CreatePen(PS_SOLID,1,RGB(102,129,116));auto old=SelectObject(dc,pen);MoveToEx(dc,x+8,cy,nullptr);LineTo(dc,x+81,cy);SelectObject(dc,old);DeleteObject(pen);}
                COLORREF color=i<delivered?RGB(236,195,113):i==delivered?RGB(231,133,103):RGB(107,133,125);
                HBRUSH dot=CreateSolidBrush(color);auto oldBrush=SelectObject(dc,dot);auto oldPen=SelectObject(dc,GetStockObject(NULL_PEN));Ellipse(dc,x-5,cy-5,x+6,cy+6);SelectObject(dc,oldBrush);SelectObject(dc,oldPen);DeleteObject(dot);
                RECT label={x+12,cy-12,x+72,cy+12};SetBkMode(dc,OPAQUE);SetBkColor(dc,RGB(23,42,42));SetTextColor(dc,color);SelectObject(dc,helpFont);DrawTextW(dc,route[i].name,-1,&label,DT_SINGLELINE|DT_VCENTER);
            }
            SetBkMode(dc,TRANSPARENT);SetTextColor(dc,RGB(240,231,203));SelectObject(dc,titleFont);
        }
        if(showTiming&&!paused)topText<<L"    "<<std::fixed<<std::setprecision(0)<<framerate<<L" fps · "<<frame.width<<L"×"<<frame.height;
        RECT a={18,strip.top+6,r.right-(r.right>850?305:15),strip.top+34};DrawTextW(dc,topText.str().c_str(),-1,&a,DT_SINGLELINE|DT_VCENTER|DT_END_ELLIPSIS);
        SelectObject(dc,helpFont);SetTextColor(dc,RGB(181,204,192));
        RECT b={19,strip.top+36,r.right-10,r.bottom-2};DrawTextW(dc,L"W 骑行 · Ctrl 慢骑 · Shift 加速   S 倒车   A/D 转向   E 投信   空格/左键 投石   右拖环视   1–5 机位   Q 光追   H 分辨率   L 灯   P 定格   F 拍照",-1,&b,DT_SINGLELINE|DT_END_ELLIPSIS);
        EndPaint(window,&ps);
    }
};
static Game* game=nullptr;
LRESULT CALLBACK inputProc(HWND h,UINT m,WPARAM w,LPARAM l){
    auto& g=*game;
    switch(m){
        case WM_LBUTTONDOWN:g.aimStone(GET_X_LPARAM(l),GET_Y_LPARAM(l));SetFocus(g.window);return 0;
        case WM_RBUTTONDOWN:g.drag=true;g.mx=GET_X_LPARAM(l);g.my=GET_Y_LPARAM(l);SetCapture(h);return 0;
        case WM_MOUSEMOVE:if(g.drag){int x=GET_X_LPARAM(l),y=GET_Y_LPARAM(l);g.frame.camera=0;g.yaw-=(x-g.mx)*.005f;g.elevation=std::clamp(g.elevation+(y-g.my)*.004f,.035f,.91f);g.mx=x;g.my=y;}return 0;
        case WM_RBUTTONUP:g.drag=false;ReleaseCapture();SetFocus(g.window);return 0;
        case WM_MOUSEWHEEL:g.distance=std::clamp(g.distance*std::exp(-GET_WHEEL_DELTA_WPARAM(w)/1000.f),3.f,12.f);return 0;
        case WM_ERASEBKGND:return 1;
    }return DefWindowProcW(h,m,w,l);
}
LRESULT CALLBACK gameProc(HWND h,UINT m,WPARAM w,LPARAM l){
    auto& g=*game;
    switch(m){
        case WM_KEYDOWN:case WM_KEYUP:g.key(int(w),m==WM_KEYDOWN,(l&(1<<30))!=0);return 0;
        case WM_KILLFOCUS:std::fill(std::begin(g.held),std::end(g.held),false);return 0;
        case WM_MOUSEWHEEL:return inputProc(h,m,w,l);
        case WM_DPICHANGED:{auto r=reinterpret_cast<const RECT*>(l);SetWindowPos(h,nullptr,r->left,r->top,r->right-r->left,r->bottom-r->top,SWP_NOZORDER|SWP_NOACTIVATE);return 0;}
        case WM_SIZE:if(g.view){
            int w=std::max(1,int(LOWORD(l))),h=std::max(1,int(HIWORD(l))-g.footer);
            int vh=std::min(h,std::max(1,w*9/16)),vw=std::min(w,std::max(1,vh*16/9));
            MoveWindow(g.view,(w-vw)/2,(h-vh)/2,vw,vh,TRUE);InvalidateRect(g.window,nullptr,TRUE);
        }return 0;
        case WM_PAINT:if(g.window){g.paint();return 0;}break;
        case WM_ERASEBKGND:return 1;
        case WM_CLOSE:g.quit=true;return 0;
        case WM_DESTROY:PostQuitMessage(0);return 0;
    }return DefWindowProcW(h,m,w,l);
}
int WINAPI wWinMain(HINSTANCE instance,HINSTANCE,PWSTR,int){
    Game state;game=&state;int argc=0;wchar_t** argv=CommandLineToArgvW(GetCommandLineW(),&argc);
    bool test=argc>=3&&std::wstring(argv[1])==L"--smoke";fs::path dir=fs::path(argv[0]).parent_path()/L"工程";
    bool hd=true,capture=false;fs::path replayPath;
    for(int i=1;i<argc;i++){
        std::wstring arg=argv[i];
        if(arg==L"--648p")hd=false;if(arg==L"--capture")capture=true;
        if(test&&arg==L"--replay"&&i+1<argc)replayPath=argv[++i];
    }
    if(test)dir=argv[2];fs::path testDir=test&&argc>=4?argv[3]:L".";LocalFree(argv);
    try{
        struct Input {unsigned frame,key;bool down;};
        std::vector<Input> inputs;size_t nextInput=0;unsigned replayEnd=0;
        if(!replayPath.empty()){
            std::ifstream script(replayPath);unsigned frame,down,last=0;std::string key;
            while(script>>frame>>key>>down){
                if(frame<last||down>1)throw std::runtime_error("Invalid replay order or key state");
                last=frame;if(key=="END"){replayEnd=frame;break;}
                unsigned code=key=="CTRL"?VK_CONTROL:key=="SHIFT"?VK_SHIFT:key=="SPACE"?VK_SPACE:key.size()==1?unsigned(key[0]):0;
                if(!code)throw std::runtime_error("Unknown replay key");
                inputs.push_back({frame,code,down!=0});
            }
            if(!replayEnd)throw std::runtime_error("Missing replay end frame");
        }
        CoInitializeEx(nullptr,COINIT_APARTMENTTHREADED);SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);WNDCLASSW wc{};wc.hInstance=instance;wc.hCursor=LoadCursor(nullptr,IDC_ARROW);
        wc.lpfnWndProc=gameProc;wc.lpszClassName=L"RiverPostGame";RegisterClassW(&wc);
        wc.lpfnWndProc=inputProc;wc.lpszClassName=L"RiverPostViewport";RegisterClassW(&wc);
        RECT rect{0,0,1152,648+state.footer};DWORD style=WS_OVERLAPPEDWINDOW|WS_CLIPCHILDREN;AdjustWindowRect(&rect,style,FALSE);
        state.window=CreateWindowW(L"RiverPostGame",L"翠羽邮路 · 漓江浅滩",style,CW_USEDEFAULT,CW_USEDEFAULT,rect.right-rect.left,rect.bottom-rect.top,nullptr,nullptr,instance,nullptr);
        state.view=CreateWindowW(L"RiverPostViewport",L"",WS_CHILD,0,0,1152,648,state.window,nullptr,instance,nullptr);
        if(!state.window||!state.view)throw std::runtime_error("Window creation failed");
        if(!test){ShowWindow(state.window,SW_SHOW);UpdateWindow(state.window);}
        bool frameAudio=capture&&replayEnd;std::ofstream replayAudio;
        auto initStart=Clock::now();state.init(dir,test,hd,frameAudio);state.ready=true;ShowWindow(state.view,SW_SHOWNA);
        if(!test){SetFocus(state.window);}
        else {fs::create_directories(testDir);state.diagnostics.open(testDir/L"game-check.txt");state.photoFolder=testDir;}
        if(frameAudio){replayAudio.open(testDir/L"game-audio.pcm",std::ios::binary);if(!replayAudio)throw std::runtime_error("Replay audio output failed");}
        auto last=Clock::now();auto playStart=last;auto redraw=last;size_t frames=0;std::vector<double> frameMs;float lastOrbit=0,lastPitch=0,lastRadius=0;unsigned lastCamera=99;
        while(!state.quit){
            MSG msg;while(PeekMessageW(&msg,nullptr,0,0,PM_REMOVE)){if(msg.message==WM_QUIT)state.quit=true;TranslateMessage(&msg);DispatchMessageW(&msg);}
            if(state.quit)break;
            auto start=Clock::now();float dt=std::chrono::duration<float>(start-last).count();last=start;
            if(replayEnd){
                if(frames>=replayEnd)break;
                dt=1.f/30;
                while(nextInput<inputs.size()&&inputs[nextInput].frame==frames){
                    const auto& event=inputs[nextInput++];
                    SendMessageW(state.window,event.down?WM_KEYDOWN:WM_KEYUP,event.key,0);
                }
            }else if(test){
                dt=1.f/30;SendMessageW(state.window,state.delivered<3?WM_KEYDOWN:WM_KEYUP,'W',0);
                if(!capture&&(frames==26||frames==48)){
                    int w=frames==26?1417:rect.right-rect.left,h=frames==26?913:rect.bottom-rect.top;
                    SetWindowPos(state.window,nullptr,0,0,w,h,SWP_NOMOVE|SWP_NOZORDER|SWP_NOACTIVATE);
                }
                if(frames==8){SendMessageW(state.window,WM_KEYDOWN,VK_SPACE,0);SendMessageW(state.window,WM_KEYUP,VK_SPACE,0);}
                if(state.delivered<3&&std::hypot(state.frame.bikeX-route[state.delivered].x,state.frame.bikeZ-route[state.delivered].z)<1.58f)SendMessageW(state.window,WM_KEYDOWN,'E',0);
                if(frames==68)state.key('2',true,false);
                if(frames==80)state.key('4',true,false);
                if(frames==95)state.key('1',true,false);
                if(frames==98){
                    SendMessageW(state.view,WM_RBUTTONDOWN,MK_RBUTTON,MAKELPARAM(520,300));
                    SendMessageW(state.view,WM_MOUSEMOVE,MK_RBUTTON,MAKELPARAM(536,304));SendMessageW(state.view,WM_RBUTTONUP,0,MAKELPARAM(536,304));
                    SendMessageW(state.window,WM_MOUSEWHEEL,MAKEWPARAM(0,WHEEL_DELTA),0);
                    SendMessageW(state.view,WM_LBUTTONDOWN,MK_LBUTTON,MAKELPARAM(590,470));
                }
                if(frames==105)state.key('D',true,false);
                if(frames==109){state.key('D',false,false);state.key('A',true,false);}
                if(frames==113)state.key('A',false,false);
                if(frames==143){state.key('Q',true,false);state.key('Q',false,false);}
                if(frames==149){state.key('Q',true,false);state.key('Q',false,false);}
                if(frames==153)state.key('L',true,false);
                if(!hd&&(frames==164||frames==182))state.key('H',true,false);
                if(frames==175){state.key('P',true,false);state.key('P',false,false);}
                if(frames==178){state.key('F',true,false);state.key('F',false,false);}
                if(frames==179){state.key('P',true,false);state.key('P',false,false);}
            }else if(IsIconic(state.window)){WaitMessage();continue;}
            if(state.resolutionRequest)state.resizeRenderTarget();
            state.fitViewport();
            if(test&&!capture&&(frames==26||frames==48)){
                RECT view{};GetClientRect(state.view,&view);auto surface=state.back[0]->GetDesc();
                if(surface.Width!=UINT(view.right)||surface.Height!=UINT(view.bottom))throw std::runtime_error("Viewport did not follow client pixels");
                state.diagnostics<<"viewport "<<view.right<<" x "<<view.bottom<<"\n";
            }
            state.advance(dt);
            if(state.frame.camera!=lastCamera||state.yaw!=lastOrbit||state.elevation!=lastPitch||state.distance!=lastRadius)state.photoSamples=0;
            lastCamera=state.frame.camera;lastOrbit=state.yaw;lastPitch=state.elevation;lastRadius=state.distance;
            fs::path shot;bool queued=false;
            if(capture&&replayEnd){
                wchar_t name[40];swprintf_s(name,L"play-%04zu.ppm",frames+1);shot=testDir/name;
            }
            if(!state.paused||state.photoSamples<1024){
                Frame renderFrame=state.frame;
                if(state.paused){renderFrame.live=2;renderFrame.totalSamples=8;renderFrame.passCount=0;state.photoSamples+=8;}
                state.tracer->present(renderFrame,state.back[state.chain->GetCurrentBackBufferIndex()],shot);queued=!shot.empty();
                if(state.soundedFoot<state.tracer->footEntries()){state.soundedFoot=state.tracer->footEntries();state.audio.play(RiverAudio::Stone,.23f);}
                if(state.soundedLift<state.tracer->footLifts()){state.soundedLift=state.tracer->footLifts();state.audio.play(RiverAudio::Wake,.18f);}
                if(state.soundedImpacts<state.tracer->impacts()){state.soundedImpacts=state.tracer->impacts();state.audio.play(RiverAudio::Stone,.9f);}
                if(!queued)check(state.chain->Present(test?0:1,0),"Present frame");
            }else Sleep(12);
            if(dt>0 && !state.paused && !test){double instant=1./dt;state.framerate=state.framerate==0?instant:.94*state.framerate+.06*instant;}
            if(test&&frames>8&&!state.paused&&state.frame.totalSamples<=3&&state.frame.width==(hd?1920u:1152u)){
                frameMs.push_back(1000*std::chrono::duration<double>(Clock::now()-start).count());
            }
            if(state.photoRequest){
                try{
                    fs::create_directories(state.photoFolder);SYSTEMTIME tm{};GetLocalTime(&tm);wchar_t name[72];
                    swprintf_s(name,L"翠羽邮路-%04d%02d%02d-%02d%02d%02d-%03d.png",tm.wYear,tm.wMonth,tm.wDay,tm.wHour,tm.wMinute,tm.wSecond,tm.wMilliseconds);
                    saveGamePhoto(state.photoFolder/name,state.frame,*state.tracer);state.say(L"照片已保存到「截图」");
                    if(test)state.diagnostics<<"photo saved "<<state.photoSamples<<" spp\n";
                }catch(const std::exception& e){state.say(L"照片保存失败");if(test)throw;}
                state.photoRequest=false;
            }
            if(frameAudio)state.audio.writeReplayFrame(replayAudio);
            frames++;
            if(test&&capture&&!queued){wchar_t name[40];swprintf_s(name,L"play-%04zu.ppm",frames);state.tracer->saveOutput(state.frame,testDir/name);}
            if(replayEnd)state.diagnostics<<"foot "<<frames<<" "<<state.tracer->footEntries()<<" "<<state.tracer->footLifts()<<"\n";
            if(replayEnd)state.diagnostics<<"pace "<<frames<<" "<<state.groundSpeed<<" "<<state.frame.bikeX<<" "<<state.frame.camera<<"\n";
            if(start-redraw>std::chrono::milliseconds(125)){RECT r;GetClientRect(state.window,&r);r.top=r.bottom-state.footer;InvalidateRect(state.window,&r,FALSE);redraw=start;}
            if(test&&(frames==78||frames==89||frames==195)){wchar_t name[50];swprintf_s(name,L"viewer-%03zu.ppm",frames);state.tracer->saveOutput(state.frame,testDir/name);}
            if(test&&!replayEnd&&frames>=235){state.diagnostics<<"presented "<<frames<<" delivered "<<state.delivered<<" impacts "<<state.tracer->impacts()<<" x "<<state.frame.bikeX<<" wall_seconds "<<std::chrono::duration<double>(Clock::now()-playStart).count()<<"\n";
                if(state.delivered!=3||!state.tracer->impacts())throw std::runtime_error("Game interaction smoke check failed");
                state.key('R',true,false);state.advance(.05f);state.tracer->present(state.frame,state.back[state.chain->GetCurrentBackBufferIndex()]);state.chain->Present(0,0);
                if(state.delivered||state.totalThrows||state.tracer->impacts()||state.frame.bikeX!=-7.7f)throw std::runtime_error("Restart failed");
                state.diagnostics<<"reset ok\n";
                std::sort(frameMs.begin(),frameMs.end());
                if(!frameMs.empty())state.diagnostics<<"width "<<state.frame.width<<" render+present_ms p50 "<<frameMs[frameMs.size()/2]<<" p95 "<<frameMs[size_t((frameMs.size()-1)*.95)]<<" n "<<frameMs.size()<<"\n";
                state.diagnostics<<"muted audio blocks "<<state.audio.blocks()<<" events "<<state.audio.soundEvents()<<"\n";break;}
        }
        state.tracer->finishWrites();
        if(replayEnd)state.diagnostics<<"timing init_seconds "<<std::chrono::duration<double>(playStart-initStart).count()
            <<" frames "<<frames<<" loop_and_flush_seconds "<<std::chrono::duration<double>(Clock::now()-playStart).count()<<"\n";
        DestroyWindow(state.window);CoUninitialize();return 0;
    }catch(const std::exception& e){
        if(test){std::ofstream out(testDir/L"error.txt");out<<e.what();}else MessageBoxA(state.window,e.what(),"DXR",MB_OK|MB_ICONERROR);
        return 1;
    }
}
