RWStructuredBuffer<uint> scene : register(u0);
RWStructuredBuffer<uint> display : register(u1);
cbuffer Viewport : register(b0) { uint2 sourceSize,targetSize;uint stride; };
float3 readPixel(int2 at){
    at=clamp(at,0,int2(sourceSize)-1);
    uint v=scene[at.y*sourceSize.x+at.x];
    float3 c=float3(v&255,(v>>8)&255,(v>>16)&255)/255.;
    return c*c;
}
float cubic(float x){
    x=abs(x);
    if(x<1)return (1.5*x-2.5)*x*x+1;
    return x<2?((-.5*x+2.5)*x-4)*x+2:0;
}
[numthreads(8,8,1)]
void main(uint3 id:SV_DispatchThreadID){
    if(any(id.xy>=targetSize))return;
    float2 scale=float2(sourceSize)/targetSize;
    float2 at=(float2(id.xy)+.5)*scale-.5;
    float3 color=0;float weight=0;
    if(max(scale.x,scale.y)>2){
        [unroll]for(int y=0;y<4;y++)[unroll]for(int x=0;x<4;x++)
            color+=readPixel(int2(floor(at+.5+((float2(x,y)+.5)/4-.5)*scale)));
        color/=16;
    }else{
        int2 begin=int2(floor(at))-1;
        [unroll]for(int y=0;y<4;y++)[unroll]for(int x=0;x<4;x++){
            int2 k=begin+int2(x,y);
            float2 coverage=max(0.,min(k+.5,at+.5*scale)-max(k-.5,at-.5*scale));
            float w=(scale.x>1?coverage.x:cubic(at.x-k.x))*(scale.y>1?coverage.y:cubic(at.y-k.y));
            color+=w*readPixel(k);weight+=w;
        }
        color/=max(weight,.0001);
    }
    uint3 rgb=uint3(sqrt(saturate(color))*255+.5);
    display[id.y*stride+id.x]=rgb.x|(rgb.y<<8)|(rgb.z<<16)|0xff000000;
}
