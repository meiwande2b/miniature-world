// Reproject the last displayed game frame. Both inputs and neighbourhood
// clipping operate on linear radiance, before the display shoulder.
RWStructuredBuffer<float4> light : register(u0);
RWStructuredBuffer<float4> guide : register(u1);
RWStructuredBuffer<float4> material : register(u2);
RWStructuredBuffer<float4> oldLight : register(u3);
RWStructuredBuffer<float4> oldSurface : register(u4);
RWStructuredBuffer<float4> newLight : register(u5);
RWStructuredBuffer<float4> newSurface : register(u6);
RWStructuredBuffer<uint> outputPixels : register(u7);
struct View {float4 eye,forward,right,up;};
cbuffer Settings : register(b0) {
    View current,previous;
    uint width,height,valid,spp;
    float exposure,travel,bikeX,bikeZ;
    float oldX,oldZ,oldYaw,oldSpin,yaw,spin,groundDelta,ground;
};
float2 rotatePair(float2 v,float angle){
    float sn,cs;sincos(angle,sn,cs);return float2(cs*v.x-sn*v.y,sn*v.x+cs*v.y);
}
float3 lastBikePosition(float3 hit,uint group){
    float2 q=rotatePair(hit.xz-float2(bikeX,bikeZ),-yaw);
    if(group==2||group==3){
        float cx=group==2?1.20:-1.17;
        // Transform the hit around the axle in bike-space. The axle's current
        // world height is passed in the last scalar.
        float axisY=.722+ground;
        float2 back=rotatePair(float2(q.x-cx,hit.y-axisY),oldSpin-spin);
        q.x=cx+back.x;hit.y=axisY+back.y;
    }
    hit.xz=float2(oldX,oldZ)+rotatePair(q,oldYaw);hit.y+=groundDelta;
    return hit;
}
float2 oct(float3 n){
    n/=max(1.e-7,abs(n.x)+abs(n.y)+abs(n.z));
    return n.z<0?(1-abs(n.yx))*float2(n.x>=0?1:-1,n.y>=0?1:-1):n.xy;
}
float3 packDisplay(float3 c){
    c=max(0,c*exposure);float y=dot(c,float3(.2126,.7152,.0722));
    float m=y*(1+y/16.)/(1+y);c*=m/max(y,.00001);
    c=lerp(c,min(m,1).xxx,saturate((max(c.x,max(c.y,c.z))-1)*.53));
    return saturate(lerp(12.92*c,1.055*pow(max(0,c),1./2.4)-.055,step(.0031308,c)));
}
[numthreads(8,8,1)]
void main(uint3 tid:SV_DispatchThreadID){
    uint2 xy=tid.xy;if(xy.x>=width||xy.y>=height)return;
    uint i=xy.y*width+xy.x;
    if(valid>=2){
        float3 c=light[i].rgb;float count=spp;
        if(valid==3){
            float4 hist=oldLight[i];count=hist.a+spp;
            c=lerp(hist.rgb,c,float(spp)/count);
        }
        newLight[i]=float4(c,count);newSurface[i]=0;
        uint3 rgb=uint3(packDisplay(c)*255+.5);
        outputPixels[i]=rgb.x|(rgb.y<<8)|(rgb.z<<16)|0xff000000;
        return;
    }
    float4 g=guide[i];uint tag=uint(material[i].w),kind=tag&3,group=tag>>2;
    float2 norm=oct(g.xyz);
    float2 subpixel=spp<=3?float2((xy.x&1)?7./16:9./16,(xy.y&1)?11./16:5./16):.5.xx;
    float2 screen=(float2(xy)+subpixel)/float2(width,height)*2-1;
    float3 d=normalize(current.forward.xyz+current.right.xyz*screen.x*current.right.w-current.up.xyz*screen.y*current.up.w);
    float3 hit=current.eye.xyz+d*g.w;
    float3 priorHit=group?lastBikePosition(hit,group):hit;
    float3 fromOld=kind==3?d:priorHit-previous.eye.xyz;
    float z=dot(fromOld,previous.forward.xyz);
    float2 oldNdc=float2(dot(fromOld,previous.right.xyz)/previous.right.w,-dot(fromOld,previous.up.xyz)/previous.up.w)/max(z,.0001);
    float2 at=(oldNdc*.5+.5)*float2(width,height)-.5;
    if(spp<=3){
        int2 cell=int2(floor(at+.5));
        at+=.5-float2((cell.x&1)?7./16:9./16,(cell.y&1)?11./16:5./16);
    }
    float dist=length(fromOld),total=0,lengthSum=0;float3 last=0;
    if(valid&&z>0&&all(at>-.5)&&all(at<float2(width,height)-.5)){
        int2 base=int2(floor(at));float2 fracAt=frac(at);
        [unroll]for(int v=0;v<2;v++)[unroll]for(int u=0;u<2;u++){
            int2 k=clamp(base+int2(u,v),0,int2(width-1,height-1));uint j=k.y*width+k.x;
            float4 old=oldSurface[j];if(old.w!=tag)continue;
            if(kind!=3 && (abs(old.z-dist)>.014+.008*dist || length(old.xy-norm)>(kind==2?.09:group?.38:.23)))continue;
            float weight=(u?fracAt.x:1-fracAt.x)*(v?fracAt.y:1-fracAt.y);
            float4 h=oldLight[j];last+=weight*h.rgb;lengthSum+=weight*h.a;total+=weight;
        }
    }
    float3 c=light[i].rgb;float span=1;
    if(total>.2){
        last/=total;float3 lo=c,hi=c;
        [unroll]for(int v=-1;v<=1;v++)[unroll]for(int u=-1;u<=1;u++){
            int2 k=clamp(int2(xy)+int2(u,v),0,int2(width-1,height-1));uint j=k.y*width+k.x;
            if(material[j].w!=tag)continue;
            float3 l=light[j].rgb;lo=min(lo,l);hi=max(hi,l);
        }
        float3 slack=(hi-lo)*.12+.012;last=clamp(last,lo-slack,hi+slack);
        bool nearActor=abs(hit.x-bikeX)<2.1 && abs(hit.z-bikeZ)<.65 && hit.y>.045;
        float cap=group?5.:kind==2?2.4:kind==1?2.0:nearActor&&travel>.002?1.35:nearActor?2.8:9.;
        span=min(cap,1+lengthSum/total);
        c=lerp(c,last,(1-1/span)*saturate(total));
    }
    newLight[i]=float4(c,span);newSurface[i]=float4(norm,g.w,tag);
    uint3 rgb=uint3(packDisplay(c)*255+.5);
    outputPixels[i]=rgb.x|(rgb.y<<8)|(rgb.z<<16)|0xff000000;
}
