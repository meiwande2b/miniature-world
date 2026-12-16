struct LightRecord {
    float3 p;float radius;float3 le;uint parent;
    float4 gainCurve;float style;float3 padding;
};
StructuredBuffer<LightRecord> localLights : register(t5);
struct Globe {float3 p;float radius;float3 le;float style;};
Globe globe(uint i){
    LightRecord l=localLights[i];Globe s;s.p=l.p;s.radius=l.radius;s.le=l.le;s.style=l.style;
    float4 curve=l.gainCurve;
    if(live==0&&curve.y>curve.x)
        s.le*=lerp(curve.z,curve.w,smoothstep(curve.x,curve.y,seconds));
    return s;
}
float3 paperRadiance(Globe lamp,float3 position){
    if(lamp.style<.5)return lamp.le;
    float3 u=normalize(position-lamp.p);float belly=1-u.y*u.y;
    float rings=.90+.10*cos(2*pi*(u.y*11.+.035*sin(u.x*13.)));
    float fibre=.96+.04*stoneNoise(position*210.);
    return lamp.le*(.43+.57*belly)*rings*fibre*float3(1,.61+.39*belly,.39+.61*belly);
}
float3 emittedLight(Hit h){
    if(h.m.kind==13 && (uint)h.m.spare<lightCount)return paperRadiance(globe((uint)h.m.spare),h.p);
    return h.m.base*h.m.emission;
}
float3 sampleLocalEmitter(Hit h,float3 v,float3 n,inout uint rng){
    if(lightCount==0)return 0;
    float total=0;
    [loop]for(uint i=0;i<lightCount;i++){
        Globe s=globe(i);float3 q=s.p-h.p;
        total+=dot(s.le,float3(.2126,.7152,.0722))*s.radius*s.radius/max(dot(q,q),s.radius*s.radius);
    }
    if(total<=0)return 0;
    float pick=rand1(rng)*total,chosenWeight=0;uint chosen=0;
    [loop]for(uint j=0;j<lightCount;j++){
        Globe s=globe(j);float3 q=s.p-h.p;
        float w=dot(s.le,float3(.2126,.7152,.0722))*s.radius*s.radius/max(dot(q,q),s.radius*s.radius);
        if(w>0){chosen=j;chosenWeight=w;}if(pick<w)break;pick-=w;
    }
    Globe lamp=globe(chosen);float3 delta=lamp.p-h.p;
    float dist=length(delta);if(dist<=lamp.radius)return 0;
    float3 axis=delta/dist;float rr=lamp.radius*lamp.radius/(dist*dist);
    float oneMinus=rr/(1+sqrt(saturate(1-rr)));
    float2 uv=rand2(rng);float c=1-uv.x*oneMinus,a=2*pi*uv.y;
    float3 d=local(axis,float3(sqrt(saturate(1-c*c))*float2(cos(a),sin(a)),c));
    float cosine=dot(n,d);if(cosine<=0)return 0;
    float along=dot(d,delta),t=along-sqrt(max(0,lamp.radius*lamp.radius-dot(delta,delta)+along*along));
    if(blocked(offsetRay(h,d),d,t))return 0;
    float pdf;float3 f=brdf(h.m,n,v,d,pdf);
    float3 intensity=paperRadiance(lamp,h.p+d*t);
    if(h.p.y<.055)intensity*=exp(-max(0,.06-h.p.y)/max(.15,d.y)*float3(.85,.31,.24));
    return intensity*f*cosine*(2*pi*oneMinus)*total/max(1.e-9,chosenWeight);
}
