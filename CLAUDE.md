# Core (Eternal-Core)

Core by Eternal, a fork of Aster (https://github.com/LoZazaMastro/Aster), GPL-3.0-or-later.

- Work on `eternal` (default branch). `main` is an exact upstream mirror: never commit to it.
- Merge upstream releases, never rebase: docs/eternal/UPSTREAM.md.
- Every Aster release is sorted before it is merged. Vonn's rule (22 Dec 2026), in his words: "Each change to aster
  should always be considered and put into 3 categories 1. Bring to core as is 2. Merge with our current implementation
  for the best of both 3. Leave out of core, but consider for the future if necessary". The merge steps:
  1. The sync opens a draft PR "Sort first: Aster <version>"; it stays a draft until
     docs/eternal/aster-sorting/<version>.md is complete (every release-note change and every changed file has a
     category) and signed off by Vonn.
  2. Category 3 goes on docs/eternal/LATER-FROM-ASTER.md with why and when to look again.
  3. The build and release checks run `node src/eternal/tools/asterSorting.mjs gate`; it must pass.
  4. Never merge an unsorted or code-less release PR, and never mark one ready for review before its sorting is signed off.
- Put new code in `src/eternal/` and `src-tauri/src/eternal/`, keep edits to upstream files to
  single lines, and list any new one under hotspots in UPSTREAM.md: docs/eternal/LAYOUT.md.
- Versions and Marks: docs/eternal/VERSIONING.md.
- Design: follow Aster's lead unless Vonn said otherwise; Gemini shows anything visually new
  before it's final: docs/eternal/DESIGN.md.
- A bug fix that would also help Aster goes on docs/eternal/FOR-ASTER.md as its own clean change,
  with a patch; nothing is sent upstream until Vonn says yes.
- Releases: Claude publishes each build, before Vonn's tour, by pushing `release/vX.Y.Z` (docs/eternal/VERSIONING.md).
- Never commit secrets. Never push tags by hand.
