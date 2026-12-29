// Aster Vision, © 2026 LoZazaMastro. GPL-3.0-or-later with the terms in in-game/NOTICE.md: keep this line.
// Direct3D 9 games, 32-bit for the most part, kept out of exclusive fullscreen as screen.c does with the newer ones.
//
// A device of Direct3D 9 carries its own table of methods, inside itself: there is none in Windows' library to lead
// here. Aster has read in its own process where that table is and which code it leads to; the device of the game is
// the only thing in its memory that looks like that. Nothing of Windows' code is rewritten.
//
// The game is told nothing false here: when it asks for the whole screen again, after having lost it, it gets a window
// with the frame it asked for. Whatever fails goes to Windows' own way.
#include "in_game.h"
#define COBJMACROS
#include <initguid.h>
#include <d3d9.h>

// IUnknown 0-2, IDirect3DDevice9 3-118, IDirect3DDevice9Ex 119-133; IDirect3DSwapChain9 3 is Present.
enum { SLOT_TEST = 3, SLOT_RESET = 16, SLOT_PRESENT = 17, SLOT_PRESENT_EX = 121, SLOT_RESET_EX = 132, SLOTS = 134, CHAIN_PRESENT = 3, CHAIN_SLOTS = 10, DEVICES = 16 };

typedef HRESULT (STDMETHODCALLTYPE *TestFn)(IDirect3DDevice9 *);
typedef HRESULT (STDMETHODCALLTYPE *ResetFn)(IDirect3DDevice9 *, D3DPRESENT_PARAMETERS *);
typedef HRESULT (STDMETHODCALLTYPE *PresentFn)(IDirect3DDevice9 *, const RECT *, const RECT *, HWND, const RGNDATA *);
typedef HRESULT (STDMETHODCALLTYPE *PresentExFn)(IDirect3DDevice9 *, const RECT *, const RECT *, HWND, const RGNDATA *, DWORD);
typedef HRESULT (STDMETHODCALLTYPE *ResetExFn)(IDirect3DDevice9 *, D3DPRESENT_PARAMETERS *, D3DDISPLAYMODEEX *);
typedef HRESULT (STDMETHODCALLTYPE *ChainPresentFn)(IDirect3DSwapChain9 *, const RECT *, const RECT *, HWND, const RGNDATA *, DWORD);

typedef struct {
    IDirect3DDevice9 *volatile device;
    TestFn test;
    ResetFn reset;
    PresentFn present;
    PresentExFn present_ex;
    ResetExFn reset_ex;     // NULL for a device that is not of the newer kind
    UINT every;             // refreshes of its own screen for one of its frames, zero when it does not wait
    int counts;             // its frames were asked for without waiting: they are counted here, whatever the desktop becomes
    int had;                // it has owned the screen
    int full;               // it owns it now
    int kept;
    LONG width, height;     // the frame it asked for, for as long as its window does not have that size
    int places;
    ULONGLONG shown;        // its last frame
} Device;

static Block *block;
static Device devices[DEVICES];
static ChainPresentFn real_chain_present;
static volatile LONG stopped;
static PER_THREAD int inside;

static Device *known(const IDirect3DDevice9 *device) {
    for (int i = 0; i < DEVICES; i++) if (devices[i].device == device) return &devices[i];
    return NULL;
}

/// For the methods below: all devices share the same code, so that of another one does where this one is not known any more.
static Device *of_call(const IDirect3DDevice9 *device) {
    Device *of = known(device);
    // One of the newer kind if there is one: it has all the methods.
    for (int i = 0; !of && i < DEVICES; i++) if (devices[i].reset_ex) of = &devices[i];
    return of ? of : &devices[0];
}

/// Eight bits a channel, or the sixteen a pixel of the older games: what a window can show as well.
static int plain(D3DFORMAT format) { return format == D3DFMT_X8R8G8B8 || format == D3DFMT_A8R8G8B8 || format == D3DFMT_R5G6B5 || format == D3DFMT_X1R5G5B5; }

