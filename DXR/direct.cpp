// Miniature World 3.0. Standalone indexed DXR preview and streaming render host.
// Scene packets contain numeric data only. Shaders are embedded at build time.
#include "device.h"
#include <array>
#include <future>
#include <algorithm>
#include <cmath>
#include <chrono>
#include <cstdio>
#include <io.h>
#include <fcntl.h>
#include <wincodec.h>
#include <commdlg.h>
#include <shellapi.h>
namespace fs = std::filesystem;
using u32 = uint32_t;
using Clock = std::chrono::steady_clock;
struct Packet {
    u32 tag, rev, vertices, indices, width, height, spp, options;
    float p[30][4];
};
struct Vertex {
    float p[3];
    u32 normal, rgb, surface;
};
struct Exposure {
    u32 width, height, first, batch, spp, depth, phase, pass;
    u32 passCount, seed, flags, reserved;
};
static_assert(sizeof(Packet) == 512 && sizeof(Vertex) == 24 && sizeof(Exposure) == 48);
static const u32 ADAPTIVE = 1, CLEAN = 2, FILM = 4, CINEMA = 16, LINEAR = 32, UNFILTERED = 64;
static const u32 MAX_WIDTH = 4096;
static void expect(bool ok, const char* reason) {
    if (!ok)
        throw std::runtime_error(reason);
}
static double elapsed(Clock::time_point a) {
    return std::chrono::duration<double>(Clock::now() - a).count();
}
struct TextureBank {
    std::vector<u32> words;
    u32 count = 0;
    uint64_t revision = 0;
    void read(FILE* src, const Packet& h) {
        if (h.rev != 3)
            return;
        expect(h.p[8][3] >= 1 && h.p[8][3] <= 32 && h.p[8][3] == float(u32(h.p[8][3])),
               "Invalid material table");
        const u32 entries = u32(h.p[8][3]);
        if (h.p[9][3] == 0) {
            expect(count == entries && !words.empty(), "Requested an unavailable texture bank");
            return;
        }
        expect(h.p[9][3] == 1, "Unexpected material storage");
        u32 base = 4 * entries;
        words.resize(base);
        expect(fread(words.data(), 4, base, src) == base, "Truncated atlas header");
        for (u32 i = 0; i < entries; i++) {
            u32 edge = words[4 * i + 1];
            expect(words[4 * i] == base && edge > 0 && edge <= 2048, "Bad atlas shape");
            base += edge * edge;
        }
        expect(base <= 20u * 1024 * 1024 + 128, "Texture bank too large");
        words.resize(base);
        u32 table = entries * 4, bytes = base - table;
        expect(fread(words.data() + table, 4, bytes, src) == bytes, "Truncated material texture");
        count = entries;
        ++revision;
    }
};
// Deltas are accepted only on the ordered local pipe. Offsets are measured in
// 32-bit words. Growth of either table must be covered by explicit new data.
static bool patch(FILE* src, void* dest, u32 words, u32 old) {
    u32 n = 0, previous = 0;
    expect(fread(&n, 4, 1, src) == 1 && n <= 1 + words / 1024, "Bad chunk count");
    for (u32 k = 0; k < n; k++) {
        u32 span[2]{};
        expect(fread(span, 4, 2, src) == 2, "Missing patch range");
        u32 start = span[0], length = span[1];
        expect(start >= previous && start < words && length && length <= words - start &&
                   start <= std::max(old, previous),
               "Bad geometry range");
        auto* bytes = static_cast<unsigned char*>(dest) + size_t(start) * 4;
        expect(fread(bytes, 4, length, src) == length, "Truncated geometry delta");
        previous = start + length;
    }
    expect(words <= old || previous == words, "Missing end of geometry");
    return n != 0 || words != old;
}
struct Scene {
    Packet header{};
    std::vector<Vertex> vertices;
    std::vector<u32> indices;
    TextureBank atlas;
    uint64_t revision = 0;

    size_t bytes() const {
        return vertices.size() * sizeof(Vertex) + (indices.size() + atlas.words.size()) * sizeof(u32);
    }
};

