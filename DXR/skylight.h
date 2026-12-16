#pragma once
// Integrate the actual environment over solid angle. A nine-term cosine-
// convolved SH irradiance field is sufficient for the live diffuse bounce.
inline void addDiffuseSky(std::vector<char>& bytes){
    uint32_t header[8];memcpy(header,bytes.data(),sizeof(header));
    unsigned w=header[0],h=header[1];size_t offset=header[4];
    if(header[7]||w<2||h!=w/2)return;
    while(w>256){offset+=size_t(w)*h*4;w/=2;h/=2;}
    if(offset+size_t(w)*h*4>bytes.size())throw std::runtime_error("Invalid environment mip chain");
    constexpr double pi=3.141592653589793;
    double coefficients[9][3]{};
    for(unsigned row=0;row<h;row++){
        double t=pi*(row+.5)/h,y=std::cos(t),ring=std::sin(t);
        double solid=2*pi/w*(std::cos(pi*row/h)-std::cos(pi*(row+1)/h));
        for(unsigned col=0;col<w;col++){
            double a=2*pi*((col+.5)/w-.5),x=ring*std::cos(a),z=ring*std::sin(a);
            double basis[]={.282095,.488603*y,.488603*z,.488603*x,1.092548*x*y,
                1.092548*y*z,.315392*(3*z*z-1),1.092548*x*z,.546274*(x*x-y*y)};
            const auto* texel=reinterpret_cast<const unsigned char*>(bytes.data()+offset+4*(row*w+col));
            double scale=texel[3]?std::ldexp(1.,int(texel[3])-136):0;
            for(int i=0;i<9;i++)for(int c=0;c<3;c++)coefficients[i][c]+=basis[i]*solid*scale*texel[c];
        }
    }
    uint32_t at=uint32_t(bytes.size());memcpy(bytes.data()+28,&at,4);
    for(int i=0;i<9;i++)for(int c=0;c<3;c++){
        float value=float(coefficients[i][c]*(i==0?1:i<4?2./3:.25));
        const char* raw=reinterpret_cast<const char*>(&value);bytes.insert(bytes.end(),raw,raw+4);
    }
}
