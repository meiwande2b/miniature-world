// CPU fallback-free inner loop for the existing two-weight miniature crowd format.
// ABI v1. No callbacks, no allocation and no I/O. Input buffers are read only.
#include <cstdint>
#include <cmath>
#include <algorithm>
#include <immintrin.h>
#if defined(_WIN32)
#define EXPORT extern "C" __declspec(dllexport)
#else
#define EXPORT extern "C"
#endif

// Preserve the pairwise float32 reduction order of NumPy's 4-column einsum.
inline __m128 apply(const float* m, __m128 vertex) {
    const auto x = _mm_mul_ps(_mm_loadu_ps(m), vertex);
    const auto y = _mm_mul_ps(_mm_loadu_ps(m+4), vertex);
    const auto z = _mm_mul_ps(_mm_loadu_ps(m+8), vertex);
    // SSE2 only: transpose the multiply lanes and sum pairs.
    auto a=x,b=y,c=z,d=_mm_setzero_ps();
    _MM_TRANSPOSE4_PS(a,b,c,d);
    return _mm_add_ps(_mm_add_ps(a,b),_mm_add_ps(c,d));
}
EXPORT int miniature_skin_v1(const float* rest, const float* poses,
    const std::int32_t* first,const std::int32_t* second,const float* weight,
    const std::int32_t* offsets, int count,int actors,int bones,float* output) {
    if (!rest||!poses||!offsets||!first||!second||!weight||!output||actors<1||bones<1||
        count<actors||offsets[0]!=0||offsets[actors]!=count||bones>4096||actors>100000||count>10000000)
        return 1;
    for (int j=0;j<actors;++j) {
        const int start=offsets[j],end=offsets[j+1];
        if (start<0||end<=start||end>count) return 2;
        float low=1.0e30f;
        for (int i=start;i<end;++i) {
            const auto a=first[i],b=second[i];
            if (unsigned(a)>=unsigned(actors*bones)||unsigned(b)>=unsigned(actors*bones))return 3;
            const __m128 p=_mm_loadu_ps(rest+i*4);
            auto xyz=apply(poses+std::size_t(a)*12,p);
            if (a!=b && weight[i]>.0001f) {
                const auto other=apply(poses+std::size_t(b)*12,p);
                xyz=_mm_add_ps(xyz,_mm_mul_ps(_mm_sub_ps(other,xyz),_mm_set1_ps(weight[i])));
            }
            alignas(16) float q[4];
            _mm_store_ps(q,xyz);
            if (!(std::isfinite(q[0])&&std::isfinite(q[1])&&std::isfinite(q[2])))return 4;
            output[3*i]=q[0];output[3*i+1]=q[1];output[3*i+2]=q[2];
            low=std::min(low,q[2]);
        }
        const float lift=std::max(.003f+poses[std::size_t(j)*bones*12+11]-low,0.0f);
        if (lift>0.f)for (int i=start;i<end;++i)output[3*i+2]+=lift;
    }
    return 0;
}