static HWND window_of(Device *of, const D3DPRESENT_PARAMETERS *how) {
    if (how->hDeviceWindow) return how->hDeviceWindow;
    D3DDEVICE_CREATION_PARAMETERS made;
    return SUCCEEDED(IDirect3DDevice9_GetCreationParameters(of->device, &made)) ? made.hFocusWindow : NULL;
}

static int own_window(HWND window) {
    HWND own = (HWND)(UINT_PTR)block->window;
    return window && own && (window == own || GetAncestor(window, GA_ROOT) == own);
}

static int in_front(void) { return GetForegroundWindow() == (HWND)(UINT_PTR)block->window; }

static int now_shown(Device *of, D3DPRESENT_PARAMETERS *how) {
    IDirect3DSwapChain9 *chain = NULL;
    if (FAILED(IDirect3DDevice9_GetSwapChain(of->device, 0, &chain)) || !chain) return 0;
    int done = SUCCEEDED(IDirect3DSwapChain9_GetPresentParameters(chain, how));
    IDirect3DSwapChain9_Release(chain);
    return done;
}

static UINT refreshes(UINT interval) {
    switch (interval) {
        case D3DPRESENT_INTERVAL_IMMEDIATE: return 0;
        case D3DPRESENT_INTERVAL_TWO: return 2;
        case D3DPRESENT_INTERVAL_THREE: return 3;
        case D3DPRESENT_INTERVAL_FOUR: return 4;
        default: return 1;
    }
}

/// Whether the library counts the refreshes itself: the desktop is faster than the game's own screen, or the game waits for more.
static int counted(UINT every) { return every && (block->pace > 1 || block->period > 0 || every > 1); }

static void let_go(Device *of) {
    of->kept = 0;
    if (block->kept) InterlockedExchange(&block->kept, 0);
}

/// What a windowed device is asked for instead of the whole screen. The window comes first: the game is waiting for it.
static HRESULT keep(Device *of, const D3DPRESENT_PARAMETERS *how, int newer) {
    D3DPRESENT_PARAMETERS use = *how;
    HWND window = window_of(of, how);
    UINT every = refreshes(how->PresentationInterval);
    use.Windowed = TRUE;
    use.FullScreen_RefreshRateInHz = 0;
    use.PresentationInterval = every ? D3DPRESENT_INTERVAL_ONE : D3DPRESENT_INTERVAL_IMMEDIATE;
    int counts = counted(every);
    if (counts) use.PresentationInterval = D3DPRESENT_INTERVAL_IMMEDIATE;
    if (use.SwapEffect == D3DSWAPEFFECT_COPY) use.BackBufferCount = 1;
    if (use.BackBufferWidth && use.BackBufferHeight) screen_place(window, (LONG)use.BackBufferWidth, (LONG)use.BackBufferHeight);
    HRESULT answer = newer ? of->reset_ex(of->device, &use, NULL) : of->reset(of->device, &use);
    if (FAILED(answer)) return answer;
    // Direct3D 9 leaves above everything the window of a game that has had the screen: it would lie over its own picture.
    if (GetWindowLongPtrW(window, GWL_EXSTYLE) & WS_EX_TOPMOST)
        SetWindowPos(window, HWND_NOTOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_NOOWNERZORDER | SWP_ASYNCWINDOWPOS);
    // Out of the whole screen Windows has given the window its frame back, and with it another size.
    if (use.BackBufferWidth && use.BackBufferHeight) screen_place(window, (LONG)use.BackBufferWidth, (LONG)use.BackBufferHeight);
    of->width = (LONG)use.BackBufferWidth;
    of->height = (LONG)use.BackBufferHeight;
    of->places = 0;
    of->every = every;
    of->counts = counts;
    of->kept = 1;
    of->full = 0;
    if (how->FullScreen_RefreshRateInHz) InterlockedExchange(&block->asked_hz, (LONG)how->FullScreen_RefreshRateInHz);
    InterlockedIncrement(&block->resizes);
    InterlockedIncrement(&block->asks);
    InterlockedExchange(&block->full, 0);
    InterlockedExchange(&block->ready, 1);
    InterlockedExchange(&block->kept, 1);
    return answer;
}

