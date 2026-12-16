#pragma once
// Rolling, local PNG cache. Never key a frame by a project name, a delta,
// or a clock alone. Hash the decoded input to the renderer, in shutter order.
#include <bcrypt.h>
#include <optional>
#pragma comment(lib, "bcrypt.lib")

namespace frame_cache {
using Digest = std::array<unsigned char, 32>;
using Bytes = std::vector<unsigned char>;

class Sha256 {
    BCRYPT_HASH_HANDLE handle = nullptr;

  public:
    Sha256() {
        expect(BCryptCreateHash(BCRYPT_SHA256_ALG_HANDLE, &handle, nullptr, 0, nullptr, 0, 0) == 0,
               "SHA-256 not available");
    }
    ~Sha256() {
        if (handle)
            BCryptDestroyHash(handle);
    }
    Sha256(const Sha256&) = delete;
    Sha256& operator=(const Sha256&) = delete;
    void add(const void* p, size_t size) {
        if (!size)
            return;
        expect(size <= UINT32_MAX && !BCryptHashData(handle, (PUCHAR)p, ULONG(size), 0), "Hash failed");
    }
    template <class T> void value(const T& v) { add(&v, sizeof(v)); }
    template <class T> void table(const std::vector<T>& v) {
        value(uint64_t(v.size()));
        add(v.data(), v.size() * sizeof(T));
    }
    void file(const fs::path& path) {
        std::ifstream in(path, std::ios::binary);
        expect(bool(in), "Missing renderer dependency");
        value(fs::file_size(path));
        Bytes buf(256 * 1024);
        do {
            in.read((char*)buf.data(), buf.size());
            add(buf.data(), size_t(in.gcount()));
        } while (in);
        expect(in.eof() && !in.bad(), "Cannot hash renderer dependency");
    }
    Digest finish() {
        Digest out{};
        expect(!BCryptFinishHash(handle, out.data(), ULONG(out.size()), 0), "SHA-256 failed");
        return out;
    }
};

inline Digest rendererID(DXRDevice& gpu, bool clean) {
    wchar_t path[32768]{};
    const auto len = GetModuleFileNameW(nullptr, path, 32768);
    expect(len && len < 32768, "Missing renderer path");
    Sha256 hash;
    hash.file(path); // Includes the compiled shaders.
    hash.value(gpu.device->GetAdapterLuid());
    ComPtr<IDXGIFactory4> factory;
    ComPtr<IDXGIAdapter1> adapter;
    LARGE_INTEGER driver{};
    check(CreateDXGIFactory1(IID_PPV_ARGS(&factory)), "DXGI factory");
    check(factory->EnumAdapterByLuid(gpu.device->GetAdapterLuid(), IID_PPV_ARGS(&adapter)), "DXGI adapter");
    check(adapter->CheckInterfaceSupport(__uuidof(IDXGIDevice), &driver), "DXGI driver");
    hash.value(driver.QuadPart);
    if (clean) {
        std::vector<fs::path> libs;
        for (const auto& item : fs::directory_iterator(CleanRT::directory()))
            if (item.is_regular_file() && _wcsicmp(item.path().extension().c_str(), L".dll") == 0)
                libs.push_back(item.path());
        expect(!libs.empty(), "Denoiser is unavailable");
        std::sort(libs.begin(), libs.end());
        for (const auto& lib : libs) {
            auto name = lib.filename().wstring();
            hash.value(uint64_t(name.size()));
            hash.add(name.data(), name.size() * sizeof(wchar_t));
            hash.file(lib);
        }
        for (auto name : {L"MINI_OIDN_HOST", L"CUDA_VISIBLE_DEVICES", L"OIDN_DEFAULT_DEVICE",
                          L"OIDN_NUM_THREADS", L"OIDN_SET_AFFINITY", L"OIDN_DEVICE_CUDA"}) {
            DWORD size = GetEnvironmentVariableW(name, path, 32768);
            expect(size < 32768, "Unexpected device setting");
            hash.value(size);
            hash.add(path, size * sizeof(wchar_t));
        }
    }
    return hash.finish();
}

inline Bytes read(const fs::path& p, size_t limit) {
    std::ifstream src(p, std::ios::binary | std::ios::ate);
    if (!src || src.tellg() <= 0 || uint64_t(src.tellg()) > limit)
        return {};
    Bytes bytes(static_cast<size_t>(src.tellg()));
    src.seekg(0);
    if (!src.read((char*)bytes.data(), bytes.size()))
        return {};
    return bytes;
}

inline void commit(const fs::path& name, const Bytes& bytes) {
    auto temp = name;
    temp += L"." + std::to_wstring(GetCurrentProcessId()) + L".tmp";
    std::ofstream out(temp, std::ios::binary | std::ios::trunc);
    out.write((const char*)bytes.data(), bytes.size());
    out.close();
    if (!out ||
        !MoveFileExW(temp.c_str(), name.c_str(), MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH)) {
        std::error_code ec;
        fs::remove(temp, ec);
        throw std::runtime_error("Cannot commit cached frame");
    }
}

// One slot per frame in the shot. The PNG and its original counters are
// replaced together. A failed write cannot invalidate an exported picture.
struct Slot {
    fs::path path;
    Digest key{};
    static constexpr size_t maxSize = 48 * 1024 * 1024;
    static constexpr size_t prefix = 2 * sizeof(Digest) + sizeof(u32);