static bool load(FILE* src, Scene& state, bool stream) {
    auto& [header, vertices, indices, maps, revision] = state;
    const auto previous = header;
    auto n = fread(&header, 1, sizeof(header), src);
    if (!n && feof(src))
        return false;
    const bool delta = stream && header.tag == 0x3344574d && !vertices.empty() && !indices.empty();
    if (delta)
        header.tag = 0x3352574d;
    expect(n == sizeof(header) && header.tag == 0x3352574d && (header.rev >= 1 && header.rev <= 3),
           "Not a Micro World 3 ray packet");
    expect(header.width >= 128 && header.width <= MAX_WIDTH && header.height == header.width * 9 / 16 &&
               header.width % 16 == 0 && header.spp > 0 && header.spp <= 1024,
           "Unsupported raster or samples");
    expect(header.vertices >= 3 && header.vertices <= 4000000 && header.indices >= 3 &&
               header.indices <= 18000000 && header.indices % 3 == 0,
           "Unexpected number of vertices or indices");
    for (auto& row : header.p)
        for (float v : row)
            expect(std::isfinite(v) && std::abs(v) < 1.e7, "Invalid camera or light");
    expect(header.p[0][3] >= 8 && header.p[0][3] <= 400 && header.p[1][3] > .01f && header.p[4][3] >= 0 &&
               header.p[4][3] <= 1.f,
           "Bad lens");
    const auto oldVertices = u32(vertices.size()), oldIdx = u32(indices.size());
    vertices.resize(header.vertices);
    indices.resize(header.indices);
    expect(header.p[13][1] >= 0 && header.p[13][1] <= 384 && header.p[13][1] <= header.vertices,
           "Invalid volume count");
    bool changed = true;
    if (delta) {
        changed = patch(src, vertices.data(), 6 * header.vertices, 6 * oldVertices);
        changed |= patch(src, indices.data(), header.indices, oldIdx);
    } else
        expect(fread(vertices.data(), sizeof(Vertex), vertices.size(), src) == vertices.size() &&
                   fread(indices.data(), sizeof(u32), indices.size(), src) == indices.size(),
               "Truncated ray packet");
    const auto previousAtlas = maps.revision;
    maps.read(src, header);
    // An empty pair of patches reuses previously validated tables. Camera,
    // lighting and exposure are still parsed and dispatched on every slice.
    if (!changed && previous.rev == header.rev && previous.p[13][1] == header.p[13][1] &&
        maps.revision == previousAtlas)
        return true;
    ++revision;
    for (auto& v : vertices)
        for (float a : v.p)
            expect(std::isfinite(a) && std::abs(a) < 1.e4, "Invalid world coordinate");
    const u32 solids = header.vertices - u32(header.p[13][1]);
    for (u32 i = solids; i < header.vertices; ++i) {
        float radius = 0, density = 0;
        memcpy(&radius, &vertices[i].normal, 4);
        memcpy(&density, &vertices[i].surface, 4);
        expect(radius >= .00001f && radius <= 25.f && density >= 0 && density <= 1.f,
               "Invalid atmospheric density");
    }
    for (u32 v : indices)
        expect(v < solids, "Invalid triangle index");
    for (u32 i = 0; i < solids; i++)
        if (vertices[i].rgb & (1u << 31)) {
            expect(header.rev == 3 && ((vertices[i].rgb >> 26) & 31u) < maps.count, "Invalid texture index");
        }
    return true;
}
static void png(const fs::path& path, const unsigned char* rgba, u32 w, u32 h) {
    ComPtr<IWICImagingFactory> factory;
    check(CoCreateInstance(CLSID_WICImagingFactory, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&factory)),
          "WIC setup");
    ComPtr<IWICStream> stream;
    check(factory->CreateStream(&stream), "WIC stream");
    auto tmp = path;
    tmp += L"." + std::to_wstring(GetCurrentProcessId()) + L".partial";
    check(stream->InitializeFromFilename(tmp.c_str(), GENERIC_WRITE), "Write preview");
    ComPtr<IWICBitmapEncoder> encoder;
    check(factory->CreateEncoder(GUID_ContainerFormatPng, nullptr, &encoder), "WIC PNG");
    check(encoder->Initialize(stream.Get(), WICBitmapEncoderNoCache), "PNG stream");
    ComPtr<IWICBitmapFrameEncode> frame;
    check(encoder->CreateNewFrame(&frame, nullptr), "PNG encoder");
    check(frame->Initialize(nullptr), "PNG settings");
    check(frame->SetSize(w, h), "PNG dimensions");
    auto fmt = GUID_WICPixelFormat32bppBGRA;
    check(frame->SetPixelFormat(&fmt), "PNG color space");
    expect(fmt == GUID_WICPixelFormat32bppBGRA, "Unexpected PNG pixel layout");
    check(frame->WritePixels(h, 4 * w, 4 * w * h, const_cast<BYTE*>(rgba)), "PNG scanlines");
    check(frame->Commit(), "Commit PNG pixels");
    check(encoder->Commit(), "Finish PNG");
    frame.Reset();
    encoder.Reset();
    stream.Reset();
    expect(MoveFileExW(tmp.c_str(), path.c_str(), MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH) !=
               FALSE,
           "Cannot save PNG");
}
static void signature(DXRDevice& gpu, ComPtr<ID3D12RootSignature>& root) {
    // Small, fixed root layout. No runtime shader or DLL selection from files.
    D3D12_ROOT_PARAMETER p[16]{};
    p[0].ParameterType = D3D12_ROOT_PARAMETER_TYPE_32BIT_CONSTANTS;
    p[0].Constants = {0, 0, sizeof(Exposure) / 4};
    p[1].ParameterType = D3D12_ROOT_PARAMETER_TYPE_CBV;
    p[1].Descriptor = {1, 0};
    for (u32 k = 0; k < 3; k++) {
        p[k + 2].ParameterType = D3D12_ROOT_PARAMETER_TYPE_SRV;
        p[k + 2].Descriptor = {k, 0};
    }
    for (u32 k = 0; k < 5; k++) {
        p[k + 5].ParameterType = D3D12_ROOT_PARAMETER_TYPE_UAV;
        p[k + 5].Descriptor = {k, 0};
    }
    p[10].ParameterType = D3D12_ROOT_PARAMETER_TYPE_SRV;
    p[10].Descriptor = {3, 0};
    for (u32 j = 0; j < 2; ++j) {
        p[11 + j].ParameterType = D3D12_ROOT_PARAMETER_TYPE_SRV;
        p[11 + j].Descriptor = {4 + j, 0};
        p[13 + j].ParameterType = D3D12_ROOT_PARAMETER_TYPE_UAV;
        p[13 + j].Descriptor = {5 + j, 0};
    }
    p[15].ParameterType = D3D12_ROOT_PARAMETER_TYPE_UAV;
    p[15].Descriptor = {7, 0};
    D3D12_ROOT_SIGNATURE_DESC desc{16, p, 0, nullptr, D3D12_ROOT_SIGNATURE_FLAG_NONE};
    ComPtr<ID3DBlob> blob, err;
    check(D3D12SerializeRootSignature(&desc, D3D_ROOT_SIGNATURE_VERSION_1, &blob, &err), "Root signature");
    check(gpu.device->CreateRootSignature(0, blob->GetBufferPointer(), blob->GetBufferSize(),
                                          IID_PPV_ARGS(&root)),
          "DXR root");
}
struct Store {
    Buffer value;
    UINT64 capacity = 0;
    bool reserve(DXRDevice& d, UINT64 bytes, D3D12_HEAP_TYPE heap = D3D12_HEAP_TYPE_UPLOAD) {
        if (bytes <= capacity)
            return false;
        capacity = (bytes + 65535) & ~65535ull;
        value = d.buffer(capacity, heap,
                         heap == D3D12_HEAP_TYPE_UPLOAD ? D3D12_RESOURCE_STATE_GENERIC_READ
                                                        : D3D12_RESOURCE_STATE_COPY_DEST);
        return true;
    }
    void put(DXRDevice& d, const void* data, UINT64 bytes) {
        reserve(d, bytes);
        DXRDevice::write(value, data, bytes);
    }
};
#include "clean.h"
#include "cinema.h"
#include "cine_exr.h"
#include "frame_cache.h"
class Renderer {
    DXRDevice& gpu;
    std::future<void> writer;
    double priorTime = 0.;
    uint64_t uploadedScene = 0, uploadedAtlas = 0;
    bool uploadedCinema = false;
    u32 causticsWidth = 0;
    void configure(const Packet& h) {
        const bool want = (h.options & CLEAN) != 0, high = (h.options & FILM) != 0;
        if (want && (!cleaner || cleaner->prefilter != high)) {
            cleaner = std::make_unique<CleanRT>();
            cleaner->open(high);
        }
        const UINT64 count = UINT64(h.height) * h.width;
        const bool use = want && cleaner->canShare;
        if (pixels < count || (use && !shareable)) {
            if (cleaner)
                cleaner->reset();
            shareable = use;
            for (u32 i = 0; i < 5; i++) {
                if (shareable && (i == 0 || i == 1 || i == 4)) {
                    try {
                        auto bytes = (count * 16 + 65535ull) & ~65535ull;
                        targets[i] =
                            gpu.buffer(bytes, D3D12_HEAP_TYPE_DEFAULT, D3D12_RESOURCE_STATE_UNORDERED_ACCESS,
                                       D3D12_RESOURCE_FLAG_ALLOW_UNORDERED_ACCESS, D3D12_HEAP_FLAG_SHARED);
                        continue;
                    } catch (const std::exception& ex) {
                        fprintf(stderr, "OIDN shared allocation unavailable (%s), using host copy\n",
                                ex.what());
                        shareable = false;
                        cleaner->canShare = false;
                    }
                }
                targets[i] = gpu.storage(count * (i == 3 ? 4 : 16));
            }
            readback.reserve(gpu, count * 4, D3D12_HEAP_TYPE_READBACK);
            pixels = count;
        }
        if (want && shareable && cleaner->canShare &&
            (cleaner->width != h.width || cleaner->height != h.height)) {
            try {
                cleaner->resize(h.width, h.height, &gpu, targets);
                fprintf(stderr, "OIDN shared DXR / CUDA surfaces\n");
            } catch (const std::exception& e) {
                fprintf(stderr, "OIDN shared surface unavailable (%s), using host copy\n", e.what());
                cleaner->reset();
                cleaner->canShare = false;
            }
        }
    }
    Store transfer, filtered;
    void denoise(u32 w, u32 h) {
        if (cleaner->shared) {
            // The D3D queue completes first. OIDN's synchronous filter calls
            // finish before graphics work resumes on the same allocations.
            for (unsigned i : {0u, 4u, 1u})
                gpu.transition(targets[i], D3D12_RESOURCE_STATE_UNORDERED_ACCESS,
                               D3D12_RESOURCE_STATE_COMMON);
            gpu.finish();
            cleaner->filter();
            for (unsigned i : {0u, 4u, 1u})
                gpu.transition(targets[i], D3D12_RESOURCE_STATE_COMMON,
                               D3D12_RESOURCE_STATE_UNORDERED_ACCESS);
            return;
        }
        const auto uav = D3D12_RESOURCE_STATE_UNORDERED_ACCESS, src = D3D12_RESOURCE_STATE_COPY_SOURCE;
        const UINT64 bytes = UINT64(w) * h * 16;
        transfer.reserve(gpu, 3 * bytes, D3D12_HEAP_TYPE_READBACK);
        filtered.reserve(gpu, bytes);
        unsigned layer = 0;
        for (unsigned i : {0u, 4u, 1u}) {
            gpu.transition(targets[i], uav, src);
            gpu.list->CopyBufferRegion(transfer.value.Get(), bytes * layer++, targets[i].Get(), 0, bytes);
            gpu.transition(targets[i], src, uav);
        }
        gpu.finish();
        D3D12_RANGE range{0, size_t(3 * bytes)}, written{0, size_t(bytes)}, none{};
        void *from = nullptr, *to = nullptr;
        check(transfer.value->Map(0, &range, &from), "Map film inputs");
        check(filtered.value->Map(0, &none, &to), "Map film result");
        try {
            cleaner->run(w, h, static_cast<const unsigned char*>(from), to);
        } catch (...) {
            transfer.value->Unmap(0, &none);
            filtered.value->Unmap(0, &none);
            throw;
        }
        transfer.value->Unmap(0, &none);
        filtered.value->Unmap(0, &written);
        gpu.transition(targets[0], uav, D3D12_RESOURCE_STATE_COPY_DEST);
        gpu.list->CopyBufferRegion(targets[0].Get(), 0, filtered.value.Get(), 0, bytes);
        gpu.transition(targets[0], D3D12_RESOURCE_STATE_COPY_DEST, uav);
    }
    Store upload[2], geometry[2], lighting, instance, readback;
    Acceleration blas, tlas;
    u32 reservedVerts = 0, reservedIdx = 0;
    ComPtr<ID3D12RootSignature> root;
    ComPtr<ID3D12PipelineState> shader[3];
    CinemaPass optical;
    FilmData::Capture archive;
    u32 program = 0;
    Buffer targets[5], textureTable;
    bool shareable = false;
    std::unique_ptr<CleanRT> cleaner;
    UINT64 pixels = 0;
    bool adaptive = false;
    void loadShader(u32 alt) {
        if (shader[alt])
            return;
        HRSRC res = FindResourceW(nullptr, MAKEINTRESOURCEW(101 + alt), RT_RCDATA);
        expect(res != nullptr, "Missing embedded ray program");
        auto memory = LoadResource(nullptr, res);
        auto bytecode = LockResource(memory);
        auto bytes = SizeofResource(nullptr, res);
        expect(bytecode && bytes > 10, "Missing DXIL resource");
        D3D12_COMPUTE_PIPELINE_STATE_DESC desc{};
        desc.pRootSignature = root.Get();
        desc.CS = {bytecode, bytes};
        gpu.createComputePass(desc,
                              alt == 2 ? L"MW3-rt-cinema"
                              : alt    ? L"MW3-rt-adaptive"
                                       : L"MW3-rt",
                              shader[alt]);
    }
    void scene(const Packet& h, const std::vector<Vertex>& v, const std::vector<u32>& idx) {
        const auto srv = D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE;
        const auto out = D3D12_RESOURCE_STATE_COPY_DEST;
        auto copy = [&](int j, const void* p, UINT64 bytes) {
            upload[j].put(gpu, p, bytes);
            if (!geometry[j].reserve(gpu, bytes, D3D12_HEAP_TYPE_DEFAULT))
                gpu.transition(geometry[j].value, srv, out);
            gpu.list->CopyBufferRegion(geometry[j].value.Get(), 0, upload[j].value.Get(), 0, bytes);
            gpu.transition(geometry[j].value, out, srv);
        };
        copy(0, v.data(), v.size() * sizeof(Vertex));
        copy(1, idx.data(), idx.size() * 4);
        D3D12_RAYTRACING_GEOMETRY_DESC desc{};
        desc.Type = D3D12_RAYTRACING_GEOMETRY_TYPE_TRIANGLES;
        desc.Flags = D3D12_RAYTRACING_GEOMETRY_FLAG_OPAQUE;
        auto& g = desc.Triangles;
        g.VertexFormat = DXGI_FORMAT_R32G32B32_FLOAT;
        g.IndexFormat = DXGI_FORMAT_R32_UINT;
        g.VertexBuffer = {geometry[0].value->GetGPUVirtualAddress(), sizeof(Vertex)};
        g.IndexBuffer = geometry[1].value->GetGPUVirtualAddress();
        g.VertexCount = h.vertices;
        g.IndexCount = h.indices;
        D3D12_BUILD_RAYTRACING_ACCELERATION_STRUCTURE_INPUTS low{};
        low.Type = D3D12_RAYTRACING_ACCELERATION_STRUCTURE_TYPE_BOTTOM_LEVEL;
        low.Flags = D3D12_RAYTRACING_ACCELERATION_STRUCTURE_BUILD_FLAG_PREFER_FAST_TRACE;
        low.NumDescs = 1;
        low.pGeometryDescs = &desc;
        // The scene packet orders rigid and skinned surfaces before the
        // water and spray. Preserve primitive order. A fully opaque prefix
        // can complete visibility tests in the fixed function intersector.
        D3D12_RAYTRACING_GEOMETRY_DESC chunks[2] = {desc, desc};
        bool mustResize = h.vertices > reservedVerts || h.indices > reservedIdx;
        if (program == 2) {
            u32 split = optical.transparentBegin;
            if (split < h.indices) {
                low.pGeometryDescs = chunks;
                auto& porous = chunks[split ? 1 : 0];
                porous.Flags = D3D12_RAYTRACING_GEOMETRY_FLAG_NONE;
                if (split) {
                    chunks[0].Triangles.IndexCount = split;
                    porous.Triangles.IndexBuffer += UINT64(split) * sizeof(u32);
                    porous.Triangles.IndexCount = h.indices - split;
                    low.NumDescs = 2;
                }
            }
            if (!mustResize && blas.data) {
                D3D12_RAYTRACING_ACCELERATION_STRUCTURE_PREBUILD_INFO need{};
                gpu.device->GetRaytracingAccelerationStructurePrebuildInfo(&low, &need);
                mustResize = need.ResultDataMaxSizeInBytes > blas.data->GetDesc().Width ||
                             need.ScratchDataSizeInBytes > blas.scratch->GetDesc().Width;
            }
        }
        if (mustResize) {
            reservedVerts = h.vertices;
            reservedIdx = h.indices;
            blas = {};
        }
        blas.build(gpu, low);
        D3D12_RAYTRACING_INSTANCE_DESC rec{};
        rec.Transform[0][0] = rec.Transform[1][1] = rec.Transform[2][2] = 1.f;
        rec.InstanceMask = 1;
        rec.AccelerationStructure = blas.data->GetGPUVirtualAddress();
        rec.Flags = D3D12_RAYTRACING_INSTANCE_FLAG_TRIANGLE_CULL_DISABLE;
        instance.put(gpu, &rec, sizeof(rec));
        D3D12_BUILD_RAYTRACING_ACCELERATION_STRUCTURE_INPUTS high{};
        high.Type = D3D12_RAYTRACING_ACCELERATION_STRUCTURE_TYPE_TOP_LEVEL;
        high.NumDescs = 1;
        high.InstanceDescs = instance.value->GetGPUVirtualAddress();
        tlas.build(gpu, high);
    }
    void bind(const Exposure& x, u32 side = 0) {
        auto* c = gpu.list.Get();
        c->SetComputeRootSignature(root.Get());
        c->SetPipelineState(shader[program].Get());
        c->SetComputeRoot32BitConstants(0, sizeof(x) / 4, &x, 0);
        c->SetComputeRootConstantBufferView(1, lighting.value->GetGPUVirtualAddress());
        c->SetComputeRootShaderResourceView(2, tlas.data->GetGPUVirtualAddress());
        for (u32 i = 0; i < 2; i++)
            c->SetComputeRootShaderResourceView(3 + i, geometry[i].value->GetGPUVirtualAddress());
        for (u32 i = 0; i < 5; i++)
            c->SetComputeRootUnorderedAccessView(5 + i, targets[i]->GetGPUVirtualAddress());
        c->SetComputeRootShaderResourceView(
            10, (textureTable ? textureTable : geometry[1].value)->GetGPUVirtualAddress());
        if (program == 2) {
            optical.bind(c);
            c->SetComputeRootUnorderedAccessView(15, archive.plane->GetGPUVirtualAddress());
        }
        const u32 lane = x.phase == 3 ? 8 * x.pass : 8;
        c->Dispatch(((side ? side : x.width) + lane - 1) / lane, ((side ? side : x.height) + lane - 1) / lane,
                    1);
        gpu.orderUAV();
    }