static int may_keep(Device *of, const D3DPRESENT_PARAMETERS *how) {
    return block->keep == 1 && screen_near() && of->had && !of->full && !stopped && plain(how->BackBufferFormat) && own_window(window_of(of, how))
        // Without a clock nothing would hold back a game whose refreshes are counted here: it would run many times too fast.
        && (!counted(refreshes(how->PresentationInterval)) || screen_wait(1));
}

/// Windows has taken the screen from it: nothing has to be said to anybody, it asks again when it is back.
static void lost(Device *of) {
    if (!of->had && !of->full) return;
    of->full = 0;
    if (block->full) InterlockedExchange(&block->full, 0);
    if (of->had && block->keep && !block->ready) InterlockedExchange(&block->ready, 1);
}

/// A game may let go of the device that was kept and make another one, for a window: what is kept is said by the device
/// that shows the frames. One that has shown none for a second is gone, or stands still.
static void who_is_kept(Device *of) {
    of->shown = GetTickCount64();
    if (of->kept) {
        if (!block->kept) InterlockedExchange(&block->kept, 1);
    } else if (block->kept) {
        for (int i = 0; i < DEVICES; i++) if (devices[i].device && devices[i].kept && of->shown - devices[i].shown < 1000) return;
        InterlockedExchange(&block->kept, 0);
    }
}

typedef struct { Device *of; HRESULT answer; int before; } Frame;

static void around(void *with) {
    Frame *frame = (Frame *)with;
    Device *of = frame->of;
    D3DPRESENT_PARAMETERS how;
    if (frame->before) {
        if (of->kept && (of->counts || counted(of->every))) screen_wait(of->every * (UINT)(block->pace > 1 ? block->pace : 1));
        return;
    }
    if (frame->answer == D3DERR_DEVICELOST || frame->answer == D3DERR_DEVICENOTRESET || frame->answer == S_PRESENT_OCCLUDED) {
        lost(of);
        // The newer kind gets the screen back without asking, and loses nothing of its own when its frames change.
        if (frame->answer == S_PRESENT_OCCLUDED && of->reset_ex && !of->kept && now_shown(of, &how) && !how.Windowed && may_keep(of, &how)) keep(of, &how, 1);
        return;
    }
    if (FAILED(frame->answer) || !now_shown(of, &how) || !own_window(window_of(of, &how))) return;
    block_frame(block, how.BackBufferWidth, how.BackBufferHeight);
    if (block->api != 9) InterlockedExchange(&block->api, 9);
    if (block->effect != (LONG)how.SwapEffect) InterlockedExchange(&block->effect, (LONG)how.SwapEffect);
    block_state(block, STATE_FRAMES, REASON_DEVICE);
    who_is_kept(of);
    int full = !how.Windowed;
    if (block->full != full) InterlockedExchange(&block->full, full);
    of->full = full;
    if (full) {
        of->had = plain(how.BackBufferFormat);
        LONG ready = of->had ? 0 : -1;
        if (block->ready != ready) InterlockedExchange(&block->ready, ready);
        if (block->asked_hz) InterlockedExchange(&block->asked_hz, 0);
        let_go(of);
    } else if (of->kept && block->kept == 1) {
        if (screen_left()) {
            InterlockedExchange(&block->kept, 2);
            screen_fill((HWND)(UINT_PTR)block->window);
        } else if (of->places < 120) {
            // The game may give it a size as well in its first moments, for the screen it thinks it has.
            if (++of->places % 15 == 0 && of->width && of->height && in_front()) screen_place(window_of(of, &how), of->width, of->height);
        }
    }
}

static void look(Device *of, HRESULT answer, int before) {
    Frame frame = { of, answer, before };
    if (stopped || guarded(around, &frame)) return;
    InterlockedExchange(&stopped, 1);
    block_state(block, STATE_LEFT, REASON_FAULT);
}

static HRESULT STDMETHODCALLTYPE hook_test(IDirect3DDevice9 *device) {
    Device *of = of_call(device);
    HRESULT answer = of->test(device);
    if (of->device == device && (answer == D3DERR_DEVICELOST || answer == D3DERR_DEVICENOTRESET)) lost(of);
    return answer;
}

