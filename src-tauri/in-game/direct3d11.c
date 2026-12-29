// Aster Vision, © 2026 LoZazaMastro. GPL-3.0-or-later with the terms in in-game/NOTICE.md: keep this line.
// Games of Direct3D 10, 11 and 12, whose swap chains are the same; the pictures are drawn in those of 11 alone, the
// others are only kept out of exclusive fullscreen (screen.c), as those of Direct3D 9 and 8 (direct3d9.c, direct3d8.c). Aster asks Windows to deliver one message to the game's own window with this library
// (SetWindowsHookEx, the way Windows has for it): nothing is written into the game's memory from outside.
//
// The game's swap chains answer Present through a table of methods in Windows' dxgi.dll. Two entries of it lead here,
// and from here to where they led before. Aster has found the table in its own process: the game is not made to
// create anything.
#include "in_game.h"
#define COBJMACROS
#include <initguid.h>
#include <d3d11.h>
#include <dxgi1_2.h>

typedef HRESULT (STDMETHODCALLTYPE *PresentFn)(IDXGISwapChain *, UINT, UINT);
typedef HRESULT (STDMETHODCALLTYPE *Present1Fn)(IDXGISwapChain1 *, UINT, UINT, const DXGI_PRESENT_PARAMETERS *);

// IUnknown 0-2, IDXGIObject 3-6, IDXGIDeviceSubObject 7, IDXGISwapChain 8-17, IDXGISwapChain1 18-28.
enum { SLOT_PRESENT = 8, SLOT_PRESENT1 = 22, SLOTS = 23 };


static Block *block;
static PresentFn real_present;
static Present1Fn real_present1;
static volatile LONG started, busy, stopped;
static PER_THREAD int inside;

static Held held[ASTER_PICTURES];
// What was done to the pixels in `held`: for which picture, and whether red comes first in them now.
static struct { LONG seq; int red; } turned[ASTER_PICTURES];
static int wanted, drawn;               // of the frame in hand, for Aster's log

// Eight bits a channel are never HDR. Anything else is left as it is.
static int red_first(DXGI_FORMAT format) { return format == DXGI_FORMAT_R8G8B8A8_UNORM || format == DXGI_FORMAT_R8G8B8A8_UNORM_SRGB; }
int eight_bits(int format) {
    return red_first((DXGI_FORMAT)format) || format == DXGI_FORMAT_B8G8R8A8_UNORM || format == DXGI_FORMAT_B8G8R8A8_UNORM_SRGB;
}

/// Opaque, with the colours in the frame's order. Red and blue exchanged twice are as they were.
static void turn(int which, int red) {
    Held *picture = &held[which];
    uint32_t *pixels = (uint32_t *)picture->pixels;
    size_t count = (size_t)picture->width * picture->height;
    if (turned[which].seq != picture->seq) {
        for (size_t i = 0; i < count; i++) pixels[i] |= 0xFF000000u;
        turned[which].seq = picture->seq;
        turned[which].red = 0;
    }
    if (turned[which].red == red) return;
    for (size_t i = 0; i < count; i++) pixels[i] = (pixels[i] & 0xFF00FF00u) | (pixels[i] >> 16 & 0xFFu) | (pixels[i] & 0xFFu) << 16;
    turned[which].red = red;
}

/// Straight from this library's memory: a texture kept from one frame to the next would keep the game's device alive
/// after the game has let go of it, and a new swap chain could be refused on the same window.
static void draw_onto(ID3D11DeviceContext *context, ID3D11Texture2D *frame, int which, UINT width, UINT height, int red) {
    uint32_t x, y;
    if (!picture_place(&held[which], width, height, &x, &y)) return;
    turn(which, red);
    Span spans[ASTER_SPANS];
    uint32_t count = picture_spans(&held[which], spans), pitch = held[which].width * 4;
    for (uint32_t i = 0; i < count; i++) {
        D3D11_BOX box = { x + spans[i].left, y + spans[i].top, 0, x + spans[i].right, y + spans[i].bottom, 1 };
        const uint8_t *from = held[which].pixels + (size_t)spans[i].top * pitch + (size_t)spans[i].left * 4;
        ID3D11DeviceContext_UpdateSubresource(context, (ID3D11Resource *)frame, 0, &box, from, pitch, 0);
    }
    drawn = 1;
    InterlockedExchange(&block->pictures[which].drawn, held[which].seq);
}

