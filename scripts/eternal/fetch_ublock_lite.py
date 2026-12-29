"""Core 3.5.0 (3.4.0 tour, item 17): puts uBlock Origin Lite in src-tauri/resources/ShopAddons/uBOLite for the build.

uBlock Origin Lite (GPL-3.0, like Core) is the ad blocker Core's shop window loads (src-tauri/src/eternal/shop_window.rs). It is
taken from its own GitHub releases (uBlockOrigin/uBOL-home), the Chromium build, as src-tauri/resources/ShopAddons/ublock-lite.json
says. With a tag and sha256 there, exactly that file; with none, the newest release, whose name and SHA-256 are printed so they can
be pinned. GitHub's own digest for the file is checked when GitHub gives one. The unpacked folder must be a Manifest V3 extension
named uBlock Origin Lite.

Usage: python scripts/eternal/fetch_ublock_lite.py <repo root>
"""
import hashlib
import io
import json
import os
import pathlib
import re
import shutil
import sys
import urllib.request
import zipfile


def get(url, accept="application/vnd.github+json"):
    request = urllib.request.Request(url, headers={"Accept": accept, "User-Agent": "core-build"})
    token = os.environ.get("GH_TOKEN") or os.environ.get("GITHUB_TOKEN")
    if token and url.startswith("https://api.github.com/"):
        request.add_header("Authorization", f"Bearer {token}")
    with urllib.request.urlopen(request, timeout=120) as response:
        return response.read()


def fail(message):
    print(f"::error::{message}")
    sys.exit(1)


def extension_name(folder, manifest):
    name = manifest.get("name", "")
    match = re.fullmatch(r"__MSG_(\w+)__", name)
    if not match:
        return name
    for locale in (manifest.get("default_locale", "en"), "en"):
        messages = folder / "_locales" / locale / "messages.json"
        if messages.is_file():
            entry = json.loads(messages.read_text(encoding="utf-8")).get(match.group(1), {})
            if entry.get("message"):
                return entry["message"]
    return name


def main():
    root = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else ".")
    addons = root / "src-tauri" / "resources" / "ShopAddons"
    pin = json.loads((addons / "ublock-lite.json").read_text(encoding="utf-8"))
    repo = pin["repo"]
    if not re.fullmatch(r"[\w.-]+/[\w.-]+", repo):
        fail("ublock-lite.json: repo is not owner/name")
    release_url = f"https://api.github.com/repos/{repo}/releases/" + (f"tags/{pin['tag']}" if pin.get("tag") else "latest")
    release = json.loads(get(release_url))
    assets = release.get("assets", [])
    if pin.get("asset"):
        chosen = next((a for a in assets if a["name"] == pin["asset"]), None)
    else:
        chosen = next((a for a in assets if re.search(r"chromium.*\.zip$", a["name"], re.I)), None)
    if not chosen:
        fail(f"uBlock Origin Lite {release.get('tag_name')}: no Chromium zip among {[a['name'] for a in assets]}")
    data = get(chosen["browser_download_url"], accept="application/octet-stream")
    sha = hashlib.sha256(data).hexdigest()
    digest = (chosen.get("digest") or "").removeprefix("sha256:")
    if digest and digest != sha:
        fail(f"{chosen['name']}: SHA-256 {sha} differs from GitHub's own digest {digest}")
    if pin.get("sha256") and pin["sha256"] != sha:
        fail(f"{chosen['name']}: SHA-256 {sha} differs from the pin {pin['sha256']}")

    target = addons / "uBOLite"
    if target.exists():
        shutil.rmtree(target)
    target.mkdir(parents=True)
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        for member in archive.infolist():
            path = pathlib.PurePosixPath(member.filename)
            if path.is_absolute() or ".." in path.parts:
                fail(f"{chosen['name']}: unsafe path {member.filename}")
        archive.extractall(target)
    manifests = sorted(target.rglob("manifest.json"), key=lambda p: len(p.parts))
    if not manifests:
        fail(f"{chosen['name']}: no manifest.json")
    top = manifests[0].parent
    if top != target:
        moved = target.with_name("uBOLite.tmp")
        if moved.exists():
            shutil.rmtree(moved)
        shutil.move(str(top), str(moved))
        shutil.rmtree(target)
        moved.rename(target)
    manifest = json.loads((target / "manifest.json").read_text(encoding="utf-8-sig"))
    name = extension_name(target, manifest)
    if manifest.get("manifest_version") != 3 or not re.search(r"uBlock Origin Lite|uBO Lite", name, re.I):
        fail(f"{chosen['name']}: not uBlock Origin Lite (name {name!r}, manifest_version {manifest.get('manifest_version')})")
    line = f"uBlock Origin Lite {release.get('tag_name')} ({chosen['name']}, {manifest.get('version')}), SHA-256 {sha}"
    print(line)
    if not pin.get("sha256"):
        print(f"::warning::uBlock Origin Lite is not pinned: tag {release.get('tag_name')}, asset {chosen['name']}, sha256 {sha}")
    summary = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary:
        with open(summary, "a", encoding="utf-8") as out:
            out.write(f"- {line}\n")


if __name__ == "__main__":
    main()