static HRESULT STDMETHODCALLTYPE hook_present(IDirect3DDevice9 *device, const RECT *from, const RECT *to, HWND window, const RGNDATA *dirty) {
    Device *of = of_call(device);
    if (inside || of->device != device) return of->present(device, from, to, window, dirty);
    inside = 1;
    look(of, S_OK, 1);
    HRESULT answer = of->present(device, from, to, window, dirty);
    look(of, answer, 0);
    inside = 0;
    return answer;
}

static HRESULT STDMETHODCALLTYPE hook_present_ex(IDirect3DDevice9 *device, const RECT *from, const RECT *to, HWND window, const RGNDATA *dirty, DWORD flags) {
    Device *of = of_call(device);
    if (inside || of->device != device) return of->present_ex(device, from, to, window, dirty, flags);
    inside = 1;
    look(of, S_OK, 1);
    HRESULT answer = of->present_ex(device, from, to, window, dirty, flags);
    look(of, answer, 0);
    inside = 0;
    return answer;
}

static HRESULT STDMETHODCALLTYPE hook_chain_present(IDirect3DSwapChain9 *chain, const RECT *from, const RECT *to, HWND window, const RGNDATA *dirty, DWORD flags) {
    IDirect3DDevice9 *device = NULL;
    Device *of = NULL;
    if (!inside && SUCCEEDED(IDirect3DSwapChain9_GetDevice(chain, &device)) && device) { of = known(device); IDirect3DDevice9_Release(device); }
    if (!of) return real_chain_present(chain, from, to, window, dirty, flags);
    inside = 1;
    look(of, S_OK, 1);
    HRESULT answer = real_chain_present(chain, from, to, window, dirty, flags);
    look(of, answer, 0);
    inside = 0;
    return answer;
}

static HRESULT reset(Device *of, D3DPRESENT_PARAMETERS *how, D3DDISPLAYMODEEX *mode, int newer) {
    if (how && how->Windowed) {
        // Left from the front, by the game's own choice: the next request is Windows' again.
        if (of->full && in_front()) of->had = 0;
        let_go(of);
    } else if (how && may_keep(of, how) && SUCCEEDED(keep(of, how, newer))) {
        return D3D_OK;
    }
    HRESULT answer = newer ? of->reset_ex(of->device, how, mode) : of->reset(of->device, how);
    if (SUCCEEDED(answer)) let_go(of);
    return answer;
}

static HRESULT STDMETHODCALLTYPE hook_reset(IDirect3DDevice9 *device, D3DPRESENT_PARAMETERS *how) {
    Device *of = of_call(device);
    if (inside || of->device != device) return of->reset(device, how);
    inside = 1;
    HRESULT answer = reset(of, how, NULL, 0);
    inside = 0;
    return answer;
}

static HRESULT STDMETHODCALLTYPE hook_reset_ex(IDirect3DDevice9 *device, D3DPRESENT_PARAMETERS *how, D3DDISPLAYMODEEX *mode) {
    Device *of = of_call(device);
    if (inside || of->device != device) return of->reset_ex(device, how, mode);
    inside = 1;
    HRESULT answer = reset(of, how, mode, 1);
    inside = 0;
    return answer;
}

// ---- Finding the device.

/// The first device in this piece of memory that does not lead here yet.
static void search(void *with) {
    Search *in = (Search *)with;
    void *test = (void *)(in->library + block->nine_test), *present = (void *)(in->library + block->nine_present);
    for (void **at = in->from; at < in->to; at++) {
        if (*at != test || at + SLOTS - SLOT_TEST > in->to || at[SLOT_PRESENT - SLOT_TEST] != present) continue;
        void **table = at - SLOT_TEST;
        BYTE *device = (BYTE *)table - block->nine_offset;
        if ((void **)device >= in->from && *(void ***)device == table) { in->found = table; return; }
    }
}

