#pragma once
#include <mmsystem.h>
#include <atomic>
#include <mutex>
#include <thread>

class RiverAudio {
public:
    enum Sound {Bank,Paper,Bell,Stone,Chain,Wake,Count};
private:
    struct Voice {Sound id;unsigned sample=0,delay=0;float gain=1;};
    std::array<std::vector<short>,Count> clips;
    std::vector<Voice> voices;
    size_t bankPosition=0;
    std::mutex guard;
    std::atomic<bool> active=false,muted=false;
    std::atomic<unsigned> mixedBlocks=0,events=0;
    std::thread worker;
    HWAVEOUT device=nullptr;
    static constexpr int frames=768;
    std::array<std::array<short,2*frames>,4> pcm{};
    std::array<WAVEHDR,4> headers{};
    static std::vector<short> load(const fs::path& file){
        std::ifstream f(file,std::ios::binary);char header[12]{};
        if(!f.read(header,12)||memcmp(header,"RIFF",4)||memcmp(header+8,"WAVE",4))return {};
        bool formatOk=false;char tag[4];uint32_t n;
        while(f.read(tag,4)&&f.read(reinterpret_cast<char*>(&n),4)){
            if(n>(32u<<20))return {};
            if(!memcmp(tag,"fmt ",4)){
                if(n<16)return {};
                unsigned char format[16]{};f.read(reinterpret_cast<char*>(format),16);
                uint32_t rate;memcpy(&rate,format+4,4);formatOk=format[0]==1&&format[2]==2&&rate==48000&&format[14]==16;
                f.seekg(n-16+(n&1),std::ios::cur);
            }else if(!memcmp(tag,"data",4)){
                if(!formatOk||n%4)return {};std::vector<short> out(n/2);
                if(!f.read(reinterpret_cast<char*>(out.data()),n))return {};
                return out;
            }else f.seekg(n+(n&1),std::ios::cur);
        }return {};
    }
    bool deterministic=false;
    void fill(short* block,unsigned count=2*frames){
        std::array<float,3200> mixed{};
        std::lock_guard<std::mutex> lock(guard);
        const auto& bed=clips[Bank];
        if(!bed.empty())for(unsigned i=0;i<count;i++){mixed[i]=bed[bankPosition]*.74f;bankPosition=(bankPosition+1)%bed.size();}
        for(auto it=voices.begin();it!=voices.end();){
            unsigned offset=std::min(count,it->delay);it->delay-=offset;
            auto& clip=clips[it->id];unsigned n=std::min(count-offset,unsigned(clip.size())-it->sample);
            for(unsigned j=0;j<n;j++)mixed[offset+j]+=it->gain*clip[it->sample+j];
            it->sample+=n;if(it->sample>=clip.size())it=voices.erase(it);else ++it;
        }
        mixedBlocks++;bool quiet=muted.load();
        for(size_t j=0;j<count;j++)block[j]=quiet?0:short(std::clamp(mixed[j],-32000.f,32000.f));
    }
public:
    unsigned blocks()const{return mixedBlocks.load();}
    unsigned soundEvents()const{return events.load();}
    void writeReplayFrame(std::ofstream& stream){
        std::array<short,3200> samples{};
        fill(samples.data(),unsigned(samples.size()));
        stream.write(reinterpret_cast<const char*>(samples.data()),sizeof(samples));
        if(!stream)throw std::runtime_error("Cannot write replay audio");
    }
    void open(const fs::path& directory,bool quiet=false,bool frameClock=false){
        deterministic=frameClock;muted=quiet&&!frameClock;
        const wchar_t* names[]={L"河岸.wav",L"信封.wav",L"签收铃.wav",L"落水.wav",L"链轮.wav",L"轮浪.wav"};
        for(int i=0;i<Count;i++)clips[i]=load(directory/names[i]);
        if(deterministic)return;
        WAVEFORMATEX format{WAVE_FORMAT_PCM,2,48000,192000,4,16,0};
        if(clips[Bank].empty()||waveOutOpen(&device,WAVE_MAPPER,&format,0,0,CALLBACK_NULL)!=MMSYSERR_NOERROR){device=nullptr;return;}
        for(size_t i=0;i<headers.size();i++){
            auto& h=headers[i];h.lpData=reinterpret_cast<char*>(pcm[i].data());h.dwBufferLength=sizeof(pcm[i]);
            if(waveOutPrepareHeader(device,&h,sizeof(h))!=MMSYSERR_NOERROR){close();return;}
            fill(pcm[i].data());waveOutWrite(device,&h,sizeof(h));
        }
        active=true;worker=std::thread([this](){
            while(active){for(size_t i=0;i<headers.size();i++)if(headers[i].dwFlags&WHDR_DONE){
                fill(pcm[i].data());waveOutWrite(device,&headers[i],sizeof(WAVEHDR));
            }Sleep(3);}
        });
    }
    void play(Sound sound,float gain=1,float delay=0){
        if((!active&&!deterministic)||clips[sound].empty())return;
        std::lock_guard<std::mutex> lock(guard);
        if(voices.size()<24){voices.push_back({sound,0,2*unsigned(delay*48000),gain});events++;}
    }
    bool toggle(){bool next=!muted.load();muted=next;return next;}
    void clear(){std::lock_guard<std::mutex> lock(guard);voices.clear();}
    void close(){
        active=false;if(worker.joinable())worker.join();if(!device)return;
        waveOutReset(device);
        for(auto& h:headers)if(h.dwFlags&WHDR_PREPARED)waveOutUnprepareHeader(device,&h,sizeof(h));
        waveOutClose(device);device=nullptr;
    }
    ~RiverAudio(){close();}
};
