// Aster Vision, © 2026 LoZazaMastro. GPL-3.0-or-later with the terms in in-game/NOTICE.md: keep this line.
// A game that owns the screen keeps everything else off it, and brings the TV into a mode of its own.
// Like gamescope on Linux: the game asks for the screen, is told it has it, and keeps the window and the resolution
// it chose. Aster shows that window as large as the screen (src/in_game_picture.rs), and its own windows stay above.
//
// Only after the game has really had the screen once and has let go of it because Aster came in front: nothing is
// taken away from a game that is showing itself. A game that went well this way before is kept from its first request.
// Whatever is unknown goes to Windows' own method.
#include "in_game.h"
#define COBJMACROS
#include <initguid.h>
#include <d3d11.h>
#include <dxgi1_2.h>
#include <dwmapi.h>

// IDXGISwapChain 8-17, IDXGISwapChain1 18-28.
enum { SLOT_SET_FULL = 10, SLOT_GET_FULL = 11, SLOT_GET_DESC = 12, SLOT_BUFFERS = 13, SLOT_TARGET = 14, SLOT_FULL_DESC = 19 };

typedef HRESULT (STDMETHODCALLTYPE *SetFullFn)(IDXGISwapChain *, BOOL, IDXGIOutput *);
typedef HRESULT (STDMETHODCALLTYPE *GetFullFn)(IDXGISwapChain *, BOOL *, IDXGIOutput **);
typedef HRESULT (STDMETHODCALLTYPE *GetDescFn)(IDXGISwapChain *, DXGI_SWAP_CHAIN_DESC *);
typedef HRESULT (STDMETHODCALLTYPE *BuffersFn)(IDXGISwapChain *, UINT, UINT, UINT, DXGI_FORMAT, UINT);
typedef HRESULT (STDMETHODCALLTYPE *TargetFn)(IDXGISwapChain *, const DXGI_MODE_DESC *);
typedef HRESULT (STDMETHODCALLTYPE *FullDescFn)(IDXGISwapChain1 *, DXGI_SWAP_CHAIN_FULLSCREEN_DESC *);

static SetFullFn real_set_full;
static GetFullFn real_get_full;
static GetDescFn real_get_desc;
static BuffersFn real_buffers;
static TargetFn real_target;
static FullDescFn real_full_desc;

static Block *block;
static const BYTE *windows_dxgi;
static uint32_t windows_size;
static volatile LONG had_screen;
static volatile LONG gave_back;     // the game itself left the screen: it is in a window because it wants to be
static volatile LONG asked_width, asked_height;  // the screen the game last had, or asked for since
static ULONGLONG lost_since, told_size;
static int here;                       // Aster was there at the last kept frame
static int64_t shown;               // the refresh the last frame was let go with, or the moment its own screen would have shown it
static LONG refresh_of;             // the pace `refresh` was read for
static ULONGLONG refresh_read;      // when it was last asked
static int64_t refresh;             // how long the desktop shows a frame
static int64_t grid, step, grid_read;   // when the desktop has refreshed, and how often, as Windows measured it last
static HANDLE timer;
static HRESULT (WINAPI *composition)(HWND, DWM_TIMING_INFO *);

// The mark is on the swap chain itself, and goes with it: an address used again by a new one never inherits it.
static const GUID MARK = { 0x5d1f0c52, 0x7a3e, 0x4c0b, { 0x9a, 0x61, 0x2f, 0x8e, 0x14, 0xb7, 0x33, 0x0d } };
static const GUID TEN = { 0x9B7E4C0F, 0x342C, 0x4106, { 0xA1, 0x9F, 0x4F, 0x27, 0x04, 0xF6, 0x89, 0xF0 } };
static const GUID TWELVE = { 0x189819F1, 0x1DB6, 0x4B57, { 0xBE, 0x54, 0x18, 0x21, 0x33, 0x9B, 0x85, 0xF7 } };

static int marked(IDXGISwapChain *chain) {
    LONG mark = 0;
    UINT size = sizeof(mark);
    return block->kept && SUCCEEDED(IDXGISwapChain_GetPrivateData(chain, &MARK, &size, &mark)) && size == sizeof(mark) && mark == 1;
}

static int mark(IDXGISwapChain *chain, int on) {
    LONG one = 1;
    HRESULT answer = IDXGISwapChain_SetPrivateData(chain, &MARK, on ? sizeof(one) : 0, on ? &one : NULL);
    InterlockedExchange(&block->kept, on && SUCCEEDED(answer));
    return SUCCEEDED(answer);
}