    void save(const fs::path& png, const std::string& report) const noexcept {
        if (path.empty())
            return;
        try {
            auto bytes = read(png, maxSize - prefix - 4096);
            if (bytes.empty() || report.size() > 4096)
                return;
            const auto n = u32(report.size());
            Bytes data(prefix);
            memcpy(data.data() + 32, key.data(), 32);
            memcpy(data.data() + 64, &n, sizeof(n));
            data.insert(data.end(), report.begin(), report.end());
            data.insert(data.end(), bytes.begin(), bytes.end());
            Sha256 hash;
            hash.add(data.data() + 32, data.size() - 32);
            memcpy(data.data(), hash.finish().data(), 32);
            commit(path, data);
        } catch (...) {
            fputs("MW cache write skipped\n", stderr);
        }
    }
    bool restore(const fs::path& png, bool cinema, std::string& report) const {
        auto data = read(path, maxSize);
        if (data.size() < prefix + 32 || memcmp(data.data() + 32, key.data(), 32))
            return false;
        Sha256 hash;
        hash.add(data.data() + 32, data.size() - 32);
        if (memcmp(data.data(), hash.finish().data(), 32))
            return false;
        u32 n;
        memcpy(&n, data.data() + 64, sizeof(n));
        if (n > 4096 || prefix + n + 32 > data.size())
            return false;
        report.assign((const char*)data.data() + prefix, n);
        if (cinema) {
            if (report.rfind("CINEMA {", 0) || report.back() != '}' ||
                report.find_first_of("\r\n") != std::string::npos)
                return false;
            report.pop_back();
            report += ",\"reused\":true}";
        } else if (n)
            return false;
        auto start = data.begin() + prefix + n;
        if (memcmp(&*start, "\x89PNG\r\n\x1a\n", 8))
            return false;
        commit(png, Bytes(start, data.end()));
        return true;
    }
};

class Store {
    fs::path root;
    std::optional<Digest> ids[2];
    std::unique_ptr<Sha256> hash;
    fs::path slot;
    uint64_t sceneID = 0, atlasID = 0;
    Digest geometry{}, textures{};

  public:
    Store() {
        wchar_t path[32768]{};
        const DWORD size = GetEnvironmentVariableW(L"MINI_RAY_CACHE", path, 32768);
        if (size && size < 32768 && fs::path(path).is_absolute())
            root = path;
    }
    bool pending() const {
        std::error_code ec;
        return !slot.empty() && fs::is_regular_file(slot, ec);
    }
    Slot append(DXRDevice& gpu, const Scene& state, u32 part, u32 count) {
        const auto& [h, v, idx, atlas, revision] = state;
        if (root.empty() || (h.options & LINEAR))
            return {};
        try {
            if (!part) {
                const bool clean = (h.options & CLEAN) != 0;
                if (!ids[clean])
                    ids[clean] = rendererID(gpu, clean);
                hash = std::make_unique<Sha256>();
                hash->value(*ids[clean]);
                fs::create_directories(root);
                slot = root / (std::to_wstring(int(h.p[13][0])) + L".mwf");
            }
            hash->value(h);
            if (sceneID != revision) {
                Sha256 mesh;
                mesh.table(v);
                mesh.table(idx);
                geometry = mesh.finish();
                sceneID = revision;
            }
            hash->value(geometry);
            if (h.rev == 3) {
                if (atlasID != atlas.revision) {
                    Sha256 pages;
                    pages.table(atlas.words);
                    textures = pages.finish();
                    atlasID = atlas.revision;
                }
                hash->value(textures);
            }
            if (part + 1 == count)
                return {slot, hash->finish()};
        } catch (const std::exception& e) {
            fprintf(stderr, "MW cache bypassed: %s\n", e.what());
            root.clear();
            slot.clear();
        }
        return {};
    }
};
} // namespace frame_cache