static void on_frame(IDXGISwapChain *chain) {
    if (!block_alive(block)) return;
    DXGI_SWAP_CHAIN_DESC desc;
    if (FAILED(IDXGISwapChain_GetDesc(chain, &desc))) return;
    HWND window = (HWND)(UINT_PTR)block->window;
    // The frames of a Windows app often name no window: Windows puts them together with its own. The large ones are the game.
    if (block->app) { if (desc.BufferDesc.Width < 640 || desc.BufferDesc.Height < 360) return; }
    else if (desc.OutputWindow != window && GetAncestor(desc.OutputWindow, GA_ROOT) != window) return;
    // Direct3D 12 and 10 come through the same table: counted, and not drawn on.
    ID3D11Device *device = NULL;
    int api = screen_api(chain);
    if (block->api != api) InterlockedExchange(&block->api, api);
    if (api != 11 || FAILED(IDXGISwapChain_GetDevice(chain, &IID_ID3D11Device, (void **)&device)) || !device) {
        block_frame(block, desc.BufferDesc.Width, desc.BufferDesc.Height);
        block_state(block, STATE_FRAMES, REASON_DEVICE);
        return;
    }
    ID3D11Texture2D *frame = NULL;
    if (SUCCEEDED(IDXGISwapChain_GetBuffer(chain, 0, &IID_ID3D11Texture2D, (void **)&frame)) && frame) {
        D3D11_TEXTURE2D_DESC now;
        ID3D11Texture2D_GetDesc(frame, &now);
        block_frame(block, now.Width, now.Height);
        if (eight_bits(now.Format) && now.SampleDesc.Count == 1 && now.ArraySize == 1 && now.Usage == D3D11_USAGE_DEFAULT) {
            block_state(block, STATE_FRAMES, REASON_NONE);
            int any = 0;
            for (int i = 0; i < ASTER_PICTURES; i++) any |= picture_take(block, i, &held[i]) << i;
            wanted = any;
            ID3D11DeviceContext *context = NULL;
            if (any) ID3D11Device_GetImmediateContext(device, &context);
            if (context) {
                // A condition the game left on its drawing would hold for ours too: put aside, then given back.
                ID3D11Predicate *condition = NULL;
                BOOL when = FALSE;
                ID3D11DeviceContext_GetPredication(context, &condition, &when);
                if (condition) ID3D11DeviceContext_SetPredication(context, NULL, FALSE);
                for (int i = 0; i < ASTER_PICTURES; i++) if (any & 1 << i) draw_onto(context, frame, i, now.Width, now.Height, red_first(now.Format));
                if (condition) {
                    ID3D11DeviceContext_SetPredication(context, condition, when);
                    ID3D11Predicate_Release(condition);
                }
                ID3D11DeviceContext_Release(context);
            }
        } else {
            block_state(block, STATE_FRAMES, REASON_FORMAT);
        }
        ID3D11Texture2D_Release(frame);
    }
    ID3D11Device_Release(device);
}

typedef struct { IDXGISwapChain *chain; UINT flags; int64_t since; } Frame;

static void frame_work(void *with) {
    Frame *frame = (Frame *)with;
    screen_frame(frame->chain);
    // A test shows nothing. A game behind another window may send only those.
    if (!(frame->flags & DXGI_PRESENT_TEST)) on_frame(frame->chain);
    if (wanted) block_cost(block, frame->since, wanted, drawn);
}