/// A call dxgi.dll makes to itself is never answered here.
static int from_windows(const void *caller) { return (const BYTE *)caller >= windows_dxgi && (const BYTE *)caller < windows_dxgi + windows_size; }

static int owns_screen(IDXGISwapChain *chain) {
    BOOL full = FALSE;
    return SUCCEEDED(real_get_full(chain, &full, NULL)) && full;
}

static HWND game_window(void) { return (HWND)(UINT_PTR)block->window; }

static int own_window(const DXGI_SWAP_CHAIN_DESC *desc) {
    HWND window = game_window();
    return window && (desc->OutputWindow == window || GetAncestor(desc->OutputWindow, GA_ROOT) == window);
}

static int made_by(IDXGISwapChain *chain, const GUID *kind) {
    IUnknown *device = NULL;
    if (FAILED(IDXGISwapChain_GetDevice(chain, kind, (void **)&device)) || !device) return 0;
    IUnknown_Release(device);
    return 1;
}

/// A device of Direct3D 10 answers to 11 as well: asked first.
int screen_api(void *of) {
    IDXGISwapChain *chain = (IDXGISwapChain *)of;
    return made_by(chain, &TEN) ? 10 : made_by(chain, &IID_ID3D11Device) ? 11 : made_by(chain, &TWELVE) ? 12 : 0;
}

/// The screen the game asks for is the one its window is on.
static int same_screen(IDXGIOutput *output, HWND window) {
    DXGI_OUTPUT_DESC desc;
    return !output || (SUCCEEDED(IDXGIOutput_GetDesc(output, &desc)) && desc.Monitor == MonitorFromWindow(window, MONITOR_DEFAULTTONEAREST));
}

/// What a window shows as well as the whole screen does. More than eight bits a channel only where the desktop itself is
/// in HDR, and for frames that are flipped: Windows cuts the others down to eight.
static int same_in_window(const DXGI_SWAP_CHAIN_DESC *desc) {
    DXGI_FORMAT format = desc->BufferDesc.Format;
    return eight_bits(format) || (block->hdr && desc->SwapEffect >= DXGI_SWAP_EFFECT_FLIP_SEQUENTIAL
        && (format == DXGI_FORMAT_R16G16B16A16_FLOAT || format == DXGI_FORMAT_R10G10B10A2_UNORM));
}

static int may_keep(IDXGISwapChain *chain, IDXGIOutput *output, DXGI_SWAP_CHAIN_DESC *desc) {
    return block->keep == 1 && screen_near() && (had_screen || block->known) && SUCCEEDED(real_get_desc(chain, desc)) && own_window(desc)
        && same_in_window(desc) && desc->BufferDesc.Width && desc->BufferDesc.Height
        && !owns_screen(chain) && same_screen(output, desc->OutputWindow) && screen_api(chain);
}

/// From here on Windows leaves the game's window to the game: it gives it the screen back only when it is asked.
/// Never while the game owns the screen: Windows would not follow its changes of mode any more.
static int leave_window(IDXGISwapChain *chain, HWND window) {
    IDXGIFactory *factory = NULL;
    if (FAILED(IDXGISwapChain_GetParent(chain, &IID_IDXGIFactory, (void **)&factory)) || !factory) return 0;
    int done = SUCCEEDED(IDXGIFactory_MakeWindowAssociation(factory, window, DXGI_MWA_NO_WINDOW_CHANGES | DXGI_MWA_NO_ALT_ENTER));
    IDXGIFactory_Release(factory);
    if (done) InterlockedExchange(&block->ready, 1);
    return done;
}

/// The window takes the size of the game's own screen: Aster may have stretched it meanwhile, and a game that follows
/// its window would draw as many pixels as the TV has. `wait`: the game is waiting for its window as well. Within a
/// frame nobody is, and the thread of the window may be waiting for that very frame.
static void own_size(IDXGISwapChain *chain, const DXGI_SWAP_CHAIN_DESC *desc, int wait) {
    RECT client;
    LONG width = asked_width ? asked_width : (LONG)desc->BufferDesc.Width, height = asked_height ? asked_height : (LONG)desc->BufferDesc.Height;
    screen_fit(desc->OutputWindow, &width, &height);
    if (!GetClientRect(desc->OutputWindow, &client) || (client.right == width && client.bottom == height)) return;
    if (wait) {
        DXGI_MODE_DESC mode = desc->BufferDesc;
        mode.Width = (UINT)width;
        mode.Height = (UINT)height;
        real_target(chain, &mode);
        return;
    }
    RECT outer;
    if (!GetWindowRect(desc->OutputWindow, &outer)) return;
    SetWindowPos(desc->OutputWindow, NULL, 0, 0, outer.right - outer.left + width - client.right, outer.bottom - outer.top + height - client.bottom,
        SWP_NOMOVE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_NOOWNERZORDER | SWP_ASYNCWINDOWPOS);
}

