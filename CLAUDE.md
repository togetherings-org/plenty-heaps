# Notes for working on this repository

- Plenty Heaps is a **Saved Game** made with Edugame Kit (github.com/togetherings-org/edugame-kit). Read the kit's
  docs/MAKING_GAMES.md, docs/HELPER.md (saving) and docs/SCORING.md (scores) before changing saving or scoring.
- **DESIGN.md has the design decisions:** read it before changing how the game works, and change it with the game.
- Plenty Heaps uses Phaser 3 (`lib/phaser.min.js`), and `src/core/` has none of it, so its rules run in Node for the tests.
- **Art:** the Petixel packs are bought and must never be committed, or used to train image-generation AI. Only
  `art-src/own/` and the built `assets/` are in git. No picture is drawn in code.
- **Saving** goes through `src/core/storage.js` and the kit's helper, never SCORM directly. A new kind of saved data needs a
  new format version in `src/core/saveCodec.js`. Never save over a farm that can't be read.
- **Maps:** change them with the map maker (docs/MAP_MAKER.md). `src/data/maps.js` and `src/data/tiles.js` are generated.
- The game's files are at the top of the repository; `exclude` in `edugame.json` keeps the README, tests and other
  repository files out of the zip.
- Plain JavaScript that runs on old phones: no build step, and nothing loaded from other servers.
- Games run in sandboxed frames (Kolibri): no forms that submit, `alert()`, pop-ups or downloads, and no
  `focus()` without a tap. Save as the learner plays: a save made as they leave may never arrive.
- 0 is a value: never test a time, index, level or score for truth (`if (!value)`).
- **ACCESSIBILITY.md** says what the game does for the keyboard, screen readers, colour, text size, motion, and
  touch, and what it doesn't do yet (the kit's docs/ACCESSIBILITY.md explains each). Keep it true: when a change adds
  or breaks one of these, update its checklist and "Known gaps" in the same pull request.
- Words players see: sentence case for everything (titles, buttons,
  labels too), plain words, active voice, and the Oxford comma in English lists.
- Every update: add to the CHANGELOG, and run `node tests/run-tests.js`,
  `python tools/map_maker.py --check`, and `edugame check .`. GitHub also plays
  it in a real Kolibri and on the Edugame Hub games page.
- **Test pictures never go in the repository or the game's zip** (`screenshots/`, `kolibri-screenshots/`,
  `games-page-screenshots/`): `.gitignore` and `exclude` in `edugame.json` keep them out.
- **This project's `status` issue has only its version, what's next, and what's done**, in under 2,000 characters.
  Anything still to do gets its own issue, and reference goes in `docs/` (togetherings-org/plans' README, "Current
  progress").
- **New issues** get the labels in togetherings-org/plans' README: `planned` or `idea`, `from-owner` or `from-claude`,
  and a kind when one fits (`bug`, `accessibility`, `translation`, `documentation`, `help wanted`).
- **Work goes to `develop`**, pushed directly (quick checks run on each push); bigger or uncertain work gets a short
  branch off `develop`. When an update is ready, a pull request brings `develop` into `main`, merged with a merge
  commit, not squashed. After Dependabot's kit updates are merged into `main`, merge `main` into `develop`. Pull
  before starting: more than one person or chat may push.
- **The version changes only in the first commit on `develop` after a release is published**, never again before
  the next release (check the latest release first): a significant update bumps the minor number (0.6.0 to 0.7.0), a
  smaller one only the patch (0.6.0 to 0.6.1). That commit starts the version's CHANGELOG section (a plain
  `## X.Y.Z` heading); later commits add to it.
- Changes reach `main` only through the pull request from `develop`; the owner merges and publishes releases (tag
  `vX.Y.Z`).