/// A free one, or that of the device that has shown nothing for longest: its memory does not tell that a device is gone,
/// it can stay as it was.
static Device *place_for(const IDirect3DDevice9 *device) {
    Device *of = known(device), *oldest = &devices[0];
    for (int i = 0; i < DEVICES && !of; i++) {
        if (!devices[i].device) of = &devices[i];
        else if (devices[i].shown < oldest->shown) oldest = &devices[i];
    }
    return of ? of : oldest;
}

static void take(void *with) {
    Search *in = (Search *)with;
    void **table = in->found;
    IDirect3DDevice9 *device = (IDirect3DDevice9 *)((BYTE *)table - block->nine_offset);
    Device *of = place_for(device);
    // Windows itself may have put a method of its own in some of these for an old game: any code will do.
    if (!code(table[SLOT_RESET])) return;
    of->shown = GetTickCount64();
    of->every = 0;
    of->had = of->full = of->kept = 0;
    of->test = (TestFn)table[SLOT_TEST];
    of->reset = (ResetFn)table[SLOT_RESET];
    of->present = (PresentFn)table[SLOT_PRESENT];
    int newer = code(table[SLOT_PRESENT_EX]) && code(table[SLOT_RESET_EX]);
    of->present_ex = newer ? (PresentExFn)table[SLOT_PRESENT_EX] : NULL;
    of->reset_ex = newer ? (ResetExFn)table[SLOT_RESET_EX] : NULL;
    of->device = device;
    // Where they led is known before the first of them leads here.
    MemoryBarrier();
    if (!lead_here(&table[SLOT_TEST], (void *)hook_test) || !lead_here(&table[SLOT_RESET], (void *)hook_reset)) return;
    if (newer) {
        lead_here(&table[SLOT_RESET_EX], (void *)hook_reset_ex);
        lead_here(&table[SLOT_PRESENT_EX], (void *)hook_present_ex);
    }
    // Last: from its next frame on the game is known.
    in->taken += lead_here(&table[SLOT_PRESENT], (void *)hook_present);
}

int search_devices(Search *in, void (*look_in)(void *), void (*take_it)(void *)) {
    MEMORY_BASIC_INFORMATION info;
    // Numbers and not pointers: the first address is zero.
    for (UINT_PTR at = 0, next; VirtualQuery((void *)at, &info, sizeof(info)); at = next) {
        next = (UINT_PTR)info.BaseAddress + info.RegionSize;
        if (next <= at) break;
        if (info.State != MEM_COMMIT || info.Type != MEM_PRIVATE || info.Protect != PAGE_READWRITE) continue;
        in->from = (void **)info.BaseAddress;
        in->to = (void **)((BYTE *)info.BaseAddress + info.RegionSize);
        in->found = NULL;
        // Memory the game gives back while it is being read ends the search in that piece alone.
        while (guarded(look_in, in) && in->found && guarded(take_it, in)) {
            in->from = in->found + in->slots;
            in->found = NULL;
        }
    }
    return in->taken;
}

/// Looks for the game's device, and for a new one when it makes it again: only while no frame is seen. A program that
/// has the library and never uses it is left in peace after a while, until it makes another window.
void nine_watch(Block *shared, const void *nine, const void *eight, volatile LONG *ended) {
    const BYTE *library = (const BYTE *)nine;
    LARGE_INTEGER second;
    QueryPerformanceFrequency(&second);
    block = shared;
    void **chain = library && block->nine_chain ? (void **)(library + block->nine_chain) : NULL;
    if (chain && code(chain[CHAIN_PRESENT])) {
        real_chain_present = (ChainPresentFn)chain[CHAIN_PRESENT];
        MemoryBarrier();
        lead_here(&chain[CHAIN_PRESENT], (void *)hook_chain_present);
    }
    uint64_t window = 0;
    int in_vain = 0;
    ULONGLONG before = GetTickCount64();
    for (DWORD rest = 250; !*ended && !stopped;) {
        int seen = block->last && block_now() - block->last < second.QuadPart * 3;
        // Longer than any rest here: the PC slept, and the game may have to make its device again.
        ULONGLONG now = GetTickCount64();
        if (now - before > 60000) in_vain = 0;
        before = now;
        if (window != block->window) { window = block->window; in_vain = 0; rest = 250; }
        if (!seen && in_vain < 8 && block_alive(block) && in_front()) {
            int taken = 0;
            if (library) {
                Search in = { library, SLOTS, NULL, NULL, NULL, NULL, 0 };
                taken = search_devices(&in, search, take);
            }
#ifndef _WIN64
            if (eight) taken += eight_devices(block, eight);
#else
            (void)eight;
#endif
            if (taken && !block->able) InterlockedExchange(&block->able, 1);
            in_vain = taken ? 0 : in_vain + 1;
            if (taken) rest = 2000;
            else if (rest < 16000) rest *= 2;
        } else rest = 2000;
        Sleep(rest);
    }
}