static HRESULT STDMETHODCALLTYPE hook_set_full(IDXGISwapChain *chain, BOOL full, IDXGIOutput *output) {
    DXGI_SWAP_CHAIN_DESC desc;
    if (from_windows(CALLER())) return real_set_full(chain, full, output);
    if (!full) {
        if (marked(chain)) mark(chain, 0);
        // Left from the front, by the game's own choice: the next request is Windows' again.
        if (owns_screen(chain) && GetForegroundWindow() == game_window()) InterlockedExchange(&had_screen, 0);
        InterlockedExchange(&gave_back, 1);
        asked_width = asked_height = 0;
        return real_set_full(chain, full, output);
    }
    if (marked(chain) && block->kept == 1 && block->keep == 1) { InterlockedIncrement(&block->asks); return S_OK; }
    // A game that shows no frame from behind has not left its window to itself yet.
    if (!may_keep(chain, output, &desc) || !leave_window(chain, desc.OutputWindow) || !mark(chain, 1)) return real_set_full(chain, full, output);
    // From here on as if it had really had the screen.
    InterlockedExchange(&had_screen, 1);
    InterlockedExchange(&gave_back, 0);
    InterlockedIncrement(&block->asks);
    own_size(chain, &desc, 1);
    return S_OK;
}

static HRESULT STDMETHODCALLTYPE hook_get_full(IDXGISwapChain *chain, BOOL *full, IDXGIOutput **output) {
    if (from_windows(CALLER()) || !marked(chain)) return real_get_full(chain, full, output);
    if (full) *full = TRUE;
    if (output) {
        *output = NULL;
        IDXGISwapChain_GetContainingOutput(chain, output);
    }
    return S_OK;
}

static HRESULT STDMETHODCALLTYPE hook_get_desc(IDXGISwapChain *chain, DXGI_SWAP_CHAIN_DESC *desc) {
    HRESULT answer = real_get_desc(chain, desc);
    if (SUCCEEDED(answer) && desc && !from_windows(CALLER()) && marked(chain)) desc->Windowed = FALSE;
    return answer;
}

static HRESULT STDMETHODCALLTYPE hook_full_desc(IDXGISwapChain1 *chain, DXGI_SWAP_CHAIN_FULLSCREEN_DESC *desc) {
    HRESULT answer = real_full_desc(chain, desc);
    if (SUCCEEDED(answer) && desc && !from_windows(CALLER()) && marked((IDXGISwapChain *)chain)) desc->Windowed = FALSE;
    return answer;
}

static HRESULT STDMETHODCALLTYPE hook_buffers(IDXGISwapChain *chain, UINT count, UINT width, UINT height, DXGI_FORMAT format, UINT flags) {
    if (block->kept) InterlockedIncrement(&block->resizes);
    return real_buffers(chain, count, width, height, format, flags);
}

/// In a window this only gives the window its size: what a game that has changed its resolution waits for.
static HRESULT STDMETHODCALLTYPE hook_target(IDXGISwapChain *chain, const DXGI_MODE_DESC *mode) {
    DXGI_MODE_DESC fitted;
    if (mode && !from_windows(CALLER())) {
        if (block->kept) InterlockedIncrement(&block->resizes);
        if (mode->Width && mode->Height) { asked_width = (LONG)mode->Width; asked_height = (LONG)mode->Height; }
        if (block->kept && mode->RefreshRate.Numerator && mode->RefreshRate.Denominator)
            InterlockedExchange(&block->asked_hz, (LONG)((mode->RefreshRate.Numerator + mode->RefreshRate.Denominator / 2) / mode->RefreshRate.Denominator));
        if (block->kept == 1 && mode->Width && mode->Height && marked(chain)) {
            LONG width = (LONG)mode->Width, height = (LONG)mode->Height;
            screen_fit(game_window(), &width, &height);
            fitted = *mode;
            fitted.Width = (UINT)width;
            fitted.Height = (UINT)height;
            mode = &fitted;
        }
    }
    return real_target(chain, mode);
}

