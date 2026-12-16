#pragma once
#include <array>
#include <algorithm>
#include <cmath>
#include <cstring>
#include <limits>
#include <vector>

struct SweepBox {
    float lo[3], hi[3];
    SweepBox(){
        for(int a=0;a<3;a++){lo[a]=std::numeric_limits<float>::max();hi[a]=-lo[a];}
    }
    void include(const float* vertex){
        for(int a=0;a<3;a++){lo[a]=std::min(lo[a],vertex[a]);hi[a]=std::max(hi[a],vertex[a]);}
    }
    void addPose(const SweepBox& local,const float* matrix){
        // Evaluate in double, then pad outwards for GPU transform/intersection roundoff.
        for(int a=0;a<3;a++){
            double minimum=matrix[4*a+3],maximum=minimum;
            for(int b=0;b<3;b++){
                double x=double(matrix[4*a+b])*local.lo[b],y=double(matrix[4*a+b])*local.hi[b];
                minimum+=std::min(x,y);maximum+=std::max(x,y);
            }
            double pad=.002+1.e-5*std::max(std::abs(minimum),std::abs(maximum));
            lo[a]=std::min(lo[a],float(minimum-pad));hi[a]=std::max(hi[a],float(maximum+pad));
        }
    }
};
inline unsigned shutterPhases(unsigned frame,unsigned spp){
    return spp>=24 && spp%3==0 && frame<6240 ? 3 : 1;
}
inline size_t poseIndex(unsigned frame,unsigned phase){
    return phase ? 6245ull+size_t(frame)*2+phase-1 : frame;
}
inline std::vector<SweepBox> triangleCells(const char* mesh,unsigned count){
    // Partition by triangle centroid, then enclose all three vertices of every triangle.
    const int div[3]={6,3,6};
    SweepBox extent;
    for(unsigned j=0;j<count;j++)extent.include(reinterpret_cast<const float*>(mesh+j*36ull));
    std::array<SweepBox,108> cells;
    for(unsigned j=0;j<count;j+=3){
        auto p=reinterpret_cast<const float*>(mesh+j*36ull);int index=0;
        for(int a=0;a<3;a++){
            double center=(double(p[a])+p[9+a]+p[18+a])/3;
            double span=double(extent.hi[a])-extent.lo[a];
            int bin=span>0?int((center-extent.lo[a])*div[a]/span):0;
            index=index*div[a]+std::clamp(bin,0,div[a]-1);
        }
        for(int v=0;v<3;v++)cells[index].include(p+9*v);
    }
    std::vector<SweepBox> result;
    for(auto& cell:cells)if(cell.hi[0]>=cell.lo[0])result.push_back(cell);
    return result;
}
inline std::vector<SweepBox> movingVolumes(const std::vector<char>& model,
        const unsigned* counts,unsigned groups,const std::vector<char>& anim,
        unsigned first,unsigned count,unsigned step,unsigned spp){
    const size_t poseBytes=size_t(groups)*48;
    std::vector<const char*> poses;
    for(unsigned k=0;k<count;k++){
        unsigned frame=first+k*step;
        for(unsigned phase=0;phase<shutterPhases(frame,spp);phase++){
            size_t i=poseIndex(frame,phase);
            if(i>=anim.size()/poseBytes)throw std::runtime_error("Missing shutter pose");
            poses.push_back(anim.data()+i*poseBytes);
        }
    }
    std::vector<SweepBox> result;
    size_t offset=0;
    for(unsigned g=0;g<groups;g++){
        const size_t vertexStart=offset;
        offset+=counts[g+1];
        if(std::none_of(poses.begin()+1,poses.end(),[&](const char* pose){
            return std::memcmp(poses.front()+g*48,pose+g*48,48)!=0;
        }))continue;
        auto cells=triangleCells(model.data()+vertexStart*36,counts[g+1]);
        // Short sweeps enclose arcs without filling the whole area inside the orbit.
        const size_t posesPerWindow=48;
        for(size_t i=0;i<poses.size();i+=posesPerWindow){
            size_t start=result.size();result.resize(start+cells.size());
            for(size_t t=i;t<std::min(i+posesPerWindow,poses.size());t++){
                const float* transform=reinterpret_cast<const float*>(poses[t]+g*48);
                for(size_t j=0;j<cells.size();j++)result[start+j].addPose(cells[j],transform);
            }
        }
    }
    return result;
}

