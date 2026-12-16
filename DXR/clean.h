#pragma once
// Optional OIDN 2 RT adapter. No references to a DCC program. The API entry
// points match the C header at github.com/RenderKit/oidn, tag v2.3.3.
#include <memory>
struct CleanRT {
    using Handle = void*;
    using Image = void (*)(Handle, const char*, Handle, int, size_t, size_t, size_t, size_t, size_t);
    HMODULE dll = nullptr;
    Handle device = nullptr, images[3]{}, filters[3]{};
    u32 width = 0, height = 0;
    static constexpr int d3dResource = 1 << 9;
    bool prefilter = false, canShare = false, shared = false;
    Handle (*importMemory)(Handle, int, void*, const void*, size_t) = nullptr;
    size_t size = 0;
    Handle (*newDevice)(int) = nullptr;
    void (*releaseDevice)(Handle) = nullptr;
    void (*commitDevice)(Handle) = nullptr;
    int (*getDeviceError)(Handle, const char**) = nullptr;
    int (*getDeviceInt)(Handle, const char*) = nullptr;
    Handle (*newBuffer)(Handle, size_t) = nullptr;
    void (*releaseBuffer)(Handle) = nullptr;
    void (*writeBuffer)(Handle, size_t, size_t, const void*) = nullptr;
    void (*readBuffer)(Handle, size_t, size_t, void*) = nullptr;
    Handle (*newFilter)(Handle, const char*) = nullptr;
    void (*releaseFilter)(Handle) = nullptr;
    Image setFilterImage = nullptr;
    void (*setFilterBool)(Handle, const char*, bool) = nullptr;
    void (*setFilterInt)(Handle, const char*, int) = nullptr;
    void (*setFilterFloat)(Handle, const char*, float) = nullptr;
    void (*commitFilter)(Handle) = nullptr;
    void (*executeFilter)(Handle) = nullptr;
    void error(const char* label) {
        const char* msg = nullptr;
        if (getDeviceError(device, &msg))
            throw std::runtime_error(std::string("OIDN ") + label + ": " + (msg ? msg : "unknown error"));
    }
    template <class T> void proc(T& fn, const char* symbol) {
        fn = reinterpret_cast<T>(GetProcAddress(dll, symbol));
        if (!fn)
            throw std::runtime_error(std::string("Missing OIDN 2 API ") + symbol);
    }
    static fs::path directory() {
        wchar_t path[32768]{};
        DWORD len = GetEnvironmentVariableW(L"MINI_OIDN", path, 32768);
        fs::path folder;
        if (len && len < 32768 && fs::path(path).is_absolute())
            folder = path;
        else {
            len = GetModuleFileNameW(nullptr, path, 32768);
            expect(len && len < 32768, "Cannot locate renderer");
            folder = fs::path(path).parent_path().parent_path() / L"oidn";
        }
        return folder;
    }
    void open(bool high) {
        prefilter = high;
        const auto folder = directory();
        dll = LoadLibraryExW((folder / L"OpenImageDenoise.dll").c_str(), nullptr,
                             LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR | LOAD_LIBRARY_SEARCH_SYSTEM32 |
                                 LOAD_LIBRARY_SEARCH_APPLICATION_DIR);
        if (!dll)
            throw std::runtime_error("OpenImageDenoise 2 not available; check MINI_OIDN or use --native");
        proc(newDevice, "oidnNewDevice");
        proc(releaseDevice, "oidnReleaseDevice");
        proc(commitDevice, "oidnCommitDevice");
        proc(getDeviceError, "oidnGetDeviceError");
        proc(getDeviceInt, "oidnGetDeviceInt");
        proc(newBuffer, "oidnNewBuffer");
        proc(releaseBuffer, "oidnReleaseBuffer");
        proc(writeBuffer, "oidnWriteBuffer");
        proc(readBuffer, "oidnReadBuffer");
        proc(newFilter, "oidnNewFilter");
        proc(releaseFilter, "oidnReleaseFilter");
        proc(setFilterImage, "oidnSetFilterImage");
        proc(setFilterBool, "oidnSetFilterBool");
        proc(setFilterInt, "oidnSetFilterInt");
        proc(setFilterFloat, "oidnSetFilterFloat");
        proc(commitFilter, "oidnCommitFilter");
        proc(executeFilter, "oidnExecuteFilter");
        device = newDevice(0);
        error("device");
        expect(device != nullptr, "OIDN device unavailable");
        commitDevice(device);
        error("create");
        int type = getDeviceInt(device, "type");
        error("device type");
        // OIDN 2.3 CUDA treats a committed D3D12 resource as dedicated.
        // With other ABIs or drivers, retain the ordinary host-copy path.
        importMemory = reinterpret_cast<decltype(importMemory)>(
            GetProcAddress(dll, "oidnNewSharedBufferFromWin32Handle"));
        canShare = type == 3 && importMemory && getDeviceInt(device, "version") == 20303 &&
                   (getDeviceInt(device, "externalMemoryTypes") & d3dResource) &&
                   !GetEnvironmentVariableW(L"MINI_OIDN_HOST", nullptr, 0);
        error("capabilities");
        fprintf(stderr, "OIDN %s RT %s\n",
                type == 3   ? "CUDA"
                : type == 1 ? "CPU"
                            : "GPU",
                prefilter ? "high + auxiliary filters" : "high");
    }
    void reset() {
        for (auto& p : filters)
            if (p) {
                releaseFilter(p);
                p = nullptr;
            }
        for (auto& p : images)
            if (p) {
                releaseBuffer(p);
                p = nullptr;
            }
        width = height = 0;
        shared = false;
    }
    void resize(u32 w, u32 h, DXRDevice* gpu = nullptr, Buffer* targets = nullptr) {
        if (w == width && h == height)
            return;
        reset();
        width = w;
        height = h;
        size = size_t(w) * h * 16;
        if (canShare && gpu && targets) {
            int n = 0;
            for (int j : {0, 4, 1}) {
                HANDLE handle = nullptr;
                check(
                    gpu->device->CreateSharedHandle(targets[j].Get(), nullptr, GENERIC_ALL, nullptr, &handle),
                    "Create DXR colour handle");
                auto bytes = targets[j]->GetDesc().Width;
                auto& b = images[n++];
                b = importMemory(device, d3dResource, handle, nullptr, size_t(bytes));
                CloseHandle(handle);
                error("import D3D12 surface");
                expect(b != nullptr, "Null OIDN surface");
            }
            shared = true;
        } else
            for (auto& b : images) {
                b = newBuffer(device, size);
                error("allocate");
                expect(b != nullptr, "OIDN buffer allocation failed");
            }
        auto assign = [&](Handle filter, const char* name, int index) {
            // Three float channels in a padded float4 record.
            setFilterImage(filter, name, images[index], 3, w, h, 0, 16, 16 * size_t(w));
        };
        for (int i = 0; i <= (prefilter ? 2 : 0); i++) {
            auto& f = filters[i];
            f = newFilter(device, "RT");
            error("create filter");
            expect(f != nullptr, "OIDN RT filter unavailable");
            setFilterInt(f, "maxMemoryMB", 1420);
            if (i == 0) {
                assign(f, "color", 0);
                setFilterBool(f, "hdr", true);
                // Fixed scene-referred scale avoids a frame-dependent normalization.
                setFilterFloat(f, "inputScale", 1.f);
                setFilterBool(f, "cleanAux", prefilter);
            }
            if (i == 0 || i == 1)
                assign(f, "albedo", 1);
            if (i == 0 || i == 2)
                assign(f, "normal", 2);
            assign(f, "output", i);
            commitFilter(f);
            error("commit");
        }
    }
    void filter() {
        if (prefilter) {
            executeFilter(filters[1]);
            error("albedo");
            executeFilter(filters[2]);
            error("normal");
        }
        executeFilter(filters[0]);
        error("radiance");
    }
    void run(u32 w, u32 h, const unsigned char* input, void* output) {
        resize(w, h);
        for (int j = 0; j < 3; j++)
            writeBuffer(images[j], 0, size, input + size * j);
        error("upload features");
        filter();
        readBuffer(images[0], 0, size, output);
        error("download");
    }
    ~CleanRT() {
        reset();
        if (device && releaseDevice)
            releaseDevice(device);
        if (dll)
            FreeLibrary(dll);
    }
    CleanRT() = default;
    CleanRT(const CleanRT&) = delete;
    CleanRT& operator=(const CleanRT&) = delete;
};
