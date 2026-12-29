// Aster Vision, © 2026 LoZazaMastro. GPL-3.0-or-later with the terms in in-game/NOTICE.md: keep this line.
// Direct3D 8 games, all of them 32-bit, kept out of the whole screen as direct3d9.c does with the next ones. A device
// has its table of methods inside itself here too, and is known by that alone: something that begins with the address of
// a table a little further on, whose methods are in Windows' d3d8.dll. Aster could not read one beforehand: while a game
// of Direct3D 8 has the screen, Windows makes no other device.
//
// Windows of today shows other windows over such a game, and still gives it the TV in a mode of its own: at every panel
// the game is made small, loses its device, and the TV changes mode twice. Kept, none of that happens.
//
// Direct3D 8 does not say whether a device has the whole screen: Windows does, of the game in front. A window cannot
// wait for the screen either: the frames of a kept game are always counted here.
#include "in_game.h"
#define COBJMACROS
#include <initguid.h>
#include <d3d8.h>

enum { SLOT_TEST = 3, SLOT_RESET = 14, SLOT_PRESENT = 15, SLOTS = 97, FOREIGN = 16, DEVICES = 8, OWNS_SCREEN = 3 };

typedef HRESULT (STDMETHODCALLTYPE *TestFn)(IDirect3DDevice8 *);
typedef HRESULT (STDMETHODCALLTYPE *ResetFn)(IDirect3DDevice8 *, D3DPRESENT_PARAMETERS *);
typedef HRESULT (STDMETHODCALLTYPE *PresentFn)(IDirect3DDevice8 *, const RECT *, const RECT *, HWND, const RGNDATA *);

typedef struct {
    IDirect3DDevice8 *volatile device;
    TestFn test;
    ResetFn reset;
    PresentFn present;
    HWND window;            // the one it was last told, if any
    D3DSURFACE_DESC frame;  // zero wide until it is asked
    ULONGLONG shown;        // its last frame
    ULONGLONG looked;       // when Windows was last asked who has the screen
    UINT every;             // refreshes of its own screen for one of its frames, zero when it does not wait
    int had, full, kept;
    LONG width, height;
    int places;
} Device;

static Block *block;
static Device devices[DEVICES];
static volatile LONG stopped;
static PER_THREAD int inside;

static Device *known(const IDirect3DDevice8 *device) {
    for (int i = 0; i < DEVICES; i++) if (devices[i].device == device) return &devices[i];
    return NULL;
}

/// All devices share the same code: that of another one does where this one is not known any more.
static Device *of_call(const IDirect3DDevice8 *device) {
    Device *of = known(device);
    return of ? of : &devices[0];
}

/// What a window can show as well: Direct3D 8 takes no other frame than the desktop's own in one.
static int plain(D3DFORMAT format) { return format == D3DFMT_X8R8G8B8 || format == D3DFMT_A8R8G8B8; }

static HWND window_of(Device *of, const D3DPRESENT_PARAMETERS *how) {
    if (how && how->hDeviceWindow) return how->hDeviceWindow;
    if (!how && of->window) return of->window;
    D3DDEVICE_CREATION_PARAMETERS made;
    return SUCCEEDED(IDirect3DDevice8_GetCreationParameters(of->device, &made)) ? made.hFocusWindow : NULL;
}

static int own_window(HWND window) {
    HWND own = (HWND)(UINT_PTR)block->window;
    return window && own && (window == own || GetAncestor(window, GA_ROOT) == own);
}

static int in_front(void) { return GetForegroundWindow() == (HWND)(UINT_PTR)block->window; }

/// Windows' own word on who has the screen.
static int screen_taken(void) {
    static HRESULT (WINAPI *ask)(int *);
    static int looked;
    int state = 0;
    if (!looked) {
        looked = 1;
        HMODULE shell = LoadLibraryExW(L"shell32.dll", NULL, LOAD_LIBRARY_SEARCH_SYSTEM32);
        if (shell) ask = (HRESULT (WINAPI *)(int *))(void *)GetProcAddress(shell, "SHQueryUserNotificationState");
    }
    return ask && SUCCEEDED(ask(&state)) && state == OWNS_SCREEN;
}

static int frame_known(Device *of) {
    IDirect3DSurface8 *back = NULL;
    if (of->frame.Width) return 1;
    if (FAILED(IDirect3DDevice8_GetBackBuffer(of->device, 0, D3DBACKBUFFER_TYPE_MONO, &back)) || !back) return 0;
    if (FAILED(IDirect3DSurface8_GetDesc(back, &of->frame))) of->frame.Width = 0;
    IDirect3DSurface8_Release(back);
    return of->frame.Width != 0;
}

static void let_go(Device *of) {
    of->kept = 0;
    if (block->kept) InterlockedExchange(&block->kept, 0);
}