/// Aster is gone, or the player turned this off: the window fills the screen by itself, and the next request for the
/// screen is Windows' again. Never the screen itself from here: a game must prepare its frames for that.
void screen_fill(HWND window) {
    MONITORINFO info;
    RECT edge = { 0, 0, 0, 0 };
    info.cbSize = sizeof(info);
    if (!GetMonitorInfoW(MonitorFromWindow(window, MONITOR_DEFAULTTONEAREST), &info)) return;
    AdjustWindowRectEx(&edge, (DWORD)GetWindowLongPtrW(window, GWL_STYLE), FALSE, (DWORD)GetWindowLongPtrW(window, GWL_EXSTYLE));
    SetWindowPos(window, HWND_TOP, info.rcMonitor.left + edge.left, info.rcMonitor.top + edge.top,
        info.rcMonitor.right - info.rcMonitor.left + edge.right - edge.left,
        info.rcMonitor.bottom - info.rcMonitor.top + edge.bottom - edge.top, SWP_ASYNCWINDOWPOS | SWP_NOACTIVATE | SWP_NOOWNERZORDER);
}

void screen_fit(HWND window, LONG *width, LONG *height) {
    MONITORINFO info;
    info.cbSize = sizeof(info);
    if (*width <= 0 || *height <= 0 || !GetMonitorInfoW(MonitorFromWindow(window, MONITOR_DEFAULTTONEAREST), &info)) return;
    LONG wide = info.rcMonitor.right - info.rcMonitor.left, high = info.rcMonitor.bottom - info.rcMonitor.top;
    if (*width > wide) { *height = MulDiv(*height, wide, *width); *width = wide; }
    if (*height > high) { *width = MulDiv(*width, high, *height); *height = high; }
}

void screen_place(HWND window, LONG width, LONG height) {
    MONITORINFO info;
    RECT client, outer;
    POINT inner = { 0, 0 };
    screen_fit(window, &width, &height);
    info.cbSize = sizeof(info);
    if (!GetMonitorInfoW(MonitorFromWindow(window, MONITOR_DEFAULTTONEAREST), &info) || !GetClientRect(window, &client) || !GetWindowRect(window, &outer)
        || !ClientToScreen(window, &inner)) return;
    if (client.right == width && client.bottom == height && inner.x == info.rcMonitor.left && inner.y == info.rcMonitor.top) return;
    // A window of another thread is never waited for: that thread may be waiting for this one.
    UINT flags = SWP_NOZORDER | SWP_NOACTIVATE | SWP_NOOWNERZORDER;
    if (GetWindowThreadProcessId(window, NULL) != GetCurrentThreadId()) flags |= SWP_ASYNCWINDOWPOS;
    SetWindowPos(window, NULL, info.rcMonitor.left - (inner.x - outer.left), info.rcMonitor.top - (inner.y - outer.top),
        outer.right - outer.left + width - client.right, outer.bottom - outer.top + height - client.bottom, flags);
}

/// Whether a game that asks for its screen may be kept. After a sleep of the PC it can ask before Aster has given its
/// first sign of life again: what was there at the last kept frame is there until it has been missed for a while.
int screen_near(void) {
    // Only one that is kept now: for the others Aster may have been gone for long, and nobody would have noticed.
    return block_alive(block) || (block->beat && here && block->kept == 1 && (!lost_since || GetTickCount64() - lost_since <= ASTER_LOST_MS));
}

int screen_left(void) {
    if (block->keep && block_alive(block)) { lost_since = 0; here = 1; return 0; }
    // Counted from the first frame without Aster: neither the PC's sleep nor a rest of the game is silence.
    ULONGLONG now = GetTickCount64();
    if (!lost_since) lost_since = now;
    if ((block->keep && now - lost_since <= ASTER_LOST_MS) || GetForegroundWindow() != game_window()) return 0;
    lost_since = 0;
    here = 0;
    return 1;
}