  public:
    Renderer(DXRDevice& d) : gpu(d) { signature(gpu, root); }
    void drain() {
        if (writer.valid())
            writer.get();
    }
    void render(const Scene& state, const fs::path& file, u32 ordinal, const fs::path& exrDir,
                frame_cache::Slot slot = {}) {
        const auto& [h, v, idx, atlas, revision] = state;
        const u32 part = h.rev >= 2 ? ((h.options >> 12) & 15u) : 0u;
        const u32 pieces = h.rev >= 2 ? std::max(1u, (h.options >> 8) & 15u) : 1u;
        const u32 base = h.spp * part / pieces, quota = h.spp * (part + 1) / pieces - base;
        const bool last = part + 1 == pieces;
        if (!part)
            priorTime = 0.;
        auto start = Clock::now();
        adaptive = (h.options & ADAPTIVE) && h.spp >= 12;
        bool cinema = (h.options & CINEMA) != 0;
        program = cinema ? 2u : u32(adaptive);
        loadShader(program);
        UINT64 count = UINT64(h.height) * h.width;
        configure(h);
        if (atlas.revision != uploadedAtlas) {
            textureTable = gpu.upload(atlas.words.data(), atlas.words.size() * 4);
            uploadedAtlas = atlas.revision;
        }
        const bool saveLinear = (h.options & LINEAR) != 0;
        expect(cinema || !saveLinear, "EXR requires the cinema tier");
        const bool rebuild = revision != uploadedScene || cinema != uploadedCinema;
        if (cinema) {
            // The emissive CDF and water bounds depend on mesh data. The
            // photon grid also depends on raster width and direct sunlight.
            u32 grid = CinemaPass::photonWidth(h);
            if (rebuild || grid != causticsWidth)
                optical.prepare(gpu, h, v, idx);
            causticsWidth = grid;
            archive.setup(gpu, saveLinear ? count : 1);
        }
        lighting.put(gpu, &h, sizeof(Packet));
        if (rebuild) {
            scene(h, v, idx);
            uploadedScene = revision;
            uploadedCinema = cinema;
        }
        const bool clean = (h.options & CLEAN) != 0;
        u32 depth = cinema ? ((h.options >> 16) & 31u) : 5u;
        if (cinema && !depth)
            depth = 12;
        expect(depth >= 1 && depth <= 20, "Unsupported path depth");
        Exposure x{h.width,
                   h.height,
                   0,
                   0,
                   h.spp,
                   depth,
                   0,
                   0,
                   clean || (h.options & UNFILTERED) ? 0u : (h.spp >= 96 ? 1u : 2u),
                   374761393,
                   clean ? 1u : 0u,
                   0};
        // All slices of one shutter are integrated in linear radiance. The
        // centre slice is last so unblurred optical depth is always available.
        x.flags |= (part ? 2u : 0u) | (last ? 4u : 0u);
        x.reserved = base | (quota << 11) | (pieces << 22);
        if (cinema) {
            x.phase = 4;
            bind(x, std::max(128u, optical.side));
            if (optical.side) {
                x.phase = 5;
                bind(x, optical.side * 2);
            }
            x.phase = 0;
        }
        u32 block = std::clamp(u32((cinema ? 13500000 : 36000000) / count), 4u, 48u);
        u32 steps = 0;
        for (x.first = 0; x.first < quota; x.first += x.batch) {
            x.batch = std::min(4u, quota - x.first);
            bind(x);
            steps += x.batch;
            if (steps >= block) {
                gpu.finish();
                steps = 0;
            }
        }
        if (!last) {
            gpu.finish();
            priorTime += elapsed(start);
            return;
        }
        if (clean)
            denoise(h.width, h.height);
        x.phase = 1;
        for (x.pass = 0; x.pass < x.passCount; x.pass++)
            bind(x);
        if (h.p[12][1] > .01f && h.p[13][2] > .5f) {
            x.phase = 3;
            for (x.pass = 4; x.pass <= 64; x.pass *= 4)
                bind(x);
        }
        x.phase = 2;
        x.pass = 0;
        bind(x);
        const auto from = D3D12_RESOURCE_STATE_UNORDERED_ACCESS, to = D3D12_RESOURCE_STATE_COPY_SOURCE;
        gpu.transition(targets[3], from, to);
        gpu.list->CopyBufferRegion(readback.value.Get(), 0, targets[3].Get(), 0, count * 4);
        gpu.transition(targets[3], to, from);
        if (saveLinear)
            archive.finish(gpu, count);
        if (cinema)
            optical.finish(gpu);
        gpu.finish();
        double ray = priorTime + elapsed(start);
        const auto report = cinema ? optical.report(h, x.depth, pieces, ray) : std::string{};
        if (cinema)
            fprintf(stderr, "%s\n", report.c_str());
        // One bounded PNG writer overlaps the next DXR frame. The stream
        // acknowledges only a successfully committed image, never a queue slot.
        drain();
        void* p = nullptr;
        D3D12_RANGE range{0, size_t(4 * count)}, none{};
        std::vector<unsigned char> bytes(size_t(4 * count));
        check(readback.value->Map(0, &range, &p), "Read image");
        memcpy(bytes.data(), p, bytes.size());
        readback.value->Unmap(0, &none);
        auto plane = saveLinear ? archive.read(count) : std::vector<float>{};
        auto save = [h = state.header, ray, ordinal, file, exrDir, bytes = std::move(bytes),
                     adaptive = adaptive, plane = std::move(plane), depth, slot, report]() {
            auto t = Clock::now();
            if (ordinal)
                check(CoInitializeEx(nullptr, COINIT_MULTITHREADED), "Encoder thread");
            try {
                if (!plane.empty())
                    FilmData::write(exrDir.empty() ? file : exrDir / file.filename(), h, plane, depth);
                png(file, bytes.data(), h.width, h.height);
                slot.save(file, report);
            } catch (...) {
                if (ordinal)
                    CoUninitialize();
                throw;
            }
            if (ordinal)
                CoUninitialize();
            fprintf(stderr, "MW3 %u x %u  %u spp  %s  %u triangles  GPU+setup %.3fs  PNG %.3fs\n", h.width,
                    h.height, h.spp, adaptive ? "adaptive" : "uniform", h.indices / 3, ray, elapsed(t));
            if (ordinal) {
                printf("OK %u\n", ordinal);
                fflush(stdout);
            }
        };
        if (ordinal)
            writer = std::async(std::launch::async, std::move(save));
        else
            save();
    }
};