/// What a windowed device is asked for instead of the whole screen. The window comes first: the game is waiting for it.
static HRESULT keep(Device *of, const D3DPRESENT_PARAMETERS *how) {
    D3DPRESENT_PARAMETERS use = *how;
    HWND window = window_of(of, how);
    use.Windowed = TRUE;
    use.FullScreen_RefreshRateInHz = 0;
    use.FullScreen_PresentationInterval = D3DPRESENT_INTERVAL_DEFAULT;
    if (use.SwapEffect == D3DSWAPEFFECT_COPY || use.SwapEffect == D3DSWAPEFFECT_COPY_VSYNC) use.BackBufferCount = 1;
    screen_place(window, (LONG)use.BackBufferWidth, (LONG)use.BackBufferHeight);
    HRESULT answer = of->reset(of->device, &use);
    if (FAILED(answer)) return answer;
    // As with Direct3D 9: above everything it would lie over its own picture, and Windows gives it its frame back.
    if (GetWindowLongPtrW(window, GWL_EXSTYLE) & WS_EX_TOPMOST)
        SetWindowPos(window, HWND_NOTOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_NOOWNERZORDER | SWP_ASYNCWINDOWPOS);
    screen_place(window, (LONG)use.BackBufferWidth, (LONG)use.BackBufferHeight);
    of->window = how->hDeviceWindow;
    of->width = (LONG)use.BackBufferWidth;
    of->height = (LONG)use.BackBufferHeight;
    of->frame.Width = 0;
    of->places = 0;
    of->kept = 1;
    of->full = 0;
    switch (how->FullScreen_PresentationInterval) {
        case D3DPRESENT_INTERVAL_IMMEDIATE: of->every = 0; break;
        case D3DPRESENT_INTERVAL_TWO: of->every = 2; break;
        case D3DPRESENT_INTERVAL_THREE: of->every = 3; break;
        case D3DPRESENT_INTERVAL_FOUR: of->every = 4; break;
        default: of->every = 1;
    }
    if (how->FullScreen_RefreshRateInHz) InterlockedExchange(&block->asked_hz, (LONG)how->FullScreen_RefreshRateInHz);
    InterlockedIncrement(&block->resizes);
    InterlockedIncrement(&block->asks);
    InterlockedExchange(&block->full, 0);
    InterlockedExchange(&block->ready, 1);
    InterlockedExchange(&block->kept, 1);
    return answer;
}

static int may_keep(Device *of, const D3DPRESENT_PARAMETERS *how) {
    return block->keep == 1 && screen_near() && of->had && !of->full && !stopped && plain(how->BackBufferFormat)
        && how->BackBufferWidth && how->BackBufferHeight && own_window(window_of(of, how))
        // Without a clock nothing would hold back a kept game that waits for its screen: it would run many times too fast.
        && (how->FullScreen_PresentationInterval == D3DPRESENT_INTERVAL_IMMEDIATE || screen_wait(1));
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
    if (frame->before) {
        if (of->kept && of->every) screen_wait(of->every * (UINT)(block->pace > 1 ? block->pace : 1));
        return;
    }
    if (frame->answer == D3DERR_DEVICELOST || frame->answer == D3DERR_DEVICENOTRESET) { lost(of); return; }
    HWND window = window_of(of, NULL);
    if (FAILED(frame->answer) || !own_window(window) || !frame_known(of)) return;
    block_frame(block, of->frame.Width, of->frame.Height);
    if (block->api != 8) InterlockedExchange(&block->api, 8);
    block_state(block, STATE_FRAMES, REASON_DEVICE);
    who_is_kept(of);
    if (of->kept && block->kept == 1) {
        if (screen_left()) {
            InterlockedExchange(&block->kept, 2);
            screen_fill((HWND)(UINT_PTR)block->window);
        } else if (of->places < 120) {
            // The game may give it a size as well in its first moments, for the screen it thinks it has.
            if (++of->places % 15 == 0 && in_front()) screen_place(window, of->width, of->height);
        }
        return;
    }
    ULONGLONG now = GetTickCount64();
    if (of->kept || !in_front() || (of->looked && now - of->looked < 500)) return;
    of->looked = now;
    int full = screen_taken();
    if (block->full != full) InterlockedExchange(&block->full, full);
    of->full = full;
    if (!full) return;
    of->had = plain(of->frame.Format);
    LONG ready = of->had ? 0 : -1;
    if (block->ready != ready) InterlockedExchange(&block->ready, ready);
    if (block->asked_hz) InterlockedExchange(&block->asked_hz, 0);
    let_go(of);
}

static void look(Device *of, HRESULT answer, int before) {
    Frame frame = { of, answer, before };
    if (stopped || guarded(around, &frame)) return;
    InterlockedExchange(&stopped, 1);
    block_state(block, STATE_LEFT, REASON_FAULT);
}

