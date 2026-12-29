// Aster Vision, © 2026 LoZazaMastro. GPL-3.0-or-later with the terms in in-game/NOTICE.md: keep this line.
// Aster inside a game's own picture (src/in_game.rs has the other half, and decides which games).
//
// Aster makes small finished pictures and leaves them in a block of shared memory. This library, inside the game,
// only copies them onto the frame the game is about to show. It draws no text, opens no file and no connection,
// reads no input and keeps no setting of the game: a copy touches nothing of how the game draws.
// Whatever is missing, unknown or refused, the game's own call goes through as if this library were not there.
#ifndef ASTER_IN_GAME_H
#define ASTER_IN_GAME_H
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <stddef.h>
#include <stdint.h>

// The 64-bit library and the 32-bit one come from two compilers.
#ifdef _MSC_VER
#include <intrin.h>
#define PER_THREAD __declspec(thread)
#define CALLER() _ReturnAddress()
#else
#define PER_THREAD _Thread_local
#define CALLER() __builtin_return_address(0)
#endif

#define ASTER_MAGIC 0x47545341u /* "ASTG" */
#define ASTER_PROTOCOL 4u
#define ASTER_PICTURES 2
#define ASTER_LARGEST_WIDTH 2048u
#define ASTER_LARGEST_HEIGHT 512u
#define ASTER_LARGEST_RADIUS 48u
/// Aster writes its time every half second: without it for this long, nothing is drawn any more.
#define ASTER_SILENCE_MS 2500u
/// A game shown by Aster fills the screen by itself once Aster has been silent for this long.
#define ASTER_LOST_MS 10000u

enum { STATE_NONE = 0, STATE_IN_PLACE = 1, STATE_FRAMES = 2, STATE_LEFT = 3 };
enum { REASON_NONE = 0, REASON_LIBRARIES = 1, REASON_VERSION = 2, REASON_DEVICE = 3, REASON_FAULT = 4, REASON_FORMAT = 5, REASON_REFUSED = 6 };

// The same in a 32-bit game and in Aster, which is 64-bit. src/in_game.rs has the same layout and checks its size.
typedef struct {
    volatile LONG seq;          // odd while Aster writes
    uint32_t visible;
    uint32_t width, height, radius;
    int32_t across, down;       // -1 near the left/top edge, 0 in the middle, 1 near the right/bottom edge
    uint32_t margin_x, margin_y;
    uint32_t offset, room;      // where its pixels are, B8G8R8X8, and how many bytes they may take
    volatile LONG drawn;        // seq of the picture last put on a frame
} Picture;

typedef struct {
    uint32_t magic, protocol, bytes, aster;
    volatile LONG64 beat;       // GetTickCount64 of Aster's last sign of life
    uint64_t window;            // Direct3D: the only window drawn on
    uint32_t dxgi_stamp, dxgi_size, methods;
    volatile LONG asked_hz;     // the refresh the game asked for while it is kept, zero until it does
    volatile LONG state, reason;
    volatile LONG width, height;
    volatile LONG frames;
    volatile LONG occluded;     // frames Windows took for unseen while the game was kept
    volatile LONG64 last;       // QueryPerformanceCounter at the last frame
    volatile LONG64 cost, worst; // what this library took of the game's time: all frames together, and the longest one
    volatile LONG drawn, missed; // frames with a picture on them, and frames that should have had one
    Picture pictures[ASTER_PICTURES];
    // Keeping a game out of exclusive fullscreen (screen.c). Aster writes the first two, the library the others.
    // Zero when the library arrives: it stays out of this altogether.
    volatile LONG keep;         // 0: hands off; 1: the next request for the whole screen is answered and not carried out;
                                // 2: maybe later, once Aster knows both modes of the screen
    volatile LONG pace;         // refreshes of the desktop for one of the game's own mode, 1 to 4
    volatile LONG able;         // every method it takes leads here
    volatile LONG full;         // the game owns the screen now
    volatile LONG ready;        // Windows was told to leave the game's window to the game
    volatile LONG kept;         // 1: the game believes it owns the screen; 2: it fills it by itself, without Aster
    volatile LONG asks, returned, resizes;
    volatile LONG effect;       // how the game hands over its frames (DXGI_SWAP_EFFECT, D3DSWAPEFFECT)
    volatile LONG api;          // 8, 9, 10, 11 or 12, once a frame has been seen
    // Direct3D 9 (direct3d9.c): the library, and what a device looks like in memory. No size: not known.
    uint32_t nine_stamp, nine_size, nine_offset, nine_test, nine_present, nine_chain;
    volatile LONG turn;         // Aster writes 1: with its next frame the game lets Aster come in front, and answers 2
    volatile LONG period;       // microseconds of one refresh of the game's own mode, where no whole number of the desktop's makes it; else zero
    volatile LONG hdr;          // Aster writes 1 while the desktop itself is in HDR
    volatile LONG known;        // Aster writes 1 for a game it has kept before: kept from its first request for the screen
    volatile LONG app;          // Aster writes 1 for a Windows app, whose window is not its own as another game's is
} Block;
_Static_assert(sizeof(Block) == 288 && offsetof(Block, known) == 280 && offsetof(Block, app) == 284 && offsetof(Block, pictures) == 104 && offsetof(Block, keep) == 200 && offsetof(Block, api) == 240, "both sides");