static void before_present(IDXGISwapChain *chain, UINT flags) {
    // Another thread is already here for another window. A test matters only to a game kept out of the whole screen.
    if (stopped || ((flags & DXGI_PRESENT_TEST) && !block->able) || InterlockedCompareExchange(&busy, 1, 0)) return;
    Frame frame = { chain, flags, block_now() };
    wanted = drawn = 0;
    if (!guarded(frame_work, &frame)) {
        // Never again in this game. Aster reads the reason and leaves the game out from now on.
        InterlockedExchange(&stopped, 1);
        block_state(block, STATE_LEFT, REASON_FAULT);
    }
    InterlockedExchange(&busy, 0);
}

static HRESULT STDMETHODCALLTYPE hook_present(IDXGISwapChain *chain, UINT interval, UINT flags) {
    if (inside) return real_present(chain, interval, flags);
    inside = 1;
    before_present(chain, flags);
    UINT paced = flags & DXGI_PRESENT_TEST ? 0 : screen_interval(chain, interval);
    HRESULT answer = screen_answer(chain, real_present(chain, flags & DXGI_PRESENT_TEST ? interval : paced, flags), paced, flags & DXGI_PRESENT_TEST);
    inside = 0;
    return answer;
}

static HRESULT STDMETHODCALLTYPE hook_present1(IDXGISwapChain1 *chain, UINT interval, UINT flags, const DXGI_PRESENT_PARAMETERS *how) {
    if (inside) return real_present1(chain, interval, flags, how);
    inside = 1;
    // Only parts of the frame are shown: ours would not be among them.
    if (!how || (!how->DirtyRectsCount && !how->pScrollRect)) before_present((IDXGISwapChain *)chain, flags);
    UINT paced = flags & DXGI_PRESENT_TEST ? 0 : screen_interval(chain, interval);
    HRESULT answer = screen_answer(chain, real_present1(chain, flags & DXGI_PRESENT_TEST ? interval : paced, flags, how), paced, flags & DXGI_PRESENT_TEST);
    inside = 0;
    return answer;
}

/// Windows' own library of this name. Another one may be loaded beside it (OptiScaler's dxgi.dll), and passes the frames
/// on to this one: which mods the game may have is Aster's to say (in_game.rs, already_inside).
static HMODULE windows_own(const wchar_t *name) {
    wchar_t path[MAX_PATH];
    UINT length = GetSystemDirectoryW(path, MAX_PATH - 32);
    if (!length || length >= MAX_PATH - 32) return NULL;
    lstrcatW(path, L"\\");
    lstrcatW(path, name);
    HMODULE own = NULL;
    // Kept for as long as the game runs: its table is about to lead here.
    if (!GetModuleHandleExW(GET_MODULE_HANDLE_EX_FLAG_PIN, path, &own)) return NULL;
    return own;
}

static IMAGE_NT_HEADERS *headers(HMODULE module) {
    IMAGE_DOS_HEADER *dos = (IMAGE_DOS_HEADER *)module;
    if (dos->e_magic != IMAGE_DOS_SIGNATURE) return NULL;
    IMAGE_NT_HEADERS *nt = (IMAGE_NT_HEADERS *)((BYTE *)module + dos->e_lfanew);
    return nt->Signature == IMAGE_NT_SIGNATURE ? nt : NULL;
}

int code(const void *address) {
    MEMORY_BASIC_INFORMATION info;
    return address && VirtualQuery(address, &info, sizeof(info)) && info.State == MEM_COMMIT
        && (info.Protect & (PAGE_EXECUTE | PAGE_EXECUTE_READ | PAGE_EXECUTE_READWRITE | PAGE_EXECUTE_WRITECOPY));
}

static void put(void *with) { InterlockedExchangePointer(((void ***)with)[0], ((void **)with)[1]); }

