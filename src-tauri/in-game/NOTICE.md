# Aster Vision

Aster Vision is the in-game drawing engine of [Aster](https://github.com/LoZazaMastro/Aster), © 2026 LoZazaMastro. It draws in a game's own picture, and keeps a game that wants the whole screen in a window shown as large as the screen, so that notices, the Control Center and the performance overlay can appear over it.

It is made of the files in this folder and of `src-tauri/src/in_game.rs`, `in_game_line.rs`, `in_game_picture.rs` and `in_game_turn.rs`.

## License

Aster Vision is free software under the GNU General Public License, version 3 or (at your option) any later version: see [LICENSE](../../LICENSE). You may use it, change it and share it, also in a program of your own that follows the same license.

These terms are added under section 7 of that license, for the files listed above:

1. **Keep the credit** (section 7b). Keep this file and the line at the top of each source file. A program that contains Aster Vision, changed or not, shows this in its credits or legal notices:

   > Aster Vision by LoZazaMastro, https://github.com/LoZazaMastro/Aster

2. **Say where it comes from** (section 7c). Do not present it as the work of somebody else or under another name as if it were your own. Mark a changed version as changed, for example "based on Aster Vision".
3. **Names** (section 7e). Apart from that credit, no right is given to use the names Aster and Aster Vision, or their logos, to suggest that LoZazaMastro makes or endorses another program.

What it learned from other projects is in [CREDITS.md](../../CREDITS.md). The Vulkan definitions in `vulkan_layer.h` come from the Khronos headers and keep their own license (Apache-2.0 or MIT).
