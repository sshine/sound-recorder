# Why this fork exists

This is a fork of GNOME Sound Recorder, which upstream renamed to Vocalis:

- Upstream: <https://gitlab.gnome.org/GNOME/gnome-sound-recorder>, branch `main`
- Fork: <https://github.com/sshine/sound-recorder>
- Base commit: `902c7ee099f63c91d5c8b901987825b869c0fffa` ("Update Hungarian
  translation", 2026-09-03)

Upstream is a GNOME Circle app written in TypeScript for GJS, built with Meson
and packaged for Flathub. The fork keeps that application as the source of truth
and adds two kinds of change:

1. A Nix flake so the app builds and runs the same way as the other GTK apps in
   this collection, without Flatpak or GNOME Builder.
2. Features that make recordings work as inputs to a local speech pipeline:
   project folders, a Transcribe button that runs the `full-duplex` pipeline,
   and an automatic title generated from the transcript.

The fork is public because the Nix packaging is useful on its own. It is not
intended to replace upstream, and bug fixes that are not about these features
belong upstream.

# Intentional divergences

Only these differences are deliberate. Anything else is either upstream code or
a mistake.

## Nix packaging

- `flake.nix`, `flake.lock`, `nix/`, `.envrc`: flake-parts + import-tree, a
  package, and a devshell. The upstream Meson project is wrapped, not rewritten.
- The flake pins `typescript_5`. Upstream's `tsconfig.json` uses `baseUrl` and
  `moduleResolution: node`; TypeScript 7, the nixpkgs default, removed both.
- `gi-types` is an upstream git submodule. A flake source does not carry git
  submodules, so the flake also pins the same commit as the `gi-types` input and
  copies it into the source before the build. If the submodule moves, the input
  must move with it.
- `README.md` has a "Building with Nix" section.

Tracked in issue #1.

## Project folders

Recordings get grouped into projects instead of one flat list, with a project
picker when starting a recording, a project filter in the list, and a storage
layout that never loses the audio file when the project metadata write fails.
Tracked in issue #2.

## Transcribe button

A Transcribe button next to a finished recording runs the external `full-duplex`
pipeline (`faster-whisper large-v3-turbo`, multilingual, CPU int8) and writes
`.txt` and `.srt` files beside the audio. The dependency is the `full-duplex`
checkout and its devshell, not a library in this repository. Tracked in issue #3.

## Auto-title

Once a transcript exists, a title is generated through a separate text-to-title
CLI and proposed as a rename, with the original filename as the fallback.
Tracked in issue #4.

# Remotes

```
origin    git@github.com:sshine/sound-recorder.git         (the fork)
upstream  https://gitlab.gnome.org/GNOME/gnome-sound-recorder.git
```

`origin/main` is the fork's branch and what `git push origin HEAD:main` updates.
Do not push to `upstream`.

# Syncing with upstream

Rebase, never merge: the fork's commits are small and the history stays linear.

```sh
git fetch upstream
git rebase upstream/main
```

If the rebase stops:

- **`po/*.po`**: take upstream's version. `git checkout --theirs po/` during a
  rebase keeps the upstream side for the rest of that step.
- **`meson.build` and `src/meson.build`**: upstream wins. The fork has not
  modified the Meson files, so a conflict here means upstream changed something
  the fork depends on; take upstream's hunk, then rebuild and fix the Nix layer
  if a dependency or target moved.
- **`data/*.in`, `src/*.ts`**: for a conflict in a file the fork owns a change
  in, keep both behaviours: upstream's code, then the fork's addition on top. The
  recording path and the project model are the two places to look at.
- **`flake.nix`, `nix/`, `.envrc`, `FORK.md`**: upstream does not have these, so
  a conflict means a rename or a file added on both sides. Keep the fork's files.
- **`gi-types` submodule**: after the rebase run `git submodule update --init`
  and compare the submodule commit with the flake input:

  ```sh
  git ls-tree HEAD gi-types        # the commit the submodule should be at
  ```

  If it differs from the `rev=` in `flake.nix`, update the `rev=` and run
  `nix flake lock`. A stale `gi-types` makes `tsc` accept or reject code that
  upstream's own build would judge differently.

Then verify before pushing:

```sh
nix build
nix run
nix develop -c npm run typecheck
nix develop -c sh -c 'meson setup build && meson compile -C build && meson test -C build'
```

`nix run` needs a graphical session; on a headless machine run it under Xvfb or
skip it and check that `result/bin/vocalis` exists.

Push the rebased branch without force:

```sh
git push origin HEAD:main
```

A rejected push means `origin/main` moved; fetch and rebase again. Never
force-push.

# Upstream changes worth watching

- `src/meson.build` builds TypeScript with `tsc --outDir <build>/tsc-out` and no
  explicit `-p`. It relies on `tsc` finding `tsconfig.json` in a parent of the
  build directory. Keep the build directory inside the source tree.
- `meson.build` requires `libadwaita-1 >= 1.6.alpha` and `gtk4 >= 4.15.2`; the
  flake follows nixpkgs unstable, which is newer.
- The `.Devel` profile appends the git revision to the version and turns on the
  development app id. The Nix package builds the `default` profile so store paths
  do not change on every commit.
