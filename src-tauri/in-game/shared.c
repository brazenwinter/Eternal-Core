// Aster Vision, © 2026 LoZazaMastro. GPL-3.0-or-later with the terms in in-game/NOTICE.md: keep this line.
#include "in_game.h"
#include <math.h>
#include <string.h>

Block *block_open(const wchar_t *name) {
    HANDLE mapping = OpenFileMappingW(FILE_MAP_READ | FILE_MAP_WRITE, FALSE, name);
    if (!mapping) return NULL;
    Block *block = (Block *)MapViewOfFile(mapping, FILE_MAP_READ | FILE_MAP_WRITE, 0, 0, 0);
    if (!block) { CloseHandle(mapping); return NULL; }
    MEMORY_BASIC_INFORMATION info;
    if (!VirtualQuery(block, &info, sizeof(info)) || info.RegionSize < sizeof(Block)
        || block->magic != ASTER_MAGIC || block->protocol != ASTER_PROTOCOL || block->bytes < sizeof(Block) || block->bytes > info.RegionSize) {
        UnmapViewOfFile(block);
        CloseHandle(mapping);
        return NULL;
    }
    // Left open for as long as the game runs: the name goes with the last one who holds it, and an Aster that was closed
    // or updated meanwhile finds the game again by it.
    return block;
}

int block_alive(const Block *block) {
    ULONGLONG now = GetTickCount64(), beat = (ULONGLONG)block->beat;
    return beat && (now <= beat || now - beat < ASTER_SILENCE_MS);
}

void block_state(Block *block, LONG state, LONG reason) {
    if (block->reason != reason) InterlockedExchange(&block->reason, reason);
    if (block->state != state) InterlockedExchange(&block->state, state);
}

void block_frame(Block *block, uint32_t width, uint32_t height) {
    LARGE_INTEGER now;
    QueryPerformanceCounter(&now);
    block->width = (LONG)width;
    block->height = (LONG)height;
    InterlockedExchange64(&block->last, now.QuadPart);
    InterlockedIncrement(&block->frames);
    // Windows lets nobody take the front from the program that has it, unless that one agrees.
    if (block->turn == 1) {
        AllowSetForegroundWindow(block->aster);
        InterlockedExchange(&block->turn, 2);
    }
}

int64_t block_now(void) {
    LARGE_INTEGER now;
    QueryPerformanceCounter(&now);
    return now.QuadPart;
}

void block_cost(Block *block, int64_t since, int wanted, int drawn) {
    int64_t took = block_now() - since;
    InterlockedExchangeAdd64(&block->cost, took);
    if (took > block->worst) InterlockedExchange64(&block->worst, took);
    if (drawn) InterlockedIncrement(&block->drawn);
    else if (wanted) InterlockedIncrement(&block->missed);
}

int picture_take(const Block *block, int which, Held *held) {
    const Picture *from = &block->pictures[which];
    LONG seq = from->seq;
    MemoryBarrier();
    if (seq == held->seq || (seq & 1)) return held->seq && held->visible;
    Held next = *held;
    next.visible = from->visible;
    next.width = from->width;
    next.height = from->height;
    next.radius = from->radius;
    next.across = from->across;
    next.down = from->down;
    next.margin_x = from->margin_x;
    next.margin_y = from->margin_y;
    uint32_t offset = from->offset, room = from->room;
    if (next.visible) {
        // Every number comes from outside: it is checked before it is used.
        uint64_t bytes = (uint64_t)next.width * next.height * 4;
        if (!next.width || !next.height || next.width > ASTER_LARGEST_WIDTH || next.height > ASTER_LARGEST_HEIGHT
            || next.radius > ASTER_LARGEST_RADIUS || next.radius * 2 > next.height || next.radius * 2 > next.width
            || bytes > room || offset < sizeof(Block) || (uint64_t)offset + room > block->bytes) {
            next.visible = 0;
        } else {
            if (held->room < bytes) {
                // Both at once, so that the one being shown is never lost halfway.
                uint8_t *pixels = (uint8_t *)HeapAlloc(GetProcessHeap(), 0, room), *spare = pixels ? (uint8_t *)HeapAlloc(GetProcessHeap(), 0, room) : NULL;
                if (!spare) {
                    if (pixels) HeapFree(GetProcessHeap(), 0, pixels);
                    return held->seq && held->visible;
                }
                if (held->pixels) { memcpy(pixels, held->pixels, held->room); HeapFree(GetProcessHeap(), 0, held->pixels); HeapFree(GetProcessHeap(), 0, held->spare); }
                held->pixels = pixels;
                held->spare = spare;
                held->room = room;
            }
            memcpy(held->spare, (const uint8_t *)block + offset, (size_t)bytes);
            next.pixels = held->spare;
            next.spare = held->pixels;
            next.room = held->room;
        }
    }
    MemoryBarrier();
    // Changed meanwhile: the next frame takes it.
    if (from->seq != seq) return held->seq && held->visible;
    next.seq = seq;
    *held = next;
    return held->visible != 0;
}