int lead_here(void **slot, void *hook) {
    // Another overlay may close the same page again between the two lines: then once more, and never a fault in the game.
    for (int tries = 0; tries < 5; tries++) {
        DWORD old;
        // The table of a 32-bit library can share its page with code another thread of the game is running.
        if (!VirtualProtect(slot, sizeof(void *), code(slot) ? PAGE_EXECUTE_READWRITE : PAGE_READWRITE, &old)) return 0;
        void *what[2] = { (void *)slot, hook };
        int done = guarded(put, what);
        VirtualProtect(slot, sizeof(void *), old, &old);
        if (done) return 1;
    }
    return 0;
}

static LONG install_dxgi(void) {
    static const wchar_t *const devices[] = { L"d3d11.dll", L"d3d10.dll", L"d3d10_1.dll", L"d3d12.dll" };
    HMODULE dxgi = windows_own(L"dxgi.dll");
    if (!dxgi) return REASON_LIBRARIES;
    for (int i = 0; i < 4; i++) if (GetModuleHandleW(devices[i]) && !windows_own(devices[i])) return REASON_LIBRARIES;
    IMAGE_NT_HEADERS *nt = headers(dxgi);
    uint32_t at = block->methods;
    if (!nt || nt->FileHeader.TimeDateStamp != block->dxgi_stamp || nt->OptionalHeader.SizeOfImage != block->dxgi_size
        || !at || at % sizeof(void *) || (uint64_t)at + SLOTS * sizeof(void *) > block->dxgi_size) return REASON_VERSION;
    void **methods = (void **)((BYTE *)dxgi + at);
    void *present = methods[SLOT_PRESENT], *present1 = methods[SLOT_PRESENT1];
    if (!code(present) || !code(present1)) return REASON_VERSION;
    // Where they led is known before the first of them leads here.
    real_present = (PresentFn)present;
    real_present1 = (Present1Fn)present1;
    MemoryBarrier();
    if (!lead_here(&methods[SLOT_PRESENT], (void *)hook_present)) return REASON_REFUSED;
    if (lead_here(&methods[SLOT_PRESENT1], (void *)hook_present1) && block->keep) screen_install(block, methods, dxgi, block->dxgi_size);
    return REASON_NONE;
}

static DWORD WINAPI install(LPVOID unused) {
    (void)unused;
    screen_clock(block);
    LONG why = GetModuleHandleW(L"dxgi.dll") ? install_dxgi() : REASON_LIBRARIES;
    HMODULE nine = block->nine_size ? windows_own(L"d3d9.dll") : NULL;
    IMAGE_NT_HEADERS *nt = nine ? headers(nine) : NULL;
    if (nt && (nt->FileHeader.TimeDateStamp != block->nine_stamp || nt->OptionalHeader.SizeOfImage != block->nine_size)) nt = NULL;
    // Direct3D 8 is found by its shape alone: nothing of it has to be known beforehand.
    HMODULE eight = windows_own(L"d3d8.dll");
    if (why != REASON_NONE && !nt && !eight) { block_state(block, STATE_LEFT, why); return 0; }
    InterlockedCompareExchange(&block->state, STATE_IN_PLACE, STATE_NONE);
    // This thread stays, and rests: a device of Direct3D 9 is made again at every change some games make.
    if ((nt || eight) && block->keep) nine_watch(block, nt ? nine : NULL, eight, &stopped);
    return 1;
}

/// The message Aster had Windows deliver: the first one starts the work, on a thread of its own.
__declspec(dllexport) LRESULT CALLBACK aster_arrive(int hook, WPARAM wide, LPARAM low) {
    if (!InterlockedExchange(&started, 1)) {
        // Only a game Aster has prepared the memory for: in any other process this library does nothing.
        // In a Windows app the same name leads to the app's own objects, and Aster has put it there.
        wchar_t name[64];
        wsprintfW(name, L"Local\\Aster.InGame.%lu", GetCurrentProcessId());
        block = block_open(name);
        if (block) {
            library_stays();
            HANDLE thread = CreateThread(NULL, 0, install, NULL, 0, NULL);
            if (thread) CloseHandle(thread);
            else block_state(block, STATE_LEFT, REASON_REFUSED);
        }
    }
    return CallNextHookEx(NULL, hook, wide, low);
}