// A picture taken out of the shared memory: nothing is drawn from memory another process can change.
typedef struct {
    LONG seq;
    uint32_t visible, width, height, radius;
    int32_t across, down;
    uint32_t margin_x, margin_y;
    uint8_t *pixels, *spare;
    uint32_t room;
} Held;

typedef struct { uint32_t left, top, right, bottom; } Span;
#define ASTER_SPANS (ASTER_LARGEST_RADIUS * 2 + 1)

Block *block_open(const wchar_t *name);
int block_alive(const Block *block);
void block_frame(Block *block, uint32_t width, uint32_t height);
void block_state(Block *block, LONG state, LONG reason);
int64_t block_now(void);
/// For Aster's log: how long a frame was held, and whether what was there to draw was drawn.
void block_cost(Block *block, int64_t since, int wanted, int drawn);
/// Whether there is a picture to draw. `held` always keeps a whole one.
int picture_take(const Block *block, int which, Held *held);
int picture_place(const Held *held, uint32_t width, uint32_t height, uint32_t *x, uint32_t *y);
/// The picture without its corners, as rectangles to copy.
uint32_t picture_spans(const Held *held, Span spans[ASTER_SPANS]);

/// Does the work, and answers 0 when it went wrong in a way that would have ended the game.
int guarded(void (*work)(void *), void *with);

// screen.c: the clock both ways use, then Direct3D 10, 11 and 12. `methods` is the table of the swap chains, `dxgi`
// and `size` the library it is in.
void screen_clock(Block *block);
int screen_wait(UINT count);
/// Aster is gone, or the player turned this off, and the game is in front.
int screen_near(void);
int screen_left(void);
void screen_fill(HWND window);
/// The window's own size and place: its picture as large as the frame, from the corner of the screen.
void screen_place(HWND window, LONG width, LONG height);
/// A frame larger than the desktop, as 4096x2160 on a TV at 3840: Windows draws no part of a window that is off the
/// screen. The window becomes as large as fits, and Windows brings the frame down to it.
void screen_fit(HWND window, LONG *width, LONG *height);
int screen_install(Block *block, void **methods, const void *dxgi, uint32_t size);
/// Before each frame of the game's own window, and the interval the frame is to be shown with.
void screen_frame(void *chain);
UINT screen_interval(void *chain, UINT interval);
HRESULT screen_answer(void *chain, HRESULT answer, UINT interval, int test);
/// 8 and 9 are never answered here; 0 for anything unknown.
int screen_api(void *chain);
// direct3d9.c.
int nine_find(Block *to);
void nine_watch(Block *block, const void *nine, const void *eight, volatile LONG *ended);
/// Has `look` go through the program's memory a piece at a time, and hands to `take` each table of methods it finds.
typedef struct { const BYTE *library; int slots; void **from, **to; void **found, *device; int taken; } Search;
int search_devices(Search *in, void (*look)(void *), void (*take)(void *));
// direct3d8.c, in the 32-bit library alone: Windows has no Direct3D 8 for other programs.
int eight_devices(Block *block, const void *library);
int lead_here(void **slot, void *hook);
int code(const void *address);
int eight_bits(int format);
void library_stays(void);

#endif