// Only queue earlier shutter slices if a previous export could match.
// Oversized frames fall through to the original streaming path.
class FrameQueue {
    frame_cache::Store cache;
    std::vector<Scene> pending;
    size_t buffered = 0;
    bool candidate = false;

  public:
    void submit(DXRDevice& gpu, Renderer& renderer, const Scene& state, const fs::path& file, u32 ordinal,
                const fs::path& exrDir, u32 part, u32 parts) {
        const auto& h = state.header;
        const auto slot = cache.append(gpu, state, part, parts);
        if (!part)
            candidate = !(h.options & LINEAR) && cache.pending();
        if (candidate && part + 1 < parts) {
            if (buffered + state.bytes() <= 128 * 1024 * 1024) {
                pending.push_back(state);
                buffered += state.bytes();
                return;
            }
            candidate = false;
        }

        bool restored = false;
        if (candidate && !slot.path.empty()) {
            std::string report;
            try {
                restored = slot.restore(file, (h.options & CINEMA) != 0, report);
            } catch (const std::exception&) {
                fputs("MW cache read skipped\n", stderr);
            }
            if (restored) {
                renderer.drain();
                if (!report.empty())
                    fprintf(stderr, "%s\n", report.c_str());
                fprintf(stderr, "MW REUSE %d\n", int(h.p[13][0]));
                if (ordinal) {
                    printf("OK %u\n", ordinal);
                    fflush(stdout);
                }
            }
        }
        if (!restored) {
            for (auto& slice : pending)
                renderer.render(slice, file, ordinal, exrDir);
            renderer.render(state, file, ordinal, exrDir, slot);
        }
        pending.clear();
        buffered = 0;
    }
};