/// Where Windows' dxgi.dll keeps the methods of its swap chains.
static int find_methods(uint32_t *stamp, uint32_t *size, uint32_t *methods) {
    HWND window = CreateWindowExW(0, L"STATIC", L"", WS_POPUP, 0, 0, 16, 16, NULL, NULL, NULL, NULL);
    if (!window) return 0;
    int found = 0;
    HMODULE d3d11 = LoadLibraryExW(L"d3d11.dll", NULL, LOAD_LIBRARY_SEARCH_SYSTEM32);
    PFN_D3D11_CREATE_DEVICE_AND_SWAP_CHAIN create = d3d11
        ? (PFN_D3D11_CREATE_DEVICE_AND_SWAP_CHAIN)(void *)GetProcAddress(d3d11, "D3D11CreateDeviceAndSwapChain") : NULL;
    DXGI_SWAP_CHAIN_DESC desc;
    ZeroMemory(&desc, sizeof(desc));
    desc.BufferDesc.Width = 16;
    desc.BufferDesc.Height = 16;
    desc.BufferDesc.Format = DXGI_FORMAT_R8G8B8A8_UNORM;
    desc.SampleDesc.Count = 1;
    desc.BufferUsage = DXGI_USAGE_RENDER_TARGET_OUTPUT;
    desc.BufferCount = 1;
    desc.OutputWindow = window;
    desc.Windowed = TRUE;
    IDXGISwapChain *chain = NULL;
    ID3D11Device *device = NULL;
    // Windows' software device: the graphics card is not woken for this.
    if (create && SUCCEEDED(create(NULL, D3D_DRIVER_TYPE_WARP, NULL, 0, NULL, 0, D3D11_SDK_VERSION, &desc, &chain, &device, NULL, NULL)) && chain) {
        HMODULE dxgi = windows_own(L"dxgi.dll");
        IMAGE_NT_HEADERS *nt = dxgi ? headers(dxgi) : NULL;
        BYTE *table = *(BYTE **)chain;
        if (nt && table > (BYTE *)dxgi && table + SLOTS * sizeof(void *) <= (BYTE *)dxgi + nt->OptionalHeader.SizeOfImage) {
            *stamp = nt->FileHeader.TimeDateStamp;
            *size = nt->OptionalHeader.SizeOfImage;
            *methods = (uint32_t)(table - (BYTE *)dxgi);
            found = 1;
        }
    }
    if (chain) IDXGISwapChain_Release(chain);
    if (device) ID3D11Device_Release(device);
    DestroyWindow(window);
    return found;
}

/// In a process of Aster's own, as large in bits as the game: what the library has to look for in it.
__declspec(dllexport) int aster_find(Block *to) {
    int nine = nine_find(to);
    uint32_t stamp = 0, size = 0, methods = 0;
    if (find_methods(&stamp, &size, &methods)) { to->dxgi_stamp = stamp; to->dxgi_size = size; to->methods = methods; }
    return nine || methods;
}

/// Asks Windows to bring this library into the game, from the small 32-bit program (enter_32.c). The name of the
/// memory is Aster's to say: for a Windows app it is not the one the game sees.
__declspec(dllexport) int aster_enter(DWORD thread, const wchar_t *name) {
    HMODULE self = NULL;
    Block *to = block_open(name);
    if (!to) return 3;
    if (!aster_find(to)) { block_state(to, STATE_LEFT, REASON_VERSION); return 4; }
    GetModuleHandleExW(GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT | GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS, (LPCWSTR)(void *)aster_enter, &self);
    HHOOK hook = SetWindowsHookExW(WH_GETMESSAGE, aster_arrive, self, thread);
    if (!hook) return 5;
    for (int i = 0; i < 50 && to->state == STATE_NONE; i++) { PostThreadMessageW(thread, WM_NULL, 0, 0); Sleep(100); }
    UnhookWindowsHookEx(hook);
    return to->state == STATE_NONE ? 6 : 0;
}
