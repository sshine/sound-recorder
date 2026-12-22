# Vocalis

A simple, modern sound recorder for GNOME

<a href="https://flathub.org/apps/details/org.gnome.SoundRecorder">
<img src="https://flathub.org/assets/badges/flathub-badge-i-en.png" width="190px" />
</a>

<div align="center">
![screenshot](data/resources/screenshots/screenshot1.png)
</div>

### Useful links

Report issues: https://gitlab.gnome.org/World/vocalis/issues/

Translate: https://wiki.gnome.org/TranslationProject

You can also join us in [#sound-recorder:gnome.org on Matrix](https://matrix.to/#/#sound-recorder:gnome.org)

### Hacking on Vocalis

To build the development version of Vocalis and hack on the code
see the [general guide](https://wiki.gnome.org/Newcomers/BuildProject)
for building GNOME apps with Flatpak and GNOME Builder.

### Building with Nix

This fork wraps the upstream Meson project in a Nix flake. The upstream build is
not modified; the flake supplies its dependencies and installs the result.

```sh
nix build            # result/bin/vocalis
nix run              # build and launch
nix develop          # devshell with meson, ninja, tsc, gjs and GTK4
```

Inside the devshell the upstream commands work as they always did:

```sh
meson setup build
meson compile -C build
meson test -C build
npm run typecheck
```

`tsc` is TypeScript 5 from nixpkgs (`typescript_5`), because upstream's
`tsconfig.json` uses `baseUrl` and `moduleResolution: node`, both removed in
TypeScript 7. The `gi-types` submodule must be checked out for the type
definitions:

```sh
git submodule update --init
```

`nix build` does not need that step: the flake pins the same `gi-types` commit as
its own input. See [FORK.md](FORK.md) for why this fork exists and how to keep it
in sync with upstream.

### Transcription

A finished recording can be sent to a self-hosted transcription service. Point
the app at it and press the microphone button to the left of the download
button:

```sh
TRANSCRIBER_URL=http://127.0.0.1:8720 nix run
```

The service is [transcriber](https://github.com/sshine/transcriber); it runs
Whisper and optional speaker diarization locally. `TRANSCRIBER_TOKEN` is used
when the endpoint requires a bearer token. The default button mode is a fast
transcript; set `TRANSCRIBER_MODE=full` to request diarization, overlaps and
turn-taking. Transcripts are written beside the audio, with the canonical
`transcript.json` and analysis artifacts in `<stem>.transcriber/`. Pending jobs
are resumed on the next launch if the app was closed while they were running.

### Live transcription

Live transcription is off unless `LIVE_TRANSCRIBE` is set. While a recording is
in progress it slices the microphone audio into chunks and prints each completed
chunk to stdout with timestamps, without blocking or modifying the recording:

```sh
LIVE_TRANSCRIBE=local LIVE_TRANSCRIBE_MODEL=/path/to/ggml-small.bin nix run
LIVE_TRANSCRIBE=remote TRANSCRIBER_URL=http://127.0.0.1:8720 nix run
```

- `LIVE_TRANSCRIBE=local|remote` enables live transcription and selects the
  backend. `off`, `0`, `false` or unset disables it.
- `LIVE_TRANSCRIBE_INTERVAL` is the chunk length in seconds (default 30; use 30
  or 60 for a live conversation log).
- `LIVE_TRANSCRIBE_MODEL` and `LIVE_TRANSCRIBE_LANGUAGE` are optional. In local
  mode the model is passed to the local command; in remote mode they are sent
  to the transcriber service.
- `LIVE_TRANSCRIBE_COMMAND` configures the local command. It is split like a
  shell command, `{audio}` is replaced with the temporary 16 kHz mono WAV chunk
  and `{model}` with `LIVE_TRANSCRIBE_MODEL`; if `{audio}` is omitted the WAV
  path is appended. The default is whisper.cpp's `whisper-cli`, run as
  `whisper-cli -nt -f <chunk.wav>` with `-m <model>` when a model is set. Any
  local program that accepts a WAV file and prints the transcript to stdout can
  be used, so local mode works offline on Linux and macOS. A missing command is
  reported as an error and recording continues.
- `LIVE_TRANSCRIBE=remote` reuses `TRANSCRIBER_URL`, `TRANSCRIBER_TOKEN` and the
  transcriber job API from the Transcribe button. Each chunk is submitted as a
  fast transcript job and its text is collected before the next queued chunk is
  processed.

Chunks are transcribed one at a time, so a slow backend queues later chunks
instead of delaying the recorder. Pausing stops capturing new audio and resuming
continues the same recording timeline; stopping flushes the trailing partial
chunk; cancelling drops queued chunks. Backend errors are printed to stderr and
never stop or alter the recorded audio.

While a recording is active, the recorder view also shows a live transcript
panel with timestamped chunks, chunk boundaries and the current backend
status/error. The panel is hidden when live transcription is disabled, clears
when a new recording starts, and leaves the post-recording Transcribe button
unchanged.

### Release

The release artifact is a single-file AppImage built by the flake. It carries
the GJS, GTK, libadwaita and GStreamer runtime, so it runs without Nix.

```sh
just appimage v0.1.0
```

This writes `dist/vocalis-v0.1.0-$(uname -m).AppImage` and its `.sha256`. A
`v*` tag runs `.github/workflows/release.yml`, builds the same artifact and
publishes it as a GitHub Release.