void screen_frame(void *of) {
    IDXGISwapChain *chain = (IDXGISwapChain *)of;
    DXGI_SWAP_CHAIN_DESC desc;
    if (!block || !block->able || FAILED(real_get_desc(chain, &desc)) || !own_window(&desc)) return;
    int full = owns_screen(chain);
    if (block->effect != (LONG)desc.SwapEffect) InterlockedExchange(&block->effect, (LONG)desc.SwapEffect);
    if (block->full != full) InterlockedExchange(&block->full, full);
    if (full) {
        InterlockedExchange(&had_screen, same_in_window(&desc) && screen_api(chain));
        InterlockedExchange(&gave_back, 0);
        asked_width = (LONG)desc.BufferDesc.Width;
        asked_height = (LONG)desc.BufferDesc.Height;
        if (block->asked_hz) InterlockedExchange(&block->asked_hz, 0);
        LONG ready = had_screen ? 0 : -1;   // -1: it will never be kept
        if (block->ready != ready) InterlockedExchange(&block->ready, ready);
        if (marked(chain)) { mark(chain, 0); InterlockedIncrement(&block->returned); }
        else if (block->kept) InterlockedExchange(&block->kept, 0);
        return;
    }
    // The game has made its swap chain again: the mark went with the old one.
    if (block->kept && !marked(chain)) { InterlockedExchange(&block->kept, 0); InterlockedExchange(&block->ready, 0); }
    // Its size too, while something of Aster covers it: on its way back nothing moves any more.
    if (had_screen && block->keep && !block->ready && leave_window(chain, desc.OutputWindow)
        && block->keep == 1 && !gave_back && GetForegroundWindow() != game_window()) own_size(chain, &desc, 0);
    // In front again after Windows took the screen from it. Most games ask for it now; the others leave that to Windows,
    // which was told to keep out: for them this is the request.
    if (!block->kept && block->ready == 1 && !gave_back && GetForegroundWindow() == game_window() && may_keep(chain, NULL, &desc) && mark(chain, 1)) {
        InterlockedIncrement(&block->asks);
        own_size(chain, &desc, 0);
    }
    // Windows was told to keep out, and then Aster went away before the game came back.
    int left = !block->kept && block->ready == 1 && !gave_back;
    if (!left && (block->kept != 1 || !marked(chain))) { lost_since = 0; return; }
    if (screen_left()) {
        if (left) mark(chain, 1);
        InterlockedExchange(&block->kept, 2);
        screen_fill(game_window());
    }
}

/// How long the desktop shows a frame, read again only when Aster says it has changed.
static int64_t one_refresh(void) {
    // Not known while the screen is away, as after a sleep of the PC: asked again, but not at every frame.
    if (refresh_of != block->pace || (!refresh && GetTickCount64() - refresh_read > 500)) {
        refresh_read = GetTickCount64();
        MONITORINFOEXW info;
        DEVMODEW mode;
        LARGE_INTEGER second;
        info.cbSize = sizeof(info);
        ZeroMemory(&mode, sizeof(mode));
        mode.dmSize = sizeof(mode);
        refresh = 0;
        if (GetMonitorInfoW(MonitorFromWindow(game_window(), MONITOR_DEFAULTTONEAREST), (MONITORINFO *)&info)
            && EnumDisplaySettingsW(info.szDevice, ENUM_CURRENT_SETTINGS, &mode) && mode.dmDisplayFrequency > 1
            && QueryPerformanceFrequency(&second)) refresh = second.QuadPart / mode.dmDisplayFrequency;
        refresh_of = block->pace;
    }
    return refresh;
}

/// Lets a frame go with the refresh that is `count` after the last one's, or with the next when the game was late: what
/// the game's own screen would do. Windows' own counting does not keep a window to it, and a TV that waits for the
/// frames gives no steady signal to wait for: the desktop's calendar does. Where the two paces have nothing in common,
/// as 60 on a screen at 144, `count` is of the game's own refreshes, and each frame goes with the nearest of the desktop's.
int screen_wait(UINT count) {
    int64_t one = one_refresh(), now = block_now();
    LARGE_INTEGER second, time;
    if (!count || !one || !timer || !QueryPerformanceFrequency(&second)) return 0;
    if (!step || now - grid_read > second.QuadPart) {
        DWM_TIMING_INFO info;
        ZeroMemory(&info, sizeof(info));
        info.cbSize = sizeof(info);
        int64_t measured = composition && SUCCEEDED(composition(NULL, &info)) ? (int64_t)info.qpcRefreshPeriod : 0;
        // Another screen's rhythm is not this one's.
        int same = measured > one - one / 50 && measured < one + one / 50;
        step = same ? measured : one;
        grid = same ? (int64_t)info.qpcVBlank : shown ? shown : now;
        grid_read = now;
    }
    int64_t span = block->period > 0 ? count * block->period * second.QuadPart / 1000000 : count * step;
    int64_t due = shown + span - step / 2;
    if (due < now) due = now;
    int64_t after = due - grid, turns = after > 0 ? (after + step - 1) / step : 0, target = grid + turns * step;
    if (target - now > span + step) target = due = now;
    shown = block->period > 0 ? due + step / 2 : target;
    if (target <= now) return 1;
    time.QuadPart = -((target - now) * 10000000 / second.QuadPart);
    if (time.QuadPart && SetWaitableTimer(timer, &time, 0, NULL, NULL, FALSE)) WaitForSingleObject(timer, 200);
    return 1;
}

