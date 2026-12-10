# The application, built by upstream's own Meson project.
#
# Nothing here reimplements the build. `meson setup` and `ninja install` run the
# targets in src/meson.build and data/meson.build; this file only supplies the
# dependencies, turns the development profile off, and lets wrapGAppsHook4 point the
# launcher at the store paths of GTK, GJS and the GStreamer plugins.
{ inputs, ... }:
{
  perSystem =
    { pkgs, lib, ... }:
    let
      deps = import ./_deps.nix { inherit pkgs; };

      vocalis = pkgs.stdenv.mkDerivation {
        pname = "vocalis";
        version = "1.0.0";

        src = ../.;

        # tsc reads tsconfig.json, which includes gi-types/index.d.ts. Git does not
        # carry submodules into a flake source, so put the pinned input where the
        # submodule would be. In a working checkout the submodule is already there;
        # this replacement also works for a bare `nix build`.
        postPatch = ''
          rm -rf gi-types
          cp -r ${inputs.gi-types} gi-types
        '';

        nativeBuildInputs = deps.nativeBuildInputs;
        buildInputs = deps.buildInputs;

        # `default` rather than `development`: the development profile appends
        # `git rev-parse --short HEAD` to the version and `.Devel` to the app id,
        # which makes the store path change on every commit for no functional gain.
        mesonFlags = [ "-Dprofile=default" ];

        # Upstream's only tests validate the generated .desktop and metainfo files.
        doCheck = true;

        meta = {
          description = "A simple, modern sound recorder for GNOME";
          homepage = "https://gitlab.gnome.org/GNOME/gnome-sound-recorder";
          license = lib.licenses.gpl2Plus;
          mainProgram = "vocalis";
          platforms = lib.platforms.linux;
        };
      };
    in
    {
      packages.default = vocalis;
      packages.vocalis = vocalis;
    };
}