static void settings(Packet& h, int argc, wchar_t** argv, int at) {
    for (int i = at; i < argc; i++) {
        std::wstring s = argv[i];
        if (s == L"--adaptive")
            h.options |= ADAPTIVE;
        else if (s == L"--uniform")
            h.options &= ~ADAPTIVE;
        else if (s == L"--cinema")
            h.options |= CINEMA;
        else if (s == L"--standard")
            h.options &= ~(CINEMA | LINEAR);
        else if (s == L"--exr")
            h.options |= LINEAR;
        else if (s == L"--no-exr")
            h.options &= ~LINEAR;
        else if (s == L"--raw")
            h.options = (h.options & ~(CLEAN | FILM)) | UNFILTERED;
        else if (s == L"--no-caustics")
            h.options |= 128u;
        else if (s == L"--depth" && i + 1 < argc) {
            int n = std::stoi(argv[++i]);
            expect(n >= 1 && n <= 20, "Choose a path depth from 1 to 20");
            h.options = (h.options & ~(31u << 16)) | (u32(n) << 16);
        } else if (s == L"--native")
            h.options &= ~(CLEAN | FILM | UNFILTERED);
        else if (s == L"--oidn")
            h.options = (h.options | CLEAN) & ~(FILM | UNFILTERED);
        else if (s == L"--film")
            h.options = (h.options | CLEAN | FILM) & ~UNFILTERED;
        else if (s == L"--no-dof")
            h.p[4][3] = 0;
        else if (s == L"--width" && i + 1 < argc) {
            int n = std::stoi(argv[++i]);
            expect(n >= 128 && n % 16 == 0 && n <= MAX_WIDTH, "Invalid width");
            h.width = u32(n);
            h.height = h.width * 9 / 16;
        } else if (s == L"--spp" && i + 1 < argc) {
            int n = std::stoi(argv[++i]);
            expect(n >= 1 && n <= 1024, "Invalid samples");
            h.spp = u32(n);
        } else
            throw std::runtime_error("Unknown argument");
    }
}
static fs::path choose() {
    wchar_t name[32768] = {};
    OPENFILENAMEW of{};
    of.lStructSize = sizeof(of);
    of.lpstrFile = name;
    of.nMaxFile = 32768;
    of.lpstrFilter = L"微缩世界 · 光追帧 (*.mwrt)\0*.mwrt\0\0";
    of.lpstrTitle = L"从微缩世界 3.0 导出的光追帧";
    of.Flags = OFN_FILEMUSTEXIST | OFN_PATHMUSTEXIST | OFN_NOCHANGEDIR;
    return GetOpenFileNameW(&of) ? fs::path(name) : fs::path{};
}
int wmain(int argc, wchar_t** argv) {
    const bool dialog = argc < 2 || (argc == 2 && std::wstring(argv[1]).rfind(L"--", 0) != 0);
    try {
        check(CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED), "COM");
        if (argc == 2 && (std::wstring(argv[1]) == L"--help" || std::wstring(argv[1]) == L"-h")) {
            puts(
                "StudioRay input.mwrt [frame.png] [--adaptive | --uniform] [--width W] [--spp N] [--standard "
                "| --cinema] [--depth 1..20] [--exr | --no-exr] [--no-caustics] [--no-dof] [--native | "
                "--oidn | --film | --raw]\nStudioRay --stream target_folder [--exr-dir directory]");
            return 0;
        }
        if (argc == 2 && std::wstring(argv[1]) == L"--probe") {
            DXRDevice d;
            return 0;
        }
        bool stream = argc >= 3 && std::wstring(argv[1]) == L"--stream";
        auto path = argc < 2 ? choose() : fs::path(argv[1]);
        if (path.empty())
            return 0;
        const bool implicit = !stream && (argc < 3 || std::wstring(argv[2]).rfind(L"--", 0) == 0);
        auto out = !implicit ? fs::path(argv[2]) : fs::path{};
        fs::path exrDir;
        if (stream) {
            fs::create_directories(out);
            if (argc >= 5 && std::wstring(argv[3]) == L"--exr-dir") {
                exrDir = fs::path(argv[4]);
                expect(!exrDir.empty(), "Missing EXR output directory");
                fs::create_directories(exrDir);
            }
        }
        FILE* fp = nullptr;
        if (stream) {
            fp = stdin;
            _setmode(_fileno(fp), _O_BINARY);
        } else {
            expect(path.extension() == L".mwrt", "Select a .mwrt frame");
            if (implicit) {
                out = path;
                out.replace_extension(L".png");
                for (unsigned n = 2; fs::exists(out) || fs::exists(fs::path(out).replace_extension(L".exr"));
                     ++n)
                    out = path.parent_path() / (path.stem().wstring() + L"-" + std::to_wstring(n) + L".png");
            }
            if (!out.parent_path().empty())
                fs::create_directories(out.parent_path());
            expect(out.extension() == L".png", "Output must be a PNG file");
            expect(_wfopen_s(&fp, path.c_str(), L"rb") == 0 && fp, "Cannot open the frame");
        }
        DXRDevice gpu;
        Renderer renderer(gpu);
        Scene state;
        FrameQueue queue;
        auto& h = state.header;
        u32 count = 0, expected = 0;
        Packet first{};
        while (load(fp, state, stream)) {
            settings(h, argc, argv, implicit ? 2 : exrDir.empty() ? 3 : 5);
            const u32 parts = h.rev >= 2 ? std::max(1u, (h.options >> 8) & 15u) : 1u;
            const u32 part = h.rev >= 2 ? ((h.options >> 12) & 15u) : 0u;
            expect((parts == 1 || parts == 3 || parts == 5) && part == expected && part < parts &&
                       h.spp >= parts,
                   "Broken shutter sequence");
            if (!part)
                first = h;
            else
                expect(h.width == first.width && h.height == first.height && h.spp == first.spp &&
                           h.rev == first.rev && h.p[13][0] == first.p[13][0] &&
                           (h.options & ~0xf000u) == (first.options & ~0xf000u),
                       "Different scene settings across shutter");
            auto file = out;
            if (stream) {
                int id = int(h.p[13][0]);
                expect(id > 0 && id <= 16000, "Frame number out of range");
                wchar_t name[32];
                swprintf_s(name, L"f%04d.png", id);
                file = out / name;
            }
            queue.submit(gpu, renderer, state, file, stream ? count + 1 : 0, exrDir, part, parts);
            if (++expected < parts)
                continue;
            expected = 0;
            count++;
            if (!stream)
                break;
        }
        renderer.drain();
        expect(!expected, "The final shutter sequence is truncated");
        if (!stream)
            fclose(fp);
        expect(count != 0, "No ray frames in the stream");
        if (dialog) {
            auto message = std::wstring(L"已在光追帧旁边保存图片。\n\n") + fs::absolute(out).wstring();
            MessageBoxW(nullptr, message.c_str(), L"微缩世界 3.0 · DXR", MB_OK | MB_ICONINFORMATION);
        }
        CoUninitialize();
        return 0;
    } catch (const std::exception& ex) {
        fprintf(stderr, "StudioRay: %s\n", ex.what());
        if (dialog) {
            std::string error = ex.what();
            std::wstring msg = L"光追未完成。请确认显卡支持 DXR 1.1、文件完整且目录可写。\n\n";
            msg += std::wstring(error.begin(), error.end());
            MessageBoxW(nullptr, msg.c_str(), L"微缩世界 3.0 · DXR", MB_OK | MB_ICONWARNING);
        }
        return 2;
    }
}