/// In a process of Aster's own: where a device keeps its table, and which code it leads to.
int nine_find(Block *to) {
    HMODULE library = LoadLibraryExW(L"d3d9.dll", NULL, LOAD_LIBRARY_SEARCH_SYSTEM32);
    IDirect3D9 *(WINAPI *create)(UINT) = library ? (IDirect3D9 *(WINAPI *)(UINT))(void *)GetProcAddress(library, "Direct3DCreate9") : NULL;
    HWND window = create ? CreateWindowExW(0, L"STATIC", L"", WS_POPUP, 0, 0, 16, 16, NULL, NULL, NULL, NULL) : NULL;
    IDirect3D9 *root = window ? create(D3D_SDK_VERSION) : NULL;
    IDirect3DDevice9 *device = NULL;
    D3DPRESENT_PARAMETERS how;
    ZeroMemory(&how, sizeof(how));
    how.BackBufferWidth = how.BackBufferHeight = 16;
    how.Windowed = TRUE;
    how.SwapEffect = D3DSWAPEFFECT_DISCARD;
    how.hDeviceWindow = window;
    // The graphics card's own only in the small program that is there for this: the swap chains have no other.
    int whole = sizeof(void *) == 4 && root && SUCCEEDED(IDirect3D9_CreateDevice(root, 0, D3DDEVTYPE_HAL, window, D3DCREATE_SOFTWARE_VERTEXPROCESSING, &how, &device));
    if (!whole) device = NULL;
    if (root && !device && FAILED(IDirect3D9_CreateDevice(root, 0, D3DDEVTYPE_NULLREF, window, D3DCREATE_SOFTWARE_VERTEXPROCESSING, &how, &device))) device = NULL;
    int found = 0;
    if (device) {
        IMAGE_NT_HEADERS *nt = (IMAGE_NT_HEADERS *)((BYTE *)library + ((IMAGE_DOS_HEADER *)library)->e_lfanew);
        BYTE *own = (BYTE *)library, *table = *(BYTE **)device;
        uint32_t size = nt->OptionalHeader.SizeOfImage;
        void **methods = (void **)table;
        ptrdiff_t offset = table - (BYTE *)device;
        if (offset > 0 && offset < 0x100000 && (BYTE *)methods[SLOT_TEST] > own && (BYTE *)methods[SLOT_TEST] < own + size
            && (BYTE *)methods[SLOT_PRESENT] > own && (BYTE *)methods[SLOT_PRESENT] < own + size) {
            to->nine_stamp = nt->FileHeader.TimeDateStamp;
            to->nine_offset = (uint32_t)offset;
            to->nine_test = (uint32_t)((BYTE *)methods[SLOT_TEST] - own);
            to->nine_present = (uint32_t)((BYTE *)methods[SLOT_PRESENT] - own);
            IDirect3DSwapChain9 *chain = NULL;
            if (whole && SUCCEEDED(IDirect3DDevice9_GetSwapChain(device, 0, &chain)) && chain) {
                BYTE *at = *(BYTE **)chain;
                if (at > own && at + CHAIN_SLOTS * sizeof(void *) < own + size) to->nine_chain = (uint32_t)(at - own);
                IDirect3DSwapChain9_Release(chain);
            }
            MemoryBarrier();
            to->nine_size = size;
            found = 1;
        }
        IDirect3DDevice9_Release(device);
    }
    if (root) IDirect3D9_Release(root);
    if (window) DestroyWindow(window);
    return found;
}
