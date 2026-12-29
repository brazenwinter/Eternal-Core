// Aster Vision, © 2026 LoZazaMastro. GPL-3.0-or-later with the terms in in-game/NOTICE.md: keep this line.
// A 64-bit program cannot have Windows bring a library into a 32-bit one: this small 32-bit program asks for it in
// Aster's place, with the library of the same name beside it, and ends at once. Its arguments: the thread of the
// game's window, and the name of the memory Aster has prepared.
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <stdlib.h>

int WINAPI wWinMain(HINSTANCE self, HINSTANCE unused, PWSTR line, int show) {
    (void)unused; (void)show;
    wchar_t path[MAX_PATH], *name = NULL;
    DWORD thread = wcstoul(line, &name, 10);
    while (*name == L' ') name++;
    DWORD length = GetModuleFileNameW(self, path, MAX_PATH);
    if (!thread || !*name || length < 5 || length >= MAX_PATH) return 1;
    lstrcpyW(path + length - 3, L"dll");
    HMODULE library = LoadLibraryW(path);
    int (*enter)(DWORD, const wchar_t *) = library ? (int (*)(DWORD, const wchar_t *))(void *)GetProcAddress(library, "aster_enter") : NULL;
    return enter ? enter(thread, name) : 2;
}
