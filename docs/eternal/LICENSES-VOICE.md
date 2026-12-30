# Core's own ears: licences (Core 2.5.0)

Checked on 23 Dec 2026 for voice item 1 of the voice review ("Add all eight", signed off 22 Dec). Core is
GPL-3.0-or-later. Everything below fits it.

| Part | What it is in Core | Licence | Where read | Fits GPL-3.0? |
|---|---|---|---|---|
| sherpa-onnx 2.0.4 (k2-fsa) | `sherpa-onnx-c-api.dll` shipped in the install folder's `voice\`; the `sherpa-onnx` and `sherpa-onnx-sys` Rust crates linked into Core (shared build, delay-loaded) | Apache-2.0 | the crates' `license` field and LICENSE file on crates.io (2.0.4); the model package's attribution section | Yes. Apache-2.0 is compatible with GPL-3.0 (one way: Apache-2.0 code may be used in a GPL-3.0 work). Its LICENSE is installed as `sherpa-onnx-LICENSE.txt`. |
| ONNX Runtime 1.28.2 (Microsoft), as built by sherpa-onnx | `onnxruntime.dll`, `onnxruntime_providers_shared.dll` in `voice\` | MIT | the DLL's own version resource (1.28.2, Microsoft Corporation); ONNX Runtime's MIT licence | Yes. MIT notice installed as `ONNXRuntime-LICENSE.txt`. |
| NVIDIA Parakeet TDT 0.6B v3, int8 ONNX export by the sherpa-onnx project | Model data (weights and token list). **Not shipped**: downloaded on his PC only after he presses Download in Core, from the sherpa-onnx project's GitHub release, pinned by SHA-256 | CC BY 4.0 (weights, NVIDIA); the export scripts are sherpa-onnx's (Apache-2.0) | the package's own README (`license: cc-by-4.0`, "Attribution" section) read from the pinned archive; NVIDIA's model card (huggingface.co/nvidia/parakeet-tdt-0.6b-v3) as cited by the voice review | Yes. The model is data Core reads, not code Core links, so GPL's copyleft doesn't reach it and CC BY's terms don't reach Core. CC BY 4.0 asks for attribution, a licence link and a note of changes: given in `Parakeet-NOTICE.txt` (installed), CREDITS.md and the credits screen. Core uses the files unchanged. |
| bzip2 0.6 (pure-Rust backend), tar 0.4 | Unpack the model archive | MIT OR Apache-2.0 / MIT OR Apache-2.0 | crates.io | Yes. |

## Attribution (as shown to him)

"Core's own listening uses NVIDIA's parakeet-tdt-0.6b-v3 (CC BY 4.0, https://creativecommons.org/licenses/by/4.0/), in
the int8 ONNX export made by the sherpa-onnx project, run by sherpa-onnx (Apache-2.0) on ONNX Runtime (MIT). NVIDIA and
the sherpa-onnx project do not endorse Core."

## Pins

- Model: https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8.tar.bz2,
  488,140,948 bytes, SHA-256 `45894326b0394a80b928be7f80dad937e94275acd0ebbd8de356c95f4d539f9d` (asset re-uploaded 25 Dec
  2026, read in full and checked 30 Dec 2026 for Core 4.0.0; the 14 Dec asset, 488,251,891 bytes, SHA-256 `a2bc5086…e3d1`, is
  gone). Same model and licence (the package's README still says CC BY 4.0); the encoder now keeps its weights in a file of
  its own (`encoder.int8.weights`) and the package adds a one-line ONNX Runtime setting (`ort.config`), so Core takes six files.
  In code: `src-tauri/src/eternal/voice_model.rs` (`URL`, `SIZE`, `SHA256`, `FILES`), and listed in `src-tauri/external-binaries.json`.
  If the project re-uploads the asset again, Core refuses it before downloading, naming the size it expects and the size it
  found, and waits for a Core update with a new pin (it never keeps retrying a file it hasn't checked).
- Engine libraries: sherpa-onnx v2.0.4 `win-x64-shared-MT-Release-lib`, 8,720,908 bytes, SHA-256
  `895a0160132486804490370626028fc97eac9c2fa3fcf6284b838ebbe4d15050`; each committed file's SHA-256 in
  `external-binaries.json` ("sherpa-onnx"); the Build workflow re-downloads the archive and compares byte for byte.
