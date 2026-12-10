# Build the AppImage release artifact.
#
# `version` is the release tag, for example v0.1.0. The AppImage itself is built
# by the flake; this recipe only names the artifact the way GitHub Releases wants
# it and writes the checksum beside it.

appimage version:
    #!/usr/bin/env bash
    set -euo pipefail
    mkdir -p dist
    nix build .#vocalis-appimage
    arch="$(uname -m)"
    name="vocalis-{{version}}-${arch}.AppImage"
    cp -fL result "dist/$name"
    ( cd dist && sha256sum "$name" > "$name.sha256" )
    ls -l "dist/$name" "dist/$name.sha256"

# Build the release artifacts into a clean dist/.
dist version: (appimage version)
    @ls -1 dist
