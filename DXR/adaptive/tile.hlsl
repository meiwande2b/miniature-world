// Estimate residual image error per 8x8 group. All lanes take the first four
// paths. Those paths count towards the final colour, including in dark tiles.
#ifndef TILE_FEATURES
#include "weights.hlsl"
#endif
groupshared float4 signalGroup[64],surfaceGroup[64],peaksGroup[64];
groupshared uint sampleLimit;
uint allocateSamples(uint lane,uint idx,float3 rgb,float low,float high,float4 gn,float4 material){
    float l=lum(rgb)*exposure;
    float y=l/(l+1.);
    float range=(high-low)*exposure/((1.+high*exposure)*(1.+low*exposure));
    float valid=gn.w<farAway?1.:0.;
    float nearD=valid*(8./(8.+gn.w));
    float moving=material.a>=4.?1.:0.;
    signalGroup[lane]=float4(y,y*y,range,range*range);
    surfaceGroup[lane]=float4(nearD,nearD*nearD,moving,(uint(material.a)&3)==2?1.:0.);
    peaksGroup[lane]=float4(range,y,1.-y,valid);
    [unroll]for(uint stride=32;stride>0;stride>>=1){
        GroupMemoryBarrierWithGroupSync();
        if(lane<stride){
            signalGroup[lane]+=signalGroup[lane+stride];
            surfaceGroup[lane]+=surfaceGroup[lane+stride];
            peaksGroup[lane]=max(peaksGroup[lane],peaksGroup[lane+stride]);
        }
    }
    if(lane==0){
        float4 a=signalGroup[0]/64.,b=surfaceGroup[0]/64.,c=peaksGroup[0];
        a.y=2.*sqrt(max(0.,a.y-a.x*a.x));a.w=sqrt(a.w);
        b.y=2.*sqrt(max(0.,b.y-b.x*b.x));
        c.z=max(0.,c.z+c.y-1.);
#ifdef TILE_FEATURES
        float v[12]={a.x,a.y,a.z,a.w,b.x,b.y,b.z,b.w,c.x,c.y,c.z,c.w};
        [unroll]for(uint j=0;j<4;j++){
            uint3 triplet=uint3(saturate(float3(v[3*j],v[3*j+1],v[3*j+2]))*255.+.5);
            outputPixels[idx+j]=triplet.x|(triplet.y<<8)|(triplet.z<<16)|0xff000000;
        }
        sampleLimit=totalSamples;
#else
        float risk=predictedError(a,b,c);  // display-referred RGB error at 12 spp
        float fraction=clamp(.20+.10*risk,.25,1.);
        const float lower=max(8.,.25*totalSamples);
        if(c.w==0.&&c.z<.018&&c.x<.012)sampleLimit=4;
        else sampleLimit=min(totalSamples,(uint)(4.*ceil(.25*max(lower,totalSamples*fraction))));
#endif
    }
    GroupMemoryBarrierWithGroupSync();
    return sampleLimit;
}
