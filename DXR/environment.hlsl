ByteAddressBuffer dome : register(t4);
float2 domeUV(float3 d){return float2(frac(atan2(d.z,d.x)/(2*pi)+.5),acos(clamp(d.y,-1,1))/pi);}
float3 domeDirection(float2 uv){float a=(uv.x-.5)*2*pi,t=uv.y*pi;return float3(cos(a)*sin(t),cos(t),sin(a)*sin(t));}
float3 decodeRGBE(uint v){uint e=v>>24;return e?float3(v&255,(v>>8)&255,(v>>16)&255)*exp2(int(e)-136):0;}
float3 daylight(float3 d,uint lod){
    uint4 shape=dome.Load4(0);uint w=shape.x,h=shape.y,offset=dome.Load(16);
    for(uint i=0;i<lod;i++){offset+=4*w*h;w>>=1;h>>=1;}
    float2 p=domeUV(d)*float2(w,h)-.5,fr=frac(p);int2 ij=int2(floor(p));float3 color=0;
    [unroll]for(int y=0;y<2;y++)[unroll]for(int x=0;x<2;x++){
        uint j=clamp(ij.y+y,0,int(h)-1)*w+((ij.x+x+int(w))&(w-1));
        color+=decodeRGBE(dome.Load(offset+j*4))*(x?fr.x:1-fr.x)*(y?fr.y:1-fr.y);
    }
    return color;
}
float domePdf(float3 d){
    uint4 s=dome.Load4(0);uint2 cell=min(uint2(domeUV(d)*s.zw),s.zw-1);
    return asfloat(dome.Load(dome.Load(20)+12*(cell.y*s.z+cell.x)+8));
}
float3 sampleDome(inout uint rng,out float pdf){
    uint4 s=dome.Load4(0);uint base=dome.Load(20);uint i=min(uint(rand1(rng)*s.z*s.w),s.z*s.w-1);
    if(rand1(rng)>asfloat(dome.Load(base+i*12)))i=dome.Load(base+i*12+4);
    float2 u=rand2(rng);uint row=i/s.z;
    float theta=acos(lerp(cos(row*pi/s.w),cos((row+1)*pi/s.w),u.y));
    pdf=asfloat(dome.Load(base+i*12+8));return domeDirection(float2((i%s.z+u.x)/s.z,theta/pi));
}