static HRESULT STDMETHODCALLTYPE hook_test(IDirect3DDevice8 *device) {
    Device *of = of_call(device);
    HRESULT answer = of->test(device);
    if (of->device == device && (answer == D3DERR_DEVICELOST || answer == D3DERR_DEVICENOTRESET)) lost(of);
    return answer;
}

static HRESULT STDMETHODCALLTYPE hook_present(IDirect3DDevice8 *device, const RECT *from, const RECT *to, HWND window, const RGNDATA *dirty) {
    Device *of = of_call(device);
    if (inside || of->device != device) return of->present(device, from, to, window, dirty);
    inside = 1;
    look(of, S_OK, 1);
    HRESULT answer = of->present(device, from, to, window, dirty);
    look(of, answer, 0);
    inside = 0;
    return answer;
}

static HRESULT STDMETHODCALLTYPE hook_reset(IDirect3DDevice8 *device, D3DPRESENT_PARAMETERS *how) {
    Device *of = of_call(device);
    if (inside || of->device != device) return of->reset(device, how);
    inside = 1;
    HRESULT answer = D3D_OK;
    if (how && how->Windowed) {
        // Left from the front, by the game's own choice: the next request is Windows' again.
        if (of->full && in_front()) of->had = of->full = 0;
        let_go(of);
    }
    if (!how || how->Windowed || !may_keep(of, how) || FAILED(keep(of, how))) {
        answer = of->reset(device, how);
        if (SUCCEEDED(answer)) {
            let_go(of);
            if (how) of->window = how->hDeviceWindow;
            of->frame.Width = 0;
            of->looked = 0;
        }
    }
    inside = 0;
    return answer;
}

// ---- Finding the device.

/// How large Windows' library is in memory.
static uint32_t library_size(const BYTE *library) {
    return ((const IMAGE_NT_HEADERS *)(library + ((const IMAGE_DOS_HEADER *)library)->e_lfanew))->OptionalHeader.SizeOfImage;
}

/// The first device in this piece of memory that does not lead here yet.
static void search(void *with) {
    Search *in = (Search *)with;
    const uint32_t size = library_size(in->library);
    for (void **at = in->from; at < in->to; at++) {
        UINT_PTR ahead = (UINT_PTR)*at - (UINT_PTR)at;
        if (ahead < sizeof(void *) || ahead > 0x4000 || ahead % sizeof(void *)) continue;
        void **table = (void **)*at;
        if (table + SLOTS > in->to) continue;
        // One that leads here already, in any of its methods: another overlay may have put its own over Present, or put the
        // old one back. Taken again, the others would lead to themselves for ever.
        if (table[SLOT_PRESENT] == (void *)hook_present || table[SLOT_TEST] == (void *)hook_test || table[SLOT_RESET] == (void *)hook_reset) continue;
        // For an old game Windows puts some methods of its own in the table (apphelp.dll, Reset too): not at every start.
        int foreign = 0;
        for (int i = 0; i < SLOTS && foreign <= FOREIGN; i++) if ((UINT_PTR)table[i] - (UINT_PTR)in->library >= size) foreign++;
        if (foreign <= FOREIGN) { in->device = at; in->found = table; return; }
    }
}

/// A free one, or that of the device that has shown nothing for longest: its memory does not tell that a device is gone,
/// it can stay as it was.
static Device *place_for(const IDirect3DDevice8 *device) {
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
    IDirect3DDevice8 *device = (IDirect3DDevice8 *)in->device;
    Device *of = place_for(device);
    if (!code(table[SLOT_TEST]) || !code(table[SLOT_RESET]) || !code(table[SLOT_PRESENT])) return;
    of->shown = GetTickCount64();
    of->window = NULL;
    of->frame.Width = 0;
    of->looked = 0;
    of->every = 0;
    of->had = of->full = of->kept = 0;
    of->test = (TestFn)table[SLOT_TEST];
    of->reset = (ResetFn)table[SLOT_RESET];
    of->present = (PresentFn)table[SLOT_PRESENT];
    of->device = device;
    // Where they led is known before the first of them leads here.
    MemoryBarrier();
    if (!lead_here(&table[SLOT_TEST], (void *)hook_test) || !lead_here(&table[SLOT_RESET], (void *)hook_reset)) return;
    // Last: from its next frame on the game is known.
    in->taken += lead_here(&table[SLOT_PRESENT], (void *)hook_present);
}

int eight_devices(Block *shared, const void *library) {
    Search in = { (const BYTE *)library, SLOTS, NULL, NULL, NULL, NULL, 0 };
    block = shared;
    return stopped ? 0 : search_devices(&in, search, take);
}
