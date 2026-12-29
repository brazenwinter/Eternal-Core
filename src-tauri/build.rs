fn main() {
    let dir = "vendor/kodi-bitstream";
    println!("cargo:rerun-if-changed={dir}");
    cc::Build::new()
        .cpp(true)
        .file(format!("{dir}/BitstreamReader.cpp"))
        .file(format!("{dir}/codec.cpp"))
        .compile("kodi_bitstream");
    // Core 3.5.0 (Aster 1.3.0): the libraries loaded into games are built by Aster's own steps; Aster's manifest (Windows 10
    // and 11) goes on through build_support.rs, which keeps the eternal plugin.
    game_library("aster_display_lock.dll", &["display-lock/display_lock.c"], &[]);
    game_library("aster_in_game.dll", &["in-game/shared.c", "in-game/direct3d11.c", "in-game/direct3d9.c", "in-game/screen.c", "in-game/vulkan_layer.c"], &["in-game/in_game.h", "in-game/vulkan_layer.h"]);
    game_library_32();
    println!("cargo:rerun-if-changed=aster.exe.manifest");
    include!("src/eternal/build_support.rs") // Core: tauri_build::build() plus the eternal plugin
}

/// The same library for 32-bit games, and the small 32-bit program that has Windows bring it in. Aster itself is 64-bit:
/// a compiler of its own makes them. Without one Aster is built all the same, and leaves 32-bit games as they are.
fn game_library_32() {
    println!("cargo:rerun-if-changed=in-game/enter_32.c");
    println!("cargo:rerun-if-changed=in-game/direct3d8.c");
    println!("cargo:rerun-if-env-changed=ASTER_CC_32");
    let out = std::path::PathBuf::from(std::env::var("OUT_DIR").expect("OUT_DIR"));
    let (dll, exe) = (out.join("aster_in_game_32.dll"), out.join("aster_in_game_32.exe"));
    let compiler = std::env::var("ASTER_CC_32").unwrap_or_else(|_| "i686-w64-mingw32-clang".into());
    let build = |to: &std::path::Path, what: &[&str]| {
        let done = std::process::Command::new(&compiler)
            .args(["-std=c11", "-O2", "-DUNICODE", "-D_UNICODE", "-static", "-s", "-Wl,--kill-at", "-Wl,--no-insert-timestamp"])
            .args(what).arg("-o").arg(to).args(["-luser32", "-lkernel32"]).status();
        // One that is there and fails is a mistake in the source; one that is not there is only another PC.
        assert!(done.as_ref().is_err() || done.as_ref().is_ok_and(|done| done.success()), "{} failed to build", to.display());
        done.is_ok()
    };
    if !build(&dll, &["-shared", "in-game/shared.c", "in-game/direct3d11.c", "in-game/direct3d9.c", "in-game/direct3d8.c", "in-game/screen.c"])
        || !build(&exe, &["-municode", "-mwindows", "in-game/enter_32.c"]) {
        println!("cargo:warning={compiler} is not here: Aster is built without its library for 32-bit games");
        for file in [&dll, &exe] { std::fs::write(file, []).expect("game library placeholder"); }
    }
}

/// A library loaded into games (display-lock, in-game), built as its own DLL and embedded in aster.exe,
/// which writes it out next to its data when a game needs it.
fn game_library(name: &str, sources: &[&str], headers: &[&str]) {
    for file in sources.iter().chain(headers) { println!("cargo:rerun-if-changed={file}"); }
    let out = std::path::PathBuf::from(std::env::var("OUT_DIR").expect("OUT_DIR"));
    let dll = out.join(name);
    let target = std::env::var("TARGET").unwrap_or_default();
    if !target.contains("windows") || !target.starts_with("x86_64") {
        std::fs::write(&dll, []).expect("game library placeholder");
        return;
    }
    let compiler = cc::Build::new().get_compiler();
    let mut command = compiler.to_command();
    command.args(["/nologo", "/std:c11", "/O2", "/LD", "/MT"]).args(sources);
    command.arg(format!("/Fe{}", dll.display()));
    command.arg(format!("/Fo{}\\", out.display()));
    if compiler.is_like_clang_cl() { command.arg("-fuse-ld=lld"); }
    // The same source gives the same file: an unchanged library is not a new one to Windows' protections.
    command.args(["/link", "/Brepro", "user32.lib", "kernel32.lib"]);
    let status = command.status().expect("game library compiler");
    assert!(status.success(), "{name} failed to build");
}