UINT screen_interval(void *chain, UINT interval) {
    LONG pace = block ? block->pace : 1;
    // Also once it fills the screen without Aster: the desktop is as fast as before.
    if (!interval || (pace < 2 && !block->period) || pace > 4 || !block->kept || !marked((IDXGISwapChain *)chain)) return interval;
    // A game made for 60 on a desktop at 120: the same time between its frames.
    UINT all = interval * (UINT)pace;
    if (screen_wait(all)) return 0;
    return all > 4 ? 4 : all;
}

/// Under the picture Aster shows of it, the window is seen: not a reason for the game to stand still.
HRESULT screen_answer(void *chain, HRESULT answer, UINT interval, int test) {
    if (answer == DXGI_ERROR_INVALID_CALL && block && block->kept && marked((IDXGISwapChain *)chain)) {
        // Such a chain wants its frames made again after it has left the screen. The game does that when its window
        // changes size, which Windows tells it as it goes back to the whole screen.
        ULONGLONG now = GetTickCount64();
        RECT client;
        if (now - told_size > 250 && GetClientRect(game_window(), &client)) {
            told_size = now;
            PostMessageW(game_window(), WM_SIZE, SIZE_RESTORED, MAKELPARAM(client.right, client.bottom));
        }
        // A game that stands by asks with a test whether it is seen again: refused for ever, it would never wake up.
        return test && GetForegroundWindow() == game_window() ? S_OK : answer;
    }
    if (answer != DXGI_STATUS_OCCLUDED || !block || block->kept != 1 || !marked((IDXGISwapChain *)chain)
        || GetForegroundWindow() != game_window()) return answer;
    InterlockedIncrement(&block->occluded);
    // With that answer Windows has not waited for the screen either.
    if (interval) screen_wait(interval);
    return S_OK;
}

void screen_clock(Block *shared) {
    HMODULE dwm = LoadLibraryExW(L"dwmapi.dll", NULL, LOAD_LIBRARY_SEARCH_SYSTEM32);
    if (dwm) composition = (HRESULT (WINAPI *)(HWND, DWM_TIMING_INFO *))(void *)GetProcAddress(dwm, "DwmGetCompositionTimingInfo");
    // Precise to less than a millisecond, from Windows 10 1803. Without it the game keeps Windows' own counting.
    timer = CreateWaitableTimerExW(NULL, NULL, 0x00000002, TIMER_MODIFY_STATE | SYNCHRONIZE);
    block = shared;
}

int screen_install(Block *shared, void **methods, const void *dxgi, uint32_t size) {
    static const int slots[] = { SLOT_GET_FULL, SLOT_GET_DESC, SLOT_FULL_DESC, SLOT_BUFFERS, SLOT_TARGET, SLOT_SET_FULL };
    void *hooks[] = { (void *)hook_get_full, (void *)hook_get_desc, (void *)hook_full_desc, (void *)hook_buffers, (void *)hook_target, (void *)hook_set_full };
    enum { COUNT = sizeof(slots) / sizeof(slots[0]) };
    void *before[COUNT];
    for (int i = 0; i < COUNT; i++) {
        before[i] = methods[slots[i]];
        if (!code(before[i])) return 0;
    }
    real_get_full = (GetFullFn)before[0];
    real_get_desc = (GetDescFn)before[1];
    real_full_desc = (FullDescFn)before[2];
    real_buffers = (BuffersFn)before[3];
    real_target = (TargetFn)before[4];
    real_set_full = (SetFullFn)before[5];
    windows_dxgi = (const BYTE *)dxgi;
    windows_size = size;
    MemoryBarrier();
    // All of them or none: a game told only half of it would not know what it has.
    for (int i = 0; i < COUNT; i++) {
        if (lead_here(&methods[slots[i]], hooks[i])) continue;
        while (i-- > 0) lead_here(&methods[slots[i]], before[i]);
        return 0;
    }
    InterlockedExchange(&shared->able, 1);
    return 1;
}
