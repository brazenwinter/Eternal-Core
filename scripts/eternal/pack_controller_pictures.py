#!/usr/bin/env python3
"""Packs Vonn's controller pictures into the one file Core takes (Core 3.0.0, Mark III plan, "Pictures of the ones you own").

    python3 scripts/eternal/pack_controller_pictures.py <folder with the PNGs and info.json> <output .zip>

The folder is the signed-off set (eternal/controller-photos/set: ds.png, xbb.png, ..., info.json). The pack is a zip with
`pack.json` ({"format": "core-controller-pictures", "version": 1, "made": <date>, "info": <info.json>}) and one PNG per
picture named in info.json; Core reads it in src-tauri/src/eternal/pad_pictures.rs. He picks it once in Settings ›
Controllers › Controller pictures.

RULE: the pictures are his and the designs belong to their makers. The pack goes on his PC only: never commit it, never put
it in Core's download, never publish it. This script only reads the folder and writes the one file you name.
"""
import datetime
import json
import os
import sys
import zipfile

FORMAT = "core-controller-pictures"
PNG = b"\x89PNG\r\n\x1a\n"


def main(source: str, target: str) -> int:
    with open(os.path.join(source, "info.json"), encoding="utf-8") as handle:
        info = json.load(handle)
    kept, missing = {}, []
    for name, picture in sorted(info.items()):
        path = os.path.join(source, f"{name}.png")
        if not (name.isascii() and name.isalnum() and name == name.lower() and len(name) <= 16):
            print(f"skipped {name!r}: not a name Core takes")
            continue
        if not os.path.isfile(path):
            missing.append(name)
            continue
        with open(path, "rb") as handle:
            if handle.read(8) != PNG:
                print(f"skipped {name}: not a PNG")
                continue
        kept[name] = picture
    if not kept:
        print("No pictures to pack.")
        return 1
    manifest = {"format": FORMAT, "version": 1, "made": datetime.date.today().isoformat(), "info": kept}
    partial = target + ".part"
    with zipfile.ZipFile(partial, "w") as pack:
        pack.writestr("pack.json", json.dumps(manifest, indent=1), compress_type=zipfile.ZIP_DEFLATED)
        for name in kept:
            # PNGs are already compressed: stored as they are.
            pack.write(os.path.join(source, f"{name}.png"), f"{name}.png", compress_type=zipfile.ZIP_STORED)
    os.replace(partial, target)
    size = os.path.getsize(target) / 1_048_576
    print(f"Packed {len(kept)} pictures into {target} ({size:.1f} MB): {', '.join(kept)}")
    if missing:
        print(f"Not in the folder yet: {', '.join(missing)}")
    return 0


if __name__ == "__main__":
    if len(sys.argv) != 3:
        print(__doc__)
        sys.exit(2)
    sys.exit(main(sys.argv[1], sys.argv[2]))