static int place(uint32_t size, uint32_t frame, int32_t side, uint32_t margin, uint32_t *at) {
    if (size > frame) return 0;
    uint32_t free = frame - size;
    if (margin > free) margin = free;
    *at = side < 0 ? margin : side > 0 ? free - margin : free / 2;
    return 1;
}

int picture_place(const Held *held, uint32_t width, uint32_t height, uint32_t *x, uint32_t *y) {
    return place(held->width, width, held->across, held->margin_x, x) && place(held->height, height, held->down, held->margin_y, y);
}

uint32_t picture_spans(const Held *held, Span spans[ASTER_SPANS]) {
    uint32_t count = 0, radius = held->radius;
    double full = radius;
    for (uint32_t row = 0; row < radius; row++) {
        double up = full - row - .5;
        uint32_t cut = (uint32_t)(full - sqrt(full * full - up * up) + .5);
        if (count && spans[count - 1].left == cut) { spans[count - 1].bottom = row + 1; continue; }
        Span span = { cut, row, held->width - cut, row + 1 };
        spans[count++] = span;
    }
    uint32_t above = count;
    Span middle = { 0, radius, held->width, held->height - radius };
    if (middle.bottom > middle.top) spans[count++] = middle;
    for (uint32_t i = above; i-- > 0;) {
        Span mirror = { spans[i].left, held->height - spans[i].bottom, spans[i].right, held->height - spans[i].top };
        spans[count++] = mirror;
    }
    return count;
}

#ifdef _MSC_VER
int guarded(void (*work)(void *), void *with) {
    __try {
        work(with);
    } __except (EXCEPTION_EXECUTE_HANDLER) {
        return 0;
    }
    return 1;
}
#else
// The compiler of the 32-bit library has no __try. Windows asks this process first (AddVectoredExceptionHandler): a
// fault of the work in hand goes back to where it was started from, everything else is left to the game.
typedef struct { int on; void *back[5]; DWORD handlers; } Guard;
static PER_THREAD Guard guard;

static __declspec(noinline) void leap(void) {
    __writefsdword(0, guard.handlers);
    __builtin_longjmp(guard.back, 1);
}

static LONG CALLBACK caught(EXCEPTION_POINTERS *what) {
    DWORD code = what->ExceptionRecord->ExceptionCode;
    if (!guard.on || (code != EXCEPTION_ACCESS_VIOLATION && code != EXCEPTION_IN_PAGE_ERROR && code != EXCEPTION_ILLEGAL_INSTRUCTION
        && code != EXCEPTION_INT_DIVIDE_BY_ZERO && code != EXCEPTION_PRIV_INSTRUCTION)) return EXCEPTION_CONTINUE_SEARCH;
    what->ContextRecord->Esp = ((what->ContextRecord->Esp - 256) & ~15u) - 4;
    what->ContextRecord->Eip = (DWORD)(UINT_PTR)leap;
    return EXCEPTION_CONTINUE_EXECUTION;
}

__declspec(noinline) int guarded(void (*work)(void *), void *with) {
    static volatile LONG ready;
    // One piece of work inside another: a fault goes back to the nearest, and the outer one goes on.
    Guard outer = guard;
    if (!InterlockedExchange(&ready, 1)) AddVectoredExceptionHandler(1, caught);
    guard.handlers = __readfsdword(0);
    if (__builtin_setjmp(guard.back)) { guard = outer; return 0; }
    guard.on = 1;
    work(with);
    guard = outer;
    return 1;
}
#endif

void library_stays(void) {
    HMODULE self = NULL;
    GetModuleHandleExW(GET_MODULE_HANDLE_EX_FLAG_PIN | GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS, (LPCWSTR)(void *)library_stays, &self);
}
