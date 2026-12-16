#pragma once
// Private buffers for the optional cinema integrator. No change to the
// default frame format, scene units, animation source or acceleration data.
#include "cinema_vectors.h"
#include <limits>
#include <sstream>
#include <iomanip>
struct CinemaPass {
    using Block = std::array<float, 4>;
    static constexpr u32 stripes = 512, counters = 16, stBytes = stripes * counters * sizeof(u32);
    Store tables, lightingGPU, statsOut;
    u32 transparentBegin = 0;
    Buffer samples, photons, stats;
    u32 side = 0, allocated = 0;
    std::vector<Block> data;
    static u32 photonWidth(const Packet& h) { return h.p[2][2] > .018f && !(h.options & 128u) ? h.width : 0; }
    static double area(const Vertex& a, const Vertex& b, const Vertex& c) {
        float p[3], q[3];
        for (int i = 0; i < 3; i++) {
            p[i] = b.p[i] - a.p[i];
            q[i] = c.p[i] - a.p[i];
        }
        const double x = p[1] * q[2] - p[2] * q[1], y = p[2] * q[0] - p[0] * q[2],
                     z = p[0] * q[1] - p[1] * q[0];
        return .5 * std::sqrt(x * x + y * y + z * z);
    }
    static float brightness(u32 c) {
        if (c & 0x80000000u)
            return 0;
        auto q = [&](int i) {
            float v = float((c >> i) & 1023u) * (2.f / 1023.f);
            return v * v;
        };
        return .2126f * q(0) + .7152f * q(10) + .0722f * q(20);
    }
    void prepare(DXRDevice& gpu, const Packet& h, const std::vector<Vertex>& v, const std::vector<u32>& idx) {
        if (!samples) {
            std::vector<u32> matrix(192 * 1024);
            for (u32 n = 0; n < 1024; n++)
                for (u32 d = 0; d < 192; d++) {
                    unsigned gray = n ^ (n >> 1), word = 0;
                    for (u32 bit = 0; bit < 10; ++bit)
                        if (gray & (1u << bit))
                            word ^= directions[d][bit];
                    matrix[n * 192 + d] = word << 22;
                }
            samples = gpu.upload(matrix.data(), matrix.size() * 4);
            stats = gpu.storage(stBytes);
            statsOut.reserve(gpu, stBytes, D3D12_HEAP_TYPE_READBACK);
        }
        data.assign(4, Block{});
        float xmin = 10001, xmax = -10001, ymin = 10001, ymax = -10001, zmin = 10001, zmax = -10001;
        double power = 0;
        transparentBegin = h.indices;
        for (u32 k = 0; k < h.indices; k += 3) {
            const auto& a = v[idx[k]];
            u32 kind = a.surface >> 28;
            if (transparentBegin == h.indices && (kind == 2 || kind == 3 || kind == 5 || kind == 6))
                transparentBegin = k;
            if (kind == 2) {
                for (u32 j = 0; j < 3; j++) {
                    auto p = v[idx[k + j]].p;
                    xmin = std::min(xmin, p[0]);
                    xmax = std::max(xmax, p[0]);
                    ymin = std::min(ymin, p[1]);
                    ymax = std::max(ymax, p[1]);
                    zmin = std::min(zmin, p[2]);
                    zmax = std::max(zmax, p[2]);
                }
                continue;
            }
            // Emissive solid triangles are sampled in proportion to power.
            // Other role IDs may use the same bytes for UVs or foam.
            if (kind != 0 || !(a.surface & 0x0fff0000u))
                continue;
            const auto& b = v[idx[k + 1]];
            const auto& c = v[idx[k + 2]];
            float e = float((a.surface >> 16) & 4095u) * (8.f / 4095.f);
            float radiance = (brightness(a.rgb) + brightness(b.rgb) + brightness(c.rgb)) * (e * e / 3.f);
            if (radiance <= .00001f)
                continue;
            const double mass = area(a, b, c) * double(radiance);
            if (mass < 1.e-12)
                continue;
            power += mass;
            data.push_back({float(k / 3), float(power), radiance, 0});
        }
        if (power > 0) {
            for (size_t i = 4; i < data.size(); i++) {
                data[i][1] /= float(power);
                data[i][2] /= float(power);
            }
            data.back()[1] = 1;
        }
        side = 0;
        if (xmax > xmin + .0001f && ymax > ymin + .0001f && photonWidth(h)) {
            side = h.width < 768 ? 256 : (h.width < 2304 ? 512 : 768);
            float mx = .11f * (xmax - xmin) + .12f, my = .11f * (ymax - ymin) + .12f;
            data[1] = {xmin - mx, ymin - my, xmax + mx, ymax + my};
            data[2] = {zmin, zmax, xmax - xmin, ymax - ymin};
        }
        data[0] = {float(data.size() - 4), float(power), float(side), float(side * 2)};
        // An exact inverse-CDF search. Column w is a conservative lower
        // bound at each power-of-two bin. No sample draws or weights change.
        const u32 lights = u32(data.size() - 4);
        u32 bins = 0;
        if (lights >= 16) {
            bins = 1;
            while ((bins << 1) <= lights && bins < 16384)
                bins <<= 1;
            u32 first = 0;
            for (u32 i = 0; i < bins; i++) {
                float cut = float(i) / float(bins);
                while (first + 1 < lights && data[first + 4][1] <= cut)
                    first++;
                data[i + 4][3] = float(first);
            }
        }
        data[3] = {float(transparentBegin / 3), float(bins), 0, 0};
        // Random light-table reads belong in device memory, not the upload
        // heap. Stage this copy alongside vertex/index uploads, without a fence.
        const auto read = D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE;
        const auto write = D3D12_RESOURCE_STATE_COPY_DEST;
        const size_t bytes = data.size() * sizeof(Block);
        tables.put(gpu, data.data(), bytes);
        if (!lightingGPU.reserve(gpu, bytes, D3D12_HEAP_TYPE_DEFAULT))
            gpu.transition(lightingGPU.value, read, write);
        gpu.list->CopyBufferRegion(lightingGPU.value.Get(), 0, tables.value.Get(), 0, bytes);
        gpu.transition(lightingGPU.value, write, read);
        u32 need = std::max(1u, side * side);
        if (need > allocated) {
            photons = gpu.storage(UINT64(need) * 16);
            allocated = need;
        }
    }
    void bind(ID3D12GraphicsCommandList4* c) const {
        c->SetComputeRootShaderResourceView(11, lightingGPU.value->GetGPUVirtualAddress());
        c->SetComputeRootShaderResourceView(12, samples->GetGPUVirtualAddress());
        c->SetComputeRootUnorderedAccessView(13, photons->GetGPUVirtualAddress());
        c->SetComputeRootUnorderedAccessView(14, stats->GetGPUVirtualAddress());
    }
    void finish(DXRDevice& gpu) {
        auto s = D3D12_RESOURCE_STATE_UNORDERED_ACCESS, t = D3D12_RESOURCE_STATE_COPY_SOURCE;
        gpu.transition(stats, s, t);
        gpu.list->CopyBufferRegion(statsOut.value.Get(), 0, stats.Get(), 0, stBytes);
        gpu.transition(stats, t, s);
    }
    std::string report(const Packet& h, u32 depth, u32 pieces, double seconds) const {
        void* from = nullptr;
        D3D12_RANGE r{0, stBytes}, none{};
        check(statsOut.value->Map(0, &r, &from), "Read cinema counters");
        uint64_t x[counters]{};
        for (u32 i = 0; i < stripes * counters; i++)
            x[i % counters] += static_cast<const u32*>(from)[i];
        statsOut.value->Unmap(0, &none);
        std::ostringstream line;
        line << "CINEMA {\"frame\":" << int(h.p[13][0]) << ",\"pixels\":" << uint64_t(h.width) * h.height
             << ",\"limit\":" << h.spp << ",\"depthLimit\":" << depth << ",\"slices\":" << pieces
             << ",\"paths\":" << x[0] << ",\"segments\":" << x[1] << ",\"shadow\":" << x[2]
             << ",\"skin\":" << x[3] << ",\"water\":" << x[4] << ",\"secondaryShadow\":" << x[5]
             << ",\"volumeShadow\":" << x[6] << ",\"emitterSamples\":" << x[7]
             << ",\"photonAttempts\":" << x[8] << ",\"waterPhotons\":" << x[9]
             << ",\"focusedPhotons\":" << x[10] << ",\"photonRays\":" << x[11]
             << ",\"volumeProbes\":" << x[12] << ",\"depthProbes\":" << x[13]
             << ",\"emissiveTriangles\":" << data.size() - 4
             << ",\"totalRays\":" << (x[1] + x[2] + x[3] + x[11] + x[12] + x[13])
             << ",\"seconds\":" << std::fixed << std::setprecision(5) << seconds << "}";
        return line.str();
    }
};
