float3 diffuseSky(float3 n){
    uint addr=dome.Load(28);
    float b[]={.282095,.488603*n.y,.488603*n.z,.488603*n.x,1.092548*n.x*n.y,
        1.092548*n.y*n.z,.315392*(3*n.z*n.z-1),1.092548*n.x*n.z,.546274*(n.x*n.x-n.y*n.y)};
    float3 e=0;[unroll]for(int i=0;i<9;i++)e+=b[i]*asfloat(dome.Load3(addr+i*12));
    return duskGrade(max(0,e));
}
float3 farBank(float3 p,float3 d){
    float a=dot(d.xz,d.xz),b=dot(p.xz,d.xz);
    float t=(-b+sqrt(max(0.,b*b+a*(165.*165.-dot(p.xz,p.xz)))))/max(.000001,a);
    if(t<=0)return duskGrade(daylight(d,0));
    return duskGrade(daylight(normalize(lerp(normalize(p+t*d-float3(0,.06,0)),d,smoothstep(.35,.65,d.y))),0));
}
float3 gameLamp(Hit h,float3 v,float3 n,inout uint rng){
    float3 indirect=diffuseSky(n);
    float3 ao=cosineDir(n,rand2(rng));
    if(blocked(offsetRay(h,ao),ao,.8))indirect*=.55;
    float3 l=sunDir();float2 u=rand2(rng);
    float c=lerp(sunRadiusCos(),1,u.x),a=2*pi*u.y;
    l=local(l,float3(sqrt(saturate(1-c*c))*float2(cos(a),sin(a)),c));
    bool wet=(h.m.kind==7||h.m.kind==8)&&h.p.y<.055;
    float3 direct=0;
    if(wet){
        float3 refracted=-refract(-l,float3(0,1,0),1/1.333);
        direct=h.m.base/pi*irradianceAtBed(h.p)*keyEnergy()*max(0,dot(n,refracted))/max(.2,refracted.y);
        direct*=exp(-max(0,.06-h.p.y)/max(.2,refracted.y)*riverExtinction);
    }else if(dot(n,l)>0&&!blocked(offsetRay(h,l),l,farAway)){
        float ignored;direct=brdf(h.m,n,v,l,ignored)*keyEnergy()*dot(n,l);
    }
    if(lightCount>0&&h.m.kind!=13)direct+=sampleLocalEmitter(h,v,n,rng);
    return direct+indirect*h.m.base*(1-h.m.metal)*.96+emittedLight(h);
}
float3 waterTrans(float dist){return exp(-dist*riverExtinction);}
float dielec(float ci,bool inside,out float eta){
    eta=inside?1.333:1./1.333;float st=eta*eta*(1-ci*ci);
    if(st>=1)return 1;
    float ct=sqrt(saturate(1-st)),rs=(eta*ci-ct)/max(.00001,eta*ci+ct),rp=(ci-eta*ct)/max(.00001,ci+eta*ct);
    return saturate(.5*(rs*rs+rp*rp));
}
// Sample what a thin splash actually reflects. Downward-facing facets can see
// the bed through the river as well as the bicycle and the reflected shore.
float3 solidReturn(float3 p,float3 d,float3 fallback,out float distance){
    RayDesc ray={p,epsilon,d,farAway};RayQuery<RAY_FLAG_FORCE_OPAQUE> q;
    q.TraceRayInline(world,RAY_FLAG_NONE,mask()&19,ray);while(q.Proceed()){}
    distance=0;
    if(q.CommittedStatus()!=COMMITTED_TRIANGLE_HIT)return fallback;
    distance=q.CommittedRayT();uint i=3*(q.CommittedInstanceID()+q.CommittedPrimitiveIndex());
    Vertex a=vertices[i],b=vertices[i+1],c=vertices[i+2];
    float2 uv=q.CommittedTriangleBarycentrics();float3 w=float3(1-uv.x-uv.y,uv);
    float3 n=normalize(mul((float3x3)q.CommittedObjectToWorld3x4(),w.x*a.n+w.y*b.n+w.z*c.n));
    n=faceforward(n,d,n);Material m=materials[a.material];float3 pos=p+d*distance;
    landscapeMaterial(m,pos,n);
    return m.base*(diffuseSky(n)+keyEnergy()*saturate(dot(n,sunDir()))/pi)+m.base*m.emission;
}
float3 sheetReflection(Hit sheet,float3 l){
    float3 origin=offsetRay(sheet,l),sky=farBank(origin,l);
    float dist=0;float3 scene=solidReturn(origin,l,sky,dist);
    if(l.y>=-.006)return scene;
    float surface=interfaceHeight(origin.xz);
    float waterT=(surface-origin.y)/l.y;
    if(waterT<=0||(dist>0&&dist<waterT))return scene;
    float3 at=origin+waterT*l;
    float2 e=float2(.045,0);
    float3 n=normalize(float3(interfaceHeight(at.xz-e.xy)-interfaceHeight(at.xz+e.xy),2*e.x,
                                interfaceHeight(at.xz-e.yx)-interfaceHeight(at.xz+e.yx)));
    n=faceforward(n,l,n);float eta,F=dielec(saturate(dot(-l,n)),false,eta);
    float3 reflected=reflect(l,n),bedDir=refract(l,n,eta);
    float3 bed=solidReturn(at-n*epsilon,bedDir,riverHaze,dist);
    return lerp(lerp(riverHaze,bed,waterTrans(dist)),farBank(at,reflected),F);
}
float3 gamePath(float3 p,float3 d,bool inside,Hit hit,inout uint rng){
    float3 sum=0,weight=1;int sheetLayers=0;
    [loop]for(int depth=0;depth<4;depth++){
        if(!hit.type){sum+=weight*(inside?riverHaze:farBank(p,d));break;}
        if(inside){float3 tr=waterTrans(hit.t);sum+=weight*(1-tr)*riverHaze;weight*=tr;}
        float3 n=dot(d,hit.n)<0?hit.n:-hit.n;
        if(hit.type==4){
            // Optically thin, two-interface sheet. The ray leaves back into air.
            float F=.026+.974*pow(1-saturate(dot(-d,n)),5);
            float R=hit.m.kind*2*F/(1+F),bubbles=hit.m.kind*(.008+.67*hit.m.spare);
            float3 l=reflect(d,n);
            float3 mirror=R>.015&&depth<=1?sheetReflection(hit,l):farBank(hit.p,l);
            // The small sun glint follows the local sheet angle as the rim folds.
            float gloss=smoothstep(.9968,.9998,dot(l,sunDir()));
            mirror+=keyEnergy()*gloss*.95;
            sum+=weight*(R*mirror+(1-R)*bubbles*
                (.94*diffuseSky(float3(0,1,0))+.27*keyEnergy()*(.4+.6*saturate(dot(n,sunDir())))));
            weight*=(1-R)*(1-bubbles);
            p=offsetRay(hit,d);hit=intersect(p,d);if(++sheetLayers<=6)depth--;continue;
        }
        if(hit.type==3&&hit.m.spare>0){
            float3 scatter=.65*(diffuseSky(n)+keyEnergy()*saturate(dot(n,sunDir()))/pi);
            sum+=weight*hit.m.spare*scatter;weight*=1-hit.m.spare;
        }
        if(hit.type==2||hit.type==3){
            float eta,F=dielec(saturate(dot(-d,n)),inside,eta);
            if(rand1(rng)<F)d=reflect(d,n);else{d=refract(d,n,eta);inside=!inside;}
        }else{
            sum+=weight*gameLamp(hit,-d,n,rng);
            float3 factor=fres(lerp(.04.xxx,hit.m.base,hit.m.metal),saturate(dot(n,-d)));
            if(hit.m.metal>.38 || (hit.m.rough<.26&&depth==0)){
                weight*=factor;d=glossyDirection(n,-d,hit.m.rough,rand2(rng));
                if(dot(d,n)<=0)break;
            }else break;
        }
        p=offsetRay(hit,d);d=normalize(d);hit=intersect(p,d);
    }
    return sum;
}
float3 shadeGameHit(float3 p,float3 d,Hit h,inout uint rng){
    bool inside=p.y<.24&&p.y<interfaceHeight(p.xz);
    if(h.type!=2)return gamePath(p,d,inside,h,rng);
    float3 n=dot(h.n,d)<0?h.n:-h.n;float eta,F=dielec(saturate(dot(-d,n)),inside,eta);
    float3 rd=reflect(d,n),origin=offsetRay(h,rd);
    float3 c=F*gamePath(origin,rd,inside,intersect(origin,rd),rng);
    if(F<1){
        float3 td=normalize(refract(d,n,eta));origin=offsetRay(h,td);
        c+=(1-F)*gamePath(origin,td,!inside,intersect(origin,td),rng);
    }
    if(h.m.spare>.001)c=lerp(c,float3(.67,.76,.74)*(diffuseSky(n)+keyEnergy()*max(0,dot(n,sunDir()))/pi),h.m.spare);
    if(inside){float3 tr=waterTrans(h.t);c=c*tr+(1-tr)*riverHaze;}
    return c;
}
float3 traceGame(float3 p,float3 d,inout uint rng){return shadeGameHit(p,d,intersect(p,d),rng);}
